import {TOOL_LABELS} from '../../tool-labels.js';

const hints={
  raisedSpan:'按顺序选择根部和避让参照。截面中心及保护区使用世界坐标，预览通过后保留参照。悬起处可能倒扣。',
  groupedCut:'先选主体，再依次选刀具。每把刀须实际减料。所有组通过后一次提交。',
  boundedFillet:'分段只选一条锐边。渐消和光顺模式改变两端半径。交汇模式选同一顶点相接的整组锐边。',
  patchOpening:'可修补单体外缘、跨接两张独立面，或按闭合边界生成多边补面。'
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
  function choice(title,options,area=fields){
    const row=element('label',{class:'form-field wide'}),select=element('select',{'aria-label':title});
    for(const [value,caption] of options)select.append(element('option',{value},caption));
    row.append(element('span',{},title),select);area.append(row);return select;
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
    const edges=field('边编号 · 空格分隔',selected?.type==='edge'?selected.ids.join(' '):'','text');
    const radius=field('固定半径 mm');
    const selection=choice('加工范围',[['manual','整条直边或手动指定区间'],['auto','自动选段 · 按净空保留两端'],['taper','单段渐消 · 两端变径'],['smooth','单段光顺收尾 · 两端变径'],['rolling','滚动球 · 恒定球半径'],['profile','多站变径 · 直边'],['junction','多棱交汇 · 等半径']]);
    const spans=field('局部分段 · 每行起点 终点','','rows');
    spans.placeholder='整条直边留空，分段示例 0.2 0.75';
    const transition=field('单端过渡比例 · 0 到 0.5 之间',.2);
    const stations=field('控制点 · 每行位置 半径 mm','','rows');
    stations.placeholder='0 0\n0.2 0.35\n0.8 0.35\n1 0';
    const profile=()=>selection.value==='profile';
    const soft=()=>['taper','smooth'].includes(selection.value);
    const note=element('p',{class:'property-footnote'});fields.append(note);
    selection.onchange=()=>{
      const auto=selection.value==='auto';spans.parentElement.hidden=auto||selection.value==='junction';
      transition.parentElement.hidden=!soft();
      stations.parentElement.hidden=!profile();
      radius.parentElement.firstElementChild.textContent=profile()?'最大半径 mm':'固定半径 mm';
      note.textContent=profile()?'填写直边上的一个区间。控制点位置按区间长度从 0 到 1，两端半径为 0，内部最大值等于最大半径。':selection.value==='junction'?'选择至少三条共顶点锐边，检查中心过渡面和未选棱。':
        selection.value==='rolling'?'明确指定区间。按两侧支承面求球心轨迹，同时核对截面和主曲率半径。':soft()?'只填一个区间。每端按指定比例渐变至锐边，剩余中段保持输入半径。':auto?'单选一条锐边，按转弯与净空预选区间。先看预览中的范围及保留段，再应用。':
        '原曲线参数从 0 到 1。最多 4 段，避开两端并留间隔。默认保留平面止口。';
    };
    selection.onchange();
    const locked=field('可选保护面编号 · 空格分隔','','text');
    collect=()=>{
      if(!edges.value.trim())throw Error('请明确选边。');
      const junction=selection.value==='junction';
      const keep=locked.value.trim(),auto=selection.value==='auto',segments=auto||junction?[]:table(spans,2,true).map(([from,to])=>({from,to}));
      if(segments.length&&(segments.length>4||edges.value.trim().split(/[,，\s]+/).length!==1||
        segments.some(({from,to},i)=>!(from>(i?segments[i-1].to:0)&&from<to&&to<1))))
        throw Error('请选择一条边，填入 1–4 个递增且分离的区间，起点大于 0，终点小于 1。');
      if((profile()||soft())&&segments.length!==1)throw Error('收尾模式需要明确的一段起点和终点。');
      const rolling=selection.value==='rolling';
      if(rolling&&!segments.length)throw Error('滚动球圆角需填写原曲线参数区间。');
      return {radius:val(radius),...(profile()?{radiusStations:table(stations,2)}:{}),...(junction?{junction:true}:{}),...(rolling?{radiusMode:'rolling'}:{}),...(soft()?{endMode:selection.value,transitionFraction:val(transition)}:{}),...(auto?{autoRange:true}:{}),...(segments.length?{segments}:{}),...(keep?{protectedFaceIds:keep.split(/[,，\s]+/).map(Number)}:{}),edgeIds:edges.value.trim().split(/[,，\s]+/).map(Number)};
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
    mode.append(element('option',{value:'rim'},'单体外缘补口'),element('option',{value:'bridge'},'双面跨接封底'),element('option',{value:'spatial'},'空间双面补口 · 不封底'),
      element('option',{value:'polygon'},'多边补面'));
    const rim=element('div'),bridge=element('div'),polygon=element('div');
    fields.append(mode,rim,bridge,polygon);
    if(refs.length===2)mode.value='bridge';
    if(refs.length>2)mode.value='polygon';
    const layout=choice('多边建面方式',[['split','分片面壳 · G0'],['single','整体裁剪 · 单张面'],['collar','外围过渡带 · 内缝 G0'],['network','联合光顺 · 内外同级'],['setback','角点退让 · 重建外缘']],polygon);
    const borders=field('闭环边 · 每行来源序号 边编号','','rows',polygon);
    borders.placeholder='0 1\n0 5\n0 9\n0 11';
    const boundaryGrade=choice('外圈连续性',[['G1','G1 相切'],['G2','G2 曲率连续']],polygon);
    const bandFraction=field('过渡带比例 · 0.05–0.95',.45,'number',polygon);
    const retreat=field('每端退让长度 mm','','number',polygon);
    const withBand=()=>['collar','network','setback'].includes(layout.value);
    const hub=field('可选分区中心 X Y Z','','text',polygon);
    const repair=choice('分片质量',[['off','关闭'],['audit','仅检查曲率'],['optimize','定位并局部修整']],polygon);
    const repairLimit=field('局部最大允许漂移 mm','','number',polygon);
    const polygonHelp=element('p',{class:'property-footnote'});polygon.append(polygonHelp);
    layout.onchange=repair.onchange=()=>{
      repair.parentElement.hidden=layout.value!=='network';
      repairLimit.parentElement.hidden=repair.parentElement.hidden||repair.value!=='optimize';
      boundaryGrade.parentElement.hidden=bandFraction.parentElement.hidden=!withBand();
      borders.parentElement.firstElementChild.textContent=withBand()?'每行来源序号 边编号 支承面编号':'闭环边 · 每行来源序号 边编号';
      retreat.parentElement.hidden=layout.value!=='setback';
      hub.parentElement.firstElementChild.textContent=layout.value==='setback'?'必填控制中心 X Y Z':'可选分区中心 X Y Z';
      boundaryGrade.parentElement.firstElementChild.textContent=layout.value!=='collar'?'内外连续性':'外圈连续性';
      polygonHelp.textContent=layout.value==='setback'?'每条直边两端将按指定长度退让。选同向延伸的平面侧壁，中心应在所有端点高度之外。输出独立面壳，不裁原件。':layout.value==='network'?'指定每条边的支承面。联合求解内外缝，不达所选等级时不应用。':withBand()?'支承面必须与边相邻。第三列可在来源为单面时省略。外圈按指定等级验收，内缝单独报告。':layout.value==='single'?'3–8 条边围成闭环，来源序号从 0 开始。非共面整体裁剪只接受可投影成凸多边形的解析直线边；非共面曲边请用分片面壳。':'3–8 条边围成闭环，来源序号从 0 开始。分片面壳保留外边，只保证位置连续。';
    };layout.onchange();
    const faces=field('顶面与直壁面编号','','text',rim),center=field('中心 X Y','0 0','text',rim);
    const u=field('退让起点 U · 0.1–0.85',.5,'number',rim);
    const patches=field('每行 V 起点 V 终点 外补量 抬高量','','rows',rim);
    const edges=field('两张面各自的边编号','','text',bridge),reverse=field('反转第二条边','','checkbox',bridge);
    const gap=field('允许间距 · 最小 最大 mm','','text',bridge);
    const outputType=choice('空间输出',[['shell','两侧原面与补片 · 曲面壳'],['patch','仅补片 · 面或壳']],bridge);
    const grade=element('select',{'aria-label':'补面连续性'});
    for(const [value,title] of [['G0','G0 位置连续 · 直纹'],['G1','G1 相切 · 分段'],['G2','G2 曲率连续 · 分段']])
      grade.append(element('option',{value},title));
    bridge.append(grade);
    const split=field('分界参数 · 留空自动计算','','text',bridge);
    split.placeholder='例如 0.25 0.7，最多 7 处';
    const pairing=choice('边界配对',[['same','同参数配对'],['adaptive','自适应配对 · 逐片求解']],bridge);
    const matches=field('对应点 · 每行两侧的参数','','rows',bridge);
    matches.placeholder='留空自动匹配，例如 0.45 0.6';
    const fair=choice('整体光顺',[['off','关闭'],['audit','审查曲率变化'],['optimize','限制漂移并优化']],bridge);
    const drift=field('最大允许漂移 mm',.1,'number',bridge);
    const z=field('底面 Z',0),protect=field('保护点 · 每行 X Y Z','','rows');
    const spatial=()=>mode.value==='spatial';
    mode.onchange=grade.onchange=pairing.onchange=fair.onchange=()=>{
      rim.hidden=mode.value!=='rim';polygon.hidden=mode.value!=='polygon';
      bridge.hidden=!rim.hidden||!polygon.hidden;
      protect.parentElement.hidden=!polygon.hidden;
      outputType.parentElement.hidden=!spatial();z.parentElement.hidden=spatial()||!polygon.hidden;
      grade.options[0].disabled=spatial();
      if(spatial()&&grade.value==='G0')grade.value='G1';
      gap.parentElement.firstElementChild.textContent=(spatial()?'三维':'XY 投影')+'间距 · 最小 最大 mm';
      split.parentElement.hidden=grade.value==='G0';
      pairing.parentElement.hidden=grade.value==='G0'||spatial();
      matches.parentElement.hidden=pairing.parentElement.hidden||pairing.value!=='adaptive';
      fair.parentElement.hidden=pairing.parentElement.hidden;
      drift.parentElement.hidden=fair.parentElement.hidden||fair.value!=='optimize';
    };
    mode.onchange();
    collect=()=>{
      if(mode.value==='polygon'){
        const boundary=borders.value.trim().split(/\r?\n/).map((line,i)=>{
          const row=line.trim().split(/[,，\s]+/).map(Number);
          if(!(row.length===2||withBand()&&row.length===3)||!row.every(Number.isInteger))throw Error('请核对边界第 '+(i+1)+' 行。');
          return {sourceIndex:row[0],edgeId:row[1],...(row.length===3?{supportFaceId:row[2]}:{})};
        });
        return {mode:'polygon',boundary,...(layout.value==='split'?{}:{layout:layout.value}),
          ...(layout.value==='network'&&repair.value!=='off'?{fairing:repair.value,
            ...(repair.value==='optimize'?{maxDriftMm:val(repairLimit)}:{})}:{}),
          ...(layout.value==='setback'?{setbackMm:val(retreat)}:{}),
          ...(withBand()?{continuity:boundaryGrade.value,bandFraction:val(bandFraction)}:{}),...(hub.value.trim()?{centerMm:table(hub,3)[0]}:{})};
      }
      const base={mode:mode.value,...(spatial()?{output:outputType.value}:{baseZ:val(z)}),preserveMm:table(protect,3,true)};
      if(mode.value==='bridge'||spatial()){
        const [minGapMm,maxGapMm]=table(gap,2)[0];
        const smooth=grade.value!=='G0';
        const divisions=smooth&&split.value.trim()?split.value.trim().split(/[,，\s]+/).map(Number):[];
        if(divisions.length>7||[...divisions,1].some((t,i)=>!Number.isFinite(t)||t-(i?divisions[i-1]:0)<.01-1e-12))
          throw Error('请按递增顺序填写 1–7 个内部分界参数，与两端或相邻分界至少相差 0.01。');
        const adaptive=!spatial()&&smooth&&pairing.value==='adaptive',anchors=adaptive?table(matches,2,true):[];
        const fairing=!spatial()&&smooth&&fair.value!=='off'?{fairing:fair.value,...(fair.value==='optimize'?{maxDriftMm:val(drift)}:{})}:{};
        return {...base,...fairing,...(adaptive?{pairing:'adaptive'}:{}),...(anchors.length?{matches:anchors}:{}),edges:table(edges,2)[0],reverseSecond:reverse.checked,minGapMm,maxGapMm,
          ...(smooth?{continuity:grade.value}:{}),...(divisions.length?{divisions}:{})};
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
        q.layout==='single'?'整体裁剪 · 无内缝 · 外缘最大偏差 '+q.seamValidation.maxBoundaryGapMm.toPrecision(3)+' mm':
        q.mode==='polygon'?'G0 曲面壳 · '+q.bridgeFaces+' 片 · '+q.seamValidation.joinedEdges+' 条内缝 · 最大缝隙 '+q.seamValidation.maxSeamGapMm.toPrecision(3)+' mm':
        '单体闭合 · 保护点最大漂移 '+number(q.maxWitnessDriftMm)+' mm';
      if(q.centerTransition)info.textContent+=' · 中心 '+q.centerTransition.faces.length+' 面 · 最大切向差 '+q.seamValidation.maxTangentAngleDeg.toPrecision(3)+'°';
      if(q.networkCheck)info.textContent='外圈 '+q.boundaryContinuity+' · '+q.networkCheck.outer.length+' 条接缝 · 最大法向差 '+
        q.networkCheck.maxBoundaryAngleDeg.toPrecision(3)+'° · 内缝 '+(q.networkCheck.interiorPassed?q.boundaryContinuity+' 实测通过':'仅位置连续');
      if(q.setback)info.textContent+=' · 重建 '+q.setback.corners.length+' 个角 · 每端退让 '+q.setback.requestedMm+' mm';
      if(q.mode==='spatial')info.textContent=(q.output==='patch'?'独立补片':'曲面壳')+' · 未封底 · 空间最小间距 '+number(q.minGapMm)+' mm';
      if(q.radiusMode==='rolling')info.textContent='滚动球 · '+info.textContent;
      if(q.radiusStations){
        info.textContent+=' · '+q.radiusStations.length+' 个控制点 · 截面最大偏差 '+q.maxSectionRadiusErrorMm.toPrecision(3)+' mm';
      }else if(q.endMode){
        info.textContent+=' · '+(q.endMode==='taper'?'渐消':'光顺收尾')+' · 每端 '+number(q.transitionFraction*100)+'% · 中段半径最大偏差 '+q.maxSectionRadiusErrorMm.toPrecision(3)+' mm';
      }else if(q.segments&&op==='boundedFillet'){
        info.textContent+=' · '+q.segments.length+' 段，平面止口 · 截面半径最大偏差 '+q.maxSectionRadiusErrorMm.toPrecision(3)+
          ' mm · 主曲率半径偏差'+(q.radiusMode==='rolling'?' ':'供参考 ')+q.maxPrincipalRadiusDeviationMm.toPrecision(3)+' mm';
      }
      if(q.segments?.[0]?.joints)info.textContent+=' · '+q.segments[0].blendFaceIds.length+' 片 · 已复核 '+q.segments[0].joints.length+' 条内缝';
      if(q.rangePlan){
        const windows=q.rangePlan.windows.filter(w=>w.state==='verified');
        info.textContent+=' · 自动区间 '+windows.map(w=>number(w.from)+'–'+number(w.to)).join('、')+
          ' · 加工约 '+number(windows.reduce((a,w)=>a+w.lengthMm,0))+' / '+number(q.rangePlan.lengthMm)+' mm';
      }
      if(q.continuityCheck){
        const check=q.continuityCheck;
        info.textContent=(q.pairing==='adaptive'?'独立求解 · ':'')+q.continuity+' · '+q.bridgeFaces+' 片 · '+check.joins.length+' 条接缝 · '+
          '最大法向差 '+check.maxNormalAngleDeg.toPrecision(3)+'°'+
          (q.continuity==='G2'?' · 最大曲率差 '+check.maxCurvatureDifferencePerMm.toPrecision(3)+' /mm':'')+
          (q.divisions.length>2?' · 分界 '+q.divisions.slice(1,-1).map(x=>number(x.parameter)).join('、'):'')+' · '+info.textContent;
      }
      if(q.fairing){
        const f=q.fairing,label=f.mode==='audit'?'仅审查':f.applied?
          (f.repaired?'已修整 '+f.repaired.length+' 片':'已优化'):
          f.reason==='protected-monotone-field'?'保留单调过渡面':'未改善或超过限制，保留原形';
        info.textContent+=' · '+label+' · 曲率变化 RMS '+number(f.before.curvatureVariationRmsPerMm2)+
          (f.applied?' → '+number(f.after.curvatureVariationRmsPerMm2):'')+' /mm² · 采样位移 '+number(f.sampledDriftMm)+' mm';
      }
      text.textContent=JSON.stringify(q,null,2);output.hidden=false;
    }catch(e){info.textContent=e.message;}
    finally{pending=false;update();}
  };
  update();
}
