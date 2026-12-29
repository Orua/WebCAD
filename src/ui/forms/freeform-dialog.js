import {specs} from '../../modeling/freeform/construction-specs.js';
import {constructionFields,constructionSummary} from './construction-fields.js';
import {freeformNames} from '../../modeling/freeform/freeform-contracts.js';

const descriptions={
  mixedCurve:'选两个视图中的各一条边，默认俯视、正视。先预览全部交线，再按中点选序号。',
  isoCurve:'提取实面上的等参线，遇到孔和裁剪边界会分段。',
  wrapCurveOnFace:'将平面图案映射到一张面上。曲面参数会改变长度，预览核对变形比例。',
  spatialSpline:'按顺序输入 XYZ 或点选顶点，生成可供其他工具引用的样条。',
  networkSurface:'选两组相交的边，每组 2–6 条，自动模式按交点排序。',
  projectCurveOnFace:'选目标面和来源边，按指定方向投影，或沿交线分面。',
  surfaceBridge:'可选两条开放边、两侧边链，或平背件上的一条共边及两侧邻面。',
  replaceSurfacePatch:'选原实体上的待换面，再选独立的新曲面。确认原剪裁边界后缝回实体。',
};

function numbers(text){
  const parts=text.trim().split(/\s*[,，]\s*|\s+/);
  if(parts.some(p=>!p||!Number.isFinite(Number(p))))throw new Error('请用逗号分隔有效数字。');
  return parts.map(Number);
}

function xyz(text) {
  const parts=text.trim().split(/\s*[,，]\s*|\s+/), values=parts.map(Number);
  if(parts.length!==3||parts.some(part=>!part)||values.some(value=>!Number.isFinite(value))) {
    throw new Error('请填写三个有效 XYZ 数值。');
  }
  return values;
}

