import {ownNativeBoolean} from '../io/native-boolean-lifetime.js';
import {curveReader,distance,fail,maxDistance,readShape,scope,tuple,validShape} from './exact-input.js';

const reject=message=>fail('FREEFORM_PROJECTION',message);
const lerp=(a,b,t)=>a+(b-a)*t;

export function targetSurface(sources,target,cad,hold,cache){
  const oc=cad.getOC(),face=readShape(sources,target,'faces',hold,cache);
  const surface=hold(oc.BRep_Tool.Surface(face.wrapped));
  const {UMin,UMax,VMin,VMax}=oc.BRepTools.UVBounds(face.wrapped);
  if(![UMin,UMax,VMin,VMax].every(Number.isFinite)||!(UMax>UMin&&VMax>VMin))reject('目标面没有有限的参数范围。');
  return {face,surface,u:t=>lerp(UMin,UMax,t),v:t=>lerp(VMin,VMax,t)};
}

// Trim against the actual face, including inner wires. Never return an
// unbounded support isocurve or bridge across a hole in the selected face.
export function clipped(edge,face,cad,hold){
  const oc=cad.getOC();
  const op=ownNativeBoolean(new oc.BRepAlgoAPI_Common(edge.wrapped,face.wrapped),hold);
  if(!op.IsDone())reject('曲线与裁剪边界求交失败。');
  const result=hold(cad.cast(op.Shape()));
  const parts=result.edges.map(hold);
  if(!parts.length||parts.some(e=>!(e.length>1e-6)||!validShape(e,oc)))reject('曲线未命中有效面域或落在退化位置。');
  return parts;
}

function finish(edges,report,cad,hold){
  if(edges.length>128)reject('结果碎边太多，请减少选线或缩小范围。');
  const oc=cad.getOC();
  const points=edges.flatMap(edge=>{
    const r=curveReader(edge,oc,hold);
    return Array.from({length:33},(_,i)=>r.at(i/32));
  });
  const faceDeviationMm=maxDistance(points,report.face,cad);
  if(!(faceDeviationMm<=1e-4))fail('FREEFORM_TOLERANCE','生成线偏离实际裁剪面。');
  const {face,...details}=report;
  const result=edges.length===1?edges[0].clone():cad.makeCompound(edges.map(edge=>edge.clone()));
  result.freeformReport={...details,edgeCount:edges.length,faceDeviationMm,samplesPerEdge:33,
    lengthMm:edges.reduce((sum,e)=>sum+e.length,0)};
  return result;
}

export function extractIsoCurve(sources,params,cad){
  const {hold,close}=scope(),oc=cad.getOC();
  try{
    const {face,surface,u,v}=targetSurface(sources,params.target,cad,hold,new Map());
    const {axis,positions}=params, isU=axis==='U';
    if(positions.some((t,i)=>!(t>0&&t<1)||positions.slice(0,i).some(s=>Math.abs(t-s)<1e-8)))reject('等参位置须在 0 与 1 之间，且不重复。');
    const groups=positions.map(t=>{
      const raw=hold(isU?surface.UIso(u(t)):surface.VIso(v(t)));
      const bound=isU?v:u;
      const maker=hold(new oc.BRepBuilderAPI_MakeEdge(raw,bound(0),bound(1)));
      if(!maker.IsDone())reject('等参线未能生成，请避开退化极点。');
      return clipped(hold(cad.cast(maker.Edge())),face,cad,hold);
    });
    return finish(groups.flat(),{kind:'isoCurve',face,axis,positions,segments:groups.map(g=>g.length)},cad,hold);
  }finally{close();}
}

function asSpline(edge,oc,hold){
  const data=oc.BRep_Tool.Curve(edge.wrapped);
  try{
    const trimmed=hold(new oc.Geom_TrimmedCurve(data.returnValue,data.First,data.Last,true,false));
    const curve=hold(oc.GeomConvert.CurveToBSplineCurve(trimmed,oc.Convert_ParameterisationType.Convert_QuasiAngular));
    if(curve.IsPeriodic())curve.SetNotPeriodic();
    if(curve.NbPoles()>1024)reject('包覆曲线控制点过多，请分段处理。');
    return curve;
  }finally{data[Symbol.dispose]();}
}

