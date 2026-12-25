// Persist only explicit switches. A dependent is inactive while any direct
// input is inactive. Never redirect its references to a different body.
export function suppressionPlan(features) {
  const disabled=new Map(), active=[], seen=new Set();
  for(const feature of features){
    const {id,refs=[],suppression}=feature;
    if(!id||seen.has(id)||!Array.isArray(refs)||refs.some(ref=>!seen.has(ref)))
      throw Object.assign(new Error('特征重复或依赖引用不存在。'),{code:'HISTORY_INVALID',featureId:id});
    seen.add(id);
    if(suppression!==undefined&&(!suppression||suppression.version!==1||
      suppression.enabled!==false||Object.keys(suppression).some(key=>!['version','enabled'].includes(key))))
      throw Object.assign(new Error('不支持的特征抑制记录。'),{code:'HISTORY_INVALID',featureId:id});
    const blockedBy=refs.filter(ref=>disabled.has(ref));
    if(suppression||blockedBy.length)disabled.set(id,{explicit:!!suppression,blockedBy});
    else active.push(feature);
  }
  return {disabled,active};
}

export function effectiveDocument(document){
  if(!document.features.some(f=>f.suppression!==undefined))return document;
  const {active}=suppressionPlan(document.features);
  return {...document,features:active};
}

export function describeSuppression(features){
  if(!features.some(f=>f.suppression!==undefined))return features;
  const {disabled}=suppressionPlan(features);
  return features.map(f=>disabled.has(f.id)?{...f,suppressionState:disabled.get(f.id)}:f);
}

export function setFeatureSuppression(document,featureId,suppressed){
  if(typeof suppressed!=='boolean')throw Object.assign(new Error('抑制开关必须是布尔值。'),{code:'PARAM_SCHEMA_INVALID',path:'args.suppressed'});
  const source=document.features.find(f=>f.id===featureId);
  if(!source)throw Object.assign(new Error('当前特征已失效。'),{code:'STALE_REFERENCE',featureId});
  suppressionPlan(document.features);
  if(!!source.suppression===suppressed)return document;
  const updated={...source};
  if(suppressed)updated.suppression={version:1,enabled:false};
  else delete updated.suppression;
  const features=document.features.map(f=>f===source?updated:f);
  return {...document,features};
}