export function freeformPreviewSummary(report) {
  if(report.kind==='fittedSurface'){
    const stats=[report.interpolation==='fairCubic'?'锁点修顺':report.interpolation==='uniformCubic'?'等距插值':'指定参数插值'];
    if(Number.isFinite(report.maxCorrespondenceErrorMm))stats.push('最大对应误差 '+report.maxCorrespondenceErrorMm.toPrecision(4)+' mm');
    if(Number.isFinite(report.sampleCount))stats.push('采样 '+report.sampleCount+' 点');
    if(Number.isFinite(report.energyAfter))stats.push('修顺后二阶差分能量 '+report.energyAfter.toPrecision(5));
    return stats.join(' · ');
  }
  if(specs[report.kind])return constructionSummary(report);
  if(report.kind==='mixedCurve'){
    const positions=report.branches.map(b=>b.branch+' 号中点 ('+b.midMm.map(v=>v.toFixed(2)).join(', ')+')').join('；');
    return '生成 '+report.edgeCount+' 条交线，最大投影偏差 '+Math.max(...report.projectionDeviationMm).toFixed(6)+' mm。'+positions;
  }
  if(report.kind==='isoCurve')return '各位置分段数 '+report.segments.join('、')+'，总长 '+report.lengthMm.toFixed(3)+' mm。';
  if(report.kind==='wrapCurveOnFace'){
    const ratios=report.lengths.map(r=>r.ratio);
    return '包覆 '+report.edgeCount+' 条边，长度变化至原来的 '+Math.min(...ratios).toFixed(3)+'–'+Math.max(...ratios).toFixed(3)+' 倍。';
  }
  if(report.kind==='chain-bridge'){
    const q=report.seamQuality;
    const result=[report.closed?'闭环':'开放边链',report.segmentCount+' 段',report.pairing==='reverse'?'反向':'同向',
      '缝合采样 '+q.validSamples+'/'+q.requestedSamples,'最大间隙 '+q.maxGapMm.toPrecision(4)+' mm'];
    if(q.maxAngleDeg!==null)result.push('法向差 '+q.maxAngleDeg.toPrecision(4)+'°');
    if(q.maxCurvatureDeltaPerMm!==null)result.push('曲率差 '+q.maxCurvatureDeltaPerMm.toPrecision(4)+' mm⁻¹');
    return result.join(' · ')+'。';
  }
  if(report.kind==='surface-match'){
    const {maxGapMm,maxAngleDeg,maxCurvatureDeltaPerMm}=report.after;
    return '匹配 '+report.continuity+' · 采样最大间隙 '+maxGapMm.toPrecision(4)+' mm，法向夹角 '+maxAngleDeg.toPrecision(4)+'°，横向法曲率差 '+maxCurvatureDeltaPerMm.toPrecision(4)+' mm⁻¹。';
  }
  if(report.kind==='section-blend')return '单向圆收 · '+report.stations+' 个横截面，最低有符号曲率 '+report.minBendPerMm.toPrecision(4)+' mm⁻¹，最大接界法向差 '+report.seamQuality.maxAngleDeg.toPrecision(4)+'°。';
  if(report.kind==='shared-edge-bridge')return `已闭合实体，接界法向差最大 ${report.maxAngleDeg.toFixed(3)}°，间隙最大 ${report.maxGapMm.toFixed(5)} mm。`;
  if('uDeviationMm' in report)return `曲面已生成，纵边偏差 ${report.uDeviationMm.toFixed(4)} mm，横边偏差 ${report.vDeviationMm.toFixed(4)} mm。`;
  if(report.seamQuality?.method==='final-trim-pcurves'){
    const q=report.seamQuality;
    const sides=q.edges.map((edge,i)=>`第${i+1}侧 ${edge.continuity} · 位置和法向 ${edge.normalSamples}/${edge.requestedSamples}${edge.continuity==='G2'?`，曲率 ${edge.validSamples}/${edge.requestedSamples}`:''}${edge.reached?'':'，需复核'}`);
    const measured=[Number.isFinite(q.maxGapMm)?`最大间隙 ${q.maxGapMm.toPrecision(4)} mm`:null,
      Number.isFinite(q.maxAngleDeg)?`实测最大夹角 ${q.maxAngleDeg.toFixed(3)}°`:null,
      q.edges.some(edge=>edge.continuity==='G2')&&Number.isFinite(q.maxCurvatureDeltaPerMm)?`最大曲率差 ${q.maxCurvatureDeltaPerMm.toPrecision(4)} mm⁻¹`:null].filter(Boolean);
    return [q.reached?'成品裁边采样达到指定等级':'成品裁边需复核',...sides,...measured].join('；')+'。';
  }
  if('maxNormalAngleDeg' in report)return `过渡面已生成，接缝法向夹角最大 ${report.maxNormalAngleDeg.toFixed(3)}°。`;
  if('removedFaceCount' in report)return `已缝回实体，保留 ${report.retainedFaceCount} 张原有面，边界偏差 ${report.boundaryDeviationMm.toFixed(4)} mm。`;
  if(report.output==='faces')return `已分成 ${report.faceCount} 张精确面。`;
  if(report.output==='curves')return `已投影 ${report.edgeCount} 条精确边。`;
  return `已生成空间样条，采样点偏差 ${report.deviationMm.toFixed(4)} mm。`;
}

function formControls(form,element){
  const input=(name,type,value,attributes={})=>element('input',{name,type,value,...attributes});
  const select=(name, options)=>{
    const control=element('select',{name});
    for(const [value,caption] of options)control.append(element('option',{value},caption));
    return control;
  };
  function field(title,control,wide=false){
    const row=element('label',{class:'form-field'+(wide?' wide':'')});
    row.append(element('span',{},title),control);form.append(row);return control;
  }
  const rows=text=>text.split(/\n|;|；/).filter(row=>row.trim());
  return {field,element,input,select,rows,numbers,xyz};
}

