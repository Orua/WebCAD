export function showSurfaceAnalysisDialog(action,{getState,openDialog,element,button,emit,trackInspection,api}){
  const thickness=action==='inspectWallThicknessMap';
  const dialog=openDialog(thickness?'壁厚色图':'曲面光顺检查',
    thickness?'沿所选面的向内法线采样，到首次离开连续材料为止。':'斑马纹显示表面反光，曲率梳读取所选边的实际曲率。',{returnToSelect:true});
  dialog.dataset.commandId=action;
  const form=element('div',{class:'parameter-form'});
  const status=element('p',{class:'task-target wide','aria-live':'polite'});
  const report=element('p',{class:'preview-hint wide','aria-live':'polite'});
  form.append(status);
  function field(title,input){
    const label=element('label',{class:'form-field'});label.append(element('span',{},title),input);form.append(label);return label;
  }
  function selector(name,choices){
    const input=element('select',{name});
    for(const [value,text] of choices)input.append(element('option',{value},text));
    return input;
  }
  const isExact=body=>!['mesh','rawMesh','assembly'].includes(body.geometryType);
  const objects=getState().bodies.filter(isExact);
  const body=selector('bodyId',objects.map(body=>[body.id,body.name]));
  if(getState().selectedIds.length===1&&objects.some(b=>b.id===getState().selectedIds[0]))body.value=getState().selectedIds[0];
  field('对象',body);
  const mode=thickness?null:selector('mode',[['zebra','斑马纹'],['draft','拔模角度色图'],['rainbow','彩虹角度'],['isophote','等倾角纹'],['comb','曲率梳'],['pathNormals','测线法向'],['seams','接缝检查'],['edgeAudit','严格边面检查'],['ruledSections','直纹面截线自交']]);
  if(mode)field('检查方式',mode);
  const activeMode=()=>thickness?'thickness':mode.value;
  const grid=element('input',{type:'number',name:'grid',value:5,min:2,max:10,step:1});
  const threshold=element('input',{type:'number',name:'thresholdMm',min:.001,max:500,step:'any',placeholder:'可留空'});
  const zebra=selector('zebraDirection',[['vertical','竖向'],['horizontal','横向']]);
  const zebraRow=thickness?null:field('条纹方向',zebra);
  const angleMode=()=>['draft','rainbow','isophote'].includes(activeMode());
  const direction=element('input',{name:'direction',value:'0, 0, 1'});
  const limit=element('input',{name:'thresholdDeg',type:'number',min:0,max:45,value:1,step:'any'});
  const stripes=element('input',{name:'stripes',type:'number',min:4,max:48,value:16});
  const directionRow=thickness?null:field('世界方向 XYZ',direction);
  const limitRow=thickness?null:field('临界角度 ±°',limit);
  const stripeRow=thickness?null:field('等倾角条纹数',stripes);
  let probe=null;
  const path=element('textarea',{name:'pathMm',rows:3,placeholder:'每行输入 X, Y, Z'});
  const pathRow=thickness?null:field('测线坐标（mm）',path);
  const design=element('input',{type:'checkbox',name:'intentionalEdge'});
  const levels=element('input',{name:'zLevelsMm',value:'0',placeholder:'最多 5 个，用逗号分隔'});
  const levelsRow=thickness?null:field('截面 Z 高度 (mm)',levels);
  const sideAt=element('input',{name:'sideAt',type:'number',min:0,max:1,step:'any',placeholder:'留空取内部最大夹角'});
  const sideRow=thickness?null:field('面内复查位置 (0–1，不含端点)',sideAt);
  const designRow=thickness?null:field('所选边为设计棱',design);
  if(thickness){field('每方向采样数',grid);field('薄壁阈值（mm）',threshold);}
  const count=element('input',{name:'samples',type:'number',min:33,max:4097,step:1,value:1201});
  const countRow=thickness?null:field('每条边采样数',count);
  let role=null,edgeId=null,faceIds=[],working=false;
  const start=getState(), atRevision=start.revision, atDocument=start.document?.documentId;
  const current=()=>getState().revision===atRevision&&getState().document?.documentId===atDocument;
  function refresh(){
    const mode=activeMode(), ready=current()&&!!body.value&&(angleMode()||mode==='zebra'||mode==='edgeAudit'||['comb','seams'].includes(mode)&&edgeId!==null||mode==='ruledSections'&&faceIds.length===1&&levels.value.trim()||mode==='thickness'&&faceIds.length>0||mode==='pathNormals'&&faceIds.length>0&&path.value.trim());
    status.textContent=!current()?'工程已变化，请关闭后重新选取。':angleMode()?(probe?'已选实面测点，点击检查读取角度。':'默认显示整件，可选面内一点测角。'):mode==='zebra'?'选择要查看反光的对象。':
      mode==='ruledSections'?(faceIds.length?'已选面 '+faceIds[0]:'请选择 V 向为一次且两端各自等高的样条面。'):
      mode==='edgeAudit'?(edgeId===null?'检查整个对象，定位失败面上的超差边。':'检查整个对象，仅展开边 '+edgeId+' 的相邻面。'):
      ['comb','seams'].includes(mode)?(edgeId===null?'请选择一条精确边。':`已选边 ${edgeId}`):`已选 ${faceIds.length} 张面`;
    if(countRow)countRow.hidden=mode!=='edgeAudit';
    if(zebraRow)zebraRow.hidden=mode!=='zebra';
    if(directionRow)directionRow.hidden=!angleMode();
    if(limitRow)limitRow.hidden=mode!=='draft';
    if(stripeRow)stripeRow.hidden=mode!=='isophote';
    if(pathRow)pathRow.hidden=mode!=='pathNormals';
    if(designRow)designRow.hidden=mode!=='seams';
    if(levelsRow)levelsRow.hidden=mode!=='ruledSections';
    if(sideRow)sideRow.hidden=mode!=='seams';
    pick.textContent=angleMode()?'点选测角位置':['thickness','pathNormals','ruledSections'].includes(mode)?'选面':'选边';
    pick.hidden=mode==='zebra';
    clearSelection.hidden=mode==='zebra';
    body.disabled=pick.disabled=clearSelection.disabled=count.disabled=working;
    for(const field of form.querySelectorAll('input,select,textarea'))field.disabled=working;
    run.disabled=working||!ready;
    clearDisplay.disabled=working;
  }
  let generation=0,phase='editing',error=null,receipt=null;
  let changed=()=>{};
  function invalidate(){
    generation++;phase='editing';error=null;receipt=null;report.textContent='';
  }
  function reset(){role=null;probe=null;edgeId=null;faceIds=[];invalidate();refresh();changed();}
  form.addEventListener('input',()=>{invalidate();refresh();});
  form.addEventListener('change',event=>{
    if(event.target!==body&&event.target!==mode){invalidate();refresh();}
  });
  body.addEventListener('change',reset);
  path.addEventListener('input',refresh);
  mode?.addEventListener('change',()=>{role=null;reset();});
  const pick=button(thickness?'选测厚面':'选曲率边',()=>{
    role=angleMode()||['thickness','pathNormals','ruledSections'].includes(activeMode())?'face':'edge';
    changed();void emit('selectMode',{mode:role});
  },'secondary');
  const clearSelection=button('清除选取',reset,'secondary');
  const row=element('div',{class:'dialog-footer wide'});row.append(pick,clearSelection);form.append(row,report);
  dialog._freeformPick=hit=>{
    if(!role||working)return false;
    if(!current()||hit?.type!==role||!Number.isInteger(hit.topologyId)||!objects.some(b=>b.id===hit.id))return 'ignored';
    if(body.value!==hit.id){body.value=hit.id;edgeId=null;faceIds=[];}
    if(angleMode()){
      if(!Array.isArray(hit.point))return 'ignored';
      probe={faceId:hit.topologyId,pointMm:[...hit.point]};role=null;
    }else if(role==='edge'){edgeId=hit.topologyId;role=null;}
    else if(activeMode()==='ruledSections'){faceIds=[hit.topologyId];role=null;}
    else if(!faceIds.includes(hit.topologyId)&&faceIds.length<4)faceIds.push(hit.topologyId);
    invalidate();refresh();changed();return true;
  };
  const selected=getState().selectedTopology;
  if(selected?.bodyId===body.value){
    if(selected.type==='face'&&thickness)faceIds=selected.ids.slice(0,4);
    if(selected.type==='edge'&&!thickness){edgeId=selected.ids[0]??null;if(edgeId!==null)mode.value='comb';}
  }
  function request(){
    const kind=activeMode();
    const coordinates=path.value.trim().split(/\r?\n/).filter(Boolean).map(row=>row.trim().split(/[\s,，]+/).map(Number));
    const input=angleMode()?{direction:direction.value.trim().split(/[\s,，]+/).map(Number),
      ...(kind==='draft'?{thresholdDeg:Number(limit.value)}:{}),...(kind==='isophote'?{stripes:Number(stripes.value)}:{}),
      ...(probe?{probe}:{})}:kind==='zebra'?{zebraDirection:zebra.value}:kind==='comb'?{edgeId}:
      kind==='edgeAudit'?{samples:Number(count.value),...(edgeId===null?{}:{edgeId})}:
      kind==='ruledSections'?{faceIds:[...faceIds],zLevelsMm:levels.value.trim().split(/[\s,，]+/).filter(Boolean).map(x=>Number.isFinite(Number(x))?Number(x):x)}:
      kind==='seams'?{edgeId,...(sideAt.value!==''?{sideAt:Number(sideAt.value)}:{}),...(design.checked?{intentionalEdgeIds:[edgeId]}:{})}:
      kind==='pathNormals'?{faceIds:[...faceIds],pathMm:coordinates}:
      {faceIds:[...faceIds],grid:Number(grid.value),...(threshold.value?{thresholdMm:Number(threshold.value)}:{})};
    return {mode:kind,bodyId:body.value,...input};
  }
  const run=button('检查',async()=>{
    const input=request(),kind=input.mode,ticket=++generation;
    error=null;receipt=null;phase='running';
    working=true;refresh();report.textContent='正在检查…';changed();
    try{
      const result=await api.surfaceAnalysis({context:api.createRequestContext(),...input});
      if(ticket!==generation||!dialog.isConnected||!current())return;
      if(result.status!=='read')throw Object.assign(new Error(result.error.message),result.error);
      receipt=result;phase='ready';
      if(angleMode()){
        const legend=kind==='draft'?'绿为正、红为负、黄为临界。色图不判断整件能否脱模。':
          kind==='rainbow'?'红到蓝对应法向与方向夹角 0° 至 180°。':'条纹对应固定世界方向下的等角间隔。';
        report.textContent=(result.probe?'实测拔模角 '+result.probe.draftDeg.toFixed(3)+'°，法向夹角 '+result.probe.angleDeg.toFixed(3)+'°。':'')+legend;
      }
      if(kind==='zebra')report.textContent='斑马纹已显示，可旋转模型观察接缝。';
      if(kind==='pathNormals')report.textContent='相邻法向最大变化 '+(result.worst?.angleDeg?.toFixed(3)??'—')+'°，未解 '+result.unresolved+' 点。';
      if(kind==='ruledSections'){
        const messages={outside:'超出高度范围',incomplete:'采样未完成','none-sampled':'采样未发现横穿'};
        const lines=result.sections.map(s=>'Z '+s.zMm+' mm · '+(s.crossings.length?
          s.crossings.length+' 处自交'+(s.limited||s.unresolved?'（部分）':''):messages[s.status]));
        if(result.crossingCount)lines.push('红点为自交位置。');
        report.style.whiteSpace='pre-line';
        report.textContent=[...lines,result.note].join('\n');
      }
      if(kind==='edgeAudit'){
        const r=result;
        const lines=[r.strictValid?'整件严格检查通过':'整件严格检查未通过 · 失败面 '+r.failedFaceIds.length+' 张',
          '核对 '+r.checkedUses+' 处边面关系，超差 '+r.overruns.length+' 处'];
        if(r.unlocatedFaceIds.length)lines.push('未定位到超差点的失败面 '+r.unlocatedFaceIds.slice(0,16).join('、'));
        if(r.unresolved.length||r.omittedUses)lines.push('无法采样 '+r.unresolved.length+' 处，超出预算 '+r.omittedUses+' 处');
        const rows=r.uses??r.overruns;
        for(const row of rows.slice(0,12)){
          const label='边 '+row.edgeId+' · 面 '+row.faceId;
          if(!row.pointMm){lines.push(label+' · 未测');continue;}
          lines.push(label+' · '+(row.status==='over'?'超差':'采样未见超差'),
            '偏差 '+row.gapMm.toPrecision(4)+' / 公差 '+row.toleranceMm.toPrecision(4)+' mm',
            'XYZ '+row.pointMm.map(n=>n.toFixed(4)).join(' / '));
        }
        if(rows.length>12)lines.push('当前列出前 12 处，可单独选边复查。');
        if(r.samples.length)lines.push('红点为超差采样点。');
        lines.push('采样只用于定位，不能替代严格检查。');
        report.style.whiteSpace='pre-line';
        report.textContent=lines.join('\n');
      }
      if(kind==='seams'){
        const edge=result.edges[0];
        const c=edge.continuity,side=edge.sideCheck;
        const sideLabel={same:'同侧，检查折返',opposite:'异侧',angled:'斜交',unresolved:'未能判定'};
        const fmt=value=>Number.isFinite(value)?Number(value.toPrecision(4)):'未测';
        report.textContent=[
          edge.classification==='designEdge'?'设计棱':'接缝采样',
          '最大间隙 '+fmt(c.maxGapMm)+' mm',
          '最大法向夹角 '+fmt(c.maxAngleDeg)+'°',
          side?'复查 t='+fmt(side.t)+' · 两面延伸方向 '+sideLabel[side.relation]+'，横向点积 '+fmt(side.transverseDot)+
            (side.pointMm?'，位置 ['+side.pointMm.map(fmt).join(', ')+'] mm':''):'',
          '最大横向法曲率差 '+fmt(c.maxCurvatureDeltaPerMm)+' mm⁻¹',
          '红色为间隙，橙色为法向，黄色为曲率，紫色未测，灰色排除，蓝色未见超限',
          result.diagnostics?.worst?.suggestion,
          '有效 '+c.validSamples+'/'+c.requestedSamples,
          c.missingSamples?'未解 '+c.missingSamples+' 点（'+c.reasons.map(r=>r.reason+' × '+r.count).join('，')+'）':'',
          c.worst?.pointMm?'最差点 XYZ ['+c.worst.pointMm.map(fmt).join(', ')+'] mm':'',
        ].filter(Boolean).join(' · ');
      }
      if(kind==='comb')report.textContent=`最大采样曲率 ${result.maxCurvaturePerMm.toPrecision(3)} mm⁻¹，共 ${result.samples.length} 点。`;
      if(kind==='thickness')report.textContent=`最薄测点 ${result.thinnest.thicknessMm.toFixed(3)} mm，共 ${result.samples.length} 点`+
        (result.belowThreshold===null?'。':`，低于阈值 ${result.belowThreshold} 点（红色）。`)+
        (result.unresolved?`另有 ${result.unresolved} 点未测得。`:'');
    }catch(cause){
      if(ticket!==generation||!dialog.isConnected||!current())return;
      error={code:cause.code??'FREEFORM_INSPECTION',message:cause.message,path:cause.path??null};
      receipt=null;phase='failed';report.textContent=error.message;
    }finally{working=false;refresh();changed();}
  },'primary');
  const clearDisplay=button('清除显示',async()=>{await emit('surfaceAnalysis',{mode:'clear'});invalidate();changed();},'secondary');
  const footer=element('div',{class:'dialog-footer wide'});footer.append(clearDisplay,run);form.append(footer);
  dialog.append(form);refresh();
  changed=trackInspection(dialog,'surfacePanel',()=>({
    status:phase,params:request(),result:receipt,error,message:report.textContent,
    picking:role,canRun:!run.disabled,target:status.textContent
  }));
}
