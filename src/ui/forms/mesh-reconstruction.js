import {RECONSTRUCTION_TRIANGLE_LIMIT} from '../../mesh/reconstruction/limits.js';

export function showMeshReconstruction({state, openDialog, closeDialog, element, button, api, execute}) {
  const selected = state.bodies.filter(body => state.selectedIds.includes(body.id) && body.geometryType === 'rawMesh');
  const dialog = openDialog('网格曲面重建', selected.length === 1 ? selected[0].name : '请先选择一个 STL 或原生网格。',
    {returnToSelect: true});
  if (selected.length !== 1) {
    dialog.append(button('关闭', () => closeDialog(false), 'secondary'));
    return;
  }
  dialog.dataset.meshReconstruction = "true";
  const body = selected[0], context = api.createRequestContext();
  const form = element('form', {class: 'property-form'});
  const info = element('p', {class: 'property-callout wide', 'aria-live': 'polite'}, '正在分析网格拓扑…');
  const list = element('div', {class: 'wide'});
  list.style.cssText = 'max-height: min(36vh, 18rem); overflow: auto';
  const number = (name, caption, value, min, max, step = 'any') => {
    const label = element('label', {class: 'form-field wide'});
    const input = element('input', {type: 'number', name, value, min, max, step, required: ''});
    label.append(element('span', {}, caption), input);
    return {label, input};
  };
  const goal = element('select', {name:'surfaceGoal', 'aria-label':'重建目标'});
  goal.append(element('option', {value:'fair'}, '光顺优先'), element('option', {value:'mesh'}, '贴合网格'));
  const goalLabel = element('label', {class:'form-field wide'});
  goalLabel.append(element('span', {}, '重建目标'), goal);
  const tolerance = number('fitToleranceMm', '截面识别公差 (mm)', '.02', '.001', '.05');
  const deviation = number('deviationToleranceMm', '最大采样偏差上限 (mm)', '.02', '.001', '1');
  const rms = number('rmsToleranceMm', '单方向 RMS 上限 (mm)', '.01', '.001', '1');
  const strictLabel = element('label', {class: 'form-field wide'});
  const strict = element('input', {type: 'checkbox', name: 'strictDeviation'});
  strictLabel.append(strict, element('span', {}, '阻断超差候选'));
  const measure = element('input', {type:'checkbox',name:'measureDeviation'});
  const measureLabel = element('label', {class:'form-field wide'});
  measureLabel.append(measure,element('span', {}, '测量双向网格偏差'));
  const dimension = element('details', {class:'wide'});
  dimension.append(element('summary',{},'尺寸对照'),measureLabel,deviation.label,rms.label,strictLabel);
  const reviewLabel = element('label', {class: 'form-field wide'});
  const accept = element('input', {type: 'checkbox', name: 'acceptCandidate'});
  reviewLabel.append(accept, element('span', {}, '确认保留超差或缺件的待验候选'));
  const quality = element('details', {class: 'wide'});
  quality.hidden = true;
  const qualityRows = element('div', {class: 'wide'});
  qualityRows.style.cssText = 'max-height: min(20vh, 12rem); overflow: auto';
  quality.append(element('summary', {}, '曲面与采样明细'), qualityRows);
  const manual = element('details', {class: 'wide'});
  const part = number('sectionComponent', '组件编号', '0', '0', String(RECONSTRUCTION_TRIANGLE_LIMIT-1), '1');
  const sectionOffset = number('sectionOffset', '截面位置 (mm)', '0', '-10000', '10000');
  const sectionAxis = element('select', {name: 'sectionAxis', 'aria-label': '截面法向'});
  for (const axis of ['X', 'Y', 'Z']) sectionAxis.append(element('option', {value: axis}, axis + ' 法向'));
  const contourList = element('select', {name: 'sectionContour', 'aria-label': '源截线'});
  const sectionStatus = element('p', {'aria-live': 'polite'});
  const trace = button('提取截线', traceSection, 'secondary');
  const create = button('创建截面曲线', createSection, 'secondary');
  create.disabled = true;
  manual.append(element('summary', {}, '辅助截面'), part.label, sectionAxis, sectionOffset.label,
    trace, sectionStatus, contourList, create);
  const refinement = element('details', {class: 'wide'});
  const refinementEnabled = element('input', {type: 'checkbox', name: 'refine'});
  const refineLabel = element('label', {class: 'form-field wide'});
  refineLabel.append(refinementEnabled, element('span', {}, '修改圆截面中心线'));
  const componentField = number('componentIndex', '组件编号', '0', '0', String(RECONSTRUCTION_TRIANGLE_LIMIT-1), '1');
  const startField = number('firstStation', '起始站点', '1', '1', '510', '1');
  const endField = number('lastStation', '结束站点', '3', '1', '510', '1');
  const displacement = number('maxDisplacementMm', '最大控制点位移 (mm)', '.005', '.0001', '.05');
  const refineFields = [componentField, startField, endField, displacement];
  refinement.append(element('summary', {}, '局部修顺'), refineLabel, ...refineFields.map(field => field.label));
  const footer = element('div', {class: 'dialog-footer wide'});
  const preview = element('button', {type: 'submit', class: 'primary', disabled: ''}, '预览');
  const apply = button('应用', () => finish(true), 'primary');
  const cancel = button('取消', () => finish(false), 'secondary');
  const adjust = button('调整', () => finish(false, true), 'secondary');
  apply.hidden = true;
  adjust.hidden = true;
  footer.append(cancel, adjust, preview, apply);
  form.append(info, list, goalLabel, tolerance.label, dimension, reviewLabel, manual, refinement, quality, footer);
  dialog.append(form);
  let report, pending, identity, traceResult;
  const inputs = [];
  const showError = error => { info.textContent = error?.message || '未完成，请查看当前工程状态。'; };
  const needsMeasurement = () => goal.value === 'mesh' || measure.checked || strict.checked || refinementEnabled.checked;
  const update = () => {
    preview.disabled = Boolean(pending || identity || !inputs.some(input => input.checked));
    apply.disabled = Boolean(pending || !identity || identity.reviewRequired && !accept.checked);
    adjust.disabled = Boolean(pending || !identity);
    cancel.disabled = Boolean(pending);
    list.querySelectorAll('input').forEach(input => { input.disabled = Boolean(pending || identity) || input.dataset.open === 'true'; });
    for (const input of [goal, tolerance.input, measure, strict, accept, refinementEnabled, trace])
      input.disabled = Boolean(pending || identity);
    for (const input of [deviation.input,rms.input]) input.disabled = Boolean(pending || identity || !needsMeasurement());
    create.disabled = Boolean(pending || identity || !traceResult?.contours[Number(contourList.value)]?.reusable);
    for (const {input} of refineFields)
      input.disabled = Boolean(pending || identity || !refinementEnabled.checked);
  };
  const command = (action, args) => execute({context, idempotencyKey: crypto.randomUUID(), action, args});
  function invalidateSection() {
    traceResult = null;
    contourList.replaceChildren();
    update();
  }
  [part.input, sectionAxis, sectionOffset.input].forEach(input => input.addEventListener('change', invalidateSection));
  contourList.addEventListener('change', update);
  async function traceSection() {
    if (!report || pending || identity || !part.input.reportValidity() || !sectionOffset.input.reportValidity()) return;
    invalidateSection();
    pending = true;
    update();
    try {
      const result = await api.inspectMeshReconstruction({context, bodyId: body.id, geometryHash: report.geometryHash,
        componentIndex: part.input.valueAsNumber,
        section: {axis: sectionAxis.value, positionMm: sectionOffset.input.valueAsNumber}, showInView: true});
      if (result.error) throw result.error;
      traceResult = result.section;
      for (const [index, contour] of traceResult.contours.entries())
        contourList.append(element('option', {value: String(index)},
          (contour.closed ? '闭合' : '开放') + '截线 ' + (index + 1) + ' · ' + contour.pointCount + ' 点'));
      sectionStatus.textContent = traceResult.status === 'ambiguous' ? '截面遇到共面或分支，请调整平面。'
        : traceResult.status === 'empty' ? '该组件在此位置无截线。'
          : '已定位 ' + traceResult.contours.length + ' 条截线。最多用 64 个原采样点创建曲线。';
    } catch (error) {
      sectionStatus.textContent = error.message;
    } finally {
      pending = false;
      update();
    }
  }
  async function createSection() {
    const contour = traceResult?.contours[Number(contourList.value)];
    if (!contour?.reusable || pending || identity) return;
    pending = true;
    update();
    try {
      const op = api.getTool({id: 'spatialSpline'});
      const result = await command('feature.add', {op: op.id, opVersion: op.version, schemaHash: op.schemaHash, refs: [],
        name: body.name + ' 的 ' + traceResult.axis + ' 截线',
        params: {points: contour.pointsMm, closed: contour.closed, method: 'interpolate'}});
      if (result.error) throw result.error;
      if (result.status !== 'committed') throw new Error('未提交截面曲线。');
      dialog._onClose = null;
      closeDialog(false);
    } catch (error) {
      sectionStatus.textContent = error.message;
    } finally {
      pending = false;
      update();
    }
  }

  async function finish(commit, keepOpen = false) {
    if (pending) return;
    try {
      pending = true;
      update();
      if (identity) {
        const out = await command(commit ? 'preview.commit' : 'preview.cancel', {previewId: identity.previewId, expectedGeneration: identity.expectedGeneration});
        if (out.error) throw out.error;
        identity = null;
      }
      if (keepOpen) {
        preview.hidden = false;
        adjust.hidden = true;
        quality.hidden = true;
        apply.hidden = true;
        return;
      }
      dialog._onClose = null;
      closeDialog(false);
    } catch (error) {
      showError(error);
    } finally {
      pending = false;
      update();
    }
  }
  dialog._onClose = () => {
    if (identity && !pending) void command('preview.cancel', {previewId: identity.previewId, expectedGeneration: identity.expectedGeneration});
  };
  api.inspectMeshReconstruction({context, bodyId: body.id, showInView: true}).then(result => {
    if (!dialog.isConnected) return;
    if (result.error) throw result.error;
    report = result;
    info.textContent = '共 ' + result.candidateCount + ' 个组件 · 边界 ' + result.boundaryEdges +
      ' · 非流形边 ' + result.nonManifoldEdges + ' · 已分离接触壳 ' + result.separatedContactShells +
      (result.componentsTruncated ? '。当前仅列出前 ' + result.componentLimit + ' 个组件。' : '');
    for (const row of result.components) {
      const item = element('label', {class: 'form-field wide'});
      const input = element('input', {type: 'checkbox', value: String(row.index)});
      input.checked = row.closed;
      input.dataset.open = String(!row.closed);
      inputs.push(input);
      const center = row.bounds.min.map((v, i) => ((v + row.bounds.max[i]) / 2).toFixed(2)).join(', ');
      item.append(input, element('span', {}, '组件 ' + row.index + ' · ' + row.triangleCount + ' 面 · ' +
        (row.recoveredContact ? '接触边已分离' : row.closed ? '闭合' : '边界未解决') + ' · [' + center + '] mm'));
      list.append(item);
    }
    update();
  }).catch(showError);
  list.addEventListener('change', update);
  goal.addEventListener('change', () => { dimension.open = goal.value === 'mesh'; update(); });
  for (const input of [refinementEnabled, measure, strict]) input.addEventListener('change', update);
  update();
  form.addEventListener('submit', async event => {
    event.preventDefault();
    if (pending || identity || !report) return;
    const components = inputs.filter(input => input.checked).map(input => Number(input.value));
    if (!components.length) return;
    pending = true;
    update();
    try {
      const card = api.getTool({id: 'meshReconstruct'});
      const params = {geometryHash: report.geometryHash, components, surfaceGoal: goal.value, fitToleranceMm: tolerance.input.valueAsNumber,
        acceptCandidate: accept.checked};
      if (needsMeasurement()) Object.assign(params,{deviationToleranceMm:deviation.input.valueAsNumber,
        rmsToleranceMm:rms.input.valueAsNumber,strictDeviation:strict.checked});
      if (refinementEnabled.checked)
        params.refine = Object.fromEntries(refineFields.map(({input}) => [input.name, input.valueAsNumber]));
      const result = await command('preview.start', {
        op: card.id, opVersion: card.version, schemaHash: card.schemaHash, refs: [body.id], params});
      if (result.error) throw result.error;
      if (!result.previewId) throw new Error('未返回可应用的预览。');
      identity = {previewId: result.previewId, expectedGeneration: result.generation};
      if (!dialog.isConnected) {
        await command('preview.cancel', identity);
        identity = null;
        return;
      }
      const scope = result.preview.scope;
      identity.reviewRequired = scope.assessment.reasons.length > 0;
      const fairParts = scope.parts.filter(p => p.construction.method === 'fair-section-skin');
      const groups = new Map(fairParts.map(p => [p.construction.joinedComponents.join(','),p.construction.joinedComponents]));
      const joins = [...groups.values()].reduce((n,indices) => n+indices.length-1,0);
      info.textContent = '已重建 ' + scope.rebuilt + ' / ' + scope.requested + ' 个所选组件。' +
        (joins ? joins + ' 道分段接缝共用光顺母面。' : '') +
        (scope.assessment.unresolvedCount ? scope.assessment.unresolvedCount + ' 个组件需辅助重建。' : '') +
        (scope.assessment.unselectedCount ? scope.assessment.unselectedCount + ' 个组件未选。' : '') +
        (identity.reviewRequired ? '请复核待验项。' : goal.value === 'fair' ? '光顺结果可应用。' : '所选组件已完成采样检查。');
      qualityRows.replaceChildren();
      for (const part of scope.parts) {
        const {construction:c, deviation:d} = part;
        const details = ['组件 ' + part.index];
        if (c.method === 'fair-section-skin') {
          details.push('三次光顺曲面', '站点最大调整 ' + c.maxStationMoveMm.toFixed(3) + ' mm');
          for (const seam of c.joins || []) if (seam.from === part.index)
            details.push('接组件 ' + seam.to + '，法向差 ' + seam.g1MaxDeg.toFixed(4) + '°');
        } else if (c.method === 'periodic-section-skin') details.push('双向周期曲面', c.sourceStationCount + ' 道截面');
        else if (c.method === 'polar-revolution') details.push('带顶点的旋转曲面');
        if (part.quality) details.push(part.quality.closedShellCount + ' 个闭壳');
        if (d) {
          for (const [label,row] of [['原网格→曲面',d.sourceToBrep],['曲面→原网格',d.brepToSource]]) {
            details.push(label + ' ' + [row.maxMm,row.rmsMm,row.p95Mm].map(x=>x.toFixed(4)).join(' / '));
          }
          details.push('采样面 ' + d.sampling.sampledFaces + '/' + d.sampling.totalBrepFaces);
          if (scope.assessment.rmsExceededParts.includes(part.index)) details.push('RMS 超差');
          if (c.circleResolution) details.push('截面弦差 ' + c.circleResolution.maxNominalChordSagMm.toFixed(4) + ' mm');
        }
        qualityRows.append(element('p', {}, details.join(' · ')));
      }
      if (scope.parts.some(p=>p.deviation)) qualityRows.prepend(element('p', {}, '双向最大值 / RMS / P95，单位 mm。'));
      quality.hidden = false;
      apply.hidden = false;
      adjust.hidden = false;
      preview.hidden = true;
    } catch (error) {
      showError(error);
    } finally {
      pending = false;
      update();
    }
  });
}
