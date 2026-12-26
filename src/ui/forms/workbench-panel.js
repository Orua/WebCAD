import {renderWorkbenchFields} from '../../workbench/fields.js';
import {createWorkbenchLibrary} from './workbench-definition-library.js';

function previewMeasurements(report){
  const lines=[];
  for(const check of report.checks){
    if(check.op==='cut'&&Number.isFinite(check.removedVolumeMm3)){
      lines.push('内窗切除 '+check.removedVolumeMm3.toFixed(4)+' mm³'+(check.seamShift?' · 周期控制圈起点移动 '+check.seamShift+' 位':''));
    } else if(check.op==='cut'&&check.strictValid===false){
      lines.push('闭合实体，常规检查通过。严格边面检查有待复核，保留原切孔结果。',check.reviewReason);
    } else if(check.op==='cut'&&check.rims){
      lines.push('孔口交线严格检查通过');
      for(const rim of check.rims)lines.push('边 '+rim.edgeId+' 偏差 '+rim.beforeGapMm.toPrecision(4)+
        ' → '+rim.afterGapMm.toPrecision(4)+' mm，原公差 '+rim.edgeToleranceMm.toPrecision(4)+' mm');
    } else if(check.op==='splineFace'&&check.sectionAudit){
      lines.push('直纹面 '+check.sectionAudit.sections.length+' 个截面未采到横穿自交');
    } else if(check.op==='makeBridgedSolid'){
      const {seams,stations,protectedRegions}=check;
      const maximum=(rows,key)=>Math.max(...rows.map(row=>row[key])).toPrecision(3);
      lines.push(seams.length+' 条接界 · 每条 '+stations+' 站',
        '最大间隙 '+maximum(seams,'maxGapMm')+' mm · 法向差 '+maximum(seams,'maxNormalAngleDeg')+'°',
        '最大法曲率差 '+maximum(seams,'maxCurvatureJumpPerMm')+' mm⁻¹',
        '相对本次原面最大偏移 '+maximum(protectedRegions,'maxDriftMm')+' mm');
      if(check.profiles?.length){
        const rows=check.profiles;
        lines.push('相对 G1 中段最大偏移 '+maximum(rows,'maxCenterDriftMm')+' mm',
          '中段最小 ΔZ '+Math.min(...rows.map(r=>r.minCenterDeltaZMm)).toPrecision(3)+' mm',
          '过渡面法曲率绝对峰值 '+maximum(rows,'maxAbsCurvaturePerMm')+' mm⁻¹');
        const reasons={V_NOT_MONOTONE:'无法确认单调',NO_COMMON_RANGE:'无共同范围',
          OUTSIDE_COMMON_RANGE:'超出共同范围',SECTION_SOLVE_FAILED:'求交未收敛'};
        for(const {sections} of rows){
          if(!sections)continue;
          lines.push('截面 '+sections.angleDeg+'° · 相对 G1');
          if(!sections.cuts)lines.push(reasons[sections.reason]??'无法量测');
          for(const cut of sections.cuts??[]){
            const label=Number(cut.offsetMm.toFixed(4))+' mm · ';
            lines.push(label+(cut.current?
              cut.current.valleys+' 谷 '+cut.current.peaks+' 峰，最低 ΔZ '+(Math.abs(cut.deltaZMm)<.0000005?0:cut.deltaZMm).toFixed(6)+' mm':
              reasons[cut.reason]??'无法量测'));
          }
        }
      }
      if(protectedRegions[0]?.sameSourceAsPrevious!==undefined){
        const count=protectedRegions.reduce((n,r)=>n+(r.sameSourceAsPrevious?r.samples:0),0);
        lines.push('与上次同源的保留区 '+count+' 点');
      }
    } else if(check.op==='replaceFaceRegion'||check.op==='replaceCutWindow'){
      lines.push('接缝间隙 '+check.maxGapMm.toPrecision(3)+' mm，最大法向差 '+check.maxNormalAngleDeg.toFixed(4)+'°');
      if(check.rimMatch){
        const {protectedV,rims}=check.rimMatch;
        lines.push('本步严格检查通过 · 保护 V '+protectedV.map(v=>v.toPrecision(4)).join(' 至 '));
        for(const rim of rims)lines.push('开口边 '+rim.edgeIndex+' 偏差 '+rim.beforeGapMm.toPrecision(3)+
          ' → '+rim.afterGapMm.toPrecision(3)+' mm，位移上界 '+rim.poleBoundMm.toPrecision(3)+' mm');
      }
    } else if(check.op==='filletLaw'){
      lines.push('截面最大半径偏差 '+check.maxRadiusErrorMm.toPrecision(3)+' mm');
    } else if(check.op==='repairTrimParameters'){
      lines.push('本步严格检查通过 · 修正前 '+check.strictFailuresBefore+' 张面未通过',
        '裁线修正 '+check.correctedFaceUses+' 次 · 调整空间边 '+check.adjustedEdgeCount+' 条',
        '最大控制点位移 '+check.maxPoleShiftMm.toPrecision(4)+' mm');
    } else if(check.op==='matchPeriodicBoundary'){
      lines.push('本步严格检查通过 · '+check.repairs.length+' 条边',
        '最大控制点位移 '+check.maxPoleShiftMm.toPrecision(4)+' mm',
        '修正后最大采样偏差 '+check.maxGapMm.toPrecision(4)+' mm');
    } else if(check.op==='clipFlatBack'){
      lines.push('裁去 '+check.removedVolumeMm3.toPrecision(5)+' mm³，保留 '+check.trimWireCount+' 个边界环');
    }
  }
  return lines;
}

