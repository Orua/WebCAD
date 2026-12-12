export function showMeshReconstruction({state, openDialog, closeDialog, element, button, api, execute}) {
  const selected = state.bodies.filter(body => state.selectedIds.includes(body.id) && body.geometryType === 'rawMesh');
  const dialog = openDialog('网格曲面重建', selected.length === 1 ? selected[0].name : '请先选择一个 STL 或原生网格。');
  if (selected.length !== 1) {
    dialog.append(button('关闭', () => closeDialog(false), 'secondary'));
    return;
  }
  const body = selected[0], context = api.createRequestContext();
  const form = element('form', {class: 'property-form'});
  const info = element('p', {class: 'property-callout wide', 'aria-live': 'polite'}, '正在分析网格拓扑…');
  const list = element('div', {class: 'wide'});
  list.style.cssText = 'max-height: min(36vh, 18rem); overflow: auto';
  const label = element('label', {class: 'form-field wide'});
  const tolerance = element('input', {type: 'number', name: 'fitToleranceMm', value: '.02', min: '.001', max: '.05', step: 'any', required: ''});
  label.append(element('span', {}, '识别公差 (mm)'), tolerance);
  const footer = element('div', {class: 'dialog-footer wide'});
  const preview = element('button', {type: 'submit', class: 'primary', disabled: ''}, '预览');
  const apply = button('应用', () => finish(true), 'primary');
  const cancel = button('取消', () => finish(false), 'secondary');
  apply.hidden = true;
  footer.append(cancel, preview, apply);
  form.append(info, list, label, footer);
  dialog.append(form);
  let report, pending, identity;
  const inputs = [];
  const showError = error => { info.textContent = error?.message || '未完成，请查看当前工程状态。'; };
  const update = () => {
    preview.disabled = Boolean(pending || identity || !inputs.some(input => input.checked));
    apply.disabled = Boolean(pending || !identity);
    cancel.disabled = Boolean(pending);
    list.querySelectorAll('input').forEach(input => { input.disabled = Boolean(pending || identity) || input.dataset.open === 'true'; });
    tolerance.disabled = Boolean(pending || identity);
  };
  const command = (action, args) => execute({context, idempotencyKey: crypto.randomUUID(), action, args});
  async function finish(commit) {
    if (pending) return;
    try {
      pending = true;
      update();
      if (identity) {
        const out = await command(commit ? 'preview.commit' : 'preview.cancel', identity);
        if (out.error) throw out.error;
        identity = null;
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
    if (identity && !pending) void command('preview.cancel', identity);
  };
  api.inspectMeshReconstruction({context, bodyId: body.id}).then(result => {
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
  form.addEventListener('submit', async event => {
    event.preventDefault();
    if (pending || identity || !report) return;
    const components = inputs.filter(input => input.checked).map(input => Number(input.value));
    if (!components.length) return;
    pending = true;
    update();
    try {
      const card = api.getTool({id: 'meshReconstruct'});
      const result = await command('preview.start', {op: card.id, opVersion: card.version, schemaHash: card.schemaHash,
        refs: [body.id], params: {geometryHash: report.geometryHash, components, fitToleranceMm: tolerance.valueAsNumber}});
      if (result.error) throw result.error;
      if (!result.previewId) throw new Error('未返回可应用的预览。');
      identity = {previewId: result.previewId, expectedGeneration: result.generation};
      if (!dialog.isConnected) {
        await command('preview.cancel', identity);
        identity = null;
        return;
      }
      const scope = result.preview.scope;
      info.textContent = '已重建 ' + scope.rebuilt + ' / ' + scope.requested + ' 个所选组件。原网格保留。';
      apply.hidden = false;
      preview.hidden = true;
    } catch (error) {
      showError(error);
    } finally {
      pending = false;
      update();
    }
  });
}