// A planar affine transformation in UV preserves the knots, degree and
// rational weights. Only the resulting 3D curve on the surface is approximated.
export function mappedEdge(edge,uv,surface,cad,hold){
  const oc=cad.getOC(),src=asSpline(edge,oc,hold);
  function array(Type,n,get){
    const data=hold(new Type(1,n));
    for(let i=1;i<=n;i++)data.SetValue(i,get(i));
    return data;
  }
  const poles=array(oc.NCollection_Array1_gp_Pnt2d,src.NbPoles(),i=>
    hold(new oc.gp_Pnt2d(...uv(tuple(hold(src.Pole(i)))))));
  const weights=array(oc.NCollection_Array1_double,src.NbPoles(),i=>src.Weight(i));
  const knots=array(oc.NCollection_Array1_double,src.NbKnots(),i=>src.Knot(i));
  const mult=array(oc.NCollection_Array1_int,src.NbKnots(),i=>src.Multiplicity(i));
  const pc=hold(new oc.Geom2d_BSplineCurve(poles,weights,knots,mult,src.Degree(),false));
  const maker=hold(new oc.BRepBuilderAPI_MakeEdge(pc,surface,pc.FirstParameter(),pc.LastParameter()));
  if(!maker.IsDone())reject('曲面参数线创建失败。');
  const raw=hold(maker.Edge());
  if(!oc.BRepLib.BuildCurve3d(raw,1e-7,oc.GeomAbs_Shape.GeomAbs_C1,14,512))reject('参数线无法转换为三维边。');
  const result=hold(cad.cast(raw)), reader=curveReader(result,oc,hold);
  if(!validShape(result,oc)||!(result.length>1e-6))reject('包覆到目标面后曲线退化。');
  let error=0;
  for(let i=0;i<=64;i++){
    const t=i/64;
    const [u,v]=uv(tuple(hold(src.Value(lerp(src.FirstParameter(),src.LastParameter(),t)))));
    error=Math.max(error,distance(reader.at(t),tuple(hold(surface.Value(u,v)))));
  }
  if(!(error<=1e-4))fail('FREEFORM_TOLERANCE','包覆结果偏离预期参数线。');
  return {result,error};
}

export function wrapCurveOnFace(sources,params,cad){
  const {hold,close}=scope(),oc=cad.getOC(),cache=new Map();
  try{
    const {face,surface,u,v}=targetSurface(sources,params.target,cad,hold,cache);
    const edges=params.curves.map(item=>readShape(sources,item,'edges',hold,cache));
    const [x,y,z]={XY:[0,1,2],XZ:[0,2,1],YZ:[1,2,0]}[params.plane];
    const box=hold(new oc.Bnd_Box());
    edges.forEach((edge,i)=>{
      if(edges.slice(0,i).some(e=>e.wrapped.IsSame(edge.wrapped)))reject('请移除重复的图案边。');
      oc.BRepBndLib.AddOptimal(edge.wrapped,box,false,false);
    });
    const lo=tuple(hold(box.CornerMin())),hi=tuple(hold(box.CornerMax()));
    if(hi[z]-lo[z]>1e-5)reject('图案边须处于同一指定坐标平面或其平行面。');
    const [u0,v0,u1,v1]=params.uvBox;
    if(!(u1>u0&&v1>v0))reject('包覆范围的右上角须大于左下角。');
    const fraction=(p,k)=>hi[k]-lo[k]<1e-6?.5:(p[k]-lo[k])/(hi[k]-lo[k]);
    function uv(p){
      const a=fraction(p,params.swapUV?y:x),b=fraction(p,params.swapUV?x:y);
      return [u(lerp(u0,u1,params.reverseU?1-a:a)),v(lerp(v0,v1,params.reverseV?1-b:b))];
    }
    let mappingDeviationMm=0;
    const lengths=[];
    const out=edges.map(edge=>{
      const {result,error}=mappedEdge(edge,uv,surface,cad,hold);
      const covered=clipped(result,face,cad,hold).reduce((sum,e)=>sum+e.length,0);
      if(Math.abs(covered-result.length)>Math.max(1e-5,1e-6*result.length))reject('图案穿过孔或裁剪边界，请缩小包覆范围或移动图案。');
      mappingDeviationMm=Math.max(mappingDeviationMm,error);
      lengths.push({sourceMm:edge.length,mappedMm:result.length,ratio:result.length/edge.length});
      return result;
    });
    return finish(out,{kind:'wrapCurveOnFace',face,mappingDeviationMm,lengths,uvBox:params.uvBox},cad,hold);
  }finally{close();}
}
