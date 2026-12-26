export {applyCageTopology} from '../../modeling/freeform-editor/topology-edit.js';

const actions = [
  { id: 'insert', label: '插入边环', selection: 'edge', amount: 0.5, field: '插入比例 0–1' },
  { id: 'slide', label: '滑动边环', selection: 'edge', amount: 0.15, field: '滑动比例 -1–1' },
  { id: 'subdivide', label: '局部四边细分', selection: 'face', amount: 0.5, field: '内收比例 0–1' },
  { id: 'extrude', label: '挤出控制面', selection: 'face', amount: 2, field: '沿外法向的距离 mm' },
  { id: 'crease', label: '锐边权重', selection: 'edge', amount: 0.6, field: '锐边权重 0–1' },
  { id: 'boundary', label: '调整锐边边界', selection: 'edge', amount: 1, field: '移动距离 mm', axis: true },
  { id: 'symmetry', label: '对称控制笼', amount: 0.01, field: '配对距离容差 mm', axis: true, plane: true },
  { id: 'weld', label: '焊接两个控制点', selection: 'vertex', amount: 0.01, field: '焊接距离容差 mm' },
];

export function createCageTopologyPanel({ element, button, selectKind, onApply }) {
  const root = element('div', { class: 'property-form' });
  function row(label, input) {
    const wrapper = element('label', { class: 'form-field' });
    wrapper.append(element('span', {}, label), input);
    root.append(wrapper);
    return wrapper;
  }
  const mode = element('select', { name: 'cageTopologyAction' });
  actions.forEach(({ id, label }) => mode.append(element('option', { value: id }, label)));
  row('拓扑操作', mode);
  const amount = element('input', { name: 'cageTopologyAmount', type: 'number', step: 'any' });
  const amountRow = row(actions[0].field, amount);
  const axis = element('select', { name: 'cageTopologyAxis' });
  for (const value of ['x', 'y', 'z']) axis.append(element('option', { value }, value.toUpperCase()));
  const axisRow = row('轴向', axis);
  const offset = element('input', { name: 'cageTopologyOffset', type: 'number', step: 'any', value: 0 });
  const offsetRow = row('镜像平面偏移 mm', offset);
  const apply = button('调整拓扑草稿', () => onApply(current(), amount.valueAsNumber, axis.value, offset.valueAsNumber), 'secondary');
  root.append(apply);

  function current() { return actions.find(action => action.id === mode.value); }
  function enter() { if (current().selection) selectKind(current().selection); }
  function sync() {
    const action = current();
    amountRow.firstElementChild.textContent = action.field;
    amount.value = action.amount;
    axisRow.hidden = !action.axis;
    offsetRow.hidden = !action.plane;
  }
  mode.addEventListener('change', () => { sync(); enter(); });
  sync();
  return {
    root, enter,
    update({ shown, submitting }) {
      root.hidden = !shown;
      apply.disabled = submitting;
    },
  };
}
