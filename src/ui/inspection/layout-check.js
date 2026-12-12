const mm=x=>Number(x.toFixed(4));
const describe=b=>b.max.map((x,i)=>mm(x-b.min[i])).join(' × ');
function check(api,ctx){
  const s=api.getState().context;
  if(ctx.documentInstanceId!==s.documentInstanceId||ctx.expectedRevision!==s.revision)
    throw Error('工程已变化，请重新预检。');
}
async function measureAll(api,ids,ctx){
  const results=[];
  for(const bodyId of ids){
    check(api,ctx);
    const r=await api.measure({bodyId,context:ctx});
    if(r.status!=='read'||!r.bounds)throw Error(r.error?.message||'范围未确认');
    results.push(r.bounds);
  }
  check(api,ctx);
  return {results,total:{
    min:[0,1,2].map(i=>Math.min(...results.map(b=>b.min[i]))),
    max:[0,1,2].map(i=>Math.max(...results.map(b=>b.max[i])))
  }};
}
export async function showExactRange(api,ids,target,button){
  const ctx=api.getState().requestContext;
  target.request=ctx;button.disabled=true;target.textContent='正在核对实体范围…';
  try{
    if(!ids.length)throw Error('请选择对象');
    const {total}=await measureAll(api,ids,ctx);
    if(target.request===ctx)target.textContent=ids.length+' 件 · 合计 '+describe(total)+' mm · r'+ctx.expectedRevision;
  }catch(e){if(target.request===ctx)target.textContent=e.message;}
  finally{button.disabled=false;}
}
export function layoutCheck({state,openDialog,element,button,emit,api}){
  const ctx=api.getState().requestContext;
  const d=openDialog('干拼预检','选择 1–8 个单实体。默认检查选中对象，未选择时列出当前实体。正面从 +Z 看向 XY。');
  const list=element('div',{class:'layout-pairs'}),rows=[],choices=[];
  const output=element('p',{'aria-live':'polite',class:'property-footnote'});
  const objects=state.bodies.filter(b=>b.solidCount===1 && !['mesh','rawMesh'].includes(b.geometryType));
  const selected=state.selectedIds.length?state.selectedIds:objects.slice(0,8).map(b=>b.id);
  for(const b of objects){
    const label=element('label',{class:'checkbox-field'}),box=element('input',{type:'checkbox'});
    box.checked=selected.includes(b.id);label.append(box,document.createTextNode(b.name||b.id));d.append(label);
    box.onchange=refresh;choices.push({b,box});
  }
  const run=button('检查当前组合',inspect,'primary');
  const footer=element('div',{class:'dialog-footer'});footer.append(run);
  d.append(list,output,footer);refresh();
  function refresh(){
    list.replaceChildren();rows.length=0;output.textContent='';
    const current=choices.filter(c=>c.box.checked).map(c=>c.b);
    run.disabled=!current.length||current.length>8;
    if(run.disabled){output.textContent='请选择 1–8 个精确单实体。';return;}
    for(let i=0;i<current.length;i++)for(const b of current.slice(i+1)){
      const a=current[i],row=element('section'),select=element('select',{'aria-label':'预期关系'});
      for(const [k,v] of [['clearance','留缝'],['contact','接触'],['allowOverlap','允许搭接'],['inFront','前件遮挡后件'],['behind','后件遮挡前件'],['skip','略过']])
        select.append(element('option',{value:k},v));
      const numeric=(label,value)=>element('input',{type:'number','aria-label':label,placeholder:label,value,step:'any'});
      const gap=numeric('最小间隙 mm','0'),x=numeric('测点 X',''),y=numeric('测点 Y','');
      gap.min=0;
      const info=element('output'),locate=button('定位',()=>{if(report)void emit('inspectFitLocate',{report});},'secondary');
      const inputs=element('div');inputs.append(select,gap,x,y);
      row.append(element('strong',{},(a.name||a.id)+' ↔ '+(b.name||b.id)),inputs,info,locate);
      let report;
      function reset(){
        gap.hidden=!['clearance','inFront','behind'].includes(select.value);
        x.hidden=y.hidden=!['inFront','behind'].includes(select.value);
        info.textContent='';locate.hidden=true;report=null;output.textContent='';
      }
      inputs.oninput=reset;reset();list.append(row);
      rows.push(async()=>{
        if(select.value==='skip')return;
        const flip=select.value==='behind',expectation=flip?'inFront':select.value;
        const args={bodyAId:flip?b.id:a.id,bodyBId:flip?a.id:b.id,expectation};
        if(!gap.hidden)args.minGapMm=gap.valueAsNumber;
        if(!x.hidden)args.probeXY=[x.valueAsNumber,y.valueAsNumber];
        check(api,ctx);
        const result=await api.inspectFit({context:ctx,...args});
        check(api,ctx);
        if(result.status!=='read')throw Error(result.error?.message||'未能测量');
        report=result;locate.hidden=false;
        info.textContent=[result.passes===null?'测点未贯穿两件':result.passes?'符合预期':'不符合',
          '间距 '+mm(result.distanceMm)+' mm','重叠 '+mm(result.commonVolumeMm3)+' mm³',
          result.baseOverlapMm2!=null?'底面交叠 '+mm(result.baseOverlapMm2)+' mm²':'',
          result.probe?.gapMm!=null?'测点前后间距 '+mm(result.probe.gapMm)+' mm':'',
          '位置 '+result.locationMm.map(mm).join(', ')].filter(Boolean).join(' · ');
        return result;
      });
    }
  }
  async function inspect(){
    d.querySelectorAll('output').forEach(el=>{el.textContent='';el.nextElementSibling.hidden=true;});
    const controls=d.querySelectorAll('select,input');controls.forEach(c=>c.disabled=true);run.disabled=true;
    output.textContent='核对实面尺寸与各对关系…';
    try{
      const ids=choices.filter(c=>c.box.checked).map(c=>c.b.id);
      const {total}=await measureAll(api,ids,ctx);
      const results=[];
      for(const read of rows){
        if(!d.isConnected)return;
        const row=await read();if(row)results.push(row);
      }
      const gaps=results.filter(x=>x.distanceMm>0);
      output.textContent='r'+ctx.expectedRevision+' · 整体 '+describe(total)+' mm · '+results.length+' 对，需复核 '+results.filter(x=>x.passes!==true).length+' 对'+(gaps.length?'，最小正间距 '+mm(Math.min(...gaps.map(x=>x.distanceMm)))+' mm':'');
    }catch(error){output.textContent='未完成 · '+error.message;}
    finally{controls.forEach(c=>c.disabled=false);run.disabled=false;}
  }
}
