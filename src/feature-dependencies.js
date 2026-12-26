// Feature order is already topological. Traverse IDs, not display positions.
export function featureImpact(features,id){
  const row=features.find(feature=>feature.id===id);
  if(!row)return null;
  const downstream=new Set([id]),direct=[];
  for(const feature of features){
    if(feature.refs?.includes(id))direct.push(feature.id);
    if(feature.refs?.some(ref=>downstream.has(ref)))downstream.add(feature.id);
  }
  downstream.delete(id);
  return {featureId:id,operation:row.op,inputs:[...(row.refs||[])],direct,dependents:[...downstream]};
}

export function failureContext(features,id,stage,error){
  const impact=featureImpact(features,id);
  if(!impact)return;
  const {operation,inputs,dependents}=impact;
  const stale=error?.code==='STALE_REFERENCE'||error?.recoveryAction==='RESELECT_TOPOLOGY';
  return {stage:stage||'feature',operation,featureId:id,sourceIds:inputs.slice(0,8),sourceCount:inputs.length,
    affectedFeatureIds:dependents.slice(0,8),affectedCount:dependents.length,
    failureReason:error?.details?.reason??error?.code??'GEOMETRY_INVALID',
    recoverySuggestion:stale?'在当前来源实体上重新选择目标面或边，核对方向和邻接关系。':
      '先检查失败步骤的参数及输入几何。新增步骤未提交时，修正后重新添加。仅当该步骤已在当前历史中时，才可抑制它，修正上游后再恢复。'};
}
