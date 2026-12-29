import {scope,tuple,dot,cross,sub,scale,distance,add} from '../modeling/freeform/exact-input.js';
import {fitCubicSpans} from './precision-fit.js';
import {makeParameterSpline} from './local-region.js';

function requireFit(ok,message,details){
  if(!ok)throw Object.assign(new Error(message),{code:'GEOMETRY_INVALID',rimFitFailed:true,details});
}

// Reconstruct a through-hole rim from the two unchanged support surfaces.
// The existing cylinder pcurve supplies angular correspondence, not height.
function refit(edge,skin,wall,oc,hold){
  const surface=hold(new oc.BRepAdaptor_Surface(skin.wrapped,false));
  const cylinder=hold(new oc.BRepAdaptor_Surface(wall.wrapped,false));
  const space=hold(new oc.BRepAdaptor_Curve(edge.wrapped));
  const trims=[skin,wall].map(face=>hold(new oc.BRepAdaptor_Curve2d(edge.wrapped,face.wrapped)));
  const from=space.FirstParameter(),to=space.LastParameter();
  const tolerance=oc.BRep_Tool.Tolerance(edge.wrapped);
  const uv=hold(new oc.gp_Pnt2d()),vel=hold(new oc.gp_Vec2d());
  const p=hold(new oc.gp_Pnt()),q=hold(new oc.gp_Pnt()),xyz=hold(new oc.gp_Pnt());
  const [du,dv,da,dh]=Array.from({length:4},()=>hold(new oc.gp_Vec()));
  const memo=new Map();
  function solve(t){
    if(memo.has(t))return memo.get(t);
    trims[0].D0(t,uv);
    let u=uv.X(),v=uv.Y();
    trims[1].D1(t,uv,vel);
    const angle=uv.X(),speed=vel.X();
    let height=uv.Y();
    for(let i=0;i<12;i++){
      surface.D1(u,v,p,du,dv);
      cylinder.D1(angle,height,q,da,dh);
      const a=tuple(du),b=tuple(dv),c=scale(tuple(dh),-1);
      const bc=cross(b,c),den=dot(a,bc);
      requireFit(Math.abs(den)>1e-10*Math.hypot(...a)*Math.hypot(...b),'孔口与曲面相切，不能唯一定位交线。',{t});
      const invert=r=>[dot(r,bc)/den,dot(r,cross(c,a))/den,dot(r,cross(a,b))/den];
      if(p.Distance(q)<1e-10){
        const [x,y,z]=invert(scale(tuple(da),speed));
        const result={value:[...tuple(q),u,v,angle,height],
          derivative:[...add(scale(tuple(da),speed),scale(tuple(dh),z)),x,y,speed,z]};
        memo.set(t,result);
        return result;
      }
      const delta=invert(sub(tuple(q),tuple(p)));
      u+=delta[0];v+=delta[1];height+=delta[2];
    }
    requireFit(false,'孔口交线没有收敛。',{t});
  }
  const ends=[solve(from).value,solve(to).value];
  const closed=distance(ends[0].slice(0,3),ends[1])<=1e-7;
  const arc=Math.abs(ends[1][5]-ends[0][5]);
  requireFit(closed?Math.abs(arc-2*Math.PI)<1e-7:arc>1e-7&&arc<2*Math.PI,
    '圆柱交线参数范围不适用。');
  for(const [i,t] of [from,to].entries()){
    space.D0(t,xyz);
    requireFit(distance(tuple(xyz),ends[i])<1e-7,'交线端点不符，保留原件。');
  }
  const target=Math.min(1e-7,tolerance/4);
  const fit=fitCubicSpans({from,to,knots:Array.from({length:63},(_,i)=>from+(to-from)*(i+1)/64),
    evaluate:t=>solve(t).value,derivative:t=>solve(t).derivative,
    error:(t,row)=>{
      surface.D0(row[3],row[4],p);cylinder.D0(row[5],row[6],q);
      return Math.max(distance(tuple(p),row),distance(tuple(q),row),distance(solve(t).value.slice(0,3),row));
    },tolerance:target,maxSpans:2048});
  requireFit(!fit.failure,'孔口曲线拟合超出预算。',fit.failure);
  const {poles,axis}=fit;
  const array=(Type,values)=>{
    const arr=hold(new Type(1,values.length));
    values.forEach((value,i)=>arr.SetValue(i+1,value));
    return arr;
  };
  const curve=hold(new oc.Geom_BSplineCurve(array(oc.NCollection_Array1_gp_Pnt,poles.map(row=>hold(new oc.gp_Pnt(...row.slice(0,3))))),
    array(oc.NCollection_Array1_double,poles.map(()=>1)),array(oc.NCollection_Array1_double,axis.knots),
    array(oc.NCollection_Array1_int,axis.multiplicities),3,false,true));
  const lines=[3,5].map(k=>makeParameterSpline({axis,poles:poles.map(row=>row.slice(k,k+2))},oc,hold));
  let beforeGapMm=0,afterGapMm=0,maxCorrectionMm=0;
  const samples=8193;
  for(let i=0;i<samples;i++){
    const t=i===samples-1?to:from+(to-from)*i/(samples-1);
    space.D0(t,xyz);
    trims[0].D0(t,uv);surface.D0(uv.X(),uv.Y(),p);
    beforeGapMm=Math.max(beforeGapMm,p.Distance(xyz));
    trims[1].D0(t,uv);cylinder.D0(uv.X(),uv.Y(),p);
    beforeGapMm=Math.max(beforeGapMm,p.Distance(xyz));
    curve.D0(t,q);
    maxCorrectionMm=Math.max(maxCorrectionMm,q.Distance(xyz));
    for(const [j,s] of [surface,cylinder].entries()){
      lines[j].D0(t,uv);s.D0(uv.X(),uv.Y(),p);
      afterGapMm=Math.max(afterGapMm,q.Distance(p));
    }
  }
  if(beforeGapMm<=tolerance)return null;
  const report={closed,samples,beforeGapMm,afterGapMm,maxCorrectionMm,edgeToleranceMm:tolerance,spans:axis.knots.length-1};
  requireFit(afterGapMm<=target*2&&maxCorrectionMm<=Math.min(.01,2*beforeGapMm),'孔口修正偏离原交线过大。',report);
  const edit=hold(new oc.BRep_Builder());
  edit.UpdateEdge(edge.wrapped,curve,tolerance);
  for(const [i,face] of [skin,wall].entries())edit.UpdateEdge(edge.wrapped,lines[i],face.wrapped,tolerance);
  edit.SameRange(edge.wrapped,true);edit.SameParameter(edge.wrapped,true);
  requireFit(oc.BRep_Tool.Tolerance(edge.wrapped)<=tolerance,'孔口公差被改变。');
  return report;
}

