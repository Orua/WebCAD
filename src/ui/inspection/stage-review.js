import {reviewStages} from '../../stage-review.js';

export function stageReviewDialog({element,button,openDialog,api}){
  const d=openDialog('工序回放','选择单案例的阶段 ZIP。逐步查看原始画面和测量，单独评判造型。');
  const pick=element('input',{type:'file',accept:'.zip','aria-label':'阶段证据 ZIP'});
  const info=element('p',{'aria-live':'polite'}),nav=element('div',{class:'stage-nav'});
  const view=element('div',{class:'stage-view'}),note=element('textarea',{rows:3,maxlength:1600,placeholder:'记录间隙、遮挡、设计槽、薄壁、保护位及未解决的问题'});
  const footer=element('div',{class:'dialog-footer'});
  const urls=[],images=new Map(),labels=['独立体','干拼','锐接','试接','素面','细节'];
  let report,resourceId;
  const clearViews=()=>{view.replaceChildren();for(const u of urls.splice(0))URL.revokeObjectURL(u);};
  function reset(){
    clearViews();images.clear();nav.replaceChildren();report=null;
    if(resourceId)void Promise.resolve(api.files.release({resourceId})).catch(()=>{});
    resourceId=null;note.value='';footer.hidden=true;note.hidden=true;
  }
  d._onClose=reset;
  function show(i){
    clearViews();
    const row=report.timeline[i];
    [...nav.children].forEach((b,j)=>b.setAttribute('aria-pressed',String(i===j)));
    view.append(element('strong',{},labels[i]+' · '+row.solids+' 体'+(row.revision?' · r'+row.revision:'')));
    if(row.note)view.append(element('p',{},row.note));
    for(const item of row.views){
      const url=URL.createObjectURL(new Blob([images.get(item.sha256)],{type:'image/png'}));urls.push(url);
      const img=element('img',{alt:item.label,src:url});view.append(img);
    }
    for(const [title,values] of [['实测截面',row.sections],['保护位',row.protections]]){
      const details=element('details');details.append(element('summary',{},title+' · '+values.length));
      for(const value of values)details.append(element('p',{},value));
      view.append(details);
    }
  }
  async function decide(decision){
    if(!note.value.trim()){info.textContent='请先填写审稿依据。';return;}
    const id=resourceId;
    const result=await api.inspectStages({context:api.createRequestContext(),resourceId:id,decision,note:note.value,expectedChainHash:report.chainHash});
    if(id!==resourceId)return;
    if(result.status!=='read'){info.textContent=result.error?.message||'未能复核';return;}
    info.textContent=({reviewed:'已审阅',rejected:'造型未达标',incomplete:'工序不完整','legacy-review':'旧版记录缺少工程冷开绑定，保留待核'})[result.disposition]||'待核';
    const {context,...portable}=result;
    const url=URL.createObjectURL(new Blob([JSON.stringify(portable,null,2)],{type:'application/json'}));urls.push(url);
    const link=element('a',{href:url,download:'review-'+result.chainHash.slice(0,10)+'.json'},'保存本次审稿');
    info.append(' · ',link);
  }
  footer.append(button('造型未达标',()=>decide('reject'),'secondary'),button('确认审阅',()=>decide('accept'),'primary'));
  d.append(pick,info,nav,view,note,footer);reset();
  pick.onchange=async()=>{
    reset();const file=pick.files?.[0];if(!file)return;
    pick.disabled=true;info.textContent='校验阶段回执和文件…';
    try{
      if(file.size>96*1024*1024)throw Error('请选择 96 MiB 以内的 ZIP。');
      const data=new Uint8Array(await file.arrayBuffer());
      const registered=await api.files.register({name:'stages.zip',data});
      resourceId=registered.resourceId;
      if(!d.isConnected){reset();return;}
      const result=reviewStages(data,{},images);report=result;
      for(const [i] of result.timeline.entries())nav.append(button(labels[i],()=>show(i),'secondary'));
      footer.hidden=false;note.hidden=false;
      info.textContent=result.timeline.length+' / 6 阶段 · '+(result.format==='legacy-step'?'旧版 STEP 记录，仅供对照':'已核对文件，等待造型审阅');
      show(0);
    }catch(e){reset();info.textContent='未通过 · '+e.message;}
    finally{pick.disabled=false;}
  };
}
