import {TOOL_LABELS} from '../../tool-labels.js';

const hints={
  raisedSpan:'按顺序选择根部和避让参照。截面中心及保护区使用世界坐标，预览通过后保留参照。悬起处可能倒扣。',
  groupedCut:'先选主体，再依次选刀具。每把刀须实际减料。所有组通过后一次提交。',
  boundedFillet:'选择一个实体上的直边。按两侧真实支撑面限界，不自动扩链或降低半径。',
  patchOpening:'选择一件闭合样条平背件修补外缘，或依次选择两张独立裁剪面，沿对应边跨接封底。'
};
const number=x=>Number(x.toFixed(5));
export function detailDialog({op,state,openDialog,closeDialog,element,button,api,execute}){
  const d=openDialog(TOOL_LABELS[op],hints[op],{returnToSelect:true});
  const context=api.createRequestContext(),card=api.getTool({id:op});
  const form=element('form',{class:'property-form detail-form'}),fields=element('fieldset',{class:'wide'});
  const order=element('p',{class:'property-footnote'}),refs=[...state.selectedIds];
  const info=element('p',{class:'property-callout wide','aria-live':'polite'});
  const output=element('details',{class:'wide'}),text=element('pre',{class:'info-content'});
  output.append(element('summary',{},'展开测量和保护记录'),text);output.hidden=true;
  const list=element('details');list.append(element('summary',{},'选择来源 · 按勾选顺序编号'));
  const showOrder=()=>{order.textContent=refs.map((id,i)=>i+' '+(state.bodies.find(b=>b.id===id)?.name||id)).join(' → ')||'请勾选来源对象';};
  for(const body of state.bodies){
    const box=element('input',{type:'checkbox'}),label=element('label',{class:'checkbox-field'});
    box.checked=refs.includes(body.id);
    box.onchange=()=>{if(box.checked)refs.push(body.id);else refs.splice(refs.indexOf(body.id),1);showOrder();};
    label.append(box,document.createTextNode(body.name||body.id));list.append(label);
  }
  list.open=!refs.length;showOrder();fields.append(order,list);
  function field(title,value='',type='number',area=fields){
    const row=element('label',{class:'form-field wide'}),control=type==='rows'
      ?element('textarea',{rows:3,'aria-label':title})
      :element('input',{type,step:'any','aria-label':title});
    control.value=String(value);row.append(element('span',{},title),control);area.append(row);
    return control;
  }
  function table(input,n,optional=false){
    if(optional&&!input.value.trim())return [];
    return input.value.trim().split(/\r?\n/).map((line,i)=>{
      const a=line.trim().split(/[,，\s]+/).map(Number);
      if(!line.trim()||a.length!==n||a.some(x=>!Number.isFinite(x)))
        throw Error(input.getAttribute('aria-label')+' · 第 '+(i+1)+' 行应填 '+n+' 个数');
      return a;
    });
  }
  function val(input){
    if(!input.value.trim()||!Number.isFinite(input.valueAsNumber))throw Error('请填写'+input.getAttribute('aria-label'));
    return input.valueAsNumber;
  }
  const xyzBox=a=>({minMm:a.slice(0,3),maxMm:a.slice(3)});
  let collect;
  if(op==='boundedFillet'){
    const selected=state.selectedTopology;
    const edges=field('直边编号 · 空格分隔',selected?.type==='edge'?selected.ids.join(' '):'','text');
    const radius=field('固定半径 mm');
    const locked=field('可选保护面编号 · 空格分隔','','text');
    collect=()=>{
      if(!edges.value.trim())throw Error('请明确选边。');
      const keep=locked.value.trim();
      return {radius:val(radius),...(keep?{protectedFaceIds:keep.split(/[,，\s]+/).map(Number)}:{}),edgeIds:edges.value.trim().split(/[,，\s]+/).map(Number)};
    };
  }else if(op==='groupedCut'){
    const span=field('每片扫掠面包含的参数段数 · 4–16',10);
    const air=field('两端空行程裁剪比例 · 0–0.2',0);
    collect=()=>({sweepSpansPerPatch:val(span),trimAirFraction:val(air)});
  }else if(op==='raisedSpan'){
    const stations=field('截面 · 每行 X Y Z 宽 厚 转角°','','rows');
    const end=field('根端与尖端延长量 mm','1 1','text');
    const index=field('根部参照序号',0);
    const zone=field('根区 · 最小 XYZ 和最大 XYZ','','text');
    const overlap=field('允许交叠体积 · 最小 最大 mm³','','text');
    const probes=field('遮挡 · 每行参照序号 X Y 最小间隔 最大间隔','','rows');
    const protect=field('可选保护区 · 每行最小 XY 和最大 XY','','rows');
    collect=()=>{
      const [rootLengthMm,tipLengthMm]=table(end,2)[0],[minOverlapMm3,maxOverlapMm3]=table(overlap,2)[0];
      return {stations:table(stations,6).map(a=>({centerMm:a.slice(0,3),widthMm:a[3],thicknessMm:a[4],rollDeg:a[5]})),
        rootLengthMm,tipLengthMm,root:{sourceIndex:val(index),zone:xyzBox(table(zone,6)[0]),minOverlapMm3,maxOverlapMm3},
        coverage:table(probes,5).map(([sourceIndex,x,y,minGapMm,maxGapMm])=>({sourceIndex,xyMm:[x,y],minGapMm,maxGapMm})),
        protectedXY:table(protect,4,true).map(a=>({minMm:a.slice(0,2),maxMm:a.slice(2)}))};
    };
  }else{
    const mode=element('select',{'aria-label':'补口方式'});
    mode.append(element('option',{value:'rim'},'单体外缘补口'),element('option',{value:'bridge'},'双面跨接封底'));
    const rim=element('div'),bridge=element('div');
    fields.append(mode,rim,bridge);
    mode.onchange=()=>{rim.hidden=mode.value!=='rim';bridge.hidden=!rim.hidden;};
    if(refs.length===2)mode.value='bridge';mode.onchange();
    const faces=field('顶面与直壁面编号','','text',rim),center=field('中心 X Y','0 0','text',rim);
    const u=field('退让起点 U · 0.1–0.85',.5,'number',rim);
    const patches=field('每行 V 起点 V 终点 外补量 抬高量','','rows',rim);
    const edges=field('两张面各自的边编号','','text',bridge),reverse=field('反转第二条边','','checkbox',bridge);
    const gap=field('允许间距 · 最小 最大 mm','','text',bridge);
    const z=field('底面 Z',0),protect=field('保护点 · 每行 X Y Z','','rows');
    collect=()=>{
      const base={mode:mode.value,baseZ:val(z),preserveMm:table(protect,3,true)};
      if(mode.value==='bridge'){
        const [minGapMm,maxGapMm]=table(gap,2)[0];
        return {...base,edges:table(edges,2)[0],reverseSecond:reverse.checked,minGapMm,maxGapMm};
      }
      const [topFace,wallFace]=table(faces,2)[0];
      return {...base,topFace,wallFace,centerXY:table(center,2)[0],startU:val(u),
        patches:table(patches,4).map(([fromV,toV,outwardMm,liftMm])=>({fromV,toV,outwardMm,liftMm}))};
    };
  }
  let pending=false,identity=null;
  const command=(action,args)=>execute({context,idempotencyKey:crypto.randomUUID(),action,args});
  const cancel=button('取消',()=>finish(false,true),'secondary'),adjust=button('调整',()=>finish(false,false),'secondary');
  const apply=button('应用',()=>finish(true,true),'primary'),preview=element('button',{type:'submit',class:'primary'},'预览');
  const foot=element('div',{class:'dialog-footer wide'});foot.append(cancel,adjust,preview,apply);form.append(fields,info,output,foot);d.append(form);
  function update(){
    fields.disabled=pending||!!identity;
    adjust.hidden=apply.hidden=!identity;preview.hidden=!!identity;
    adjust.disabled=apply.disabled=preview.disabled=cancel.disabled=pending;
  }
  async function finish(commit,close){
    if(pending)return;
    pending=true;update();
    try{
      if(identity){
        const r=await command(commit?'preview.commit':'preview.cancel',identity);
        if(r.error)throw r.error;
        if(!r||commit&&r.status!=='committed')throw Error('未确认提交，请核对当前修订。');
        identity=null;
      }
      if(close){d._onClose=null;closeDialog(false);}
      else{info.textContent='';output.hidden=true;}
    }catch(e){info.textContent=e.message;}finally{pending=false;update();}
  }
  d._onClose=()=>{if(identity&&!pending)void command('preview.cancel',identity);};
  form.onsubmit=async e=>{
    e.preventDefault();if(pending||identity)return;
    pending=true;update();info.textContent='正在计算并验证候选…';
    try{
      const params=collect();
      const r=await command('preview.start',{op,opVersion:card.version,schemaHash:card.schemaHash,params,refs:[...refs]});
      if(r.error)throw r.error;
      if(!r.previewId)throw Error('预览未确认，请核对当前状态。');
      identity={previewId:r.previewId,expectedGeneration:r.generation};
      if(!d.isConnected){await command('preview.cancel',identity);return;}
      const q=r.preview?.scope;
      if(!q||q.operation!==op){await command('preview.cancel',identity);identity=null;throw Error('缺少本次验证报告。');}
      info.textContent=op==='groupedCut'?q.groups.length+' 组 · 减料 '+number(q.removedVolumeMm3)+' mm³ · 布尔 '+Math.round(q.booleanMs)+' ms':
        op==='raisedSpan'?q.coverage.length+' 处遮挡已复核。存在倒扣风险，请检查分型。':
        op==='boundedFillet'?'R'+q.radiusMm+' · 扩链 '+q.expandedEdgeIds.length+' 条 · 影响 '+q.affectedFaces.length+' 面 · 保护 '+q.protectedFaces.length+' 面':
        '单体闭合 · 保护点最大漂移 '+number(q.maxWitnessDriftMm)+' mm';
      text.textContent=JSON.stringify(q,null,2);output.hidden=false;
    }catch(e){info.textContent=e.message;}
    finally{pending=false;update();}
  };
  update();
}
