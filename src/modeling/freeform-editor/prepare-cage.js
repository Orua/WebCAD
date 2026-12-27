import {resolveCage} from '../../subd-templates.js';
import {applySubdBrushes} from '../../subd-brushes.js';
import {cageFrame} from './cage-frame.js';
import {worldPoint} from '../../work-frame.js';
import {createCageDraft,selectedCageVertices,transformCageVertices} from './cage.js';
import {prepareSoftCageMove} from './soft-selection.js';
import {validateEditableCage} from './cage-topology.js';
import {applyCageTopology} from './topology-edit.js';
import {assertSubdDetail} from '../../subd-detail.js';

function reject(message,path='edit',code='PARAM_SCHEMA_INVALID'){
  throw Object.assign(Error(message),{path,code});
}

// Independent, read-only application of the same control net gestures as the
// editor. An OCCT fit and dependent feature check still require preview.start.
export function prepareCageEdit(state,input){
  const {featureId,edit,pinnedVertexIds:pins=[]}=input;
  const feature=state.features.find(row=>row.id===featureId);
  if(feature?.op!=='subdBody'||feature.suppression||feature.suppressionState)reject('请选择当前未抑制的细分特征。','featureId','STALE_REFERENCE');
  const selection={vertexIds:[],edges:[],faceIds:[],...input.selection};
  const params=feature.params;
  const {cage,elements,brushes}=createCageDraft({...params,cage:resolveCage(params.cage)});
  const frame=state.bodies.find(body=>body.id===featureId)?.subdApproximation?.cageToWorld??cageFrame(feature.placement);
  if(pins.some(i=>i>=cage.vertices.length))reject('固定点不属于当前控制笼。','pinnedVertexIds');
  let ids;
  try{ids=selectedCageVertices(elements,selection);}catch(e){reject(e.message,'selection','STALE_REFERENCE');}
  const result={featureId,coordinateSystem:'cage-local',cage,brushes,edges:elements.edge,selectedVertexIds:ids,
    ...(params.detailLayer?{detailLayer:structuredClone(params.detailLayer)}:{}),
    pinnedVertexIds:pins,frame,displayVerticesWorld:frame?cage.vertices.map(v=>worldPoint(frame,v)):null,
    validation:{geometry:'not_built',downstream:'not_checked'}};
  if(!edit)return result;

  let next=cage,nextBrushes=brushes;
  if(['move','scale','rotate'].includes(edit.kind)){
    if(!ids.some(id=>!pins.includes(id)))reject('请选择至少一个未固定的控制点。','selection');
    if(edit.soft){
      const soft=prepareSoftCageMove(cage,ids,{...edit.soft,protectVertexIds:pins});
      result.weights=soft.weights;
      result.normalDirection=soft.primaryDirection;
      next={...cage,vertices:soft.move(edit)};
    }else next={...cage,vertices:transformCageVertices(cage.vertices,ids,edit,pins)};
  }else if(edit.kind==='brush'){
    if(brushes.length>=64)reject('工作草稿笔刷已达 64 笔。','edit.stroke','PARAM_RANGE_INVALID');
    const stroke=structuredClone(edit.stroke);
    if(pins.length)stroke.protectVertexIds=[...new Set([...pins,...(stroke.protectVertexIds??[])])];
    nextBrushes=[...brushes,stroke];
  }else{
    const change=applyCageTopology(cage,{id:edit.kind},edit.amount,edit.axis,edit.offsetMm??0,selection,pins);
    next=change.cage;
    if(change.vertexIndexMap){
      const map=change.vertexIndexMap,remap=list=>[...new Set(list.map(i=>map[i]))];
      result.vertexIndexMap=map;
      result.pinnedVertexIds=remap(pins);
      nextBrushes=brushes.map(brush=>brush.protectVertexIds?
        {...brush,protectVertexIds:remap(brush.protectVertexIds)}:brush);
    }
  }
  validateEditableCage(next);
  if(params.detailLayer)assertSubdDetail({...params,cage:next});
  const replay=applySubdBrushes(next,nextBrushes);
  if(edit.kind==='brush')result.brushReport=replay.brushReport.at(-1);
  result.patch={...(next!==cage?{cage:next}:{}),...(nextBrushes!==brushes?{brushes:nextBrushes}:{})};
  const original=brushes.length?applySubdBrushes(cage,brushes):cage;
  result.changedVertexIds=replay.vertices.flatMap((point,i)=>
    point.some((x,j)=>x!==original.vertices[i]?.[j])?[i]:[]);
  result.previewVertices=replay.vertices;
  result.validation.controlCage='passed';
  return result;
}
