import { getOperation } from '../../operation-registry.js';
import { evaluateNamedParameters, NAMED_PARAMETER_LIMITS } from '../../named-parameters.js';

const dimensions = {
  box: { width: '宽度', depth: '进深', height: '高度' },
  profileExtrude: { distanceMm: '拉伸距离', allowanceMm: '穿透余量' },
  faceHole: { radius: '孔半径', depth: '孔深' },
  hole: { radius: '孔半径', depth: '孔深', x: '孔中心 X', y: '孔中心 Y', z: '孔中心 Z' },
  multiHole: { radius: '孔半径', depth: '孔深' },
  chamfer: { distance: '倒角距离', distance2: '第二侧距离' },
  fillet: { radius: '圆角半径' },
};
const sketchFields = {
  line: ['startMm', 'endMm'],
  arc3: ['startMm', 'midMm', 'endMm'],
  circle: ['centerMm', 'diameterMm'],
  rectangle: ['originMm', 'widthMm', 'heightMm'],
  roundedRectangle: ['originMm', 'widthMm', 'heightMm', 'cornerRadiusMm'],
  capsule: ['originMm', 'widthMm', 'heightMm'],
};
const sketchLabels = {
  startMm: '起点', midMm: '中间点', endMm: '终点', centerMm: '圆心', diameterMm: '直径',
  originMm: '起始角点', widthMm: '宽度', heightMm: '高度', cornerRadiusMm: '圆角半径',
};
const axes = ['X', 'Y', 'Z'];
const forbidden = new Set(['__proto__', 'prototype', 'constructor']);
const numericLiteral = /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?$/i;
const identifier = /^[A-Za-z_][A-Za-z0-9_]{0,59}$/;

export function listBindableParameterFields(feature) {
  const { params, op } = feature;
  if (!params || (!Object.hasOwn(dimensions, op) && !['sketchProfile', 'subdBody'].includes(op))) return [];
  const schema = getOperation(op).inputSchema.properties;
  const fields = [];
  function add(path, label, value, contract, unit = 'mm') {
    if (Number.isFinite(value) && ['number', 'integer'].includes(contract?.type)) fields.push({ path, label, value, unit });
  }
  function vector(path, label, values, contract) {
    if (!Array.isArray(values)) return;
    const size = Math.min(contract?.maxItems ?? axes.length, axes.length);
    values.slice(0, size).forEach((value, i) => add(`${path}.${i}`, `${label} ${axes[i]}`, value, contract?.items));
  }

  for (const [key, label] of Object.entries(dimensions[op] ?? {})) add(key, label, params[key], schema[key]);
  if (op === 'faceHole') vector('point', '孔中心', params.point, schema.point);
  if (op === 'multiHole') params.points?.forEach((points, i) => vector(`points.${i}`, `孔 ${i + 1} 中心`, points, schema.points.items));

  if (op === 'sketchProfile') {
    params.entities?.forEach((entity, i) => {
      for (const key of sketchFields[entity.type] ?? []) {
        const contract = schema.entities.items.properties[key];
        const path = `entities.${i}.${key}`, label = `图元 ${i + 1} · ${sketchLabels[key]}`;
        if (contract?.type === 'array') vector(path, label, entity[key], contract);
        else add(path, label, entity[key], contract);
      }
    });
  }
  if (op === 'subdBody' && params.cage) {
    const { cage } = params;
    if (cage.template) {
      const template = schema.cage.oneOf.find(item => item.properties.template?.const === cage.template);
      for (const [key, contract] of Object.entries(template?.properties ?? {})) {
        if (key === 'shapeVersion' || key.endsWith('Deg')) continue;
        const unit = key.endsWith('Mm') ? 'mm' : 'scalar';
        add(`cage.${key}`, contract.description ?? key, cage[key], contract, unit);
      }
    } else {
      const explicit = schema.cage.oneOf.find(item => item.properties.vertices);
      cage.vertices?.forEach((vertex, i) => vector(`cage.vertices.${i}`, `控制点 ${i + 1}`, vertex, explicit.properties.vertices.items));
    }
  }
  return fields;
}

function definitionValue(text, name, unit) {
  if (!text) throw new Error(`请为 ${name} 输入数值或表达式。`);
  if (!numericLiteral.test(text)) return { value: text, unit };
  const value = Number(text);
  if (!Number.isFinite(value) || (value === 0 && /[1-9]/.test(text.split(/[eE]/, 1)[0]))) {
    throw new Error(`${name} 的数值超出可表示范围。`);
  }
  return { value, unit };
}

/** An explicit deletion is separate from blank input. Unchanged data stays out of the transaction. */
export function buildParameterEditorPatch(state, { definitions, bindingRows }) {
  const original = state.parameters ?? {};
  const parameters = new Map(), names = new Set();
  for (const row of definitions) {
    const name = row.name.trim(), text = row.text.trim();
    if (!name && !text && !row.removed && !row.originalName) continue;
    if (!identifier.test(name) || forbidden.has(name)) throw new Error('参数名须以英文字母或下划线开头，最多 60 个字符。');
    if (names.has(name)) throw new Error(`参数名 ${name} 重复。`);
    names.add(name);
    if (row.removed) {
      if (Object.hasOwn(original, name)) parameters.set(name, null);
      continue;
    }
    const previous = Object.hasOwn(original, name) ? original[name] : undefined;
    const current = row.originalName === name && previous && text === String(previous.value).trim()
      ? { value: previous.value, unit: row.unit } : definitionValue(text, name, row.unit);
    if (previous?.value !== current.value || previous?.unit !== current.unit) parameters.set(name, current);
  }
  const prospective = new Map(Object.entries(original));
  for (const [name, value] of parameters) {
    if (value === null) prospective.delete(name);
    else prospective.set(name, value);
  }
  evaluateNamedParameters(Object.fromEntries(prospective));

  const features = new Map((state.features ?? []).map(feature => [feature.id, feature]));
  const changes = new Map(), visited = new Map(), allowed = new Map();
  for (const row of bindingRows) {
    const feature = features.get(row.featureId);
    if (!feature) throw new Error('绑定的特征已变化，请重新打开参数表。');
    if (!visited.has(row.featureId)) visited.set(row.featureId, new Set());
    if (visited.get(row.featureId).has(row.path)) throw new Error(`字段 ${row.path} 重复绑定。`);
    visited.get(row.featureId).add(row.path);
    const existing = feature.expressions && Object.hasOwn(feature.expressions, row.path);
    const previous = existing ? feature.expressions[row.path] : undefined;
    const expression = row.removed ? null : row.expression.trim();
    if ((row.removed && !existing) || (!row.removed && typeof previous === 'string' && expression === previous.trim())) continue;
    if (!row.removed) {
      if (!allowed.has(row.featureId)) allowed.set(row.featureId, new Set(listBindableParameterFields(feature).map(field => field.path)));
      if (!allowed.get(row.featureId).has(row.path)) throw new Error(`字段 ${row.path} 只能解除原有绑定。`);
      if (!expression) throw new Error(`请为 ${feature.name ?? feature.op} 的字段输入表达式，或明确解除绑定。`);
      if (expression.length > NAMED_PARAMETER_LIMITS.expressionLength) throw new Error('绑定表达式最多 256 个字符。');
    }
    if (!changes.has(row.featureId)) changes.set(row.featureId, new Map());
    changes.get(row.featureId).set(row.path, expression);
  }
  return { parameters: Object.fromEntries(parameters), bindings: Object.fromEntries(
    [...changes].map(([id, fields]) => [id, Object.fromEntries(fields)]),
  ) };
}