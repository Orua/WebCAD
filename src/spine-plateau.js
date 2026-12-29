import {sewFaces} from './surface-repair.js';

const sameSize=(a,b)=>a.widthMm===b.widthMm&&a.depthMm===b.depthMm;
const difference=(a,b)=>a.map((x,i)=>x-b[i]);
const distance=(a,b)=>Math.hypot(...difference(a,b));

// Only the explicit distance/landmark mode can supply this interpretation.
// The single changing interval must be shorter than either neighbouring
// constant span. Keep plain sections and older sampling modes on their builder.
export function spinePlateauTransition(params,stations){
  if(params.stations?.distribution!=='arcLength'||params.lawSampling!=='preserveKnots'||
     params.spine.kind==='bspline'||stations.length<4||
     [params.startCap,params.endCap].some(cap=>cap&&cap.kind!=='flat'))return null;
  const roll=params.rollLawDeg?.samples,value=roll?.[0]?.[1]??params.rollLawDeg??0;
  if(roll?.some(row=>row[1]!==value)||(params.rollMode!=='absolute'&&value!==0)||
     params.profileLaw?.some(([,p])=>p.kind!=='ellipse'))return null;
  const first=stations[0],last=stations.at(-1);
  if(first.t!==0||last.t!==1||sameSize(first,last))return null;
  const i=stations.findIndex(s=>!sameSize(s,first));
  if(i<2||i>stations.length-2||!stations.slice(i).every(s=>sameSize(s,last)))return null;
  const a=stations[i-1].t,b=stations[i].t;
  if(b-a+Number.EPSILON>=Math.min(a-stations[i-2].t,stations[i+1].t-b))return null;
  // Check the original polyline too: a bent or reversing interval could be
  // hidden entirely between two of the requested stations.
  const origin=first.centerMm,axis=difference(last.centerMm,origin);
  const length=Math.hypot(...axis);
  if(!(length>0))return null;
  const along=t=>origin.map((x,j)=>x+axis[j]*t);
  let previous=-1;
  for(const point of params.spine.pointsMm){
    const t=distance(point,origin)/length;
    if(t<=previous||distance(point,along(t))>1e-9)return null;
    previous=t;
  }
  if(!stations.every(s=>(s.profile?.kind??'ellipse')==='ellipse'&&
    distance(s.centerMm,along(s.t))<=1e-9&&distance(s.normal,first.normal)<=1e-12&&
    distance(s.widthDirection,first.widthDirection)<=1e-12))return null;
  return {a,b,length};
}

export function buildSpinePlateau(stations,{a,b},cad,hold){
  const oc=cad.getOC(),first=stations[0],last=stations.at(-1);
  const origin=first.centerMm,axis=difference(last.centerMm,origin);
  const x=first.widthDirection,n=first.normal;
  const y=[n[1]*x[2]-n[2]*x[1],n[2]*x[0]-n[0]*x[2],n[0]*x[1]-n[1]*x[0]];
  const array=(Type,values)=>{
    const data=hold(new Type(1,values.length));
    values.forEach((v,i)=>data.SetValue(i+1,v));
    return data;
  };
  const mid=(a+b)/2;
  // Quadratic Greville abscissae reproduce distance exactly. Three poles
  // of each size keep the plateaux constant and give a monotone C1 join.
  // The midpoint splits the polynomial basis, not the station list.
  const t=[0,a/2,(a+mid)/2,(mid+b)/2,(1+b)/2,1];
  const uKnots=array(oc.NCollection_Array1_double,[0,1]);
  const vKnots=array(oc.NCollection_Array1_double,[0,a,mid,b,1]);
  const uMult=array(oc.NCollection_Array1_int,[3,3]);
  const vMult=array(oc.NCollection_Array1_int,[3,1,1,1,3]);
  const ring=[[1,0],[0,1],[-1,0],[0,-1],[1,0]];
  const faces=[],ends=[[],[]];
  for(let q=0;q<4;q++){
    const p=ring[q],r=ring[q+1],arc=[p,[p[0]+r[0],p[1]+r[1]],r];
    const poles=hold(new oc.NCollection_Array2_gp_Pnt(1,3,1,t.length));
    const weights=hold(new oc.NCollection_Array2_double(1,3,1,t.length));
    for(let u=0;u<3;u++)for(let v=0;v<t.length;v++){
      const {widthMm,depthMm}=v<3?first:last;
      const xyz=origin.map((c,j)=>c+t[v]*axis[j]+(arc[u][0]*widthMm*x[j]+arc[u][1]*depthMm*y[j])/2);
      poles.SetValue(u+1,v+1,hold(new oc.gp_Pnt(...xyz)));
      weights.SetValue(u+1,v+1,u===1?Math.SQRT1_2:1);
    }
    const wall=hold(new oc.Geom_BSplineSurface(poles,weights,uKnots,vKnots,uMult,vMult,2,2,false,false));
    // Trim at the two existing shoulders. Whole-face quadrature can miss
    // the short transition entirely, even on a valid exact spline.
    for(const [lo,hi] of [[0,a],[a,b],[b,1]]){
      const maker=hold(new oc.BRepBuilderAPI_MakeFace(wall,0,1,lo,hi,1e-7));
      if(!maker.IsDone())throw new Error('直脊线过渡曲面构造失败');
      faces.push(hold(cad.cast(maker.Face())));
    }
    for(const end of [0,1]){
      const edge=hold(new oc.BRepBuilderAPI_MakeEdge(hold(wall.VIso(end))));
      if(!edge.IsDone())throw new Error('直脊线过渡端面边界构造失败');
      ends[end].push(hold(cad.cast(edge.Edge())));
    }
  }
  for(const edges of ends)faces.push(hold(cad.makeFace(hold(cad.assembleWire(edges)))));
  return sewFaces({faces,tolerance:1e-7,makeSolid:true},cad);
}

export function plateauVolume(stations,{a,b,length}){
  const first=stations[0],last=stations.at(-1),mid=(a+b)/2;
  // Over the transition the interpolation weight q is 2x² then 1-2(1-x)².
  // Its mean is 1/2 and the mean of q(1-q) is 7/60.
  const correction=(b-a)*(first.widthMm-last.widthMm)*(first.depthMm-last.depthMm)*7/60;
  return Math.PI/4*length*(mid*first.widthMm*first.depthMm+(1-mid)*last.widthMm*last.depthMm-correction);
}
