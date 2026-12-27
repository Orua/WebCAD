import {iterTopo} from 'replicad';
import {add,cross,distance,dot,fail,norm,scale,sub,tuple,unit} from '../freeform/exact-input.js';
import {ownNativeBoolean} from '../io/native-boolean-lifetime.js';

const reachMm=.5,rayToleranceMm=1e-6;
const reject=()=>fail('SCULPT_OUTSIDE_FACE','点选射线在当前面附近没有唯一交点，请退出操作、提高显示精度后重新点选。');

// A display triangle can miss a local peak. Intersect only a short part
// of the forward camera ray around its hit, with only the selected trimmed
// face. Never expand the point projection tolerance or search other faces.
export function refineSculptPick(face,pointMm,ray,oc,hold){
  const direction=unit(ray.direction),delta=sub(pointMm,ray.originMm);
  if(!direction||!direction.every(Number.isFinite))fail('PARAM_RANGE_INVALID','点选射线需要有效的非零方向。');
  const depth=dot(delta,direction);
  if(!(depth>rayToleranceMm&&norm(cross(delta,direction))<=rayToleranceMm))reject();
  const at=t=>hold(new oc.gp_Pnt(...add(ray.originMm,scale(direction,t))));
  const line=hold(new oc.BRepBuilderAPI_MakeEdge(at(Math.max(0,depth-reachMm)),at(depth+reachMm)));
  if(!line.IsDone())reject();
  const section=ownNativeBoolean(new oc.BRepAlgoAPI_Section(face.wrapped,hold(line.Edge()),false),hold);
  section.SetNonDestructive(true);
  section.Build();
  if(!section.IsDone()||section.HasErrors())reject();
  const result=hold(section.Shape());
  if(result.IsNull())reject();
  for(const edge of iterTopo(result,'edge')){hold(edge);reject();}
  const hits=[];
  for(const vertex of iterTopo(result,'vertex')){
    hits.push(tuple(hold(oc.BRep_Tool.Pnt(hold(vertex)))));
    if(hits.length>1)reject();
  }
  if(!hits.length)reject();
  const [position]=hits,correctionMm=distance(position,pointMm);
  const offset=sub(position,ray.originMm),rayResidualMm=norm(cross(offset,direction));
  if(!(dot(offset,direction)>rayToleranceMm&&correctionMm<=reachMm&&rayResidualMm<=rayToleranceMm))reject();
  return {position,direction,report:{method:'trimmed-face-ray',displayPointMm:[...pointMm],correctionMm,rayResidualMm}};
}
