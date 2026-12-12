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
  const tolerance = number('fitToleranceMm', '截面识别公差 (mm)', '.02', '.001', '.05');
  const deviation = number('deviationToleranceMm', '与原三角面的采样公差 (mm)', '.02', '.001', '1');
  const strictLabel = element('label', {class: 'form-field wide'});
  const strict = element('input', {type: 'checkbox', name: 'strictDeviation'});
  strictLabel.append(strict, element('span', {}, '阻断超差候选'));
  const reviewLabel = element('label', {class: 'form-field wide'});
  const accept = element('input', {type: 'checkbox', name: 'acceptCandidate'});
  reviewLabel.append(accept, element('span', {}, '确认保留超差或缺件的待验候选'));
  const quality = element('details', {class: 'wide'});
  quality.hidden = true;
  const qualityRows = element('div', {class: 'wide'});
  qualityRows.style.cssText = 'max-height: min(20vh, 12rem); overflow: auto';
  quality.append(element('summary', {}, '偏差明细'), qualityRows);
  const manual = element('details', {class: 'wide'});
  const part = number('sectionComponent', '组件编号', '0', '0', '60000', '1');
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
  const componentField = number('componentIndex', '组件编号', '0', '0', '60000', '1');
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
  form.append(info, list, tolerance.label, deviation.label, strictLabel, reviewLabel, manual, refinement, quality, footer);
  dialog.append(form);
  let report, pending, identity, traceResult;
  const inputs = [];
  const showError = error => { info.textContent = error?.message || '未完成，请查看当前工程状态。'; };
  const update = () => {
    preview.disabled = Boolean(pending || identity || !inputs.some(input => input.checked));
    apply.disabled = Boolean(pending || !identity || identity.reviewRequired && !accept.checked);
    adjust.disabled = Boolean(pending || !identity);
    cancel.disabled = Boolean(pending);
    list.querySelectorAll('input').forEach(input => { input.disabled = Boolean(pending || identity) || input.dataset.open === 'true'; });
    for (const input of [tolerance.input, deviation.input, strict, accept, refinementEnabled, trace])
      input.disabled = Boolean(pending || identity);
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
    info.textContent = '边界 ' + result.boundaryEdges + ' · 非流形边 ' + result.nonManifoldEdges +
      ' · 已找到可分离的接触壳 ' + result.separatedContactShells;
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
  refinementEnabled.addEventListener('change', update);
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
      const params = {geometryHash: report.geometryHash, components, fitToleranceMm: tolerance.input.valueAsNumber,
        deviationToleranceMm: deviation.input.valueAsNumber, strictDeviation: strict.checked, acceptCandidate: accept.checked};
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
      const rows = scope.parts.flatMap(({deviation}) => [deviation.sourceToBrep, deviation.brepToSource]);
      const worst = Math.max(...rows.map(row => row.maxMm));
      const over = rows.reduce((sum, row) => sum + row.overToleranceCount, 0);
      const unmeasured = scope.parts.reduce((count, part) => count + part.deviation.sampling.unmeasuredFaceCount, 0);
      info.textContent = '已重建 ' + scope.rebuilt + ' / ' + scope.requested + ' 个所选组件。最大采样偏差 ' +
        worst.toFixed(4) + ' mm · ' + over + ' 个超差点 · ' + unmeasured + ' 个未采样曲面 · ' +
        scope.assessment.unresolvedCount + ' 个未重建组件 · ' + scope.assessment.unselectedCount + ' 个未选组件。' +
        (identity.reviewRequired ? '待验候选。需调整参数或明确确认保留。' : '当前选区已完成采样检查。');
      qualityRows.replaceChildren();
      for (const part of scope.parts) {
        const cells = [part.deviation.sourceToBrep, part.deviation.brepToSource].map(row =>
          [row.maxMm, row.rmsMm, row.p95Mm].map(value => value.toFixed(4)).join(' / '));
        qualityRows.append(element('p', {}, '组件 ' + part.index + ' · 原网格→曲面 ' + cells[0] +
          ' · 曲面→原网格 ' + cells[1] + ' · 面采样 ' + part.deviation.sampling.sampledFaces + '/' + part.deviation.sampling.totalBrepFaces));
      }
      qualityRows.prepend(element('p', {}, '最大值 / 均方根 / P95，单位 mm'));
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
