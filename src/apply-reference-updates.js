import {featureReferencesCover,surfaceBridgeReferenceSlots} from './modeling/feature-references/contract.js';

// Only accept explicit numeric selector changes from the local kernel. No
// arbitrary property traversal or replacement of unrelated user parameters.
export function applyReferenceUpdates(document,updates){
  if(!updates?.length)return document;
  const rows=new Map(updates.map(row=>[row.featureId,row]));
  const features=document.features.map(feature=>{
    const update=rows.get(feature.id);
    if(!update)return feature;
    const {topologyReferences,bindings,holePoint}=update;
    const multi=topologyReferences.version===2;
    const slots=multi?surfaceBridgeReferenceSlots(feature):null;
    if(multi?(!slots||!feature.refs.every((id,i)=>topologyReferences.sourceFeatureIds?.[i]===id)):
      topologyReferences.sourceFeatureId!==feature.refs[0])throw new Error('引用来源已变化。');
    const params=structuredClone(feature.params);
    for(const {path,oldId,id,sourceFeatureId} of bindings){
      if(!Number.isSafeInteger(id)||id<0)throw new Error('无效的几何引用。');
      if(multi){
        const slot=slots.find(item=>item.path.length===path.length&&item.path.every((key,i)=>key===path[i]));
        if(!slot||slot.sourceFeatureId!==sourceFeatureId||params[path[0]][path[1]]!==oldId)
          throw new Error('当前引用与重建请求不一致。');
        params[path[0]][path[1]]=id;
      }
      else if(path.length===1&&path[0]==='faceId'&&params.faceId===oldId)params.faceId=id;
      else if(path.length===2&&path[0]==='edgeIds'&&Number.isInteger(path[1])&&params.edgeIds?.[path[1]]===oldId)
        params.edgeIds[path[1]]=id;
      else throw new Error('当前引用与重建请求不一致。');
    }
    if(holePoint){
      if(feature.op!=='faceHole'||!params.followFace||!Array.isArray(holePoint)||
        holePoint.length!==3||!holePoint.every(Number.isFinite))throw new Error('无效的孔心更新。');
      params.point=[...holePoint];
    }
    const updated={...feature,params,topologyReferences};
    if(multi&&!featureReferencesCover(updated,topologyReferences))throw new Error('引用证据未覆盖重建后的配方。');
    return updated;
  });
  return {...document,features};
}
