import {humanError} from '../../error-recovery.js';
export function showContourUpgrade({feature,openDialog,element,button,prepareUpgrade,applyUpgrade,close}){
 const dialog=openDialog('轮廓保护升级');
 if(feature.op==='relief'&&prepareUpgrade&&applyUpgrade){
  const strategy=element('select',{'aria-label':'升级后的遮罩策略'}),diff=element('pre',{class:'property-footnote'});let candidate=null;
  strategy.append(element('option',{value:''},'明确选择遮罩策略'),element('option',{value:'faceWithHolesExtrude'},'带孔面挤出'),element('option',{value:'cutHoleSolids'},'孔实体切除'));strategy.value=feature.params.maskStrategy??'';
  const upgrade=button('应用轮廓保护升级',async()=>{if(!candidate?.canCommit)return;upgrade.disabled=true;try{await applyUpgrade(candidate);close();}catch(error){diff.textContent=humanError(error);}},'secondary');upgrade.disabled=true;
  const preview=button('预览轮廓保护升级',async()=>{candidate=null;upgrade.disabled=true;try{candidate=await prepareUpgrade(feature.id,strategy.value||undefined);if(candidate.status!=='prepared')throw new Error(candidate.error?.message??'升级预览失败');diff.textContent=JSON.stringify({changes:candidate.receipt.changes,before:candidate.receipt.before,after:candidate.receipt.after,toleranceMm:candidate.receipt.toleranceMm,sourceSplineDeviation:'unknown',designPreserved:candidate.receipt.designPreserved,geometryComputed:false,commitState:'notCommitted',blockers:candidate.blockers},null,2);upgrade.disabled=!candidate.canCommit||!candidate.receipt.requiresExplicitApply;}catch(error){diff.textContent=humanError(error);}},'secondary');
  strategy.addEventListener('change',()=>{candidate=null;upgrade.disabled=true;diff.textContent='策略已改变，请重新预览。';});
  dialog.append(element('p',{class:'property-footnote'},'轮廓保护升级只改拟合保护和明确的遮罩策略；尺寸、公差、孔与层高保持。应用后按所选策略重新计算。这项升级不保证旧布尔失败已解决。'),strategy,preview,diff,upgrade);
 }
 dialog.append(button('关闭',close,'secondary'));
}
