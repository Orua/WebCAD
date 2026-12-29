import {ownNativeBoolean} from '../io/native-boolean-lifetime.js';
import {curveReader,distance,dot,fail,joinMm,scale,sub,tuple,unit} from './exact-input.js';

// Extrema alone cannot distinguish a shared interval from isolated intersections.
export function overlapLength(a,b,{oc,hold,cad}){
  const args=hold(new oc.NCollection_List_TopoDS_Shape()),tools=hold(new oc.NCollection_List_TopoDS_Shape());
  args.Append(a.wrapped);tools.Append(b.wrapped);
  const common=ownNativeBoolean(new oc.BRepAlgoAPI_Common(),hold);
  common.SetArguments(args);common.SetTools(tools);common.SetNonDestructive(true);common.Build();
  if(!common.IsDone()||common.HasErrors())fail('FREEFORM_CURVE','无法核对两条边的公共区间。');
  const result=hold(cad.cast(common.Shape()));
  return result.edges.map(hold).reduce((sum,e)=>sum+e.length,0);
}
function derivatives(curve,t,{oc,hold}){
  const p=hold(new oc.gp_Pnt()),v=hold(new oc.gp_Vec()),a=hold(new oc.gp_Vec());
  curve.D2(t,p,v,a);
  const tangent=unit(tuple(v)),acc=tuple(a);
  if(!tangent)fail('FREEFORM_CURVE','接点切向退化，无法判定连续性。');
  const curvature=scale(sub(acc,scale(tangent,dot(tangent,acc))),1/v.SquareMagnitude());
  return {tangent,curvature};
}
function angle(a,b){
  return Math.acos(Math.max(-1,Math.min(1,dot(a,b))))*180/Math.PI;
}
export function inspectJoin(left,right,a,b,gapMm,ctx){
  // Evaluate the oriented, bounded splines before their shared pole is merged.
  const start=derivatives(left,left.LastParameter(),ctx);
  const end=derivatives(right,right.FirstParameter(),ctx);
  const angleDeg=angle(start.tangent,end.tangent);
  const curvatureDeltaPerMm=distance(start.curvature,end.curvature);
  const overlapMm=overlapLength(a,b,ctx);
  return {gapMm,angleDeg,curvatureDeltaPerMm,overlapMm,foldback:angleDeg>=179.999,
    continuity:angleDeg>.001?'G0':curvatureDeltaPerMm>1e-5?'G1':'G2'};
}
export function inspectCut(r,t,other,q,i,{oc,hold}){
  const cutter=curveReader(other,oc,hold),point=tuple(hold(q.PointOnShape2(i)));
  // OCCT does not supply an edge parameter for vertex support (including circle seams).
  const u=distance(point,cutter.at(0))<=joinMm?cutter.first:
    distance(point,cutter.at(1))<=joinMm?cutter.last:q.ParOnEdgeS2(i).t;
  const tangent=(reader,param)=>{
    const p=hold(new oc.gp_Pnt()),v=hold(new oc.gp_Vec());
    reader.curve.D1(param,p,v);
    return unit(tuple(v));
  };
  const a=tangent(r,t),b=tangent(cutter,u);
  if(!a||!b)fail('FREEFORM_CURVE','交点切向退化。');
  const angleDeg=Math.min(angle(a,b),angle(a,scale(b,-1)));
  return {pointMm:r.atParameter(t),angleDeg,kind:angleDeg<=.001?'tangent':'crossing'};
}
