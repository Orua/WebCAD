import { cagePointCenter, unitDirection } from '../../modeling/freeform-editor/cage.js';

export function createCageBrushPanel({ element, button, onChange, onAdd, onRemove }) {
  const root = element('div', { class: 'property-form' });
  const fields = {};
  function field(name, label, input) {
    const row = element('label', { class: 'form-field' });
    row.append(element('span', {}, label), input);
    fields[name] = { row, input };
    root.append(row);
    return input;
  }
  function select(name, label, options) {
    const input = element('select', { name });
    for (const [value, text] of options) input.append(element('option', { value }, text));
    return field(name, label, input);
  }
  function number(name, label, initial, constraints = {}) {
    return field(name, label, element('input', { name, type: 'number', value: initial, step: 'any', ...constraints }));
  }
  const mode = select('cageBrushMode', '笔刷类型', [['push', '局部隆起'], ['dent', '局部凹陷'], ['smooth', '平滑'],
    ['flatten', '压平'], ['pinch', '收缩'], ['move', '指定方向雕刻']]);
  number('cageBrushRadius', '影响半径 mm', 10, { min: '0.01' });
  const strength = number('cageBrushStrength', '强度 mm', 0.3, { min: '0' });
  for (const [i, axis] of ['X', 'Y', 'Z'].entries()) {
    number(`cageBrushDirection${axis}`, `方向 ${axis}`, i === 2 ? 1 : 0);
  }
  select('cageBrushFalloff', '衰减', [['smooth', '平滑'], ['linear', '线性']]);
  const mirror = select('cageBrushMirror', '镜像', [['off', '关闭'], ['x', 'YZ 平面'], ['y', 'XZ 平面'], ['z', 'XY 平面']]);
  number('cageBrushMirrorOffset', '镜像平面偏移 mm', 0);
  const protect = field('cageBrushProtectCreases', '保护锐边端点', element('input', {
    name: 'cageBrushProtectCreases', type: 'checkbox',
  }));
  const summary = element('p', { class: 'property-footnote', role: 'status' });
  const actions = element('div', { class: 'dialog-footer' });
  const add = button('添加笔刷到草稿', onAdd, 'secondary');
  const remove = button('撤回草稿末笔', onRemove, 'secondary');
  actions.append(remove, add);
  root.append(summary, actions);
  root.addEventListener('input', onChange);

  function update({ shown, canAdd, added, summaryText, submitting }) {
    root.hidden = !shown;
    const direction = mode.value === 'move' || mode.value === 'flatten';
    for (const axis of ['X', 'Y', 'Z']) fields[`cageBrushDirection${axis}`].row.hidden = !direction;
    fields.cageBrushMirrorOffset.row.hidden = mirror.value === 'off';
    const bounded = ['smooth', 'flatten', 'pinch'].includes(mode.value);
    fields.cageBrushStrength.row.firstElementChild.textContent = bounded ? '强度 0–1' : '强度 mm';
    strength.max = bounded ? '1' : '';
    add.disabled = !canAdd || submitting;
    remove.disabled = !added || submitting;
    summary.textContent = summaryText;
  }

  function read(vertices, ids, pins) {
    const centerMm = cagePointCenter(vertices, ids);
    if (!centerMm) return null;
    function value(key) {
      const input = fields[key].input;
      if (!Number.isFinite(input.valueAsNumber) || !input.validity.valid) throw new Error('检查笔刷数值及允许范围。');
      return input.valueAsNumber;
    }
    strength.max = ['smooth', 'flatten', 'pinch'].includes(mode.value) ? '1' : '';
    const amount = value('cageBrushStrength');
    const radiusMm = value('cageBrushRadius');
    const settings = {
      mode: mode.value === 'dent' ? 'push' : mode.value,
      centerMm, radiusMm, falloff: fields.cageBrushFalloff.input.value,
      ...(pins.size ? { protectVertexIds: [...pins].sort((a, b) => a - b) } : {}),
      ...(protect.checked ? { protectCreaseVertices: true } : {}),
      ...(mirror.value === 'off' ? {} : { mirror: { axis: mirror.value, offsetMm: value('cageBrushMirrorOffset') } }),
    };
    if (mode.value === 'move' || mode.value === 'flatten') {
      const direction = unitDirection(['X', 'Y', 'Z'].map(axis => value(`cageBrushDirection${axis}`)));
      if (mode.value === 'move') settings.deltaMm = direction.map(component => component * amount);
      else settings.planeNormal = direction;
    }
    if (mode.value !== 'move') settings.strength = mode.value === 'dent' ? -amount : amount;
    return settings;
  }

  return { root, read, update };
}