export function describeWorkbenchOutput(item) {
  const z = item.bounds?.max?.[2]?.toFixed(3) ?? '—';
  const volume = item.volume?.toFixed(3) ?? '—';
  const title = `${item.name || item.key} · Zmax ${z} mm · ${volume} mm³`;
  if (!item.modelReport) return title;
  return [title, `${item.modelReport.stepCount} 步 · ${item.inputIds?.length??0} 个来源`,
    ...(item.modelReport.reusedSteps?['本次复用前 '+item.modelReport.reusedSteps+' 步，后续重新计算']:[]),
    ...previewMeasurements(item.modelReport)].join('\n');
}

function failureSummary(error){
  if(error.details?.firstIssue?.crossings?.length){
    const {zMm,crossings}=error.details.firstIssue;
    return error.message+'\nZ '+zMm+' mm · 首个交点 ['+crossings[0].pointMm.map(x=>x.toFixed(5)).join(', ')+'] mm';
  }
  const {resolvedGapMm,toleranceMm,propagatedEdges,failed,expectedEdges,projectedGapMm,allowedGapMm}=error.details??{};
  if(Array.isArray(failed)&&Number.isInteger(expectedEdges)){
    return error.message+'\n实际 '+failed.length+' 张面未通过，预期 '+expectedEdges+'。';
  }
  if(Number.isFinite(projectedGapMm)&&Number.isFinite(allowedGapMm)){
    return error.message+'\n投影残差 '+projectedGapMm.toPrecision(4)+' mm，原边公差 '+allowedGapMm.toPrecision(4)+' mm。';
  }
  if (Number.isFinite(resolvedGapMm)&&Number.isFinite(toleranceMm)) {
    return error.message+'\n裁线实测 '+resolvedGapMm.toPrecision(3)+' mm，允许 '+toleranceMm.toPrecision(3)+' mm。';
  }
  if (Number.isInteger(propagatedEdges)&&propagatedEdges>1) return error.message+'\n当前切向链包含 '+propagatedEdges+' 条边。';
  return error.path ? error.message+'\n位置 '+error.path : error.message;
}

