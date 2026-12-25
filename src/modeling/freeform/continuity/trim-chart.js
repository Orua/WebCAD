import {curveReader,distance,fail,maxDistance,norm,sub,tuple,validShape} from '../exact-input.js';
import {array,samples} from '../construction.js';

const need=(ok,message)=>{if(!ok)fail('FREEFORM_BRIDGE',message);};
const tol=1e-8;

function trim(edge,face,{hold,oc}) {
  const path=hold(new oc.BRepAdaptor_Curve2d(edge.wrapped,face.wrapped));
  const segment=hold(new oc.Geom2d_TrimmedCurve(hold(path.Curve()),path.FirstParameter(),path.LastParameter(),true,false));
  const curve=hold(oc.Geom2dConvert.CurveToBSplineCurve(segment,oc.Convert_ParameterisationType.Convert_TgtThetaOver2));
  need(curve.NbPoles()<=512,'裁剪边控制点过多。');
  const points=samples(curve.NbPoles(),i=>{
    const p=hold(curve.Pole(i+1)),w=curve.Weight(i+1);
    need(w>0&&[p.X(),p.Y(),w].every(Number.isFinite),'裁剪边权重或坐标无效。');
    return [p.X(),p.Y(),w];
  });
  return {curve,points};
}

function domain(face,edge,ctx) {
  const {hold,oc,cad}=ctx;
  const outer=hold(cad.cast(oc.BRepTools.OuterWire(face.wrapped))),edges=outer.edges.map(hold);
  const holes=face.wires.map(hold).filter(w=>!w.isSame(outer));
  need(edges.length===4&&holes.length<=16&&edges.some(e=>e.isSame(edge))&&validShape(face,oc),
    '非等参接边要求独立四边面，内孔最多 16 个。');
  const sides=[[],[]],rails=[[],[]];
  for(const other of edges){
    if(other.isSame(edge))continue;
    const {points}=trim(other,face,ctx);
    const constant=[0,1].filter(axis=>points.every(p=>Math.abs(p[axis]-points[0][axis])<tol));
    need(constant.length===1,'非等参接边的另外三条边必须为等参边。');
    const k=constant[0];
    sides[k].push(points[0][k]);
    rails[k].push(other);
  }
  const exchange=sides[1].length===1;
  const [across,along]=exchange?[sides[1],sides[0]]:sides;
  need(across.length===1&&along.length===2,'无法确定裁剪面的固定对边。');
  const {curve,points}=trim(edge,face,ctx);
  need(!curve.IsPeriodic()&&curve.NbKnots()===2&&curve.NbPoles()===curve.Degree()+1,
    '非等参接边须为单跨有理或多项式曲线。');
  const profile=points.map(([u,v,w])=>exchange?[v,u,w]:[u,v,w]);
  const edgeForward=profile[0][1]<profile.at(-1)[1];
  if(!edgeForward)profile.reverse();
  const [start,end]=along.sort((a,b)=>a-b),fixed=across[0];
  need(Math.abs(profile[0][1]-start)<tol&&Math.abs(profile.at(-1)[1]-end)<tol&&
    profile.every((p,i)=>!i||p[1]-profile[i-1][1]>tol),'裁剪边须沿对边参数方向严格单调。');
  const decreasing=profile[0][0]<fixed;
  need(profile.every(p=>(decreasing?fixed-p[0]:p[0]-fixed)>tol),'裁剪边不能触及或跨越固定对边。');
  const far=profile.reduce((x,p)=>decreasing?Math.min(x,p[0]):Math.max(x,p[0]),fixed);
  return {profile,curve,start,end,fixed,far,decreasing,edgeForward,exchange,holes,
    opposite:rails[exchange?1:0][0]};
}

function choose(n,r){
  let c=1;
  for(let k=1;k<=r;k++)c=c*(n-k+1)/k;
  return c;
}

// Exact Bernstein product: coefficient i+j has multiplier
// C(n,i)*C(m,j)/C(n+m,i+j). a,b are vector polynomials of equal degree.
function mix(a,b,alpha,beta){
  const n=a.length-1,m=alpha.length-1,out=samples(n+m+1,()=>[0,0,0,0]);
  for(let i=0;i<=n;i++)for(let j=0;j<=m;j++){
    const k=choose(n,i)*choose(m,j)/choose(n+m,i+j);
    for(let d=0;d<4;d++)out[i+j][d]+=k*(a[i][d]*alpha[j]+b[i][d]*beta[j]);
  }
  return out;
}

