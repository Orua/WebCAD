import {sketchConstraintEntityIds, sketchConstraintLabel, sketchConstraintSymbol} from '../../modeling/profiles/profile-sketch-intent.js';

export function mountSketchConstraintEditor({apply, remove}) {
  const root = document.createElement('section');
  root.className = 'profile-sketch-constraints';
  root.setAttribute('aria-label', '草图约束');
  const title = document.createElement('strong');
  title.textContent = '草图约束';
  const status = document.createElement('p');
  status.className = 'property-footnote';
  status.setAttribute('aria-live', 'polite');
  const controls = document.createElement('div');
  controls.className = 'profile-editor-toolbar';
  const dimensions = document.createElement('div');
  dimensions.className = 'profile-editor-toolbar';
  const list = document.createElement('ul');
  const button = (group, label, click, accessibleLabel = label) => {
    const item = document.createElement('button');
    item.type = 'button';
    item.textContent = label;
    item.setAttribute('aria-label', accessibleLabel);
    item.addEventListener('click', click);
    group.append(item);
    return item;
  };
  let selected, previousContent;
  for (const [type, label] of [['horizontal', '约束为水平'], ['vertical', '约束为竖直'], ['fixPoint', '固定选中线起点']]) {
    button(controls, label, () => apply(type === 'fixPoint'
      ? {type, point: {entityId: selected.id, point: 'start'}, positionMm: selected.startMm}
      : {type, entityId: selected.id}));
  }
  const lengthLabel = document.createElement('label');
  lengthLabel.textContent = '驱动长度 mm ';
  const length = document.createElement('input');
  length.type = 'number';
  length.min = '0';
  length.step = 'any';
  length.setAttribute('aria-label', '驱动长度 mm');
  lengthLabel.append(length);
  dimensions.append(lengthLabel);
  button(dimensions, '应用驱动长度', () => apply({type: 'length', entityId: selected.id, lengthMm: length.valueAsNumber}, {replace: true}));
  root.addEventListener('input', event => event.stopPropagation());
  root.addEventListener('change', event => event.stopPropagation());
  root.append(title, status, controls, dimensions, list);

  function render({entities, entityId, constraints, diagnostics, message}) {
    selected = entities.find(entity => entity.id === entityId);
    const unsupported = entities.some(entity => !['line', 'circle'].includes(entity.type));
    controls.hidden = dimensions.hidden = unsupported || selected?.type !== 'line';
    for (const bar of [controls, dimensions]) bar.style.display = bar.hidden ? 'none' : '';
    const facts = [];
    if (diagnostics) {
      facts.push(diagnostics.underconstrained ? `欠约束 · ${diagnostics.degreesOfFreedom} 个局部自由度` : '局部自由度为 0');
      if (diagnostics.redundantEquationCount) facts.push(`${diagnostics.redundantEquationCount} 个冗余方程（包含路径已共享的端点）`);
    }
    if (message) facts.push(message);
    if (unsupported) facts.push('约束支持独立直线和整圆。参数图形可先转换；含圆弧或样条的草图暂不支持约束求解。');
    else if (!facts.length) facts.push('选一段直线设置驱动尺寸，或在连线时接受捕捉关系。');
    status.textContent = facts.join(' · ');
    const content = JSON.stringify([selected, constraints, entities.map(entity => entity.id)]);
    if (content === previousContent) return;
    previousContent = content;
    if (selected?.type === 'line') {
      const driving = constraints.find(item => item.type === 'length' && item.entityId === selected.id);
      length.value = String(driving?.lengthMm ?? Number(Math.hypot(...selected.endMm.map((value, axis) => value - selected.startMm[axis])).toFixed(6)));
    }
    list.replaceChildren();
    constraints.forEach((constraint, index) => {
      const item = document.createElement('li');
      item.dataset.constraintType = constraint.type;
      if (constraint.id) item.dataset.constraintId = constraint.id;
      const references = sketchConstraintEntityIds(constraint).map(id => {
        const index = entities.findIndex(entity => entity.id === id);
        return index >= 0 ? `图元 ${index + 1}` : id;
      });
      const text = document.createElement('span');
      text.textContent = `${sketchConstraintSymbol(constraint.type)} ${sketchConstraintLabel(constraint.type)} · ${references.join('、')}${constraint.type === 'length' ? ` · ${constraint.lengthMm} mm` : ''} `;
      text.title = sketchConstraintEntityIds(constraint).join('、');
      item.append(text);
      button(item, '移除', () => remove(index), `移除${sketchConstraintLabel(constraint.type)} ${references.join('、')}`);
      list.append(item);
    });
  }
  return {root, render};
}