export function showWorkbenchPanel({openDialog, element, button, addField}) {
  const dialog = openDialog('脚本工作台', '选择来源，编辑代码或参数，在当前画布预览后应用。', {returnToSelect: true});
  const api = window.webcad.api;
  const root = element('div', {class: 'workbench-panel stack'});
  const status = element('pre', {class: 'report', role: 'status', style: 'white-space:pre-wrap;max-height:120px;overflow:auto'});
  const form = element('form', {class: 'stack workbench-param-form'});
  const sourceBox = element('textarea', {class: 'workbench-source', rows: '8', wrap: 'off', spellcheck: 'false', placeholder: 'defineWorkbench({...})'});
  const instances = element('select', {'aria-label': '工作台实例'});
  const examples = element('select', {'aria-label':'内置示例'});
  const exampleRow = element('div',{class:'workbench-examples'});
  const editor = element('details',{class:'workbench-editor'});
  let sourceEdited=false;
  sourceBox.addEventListener('input',()=>{sourceEdited=true;});
  form.addEventListener('submit', event => event.preventDefault());
  let workbenchId;
  let draftHash;
  let parameterHash;
  let runId;
  let fields;
  let controls;
  let ownOutputs = new Set();
  let timer;
  let task;
  let scheduled;
  let generation = 0;
  let closed = false;

  const setStatus = text => { status.textContent = text; };
  const call = async (action, input = {}) => {
    const result = await api.workbench[action]({context: api.createRequestContext(), ...input});
    if (result.status === 'failed') throw Object.assign(new Error(result.error.message), result.error);
    return result;
  };
  const write = (action, input) => call(action, {...input, idempotencyKey: crypto.randomUUID()});

  function render(spec, values) {
    fields = spec;
    const bodies = api.getState().bodies.filter(body => !ownOutputs.has(body.id) && !['mesh', 'assembly'].includes(body.geometryType));
    controls = renderWorkbenchFields(addField, form, fields, values, {element, button, bodies, onChange: queuePreview});
  }

  async function reload() {
    sourceEdited=false;
    if (!workbenchId) {
      ownOutputs = new Set();
      sourceBox.value = '';
      draftHash = null;
      render([], {});
      editor.open=true;
      setStatus('从内置示例新建，或粘贴源码。');
      return;
    }
    const read = await call('read', {workbenchId});
    ownOutputs = new Set((read.outputs || []).map(output => output.featureId));
    draftHash = read.draftSourceHash;
    sourceBox.value = read.source || '';
    editor.open=!read.definitionId?.startsWith('example.')||read.definitionSourceHash!==read.draftSourceHash;
    render(read.fields || [], read.parameters || {});
    setStatus(`${read.title} · 已应用输出 ${read.outputs?.length || 0}`);
  }

  async function loadInstances(selected) {
    const {items} = await call('list');
    instances.replaceChildren(new Option('新建工作台', ''), ...items.map(item => new Option(item.title, item.workbenchId)));
    workbenchId = selected ?? items[0]?.workbenchId;
    instances.value = workbenchId || '';
    await reload();
    library.selectionChanged();
  }

  function invalidate() {
    clearTimeout(timer);
    scheduled = null;
    runId = null;
    return ++generation;
  }

  function queuePreview(values, delay = 280) {
    const at = invalidate();
    timer = setTimeout(() => {
      scheduled = {at, values};
      void drain();
    }, delay);
  }

  async function drain() {
    if (task || closed || !workbenchId) return;
    while (scheduled && !closed) {
      const {at, values} = scheduled;
      const id = workbenchId;
      scheduled = null;
      task = (async () => {
        const changed = await write('setParameters', {workbenchId: id, parameters: values});
        if (at !== generation) return;
        if (JSON.stringify(changed.fields) !== JSON.stringify(fields)) render(changed.fields, changed.parameters);
        setStatus('正在计算预览…');
        const preview = await write('preview', {workbenchId: id});
        if (at !== generation) return;
        runId = preview.runId;
        parameterHash = preview.parameterHash;
        setStatus([`已预览 ${preview.outputs.length} 个输出`, ...preview.outputs.map(describeWorkbenchOutput)].join('\n'));
      })();
      try { await task; }
      catch (error) { if (at === generation) setStatus(`预览失败。${failureSummary(error)}`); }
      finally { task = null; }
    }
  }

  async function cancel() {
    invalidate();
    if (workbenchId) return call('cancel', {workbenchId});
  }

  instances.addEventListener('change', async () => {
    const selected = instances.value;
    try {
      await cancel();
      await task?.catch(() => {});
      workbenchId = selected;
      await reload();
      library.selectionChanged();
    } catch (error) { setStatus(error.message); }
  });
  dialog._onClose = () => {
    closed = true;
    void cancel().catch(() => {});
  };

  const saveSource = button('写入源码', async () => {
    const source = sourceBox.value;
    if (!source.trim()) { setStatus('请粘贴 defineWorkbench 源码。'); return; }
    try {
      await cancel();
      await task?.catch(() => {});
      const written = await write('putScript', {source, expectedSourceHash: draftHash || '', ...(workbenchId ? {workbenchId} : {})});
      await loadInstances(written.workbenchId);
      queuePreview(controls.getValues(), 0);
    } catch (error) { setStatus(`写入失败。${error.message}`); }
  }, 'secondary');
  const preview = button('预览', () => { if (controls && workbenchId) queuePreview(controls.getValues(), 0); }, 'secondary');
  const discard = button('取消预览', async () => {
    try { const receipt=await cancel(); setStatus(receipt?.cancelled?'已取消预览。':'没有可取消的当前预览。'); }
    catch (error) { setStatus(error.message); }
  }, 'secondary');
  const apply = button('应用', async () => {
    if (!runId || task) { setStatus('请先完成当前参数预览。'); return; }
    const id = runId;
    runId = null;
    try {
      const receipt = await write('apply', {workbenchId, runId: id, expectedSourceHash: draftHash, expectedParameterHash: parameterHash});
      setStatus(`已应用 ${receipt.createdFeatureIds.length} 个输出，重建 ${receipt.rebuiltBodyIds.length} 个当前实体。`);
    } catch (error) { setStatus(`应用失败。${error.message}`); }
  }, 'primary');

  const createExample = button('从示例新建', async () => {
    if(!examples.value||closed)return;
    if(sourceEdited){setStatus('当前源码尚未写入，请先写入源码。');return;}
    const {value:definitionId,selectedOptions:[choice]}=examples;
    createExample.disabled=instances.disabled=examples.disabled=true;
    sourceBox.readOnly=true;
    try{
      await cancel();
      await task?.catch(()=>{});
      if(closed)return;
      const {pack}=await call('readDefinition',{library:'builtin',definitionId,version:choice.dataset.version});
      if(closed)return;
      const written=await write('importDefinition',{pack});
      if(closed)return;
      await loadInstances(written.workbenchId);
      editor.open=false;
      if(!closed){
        const values=controls.getValues();
        if(fields.some(f=>f.type==='body'&&!values[f.key]))setStatus('请选择工程来源，确认修正范围后查看预览。');
        else queuePreview(values,0);
      }
    }catch(error){setStatus('示例创建失败。'+failureSummary(error));}
    finally{
      createExample.disabled=instances.disabled=examples.disabled=false;
      sourceBox.readOnly=false;
    }
  },'secondary');
  exampleRow.append(examples,createExample);
  createExample.disabled=true;
  void call('listDefinitions',{library:'builtin'}).then(({items})=>{
    for(const item of items){
      const option=new Option(item.title,item.definitionId);
      option.dataset.version=item.version;
      examples.append(option);
    }
    createExample.disabled=!items.length;
  }).catch(error=>setStatus('读取示例失败。'+failureSummary(error)));

  const sourceLabel = element('label', {class: 'form-field'});
  sourceLabel.append(element('span', {}, '源码'), sourceBox);
  const guide = element('a', {class: 'workbench-guide', href: './automation/docs/api.workbench.md', target: '_blank', rel: 'noopener'}, '组合建模与参数写法');
  const footer = element('div', {class: 'dialog-footer wide'});
  footer.append(preview, discard, apply);
  editor.append(element('summary',{},'编辑源码'),sourceLabel,guide,saveSource);
  const library=createWorkbenchLibrary({element,button,call,write,loadInstances,currentInstance:()=>workbenchId,setStatus});
  root.append(instances,exampleRow,form,status,footer,editor,library.root);
  dialog.append(root);
  void loadInstances().catch(error => setStatus(error.message));
}