function compose(basis,domain,{oc,hold}){
  const {profile,start,end,fixed,far,decreasing,exchange}=domain;
  const patch=hold(new oc.Geom_BSplineSurface(basis));
  if(exchange)patch.ExchangeUV();
  const {U1,U2,V1,V2}=patch.Bounds(0,0,0,0);
  need(Math.min(fixed,far)>=U1-tol&&Math.max(fixed,far)<=U2+tol&&start>=V1-tol&&end<=V2+tol,
    '裁剪曲线控制范围超出支撑面。');
  patch.Segment(Math.min(fixed,far),Math.max(fixed,far),start,end,1e-10,1e-10);
  if(decreasing)patch.UReverse();
  const p=patch.UDegree(),q=patch.VDegree(),m=profile.length-1;
  need(patch.NbUPoles()===p+1&&patch.NbVPoles()===q+1,'裁剪域所在的支撑面须为单跨 B 样条。');
  const w=profile.map(pt=>pt[2]);
  const x=profile.map(([u,,weight])=>weight*(u-fixed)/(far-fixed));
  const y=profile.map(([,v,weight])=>weight*(v-start)/(end-start));
  const linear=w.every((weight,j)=>weight===w[0]&&Math.abs(y[j]/weight-j/m)<1e-13);
  const degree=p*m+(linear?q:q*m);
  need(degree<=12,'裁剪曲面复合后的次数超过 12。');
  const reduce=(layer,coord)=>layer.slice(1).map((b,i)=>mix(layer[i],b,w.map((v,j)=>v-coord[j]),coord));
  // With profile (X/W,Y/W) in normalized UV, compose S(s*X/W,Y/W).
  // de Casteljau along Y first, then take the left segment along X.
  // Multiply the shorter levels by W to keep one common denominator.
  let layer=samples(p+1,i=>{
    const row=samples(q+1,j=>{
      const point=hold(patch.Pole(i+1,j+1)),weight=patch.Weight(i+1,j+1);
      return [point.X()*weight,point.Y()*weight,point.Z()*weight,weight];
    });
    if(linear)return row;
    let current=row.map(pt=>[pt]);
    while(current.length>1)current=reduce(current,y);
    return current[0];
  });
  const poles=hold(new oc.NCollection_Array2_gp_Pnt(1,p+1,1,degree+1));
  const weights=hold(new oc.NCollection_Array2_double(1,p+1,1,degree+1));
  const point=hold(new oc.gp_Pnt());
  for(let i=0;i<=p;i++){
    let row=layer[0];
    for(let k=i;k<p;k++)row=mix(row,row,w,w.map(()=>0));
    for(const [j,[a,b,c,d]] of row.entries()){
      need(d>1e-12&&[a,b,c,d].every(Number.isFinite),'参数复合后的控制点或权重无效。');
      point.SetCoord(a/d,b/d,c/d);
      poles.SetValue(i+1,j+1,point);
      weights.SetValue(i+1,j+1,d);
    }
    if(i<p)layer=reduce(layer,x);
  }
  const knots=array(oc.NCollection_Array1_double,[0,1],hold);
  const mult=n=>array(oc.NCollection_Array1_int,[n+1,n+1],hold);
  return hold(new oc.Geom_BSplineSurface(poles,weights,knots,knots,mult(p),mult(degree),p,degree,false,false));
}

