import { buildParameterEditorPatch, listBindableParameterFields } from '../../modeling/freeform-editor/parameter-fields.js';

function field(element, caption, control) {
  const label = element('label', { class: 'form-field' });
  label.append(element('span', {}, caption), control);
  return label;
}

export function showParameterEditor({ state, openDialog, closeDialog, element, button, onApply }) {
  const dialog = openDialog('命名参数', '给尺寸起一个英文名，例如 plateWidth。字段绑定可用参数名或表达式，例如 plateWidth/2。');
  const form = element('form', { 'data-parameter-form': '', class: 'property-form parameter-editor' });
  const definitions = element('fieldset', { class: 'property-form parameter-definitions' });
  const bindings = element('fieldset', { class: 'property-form parameter-bindings' });
  const definitionsList = element('div', { class: 'property-form' });
  const bindingsList = element('div', { class: 'property-form' });
  const error = element('p', { class: 'form-error', role: 'alert' });
  const footer = element('div', { class: 'dialog-footer' });
  const definitionRows = [], activeBindings = new Map();
  const featureFields = new Map();
  const features = new Map();
  let submitting = false;

  function addDefinition(originalName = '', definition = { value: '', unit: 'mm' }) {
    const row = element('div', { class: 'parameter-row' });
    const name = element('input', { value: originalName, placeholder: 'plateWidth', maxlength: '60' });
    name.readOnly = !!originalName;
    const value = element('input', { name: originalName || 'newParameter', value: String(definition.value), placeholder: '40 或 length/2' });
    if (!originalName) name.addEventListener('input', () => { value.name = name.value.trim() || 'newParameter'; });
    const unit = element('select', {});
    unit.append(element('option', { value: 'mm' }, '毫米'), element('option', { value: 'scalar' }, '无单位'));
    unit.value = definition.unit;
    const item = { originalName, name, value, unit, removed: false };
    const action = button('删除参数', () => {
      if (!originalName) {
        definitionRows.splice(definitionRows.indexOf(item), 1);
        row.remove();
        return;
      }
      item.removed = !item.removed;
      row.classList.toggle('parameter-row-removed', item.removed);
      name.disabled = value.disabled = unit.disabled = item.removed;
      action.textContent = item.removed ? '保留参数' : '删除参数';
    }, 'secondary');

    row.append(field(element, '参数名', name), field(element, '值或表达式', value), field(element, '单位', unit), action);
    const evaluated = state.parameterValues?.[originalName];
    if (Number.isFinite(evaluated?.value) && typeof definition.value === 'string') {
      row.append(element('span', { class: 'property-footnote' }, `当前值 ${evaluated.value}${evaluated.unit === 'mm' ? ' mm' : ''}`));
    }
    definitionRows.push(item);
    definitionsList.append(row);
    return name;
  }

  definitions.append(element('legend', {}, '参数定义'), definitionsList,
    button('添加参数', () => addDefinition().focus(), 'secondary'));
  for (const [name, definition] of Object.entries(state.parameters ?? {})) addDefinition(name, definition);

  for (const feature of state.features ?? []) {
    const fields = new Map(listBindableParameterFields(feature).map(item => [item.path, item]));
    const existing = Object.entries(feature.expressions ?? {});
    if (!fields.size && !existing.length) continue;
    features.set(feature.id, feature);
    featureFields.set(feature.id, fields);
    activeBindings.set(feature.id, new Map(existing.map(([path, expression]) => [path, { path, expression, removed: false, existing: true }])));
  }
  const featureSelect = element('select', { name: 'parameterBindingFeature' });
  const fieldSelect = element('select', { name: 'parameterBindingField' });
  for (const feature of features.values()) featureSelect.append(element('option', { value: feature.id }, feature.name || feature.id));

  function drawAvailableFields() {
    const id = featureSelect.value, rows = activeBindings.get(id);
    const selected = fieldSelect.value;
    fieldSelect.replaceChildren(element('option', { value: '' }, '选择可绑定字段'));
    for (const [path, item] of featureFields.get(id) ?? []) {
      if (rows.has(path) && !rows.get(path).removed) continue;
      const unit = item.unit === 'mm' ? ' mm' : '';
      fieldSelect.append(element('option', { value: path }, `${item.label}（${item.value}${unit}）`));
    }
    if ([...fieldSelect.options].some(option => option.value === selected)) fieldSelect.value = selected;
    addBinding.disabled = !fieldSelect.value;
  }

  function drawBindingRows(focusPath = null) {
    bindingsList.replaceChildren();
    const id = featureSelect.value, rows = activeBindings.get(id);
    const fields = featureFields.get(id);
    for (const [path, item] of rows ?? []) {
      const descriptor = fields.get(path), label = descriptor?.label ?? `旧绑定 · ${path}`;
      const row = element('div', { class: 'parameter-row parameter-binding-row' });
      const expression = element('input', { name: 'parameterBindingExpression', value: item.expression, maxlength: '256', placeholder: '例如 plateWidth/2' });
      expression.readOnly = !descriptor;
      expression.disabled = item.removed;
      row.classList.toggle('parameter-row-removed', item.removed);
      expression.title = path;
      expression.addEventListener('input', () => { item.expression = expression.value; });
      const remove = button(item.removed ? '保留绑定' : '解除绑定', () => {
        if (!item.existing) rows.delete(path);
        else item.removed = !item.removed;
        drawBindingRows();
        drawAvailableFields();
      }, 'secondary');
      remove.setAttribute('aria-label', `${item.removed ? '保留绑定' : '解除绑定'} · ${label}`);
      row.append(field(element, label, expression), remove);
      if (!descriptor) row.append(element('p', { class: 'property-footnote' }, '此旧字段可以解除绑定。'));
      bindingsList.append(row);
      if (path === focusPath) expression.focus();
    }
  }

  const addBinding = button('添加字段绑定', () => {
    const id = featureSelect.value, path = fieldSelect.value, rows = activeBindings.get(id);
    if (!rows || !featureFields.get(id)?.has(path)) return;
    const old = rows.get(path);
    if (old) old.removed = false;
    else rows.set(path, { path, expression: '', removed: false, existing: false });
    drawBindingRows(path);
    drawAvailableFields();
  }, 'secondary');
  bindings.append(element('legend', {}, '特征字段绑定'));
  if (features.size) {
    bindings.append(field(element, '特征', featureSelect), field(element, '可绑定字段', fieldSelect), addBinding, bindingsList);
    featureSelect.addEventListener('change', () => { drawBindingRows(); drawAvailableFields(); });
    fieldSelect.addEventListener('change', () => { addBinding.disabled = !fieldSelect.value; });
    drawBindingRows();
    drawAvailableFields();
  } else bindings.append(element('p', { class: 'property-footnote' }, '工程中暂无可绑定的尺寸字段。'));

  const apply = button('应用参数', null, 'primary');
  apply.type = 'submit';
  const cancel = button('取消', () => closeDialog(), 'secondary');
  footer.append(cancel, apply);
  form.append(definitions, bindings, error, footer);
  form.addEventListener('submit', async event => {
    event.preventDefault();
    if (submitting) return;
    error.textContent = '';
    try {
      const patch = buildParameterEditorPatch(state, {
        definitions: definitionRows.map(item => ({
          originalName: item.originalName, name: item.name.value, text: item.value.value, unit: item.unit.value, removed: item.removed,
        })),
        bindingRows: [...activeBindings].flatMap(([featureId, rows]) =>
          [...rows.values()].map(item => ({ ...item, featureId }))),
      });
      submitting = definitions.disabled = bindings.disabled = apply.disabled = cancel.disabled = true;
      if (Object.keys(patch.parameters).length || Object.keys(patch.bindings).length) {
        const result = await onApply(patch);
        if (result === false || (result?.status && result.status !== 'committed')) {
          throw new Error(result?.error?.message || '参数更新未完成，请检查输入后重试。');
        }
      }
      if (dialog.isConnected) closeDialog();
    } catch (failure) {
      const missing = failure.message?.match(/^Undefined parameter: (.+)\.$/);
      error.textContent = missing ? '参数 '+missing[1]+' 尚未定义或仍被引用，请保留定义或先解除对应绑定。' :
        failure.code==='PARAM_CYCLE' ? '参数之间存在循环引用，请检查表达式。' :
        failure.code==='PARAM_UNIT_MISMATCH' ? '表达式的单位与目标字段不一致，请核对毫米与无单位数值。' :
        failure.message || String(failure);
    } finally {
      submitting = definitions.disabled = bindings.disabled = apply.disabled = cancel.disabled = false;
    }
  });
  dialog.append(form);
  return dialog;
}