export function refineHoleRims(cad,body,{cutWalls}={}){
  const {hold,close}=scope(),oc=cad.getOC();
  try{
    const test=hold(new oc.BRepCheck_Analyzer(body.wrapped,true,false,true));
    if(test.IsValid())return null;
    const original=body.faces.map(hold);
    const bad=original.map(f=>!test.IsValid(f.wrapped));
    const copy=hold(new oc.BRepBuilderAPI_Transform(body.wrapped,hold(new oc.gp_Trsf()),true,false));
    const shape=hold(cad.cast(copy.Shape()));
    const faces=original.map(f=>hold(cad.cast(copy.ModifiedShape(f.wrapped))));
    const boundaries=faces.map(f=>f.edges.map(hold));
    const rims=[];
    for(const [edgeId,edge] of shape.edges.map(hold).entries()){
      if(edge.geomType!=='BSPLINE_CURVE'||!oc.BRep_Tool.SameParameter(edge.wrapped))continue;
      const adjacent=boundaries.flatMap((edges,i)=>edges.some(e=>e.isSame(edge))?[i]:[]);
      if(adjacent.length!==2||!adjacent.some(i=>bad[i]))continue;
      const pair=adjacent.map(i=>faces[i]);
      const skin=pair.find(f=>f.geomType==='BSPLINE_SURFACE'||(cutWalls&&f.geomType==='OFFSET_SURFACE'));
      const wall=pair.find((f,j)=>(!cutWalls||cutWalls.has(adjacent[j]))&&['CYLINDRE','CYLINDER'].includes(f.geomType));
      if(!skin||!wall)continue;
      const rim=refit(edge,skin,wall,oc,hold);
      if(rim)rims.push({edgeId,...rim});
    }
    requireFit(rims.length&&hold(new oc.BRepCheck_Analyzer(shape.wrapped,true,false,true)).IsValid(),
      '切孔后的实体未通过严格边面复核。',{rims});
    let sourceFaceIds;
    if(cutWalls){
      // Do not transfer a Boolean label by face index after copying a compound.
      sourceFaceIds=shape.faces.map(hold).map(face=>faces.findIndex(mapped=>mapped.isSame(face)));
      requireFit(sourceFaceIds.length===faces.length&&!sourceFaceIds.includes(-1)&&new Set(sourceFaceIds).size===faces.length,
        '修正后的切孔面无法唯一对应原加工来源。');
    }
    return {shape:shape.clone(),sourceFaceIds,report:{rims,strictValid:true,refinementApplied:true}};
  }catch(error){
    // A failed optional refinement must not make an otherwise valid cut
    // unusable. Never retain the working copy or swallow kernel failures.
    if(cutWalls||!error.rimFitFailed)throw error;
    const solids=body.solids.map(hold);
    const shells=Array.from(cad.iterTopo(body.wrapped,'shell'),hold);
    if(solids.length!==1||!shells.length||!shells.every(s=>oc.BRep_Tool.IsClosed(s))||
       !hold(new oc.BRepCheck_Analyzer(body.wrapped,true,false,false)).IsValid())throw error;
    return {report:{strictValid:false,standardValid:true,closed:true,refinementApplied:false,
      reviewReason:error.message,details:error.details??null}};
  }finally{close()}
}