export function mountConstructionEdit(form,feature,element){
  const spec=specs[feature.op];
  const sources=[];
  for(const [key,f] of Object.entries(spec.fields)){
    if(!['edge','face'].includes(f.kind))continue;
    for(const ref of [feature.params[key]].flat()){
      sources.push(feature.refs[ref.refIndex]+' '+(f.kind==='edge'?'边':'面')+' '+ref[f.kind+'Id']);
    }
  }
  form.append(element('p',{class:'property-footnote wide'},'保留原始选择 · '+sources.join('、')));
  if(feature.op==='variableBridge')form.append(element('p',{class:'property-footnote wide'},'中段 t 沿第一边从起点向终点严格递增，0 < t < 1。在过渡方向 v=0.5 处固定 XYZ。'));
  return constructionFields(spec,formControls(form,element),feature.params);
}

export function showFreeformDialog(action,{getState,openDialog,element,button,emit,bindParameterForm,setVertexPicking,mountHandles,editing,onEdit,closeDialog,showError}) {
  const d=openDialog(freeformNames[action],specs[action]?.notes??descriptions[action],{returnToSelect:true});
  d.dataset.commandId=action;
  const form=element('form',{class:'parameter-form','data-skip-calculator':'true'});
  const target=element('p',{class:'task-target wide','aria-live':'polite'});
  form.append(target);
  const atStart=getState();
  let revision=atStart.revision, documentId=atStart.document?.documentId, active=null;
  const groups=new Map(), history=[];
  const current=()=>getState().revision===revision&&getState().document?.documentId===documentId;
  const refs=[];
  const {input,select,field,rows}=formControls(form,element);
  function controls(...buttons){
    const row=element('div',{class:action==='surfaceBridge'?'cage-actions wide':'dialog-footer wide'});
    row.append(...buttons);form.append(row);
  }
  function stop(){active=null;setVertexPicking(false);}
  function activate(group) {
    active=group;setVertexPicking(group.type==='vertex');
    if(group.type!=='vertex')void emit('selectMode',{mode:group.type});
    refresh();
  }
  function picks(key,label,type,min,max,singleBody=false){
    const group={label,type,min,max,singleBody,items:[]};
    groups.set(key,group);
    return button(label,()=>activate(group),'secondary');
  }
  let typed,closed,method,read;
  function pack(item) {
    const {id,...locator}=item;
    if(!refs.includes(id))refs.push(id);
    return {refIndex:refs.indexOf(id),...locator};
  }
  const packed=key=>groups.get(key).items.map(pack);
  const tolerance=()=>field('位置公差（mm）',input('toleranceMm','number','.01',{min:.001,max:.05,step:'any',required:''}));
  if(specs[action])read=constructionFields(specs[action],{picks,controls,field,element,input,select,packed,numbers,xyz,rows});
  let handles=null,place=false;
  if(action==='spatialSpline'){
    typed=field('XYZ（mm），每行一点',element('textarea',{name:'points',rows:4,placeholder:'0, 0, 0'}),true);
    const lock=field('点画与拖动方向',select('dragMode',[['screen','屏幕平面'],['XY','XY 平面'],['XZ','XZ 平面'],['YZ','YZ 平面'],['X','沿 X 轴'],['Y','沿 Y 轴'],['Z','沿 Z 轴']]));
    const draw=button('在视口点画',()=>{
      stop();place=!place;draw.textContent=place?'结束点画':'在视口点画';draw.setAttribute('aria-pressed',String(place));handles.draw();
    },'secondary');
    const setCoordinates=points=>{
      typed.value=points.map(p=>p.join(', ')).join('\n');
      typed.dispatchEvent(new Event('input',{bubbles:true}));
    };
    const points=()=>rows(typed.value).map(xyz);
    typed.value=editing?.params.points.filter(Array.isArray).map(p=>p.join(', ')).join('\n')??'';
    const fixed=editing?.params.points.filter(p=>!Array.isArray(p))??[];
    const vertices=picks('vertices','点选顶点','vertex',0,64);
    if(editing){
      vertices.hidden=true;
      groups.get('vertices').items=fixed;
      if(fixed.length)form.append(element('p',{class:'wide'},'保留已绑定的 '+fixed.length+' 个端点，拖动仅修改坐标点。'));
    }
    const endDrawing=()=>{place=false;draw.textContent='在视口点画';draw.setAttribute('aria-pressed','false');handles?.draw();};
    vertices.addEventListener('click',endDrawing);
    controls(draw,vertices);
    const bindings=element('details',{class:'wide'});
    bindings.append(element('summary',{},'沿边或曲面定位点'));
    const bindInputs=[];
    function locator(label,key,value){
      const inputField=field(label,input(key,'text',value),true);
      bindings.append(inputField.parentElement);
      return inputField;
    }
    if(editing){
      fixed.forEach((p,i)=>{
        if(p.uv||p.parameter!==undefined)bindInputs[i]=locator('绑定点 '+(i+1)+(p.uv?' · U,V 比例':' · 边参数比例'),'bound'+i,p.uv?.join(', ')??p.parameter);
      });
    }else{
      const edgeButton=picks('slideEdge','选定位边','edge',0,1),faceButton=picks('slideFace','选定位面','face',0,1);
      edgeButton.addEventListener('click',endDrawing);faceButton.addEventListener('click',endDrawing);
      bindings.append(edgeButton);
      bindInputs[0]=locator('边参数比例','edgeParameter','0.5');
      bindings.append(faceButton);
      bindInputs[1]=locator('面上 U,V 比例','faceParameter','0.5, 0.5');
    }
    if(bindInputs.length)form.append(bindings);
    controls(button('插入中点',()=>handles.insert(),'secondary'),button('删除选中点',()=>handles.remove(),'secondary'));
    controls(button('多点对齐',()=>handles.align(),'secondary'));
    form.append(element('p',{class:'property-footnote wide'},'按 Shift 多选点，拖动或沿指定轴对齐。点画从原点或末点所在平面开始。虚线为点序，预览显示实际样条。'));
    closed=field('曲线形态',select('closed',[['open','开放'],['closed','闭合']]));
    method=field('生成方式',select('method',[['interpolate','过点插值'],['fit','按公差拟合'],['controlled','分段控制']]));
    const tol=tolerance();
    const tangentFields=['起点切向 XYZ','终点切向 XYZ'].map((label,i)=>
      field(label,input('tangent'+i,'text',editing?.params.endpointTangents?.[i]?.join(', ')??'',{placeholder:'自动'})));
    if(editing){
      closed.value=editing.params.closed?'closed':'open';method.value=editing.params.method;tol.value=editing.params.toleranceMm??.01;
    }
    const tangentRows=field('点号从 0 起，每行 点号,X,Y,Z 切向',element('textarea',{name:'pointTangents',rows:2}),true);
    tangentRows.value=editing?.params.pointTangents?.map(row=>row.join(', ')).join('\n')??'';
    const straight=field('直线段起点序号，逗号分隔',input('linearSegments','text',editing?.params.linearSegments?.join(', ')??''),true);
    const weights=field('手柄权重，每点一个，逗号分隔',input('weights','text',editing?.params.weights?.join(', ')??''),true);
    const comb=field('实时曲率梳倍率（mm²，0 关闭）',input('combScale','number','2',{min:0,max:1000,step:'any'}),true);
    function settings(){
      return {closed:closed.value==='closed',pointTangents:rows(tangentRows.value).map(numbers),
        linearSegments:straight.value.trim()?numbers(straight.value):[],weights:weights.value.trim()?numbers(weights.value):[]};
    }
    function tangentState(){
      const fit=method.querySelector('[value="fit"]');fit.disabled=closed.value==='closed';
      if(fit.disabled)method.value='interpolate';
      for(const t of tangentFields)t.disabled=fit.disabled||method.value!=='interpolate';
      for(const t of [tangentRows,straight,weights,comb]){
        t.disabled=method.value!=='controlled';t.parentElement.hidden=t.disabled;
      }
      handles?.draw();
    }
    tangentState();
    for(const control of [closed,method])control.addEventListener('change',()=>{tangentState();changed();});
    handles=mountHandles({mode:()=>lock.value,placing:()=>place,
      read:()=>{try{return current()?points():null;}catch{return null;}},
      settings:()=>method.value==='controlled'&&!Array.from(groups.values()).some(g=>g.items.length)?
        {...settings(),combScale:Number(comb.value)}:null,
      write:setCoordinates,onChange:refresh});
    form.addEventListener('input',handles.draw);

    read=()=>{
      const supplied=!tangentFields[0].disabled&&tangentFields.some(t=>t.value.trim());
      const endpointTangents=supplied?tangentFields.map(t=>xyz(t.value)):[];
      const coords=points();
      let all;
      if(editing){
        let index=0;
        let bound=0;
        all=editing.params.points.flatMap(p=>{
          if(Array.isArray(p))return index<coords.length?[coords[index++]]:[];
          const field=bindInputs[bound++];
          return [field?{...p,...(p.uv?{uv:numbers(field.value)}:{parameter:numbers(field.value)[0]})}:p];
        });
        all.push(...coords.slice(index));
      }else{
        all=[...coords,...packed('vertices')];
        for(const edge of packed('slideEdge'))all.push({...edge,parameter:numbers(bindInputs[0].value)[0]});
        for(const face of packed('slideFace'))all.push({...face,uv:numbers(bindInputs[1].value)});
      }
      return {points:all,closed:closed.value==='closed',method:method.value,toleranceMm:Number(tol.value),
        ...(method.value==='controlled'?settings():editing?.params.method==='controlled'?{pointTangents:[],linearSegments:[],weights:[]}:{}),
        ...(supplied||editing?.params.endpointTangents?{endpointTangents}:{})};
    };
  }
  if(action==='mixedCurve'){
    controls(picks('a','选第一视图边','edge',1,1),picks('b','选第二视图边','edge',1,1));
    const a=field('第一投影方向 XYZ',input('directionA','text','0, 0, 1',{required:''}));
    const b=field('第二投影方向 XYZ',input('directionB','text','0, 1, 0',{required:''}));
    const branch=field('交线序号（0 为全部）',input('branch','number','0',{min:0,max:32,step:1,required:''}));
    const tol=tolerance();
    read=()=>({a:packed('a')[0],b:packed('b')[0],directionA:xyz(a.value),directionB:xyz(b.value),
      branch:Number(branch.value),toleranceMm:Number(tol.value)});
  }
  if(action==='isoCurve'){
    controls(picks('surface','选取目标面','face',1,1));
    const axis=field('固定参数',select('axis',[['U','U'],['V','V']]));
    const positions=field('位置比例（0 到 1，逗号分隔）',input('positions','text','0.25, 0.5, 0.75',{required:''}),true);
    read=()=>({target:packed('surface')[0],axis:axis.value,positions:numbers(positions.value)});
  }
  if(action==='wrapCurveOnFace'){
    controls(picks('surface','选目标面','face',1,1),picks('curves','选图案边','edge',1,16));
    const plane=field('图案所在平面',select('plane',[['XY','XY'],['XZ','XZ'],['YZ','YZ']]));
    const box=field('比例范围（U起, V起, U止, V止）',input('uvBox','text','0.1, 0.1, 0.9, 0.9',{required:''}),true);
    const toggles=[['swapUV','交换 UV'],['reverseU','反向 U'],['reverseV','反向 V']].map(([key,title])=>field(title,input(key,'checkbox','yes')));
    read=()=>({target:packed('surface')[0],curves:packed('curves'),plane:plane.value,uvBox:numbers(box.value),
      ...Object.fromEntries(toggles.map(control=>[control.name,control.checked]))});
  }
  if(action==='networkSurface'){
    controls(picks('u','选纵向边','edge',2,6),picks('v','选横向边','edge',2,6));
    const tol=tolerance();
    const strategy=field('交点处理',select('strategy',[['adaptive','自动排序与加密'],['ordered','保持输入顺序']]),true);
    read=()=>({uEdges:packed('u'),vEdges:packed('v'),strategy:strategy.value,toleranceMm:Number(tol.value)});
  }
  if(action==='projectCurveOnFace'){
    controls(picks('surface','选目标面','face',1,1),picks('curves','选来源边','edge',1,8));
    const direction=field('投影方向 XYZ',input('direction','text','0, 0, -1',{required:''}));
    const reach=field('投影范围',select('reach',[['both','双向'],['forward','正向']]));
    const output=field('结果',select('output',[['curves','曲线'],['faces','分面']]));
    read=()=>({target:packed('surface')[0],curves:packed('curves'),direction:xyz(direction.value),reach:reach.value,output:output.value});
  }
  const continuity=(name,label)=>field(label,select(name,[['G1','G1 相切'],['G2','G2 曲率'],['G0','G0 贴边']]));
  if(action==='surfaceBridge'){
    const shared=field('接合类型',select('bridgeMode',[['separate','分离边过渡面'],['chain','多段边链过渡'],['section','卷面到主面 · 单向圆收'],['shared','共边退让并闭合平背'],['match','匹配第一面至第二面']]));
    const chainNote=element('p',{class:'wide'},'每侧沿同一邻面依次选 1–16 条边。两侧都开放或都闭合，可分段不同。闭环自动对齐起点。每段核验 51 点，间隙 ≤0.001 mm、G1 ≤0.1°、G2 曲率差 ≤0.001 mm⁻¹。');
    form.append(chainNote);
    const edgeA=picks('edgeA','选第一条边','edge',1,1),edgeB=picks('edgeB','选第二条边','edge',1,1);
    controls(edgeA,picks('faceA','选第一侧邻面','face',1,1));
    const continuityA=continuity('continuityA','第一侧接续');
    controls(edgeB,picks('faceB','选第二侧邻面','face',1,1));
    const continuityB=continuity('continuityB','第二侧接续');
    const pairing=field('端点对应',select('pairing',[['direct','同向'],['reverse','反向'],['auto','自动判断方向']]));
    const automatic=pairing.querySelector('[value="auto"]');
    let wasChain=false;
    const tension=field('接入张力',input('tension','number','.6',{min:.25,max:1.5,step:'any',required:''}));
    const tol=tolerance();
    const blendAxis=field('厚度轴',select('blendAxis',[['Y','Y'],['X','X'],['Z','Z']]));
    const entry=field('入口比例',input('blendEntry','number','.36',{min:.05,max:.6,step:'any',required:''}));
    const exit=field('出口比例',input('blendExit','number','.245',{min:.05,max:.6,step:'any',required:''}));
    const carry=field('入口延伸系数',input('blendCarry','number','.94',{min:.2,max:1.8,step:'any',required:''}));
    const blendNote=element('p',{class:'wide'},'第一侧选卷面的完整等参边，第二侧选主面边。按厚度轴确定入向，生成独立五次面。限单向弯曲，抽查间隙 ≤0.000001 mm、法向差 ≤0.02°、法曲率差 ≤0.001 mm⁻¹。');
    form.append(blendNote);
    const setbackA=field('第一侧退让（mm）',input('beforeMm','number','.65',{min:.05,max:15,step:'any'}));
    const setbackB=field('第二侧退让（mm）',input('afterMm','number','.9',{min:.05,max:15,step:'any'}));
    const strength=field('匹配强度',input('matchStrength','number','1',{min:.01,max:1,step:'any',required:''}));
    const width=field('影响宽度（mm）',input('matchWidth','number','2',{min:.05,max:60,step:'any',required:''}));
    const matchNote=element('p',{class:'wide'},'选择两张独立非周期 B 样条面的外边，第一面在影响宽度内调整。等参边可保留影响带外的孔圈。单跨四边面可沿一条单调修剪弧匹配，其余三边须为等参边。影响带须避开孔圈。双边匹配时先选修剪弧，再选固定对边；第三张面的参考边须能按相同参数平移对应。');
    const both=field('同时匹配第一面的对边',input('matchBoth','checkbox','yes'),true);
    const other=picks('oppositeA','选第一面的对边','edge',0,1);
    const targetEdge=picks('edgeC','选第三面的边','edge',0,1);
    const targetFace=picks('faceC','选第三面','face',0,1);
    controls(other,targetEdge,targetFace);
    const oppositePair=field('对边端点对应',select('oppositePairing',[['direct','同向'],['reverse','反向']]));
    both.addEventListener('change',sharedFields);
    form.append(matchNote);
    function sharedFields(){
      const sharedEdge=shared.value==='shared',match=shared.value==='match',chain=shared.value==='chain';
      chainNote.hidden=!chain;
      automatic.hidden=automatic.disabled=!chain;
      if(chain!==wasChain){
        pairing.value=chain?'auto':'direct';
        if(!chain&&['edgeA','edgeB'].some(key=>groups.get(key).items.length>1)){
          for(const key of ['edgeA','edgeB'])groups.get(key).items=[];
          history.length=0;stop();
        }
        wasChain=chain;
      }
      for(const key of ['edgeA','edgeB'])groups.get(key).max=chain?16:1;
      matchNote.hidden=!match;
      both.parentElement.hidden=!match;
      both.disabled=!match;
      const dual=match&&both.checked;
      other.parentElement.hidden=oppositePair.parentElement.hidden=!dual;
      oppositePair.disabled=!dual;
      for(const key of ['oppositeA','edgeC','faceC']){
        const group=groups.get(key);
        group.min=dual?1:0;
        if(!dual&&active===group)stop();
      }
      for(const control of [strength,width]){
        control.disabled=!match;
        control.parentElement.hidden=!match;
      }
      const blend=shared.value==='section';
      blendNote.hidden=!blend;
      for(const control of [blendAxis,entry,exit,carry]){
        control.disabled=!blend;
        control.parentElement.hidden=!blend;
      }
      tol.parentElement.hidden=blend||chain;
      tol.disabled=blend||chain;
      tension.parentElement.hidden=match||blend;
      tension.disabled=match||blend;
      continuityB.parentElement.hidden=match;
      const nextLabel=sharedEdge?'选取共边':chain?'选第一侧边链':'选第一条边';
      edgeA.textContent=nextLabel;groups.get('edgeA').label=nextLabel;
      edgeB.textContent=groups.get('edgeB').label=chain?'选第二侧边链':'选第二条边';
      edgeB.hidden=sharedEdge;groups.get('edgeB').min=sharedEdge?0:1;
      if(sharedEdge&&active===groups.get('edgeB'))stop();
      for(const control of [setbackA,setbackB]){
        control.parentElement.hidden=!sharedEdge;
        control.disabled=!sharedEdge;
      }
      for(const control of [continuityA,continuityB]){
        control.disabled=blend||sharedEdge||(match&&control===continuityB);
        if(blend)control.value='G2';
        if(sharedEdge)control.value='G1';
      }
      changed();
    }
    shared.addEventListener('change',sharedFields);sharedFields();
    function seam(side,condition){
      const edgeItem=groups.get(shared.value==='shared'?'edgeA':'edge'+side).items[0], faceItem=groups.get('face'+side).items[0];
      if(shared.value==='chain'){
        const selected=groups.get('edge'+side).items;
        if(selected.some(item=>item.id!==faceItem.id))throw new Error('一侧边链和邻面须属于同一个对象。');
        return {...pack(faceItem),edgeIds:selected.map(item=>item.edgeId),continuity:condition.value};
      }
      if(edgeItem.id!==faceItem.id)throw new Error('一侧的边和邻面须选自同一对象。');
      return {...pack(edgeItem),faceId:faceItem.faceId,continuity:condition.value};
    }
    function matchOptions(){
      const match={strength:Number(strength.value),influenceMm:Number(width.value)};
      if(both.checked){
        const side=groups.get('oppositeA').items[0];
        if(side.id!==groups.get('edgeA').items[0].id)throw new Error('对边须来自第一张面。');
        match.opposite={edgeId:side.edgeId,target:seam('C',continuityA),pairing:oppositePair.value};
      }
      return match;
    }
    read=()=>({a:seam('A',continuityA),b:seam('B',shared.value==='match'?continuityA:continuityB),pairing:pairing.value,
      ...(shared.value==='section'?{sectionBlend:{axis:blendAxis.value,entry:Number(entry.value),
        exit:Number(exit.value),carry:Number(carry.value)}}:shared.value==='match'?{match:matchOptions()}:{tension:Number(tension.value)}),
      ...(shared.value==='section'?{}:{toleranceMm:shared.value==='chain'?.001:Number(tol.value)}),...(shared.value==='shared'?{sharedTrim:{beforeMm:Number(setbackA.value),afterMm:Number(setbackB.value)}}:{})});
  }
  if(action==='replaceSurfacePatch'){
    controls(picks('old','选待换的原面','face',1,12,true),picks('new','选独立替换面','face',1,12));
    const tol=tolerance();
    read=()=>{
      const old=groups.get('old').items;
      refs.push(old[0].id);
      return {removeFaceIds:old.map(item=>item.faceId),patches:packed('new'),toleranceMm:Number(tol.value)};
    };
  }

  const undo=button('撤回选择',()=>{history.pop()?.();changed();},'secondary');
  const reset=button('清除选取',()=>{
    for(const group of groups.values())group.items=[];
    history.length=0;revision=getState().revision;documentId=getState().document?.documentId;
    stop();changed();
  },'secondary');
  if(!editing)controls(undo,reset);
  function refresh(message){
    const isCurrent=current(), all=[...groups.values()];
    let ready=isCurrent&&all.every(group=>group.items.length>=group.min);
    if(typed){
      const typedCount=rows(typed.value).length+all.reduce((n,g)=>n+g.items.length,0);
      ready&&=typedCount>=(closed.value==='closed'?3:2)&&typedCount<=64;
    }
    const counts=all.filter(group=>group.min>0||group.type==='vertex'||group.items.length).map(group=>`${group.label} ${group.items.length}`);
    target.textContent=message??(!isCurrent?'工程已变化，请清除并重新选取。':
      [...counts,...(active?[`正在${active.label}`]:[])].join(' · '));
    target.dataset.ready=String(ready);
    undo.disabled=!history.length;
    if(!getState().busy)for(const control of form.querySelectorAll('button[type="submit"],button[data-preview]'))control.disabled=!ready;
  }
  function changed(){form.dispatchEvent(new Event('input',{bubbles:true}));}
  form.addEventListener('input',()=>refresh());
  d._freeformPick=hit=>{
    if(!active)return false;
    if(!current()){refresh();return 'ignored';}
    const body=getState().bodies.find(body=>body.id===hit?.id&&body.geometryType!=='mesh'&&body.geometryType!=='rawMesh');
    if(!body||hit.type!==active.type||!Number.isInteger(hit.topologyId))return 'ignored';
    const group=active, previous=group.items, id=hit.id;
    const item=hit.type==='face'?{id,faceId:hit.topologyId}:hit.type==='vertex'?
      {id,edgeId:hit.topologyId,nearMm:[...hit.point]}:{id,edgeId:hit.topologyId};
    if(group.singleBody&&previous.length&&previous[0].id!==id){refresh('待换的面须属于同一个实体。');return 'ignored';}
    if(previous.some(p=>JSON.stringify(p)===JSON.stringify(item)))return 'ignored';
    if(group.max>1&&previous.length>=group.max){refresh(`最多选取 ${group.max} 项。`);return 'ignored';}
    group.items=group.max===1?[item]:[...previous,item];
    history.push(()=>{group.items=previous;});
    if(group.max===1)stop();
    changed();return true;
  };
  d._onClose=()=>{stop();handles?.close();};
  if(editing){
    const apply=element('button',{type:'submit',class:'primary'},'应用样条修改');
    controls(button('取消',()=>closeDialog(),'secondary'),apply);
    form.addEventListener('submit',async e=>{
      e.preventDefault();
      if(!current()||apply.disabled)return;
      apply.disabled=true;
      try{await onEdit(editing.id,read(),editing.name);closeDialog(false);}
      catch(error){showError(error);}finally{apply.disabled=false;}
    });
  }else bindParameterForm(form,action,()=>{
    if(!current())throw new Error('工程已变化，请重新选择约束。');
    refs.length=0;const params=read();
    return {...params,_targetRefs:[...refs]};
  });
  d.append(form);refresh();
}