export function trimChart(face,edge,basis,side,ctx){
  const {hold,cad,oc}=ctx,region=domain(face,edge,ctx);
  const {curve,edgeForward,fixed,exchange,decreasing}=region;
  const surface=compose(basis,region,ctx);
  const src=hold(new oc.gp_Pnt()),dst=hold(new oc.gp_Pnt());
  let maxDeviationMm=0;
  const rail=samples(41,i=>{
    const t=i/40;
    const uv=hold(curve.Value(curve.FirstParameter()+(edgeForward?t:1-t)*(curve.LastParameter()-curve.FirstParameter())));
    const [x,y]=exchange?[uv.Y(),uv.X()]:[uv.X(),uv.Y()];
    for(let j=0;j<=8;j++){
      const u=fixed+(x-fixed)*j/8;
      basis.D0(exchange?y:u,exchange?u:y,src);
      surface.D0(j/8,t,dst);
      maxDeviationMm=Math.max(maxDeviationMm,distance(tuple(src),tuple(dst)));
    }
    return tuple(dst);
  });
  const maxEdgeGapMm=maxDistance(rail,edge,cad);
  need(maxDeviationMm<=1e-7&&maxEdgeGapMm<=1e-6,'裁剪域复核偏离原曲面或原边，已保留输入。');
  if(side===1)surface.UReverse();
  return {surface,U1:0,U2:1,V1:0,V2:1,at:side===0?1:0,exchange,edgeForward,
    reversed:(exchange!==decreasing)!==(side===1),trim:{holes:region.holes,region,face},
    chartReport:{method:'bernstein-composition',profileDegree:curve.Degree(),uDegree:surface.UDegree(),
      vDegree:surface.VDegree(),sampleCount:rail.length*9,maxDeviationMm,maxEdgeGapMm}};
}

// The composed chart has a nonlinear V law even on its straight opposite
// edge. Reuse that chart and verify the exact edge identity, not just the
// nearest corner of a rectangular support.
export function oppositeTrimChart(primary,edge,ctx){
  const {hold,cad,oc}=ctx;
  const surface=hold(new oc.Geom_BSplineSurface(primary.surface));
  const rail=samples(41,i=>tuple(hold(surface.Value(0,i/40))));
  const reader=curveReader(edge,oc,hold);
  const direct=Math.max(distance(rail[0],reader.at(0)),distance(rail.at(-1),reader.at(1)));
  const reverse=Math.max(distance(rail[0],reader.at(1)),distance(rail.at(-1),reader.at(0)));
  const maxEdgeGapMm=maxDistance(rail,edge,cad);
  if(!edge.isSame(primary.trim.region.opposite)||Math.min(direct,reverse)>1e-6||!(maxEdgeGapMm<=1e-6)){
    throw Object.assign(new Error('第二条边不属于同一裁剪域的固定对边。'),{code:'FREEFORM_BRIDGE',
      report:{directEndpointGapMm:direct,reverseEndpointGapMm:reverse,maxEdgeGapMm}});
  }
  surface.UReverse();
  return {...primary,surface,reversed:!primary.reversed,edgeForward:direct<reverse,
    chartReport:{method:'shared-trim-domain',maxEdgeGapMm,sampleCount:rail.length}};
}

// Compare corresponding rational boundary functions modulo translation.
// For positive weights, the Cartesian difference lies in the convex hull
// of the Bernstein controls with common denominator W_A * W_B. This also
// handles equivalent rational laws at different degrees and weight scales.
export function verifyOppositeLaw(src,dst,hold){
  const left=src.surface,right=dst.surface;
  const row=(s,i)=>{
    need(s.NbVKnots()===2&&s.VDegree()+1===s.NbVPoles(),'非等参面的第二侧参考边须为单跨。');
    return samples(s.NbVPoles(),j=>({p:tuple(hold(s.Pole(i,j+1))),w:s.Weight(i,j+1)}));
  };
  const a=row(left,left.NbUPoles()),b=row(right,1);
  const n=a.length-1,m=b.length-1,translationMm=sub(b[0].p,a[0].p);
  const coeff=samples(n+m+1,()=>[0,0,0,0]);
  for(let i=0;i<=n;i++)for(let j=0;j<=m;j++){
    const w=choose(n,i)*choose(m,j)*a[i].w*b[j].w;
    need(Number.isFinite(w)&&w>0,'对边的有理权重必须为正。');
    for(let k=0;k<3;k++)coeff[i+j][k]+=w*(b[j].p[k]-a[i].p[k]-translationMm[k]);
    coeff[i+j][3]+=w;
  }
  const parameterBoundMm=Math.max(...coeff.map(c=>norm(c.slice(0,3))/c[3]));
  const report={...src.chartReport,translationMm,parameterBoundMm};
  if(!(parameterBoundMm<=1e-6))throw Object.assign(new Error('对边及参考边不能按相同参数平移对应，请核对端点配对与参考边。'),
    {code:'FREEFORM_TOLERANCE',report});
  return report;
}
