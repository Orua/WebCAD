const mm=x=>Number(x.toFixed(4));
const describe=b=>b.max.map((x,i)=>mm(x-b.min[i])).join(' × ');
function check(api,ctx){
  const s=api.getState().context;
  if(ctx.documentInstanceId!==s.documentInstanceId||ctx.expectedRevision!==s.revision)
    throw Object.assign(Error('工程已变化，请重新预检。'),{code:'REVISION_CONFLICT'});
}
async function measureAll(api,ids,ctx){
  const results=[];
  for(const bodyId of ids){
    check(api,ctx);
    const r=await api.measure({bodyId,context:ctx});
    if(r.status!=='read'||!r.bounds)throw Object.assign(Error(r.error?.message||'范围未确认'),r.error);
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
export function layoutCheck({state,openDialog,element,button,emit,trackInspection,api}){
  const ctx=api.createRequestContext();
  const d=openDialog('干拼预检','选择 1–8 个单实体。默认检查选中对象，未选择时列出当前实体。正面从 +Z 看向 XY。');
  const list=element('div',{class:'layout-pairs'}),rows=[],choices=[];
  const output=element('p',{'aria-live':'polite',class:'property-footnote'});
  const objects=state.bodies.filter(b=>b.solidCount===1 && !['mesh','rawMesh'].includes(b.geometryType));
  const selected=state.selectedIds.length?state.selectedIds:objects.slice(0,8).map(b=>b.id);
  for(const b of objects){
    const label=element('label',{class:'checkbox-field'}),box=element('input',{type:'checkbox'});
    box.checked=selected.includes(b.id);
    label.append(box,document.createTextNode(b.name||b.id));d.append(label);
    box.onchange=refresh;choices.push({b,box});
  }
  const run=button('检查当前组合',inspect,'primary');
  const footer=element('div',{class:'dialog-footer'});footer.append(run);
  const chosen=()=>choices.filter(c=>c.box.checked).map(c=>c.b);
  const number=input=>Number.isFinite(input.valueAsNumber)?input.valueAsNumber:null;
  let status='editing',error=null,summary=null;
  d.append(list,output,footer);
  const changed=trackInspection(d,'layoutCheck',()=>({
    status,bodyIds:chosen().map(b=>b.id),pairs:rows.map(row=>row.read()),
    result:summary,error,message:output.textContent
  }));
  refresh();

  function resetResults(){
    status='editing';error=null;summary=null;output.textContent='';
    for(const row of rows)row.reset();
  }
  function refresh(){
    list.replaceChildren();rows.length=0;resetResults();
    const current=chosen();
    run.disabled=!current.length||current.length>8;
    if(run.disabled){output.textContent='请选择 1–8 个精确单实体。';changed();return;}
    for(let i=0;i<current.length;i++)for(const b of current.slice(i+1)){
      const a=current[i],row=element('section'),select=element('select',{'aria-label':'预期关系'});
      for(const [k,v] of [['clearance','留缝'],['contact','接触'],['allowOverlap','允许搭接'],['inFront','前件遮挡后件'],['behind','后件遮挡前件'],['skip','略过']])
        select.append(element('option',{value:k},v));
      const numeric=(label,value)=>element('input',{type:'number','aria-label':label,placeholder:label,value,step:'any'});
      const gap=numeric('最小间隙 mm','0'),x=numeric('测点 X',''),y=numeric('测点 Y','');
      gap.min=0;
      let report=null,rowError=null;
      const info=element('output'),locate=button('定位',()=>{if(report)void emit('inspectFitLocate',{report});},'secondary');
      const inputs=element('div');inputs.append(select,gap,x,y);
      row.append(element('strong',{},(a.name||a.id)+' ↔ '+(b.name||b.id)),inputs,info,locate);
      const args=()=>{
        const flip=select.value==='behind';
        return {bodyAId:flip?b.id:a.id,bodyBId:flip?a.id:b.id,expectation:flip?'inFront':select.value,
          ...(!gap.hidden?{minGapMm:number(gap)}:{}),...(!x.hidden?{probeXY:[number(x),number(y)]}:{})};
      };
      const reset=()=>{
        gap.hidden=!['clearance','inFront','behind'].includes(select.value);
        x.hidden=y.hidden=!['inFront','behind'].includes(select.value);
        info.textContent='';locate.hidden=true;report=null;rowError=null;
      };
      inputs.oninput=resetResults;inputs.onchange=resetResults;reset();list.append(row);
      rows.push({
        reset,
        read:()=>({bodyIds:[a.id,b.id],expectation:select.value,params:args(),result:report,error:rowError,message:info.textContent}),
        async inspect(){
          if(select.value==='skip')return null;
          check(api,ctx);
          const response=await api.inspectFit({context:ctx,...args()});
          check(api,ctx);
          if(response.status!=='read'){
            rowError=response.error;info.textContent=rowError?.message||'未能测量';
            throw Object.assign(Error(info.textContent),rowError);
          }
          report=response;locate.hidden=false;
          info.textContent=[report.passes===null?'测点未贯穿两件':report.passes?'符合预期':'不符合',
            '间距 '+mm(report.distanceMm)+' mm','重叠 '+mm(report.commonVolumeMm3)+' mm³',
            report.baseOverlapMm2!=null?'底面交叠 '+mm(report.baseOverlapMm2)+' mm²':'',
            report.probe?.gapMm!=null?'测点前后间距 '+mm(report.probe.gapMm)+' mm':'',
            '位置 '+report.locationMm.map(mm).join(', ')].filter(Boolean).join(' · ');
          changed();return report;
        }
      });
    }
    changed();
  }
  async function inspect(){
    resetResults();
    const controls=d.querySelectorAll('select,input');controls.forEach(c=>c.disabled=true);run.disabled=true;
    status='running';output.textContent='核对实面尺寸与各对关系…';changed();
    try{
      const ids=chosen().map(b=>b.id);
      const {total,results:bounds}=await measureAll(api,ids,ctx);
      const reports=[];
      for(const row of rows){
        if(!d.isConnected)return;
        const report=await row.inspect();if(report)reports.push(report);
      }
      const gaps=reports.filter(x=>x.distanceMm>0);
      const reviewCount=reports.filter(x=>x.passes!==true).length;
      summary={bounds:total,dimensionsMm:total.max.map((x,i)=>x-total.min[i]),bodyBounds:ids.map((bodyId,i)=>({bodyId,bounds:bounds[i]})),
        pairCount:reports.length,reviewCount,minPositiveGapMm:gaps.length?Math.min(...gaps.map(x=>x.distanceMm)):null};
      status='ready';
      output.textContent='r'+ctx.expectedRevision+' · 整体 '+describe(total)+' mm · '+summary.pairCount+' 对，需复核 '+reviewCount+' 对'+(gaps.length?'，最小正间距 '+mm(summary.minPositiveGapMm)+' mm':'');
    }catch(cause){
      error={code:cause.code||'MEASUREMENT_FAILED',message:cause.message};
      status='failed';output.textContent='未完成 · '+error.message;
    }finally{controls.forEach(c=>c.disabled=false);run.disabled=false;changed();}
  }
}
