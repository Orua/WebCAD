import {featureReferencesCover,multiSourceReferenceSlots,supportedReferencePaths} from './modeling/feature-references/contract.js';
import {isSingleFaceLogo} from './modeling/feature-references/follow-face.js';

function supportedPoint(point,support){
  return Array.isArray(point)&&point.length===3&&Array.isArray(support?.point)&&support.point.length===3&&
    Array.from(point).every((v,i)=>Number.isFinite(v)&&v===support.point[i]);
}

// Only accept explicit numeric selector changes from the local kernel. No
// arbitrary property traversal or replacement of unrelated user parameters.
export function applyReferenceUpdates(document,updates){
  if(!updates?.length)return document;
  const rows=new Map(updates.map(row=>[row.featureId,row]));
  const features=document.features.map(feature=>{
    const update=rows.get(feature.id);
    if(!update)return feature;
    const {topologyReferences,bindings,holePoint,logoPoint}=update;
    const multi=topologyReferences.version===2;
    const slots=multi?multiSourceReferenceSlots(feature):null;
    const paths=multi?slots?.map(slot=>slot.path):supportedReferencePaths(feature);
    if(!paths||(multi?!feature.refs.every((id,i)=>topologyReferences.sourceFeatureIds?.[i]===id):
      topologyReferences.sourceFeatureId!==feature.refs[0]))throw new Error('引用来源已变化。');
    const params=structuredClone(feature.params);
    for(const {path,oldId,id,sourceFeatureId} of bindings){
      if(!Number.isSafeInteger(id)||id<0)throw new Error('无效的几何引用。');
      const index=paths.findIndex(keys=>Array.isArray(path)&&keys.length===path.length&&keys.every((key,i)=>key===path[i]));
      if(index<0||(multi&&slots[index].sourceFeatureId!==sourceFeatureId))throw new Error('当前引用与重建请求不一致。');
      const acceptedPath=paths[index],key=acceptedPath.at(-1);
      const parent=acceptedPath.slice(0,-1).reduce((value,part)=>value[part],params);
      if(parent[key]!==oldId)throw new Error('当前引用与重建请求不一致。');
      parent[key]=id;
    }
    if(holePoint!==undefined){
      if(feature.op!=='faceHole'||params.followFace!==true||
        !supportedPoint(holePoint,topologyReferences.holePointSupport))throw new Error('无效的孔心更新。');
      params.point=[...holePoint];
    }
    if(logoPoint!==undefined){
      if(!isSingleFaceLogo(feature)||!supportedPoint(logoPoint,topologyReferences.logoPointSupport))
        throw new Error('无效的 LOGO 定位点更新。');
      params.point=[...logoPoint];
    }
    const updated={...feature,params,topologyReferences};
    if(!featureReferencesCover(updated,topologyReferences))throw new Error('引用证据未覆盖重建后的配方。');
    return updated;
  });
  return {...document,features};
}
