import {cloneAssetDocument} from './mesh/mesh-assets.js';
import { evaluateExpression } from './parameter-calculator.js';
import { getOperation, migratedOperationIds, normalizeOperationParams } from './operation-registry.js';
import { assertJsonValue, validateSchema, canonicalJson } from './contracts/operation-schema.js';
import { assertHistoryEditSafe } from './history-edit-safety.js';

export const NAMED_PARAMETER_LIMITS = Object.freeze({ parameters: 128, nameLength: 60,
  dependencyDepth: 64, featureExpressions: 256, documentExpressions: 2048, expressionLength: 256, pathLength: 150 });
const forbidden = new Set(['__proto__', 'prototype', 'constructor']);
const reserved = new Set(['pi', 'sqrt', 'abs', 'sin', 'cos', 'tan', 'min', 'max']);
const units = new Set(['mm', 'scalar']);
const scalarFields = new Set(['scale', 'count', 'direction']);
const angularFields = new Set(['angle', 'startAngle', 'endAngle', 'draftAngle', 'rx', 'ry', 'rz']);
const topologyFields = new Set(['faceId', 'faceIds', 'edgeIds', 'solidIndex']);

export class NamedParameterError extends Error {
  constructor(code, path, message) {
    super(message);
    this.name = 'NamedParameterError';
    Object.assign(this, { code, path, retryable: false,
      recoveryAction: code === 'UNSAFE_LEGACY_REFERENCE' ? 'RESELECT_TOPOLOGY' : 'CORRECT_PARAMETERS' });
  }
}
const fail = (code, path, message) => { throw new NamedParameterError(code, path, message); };
const object = (value, path) => {
  if (!value || Array.isArray(value) || ![Object.prototype, null].includes(Object.getPrototypeOf(value))) {
    fail('PARAM_SCHEMA_INVALID', path, 'Expected a plain object.');
  }
};
const quantity = (value, unit) => ({ value, unit });

function calculate(text, lookup, path) {
  const mismatch = message => fail('PARAM_UNIT_MISMATCH', path, message);
  const same = (a, b) => { if (a.unit !== b.unit) mismatch(`Cannot combine ${a.unit} and ${b.unit}.`); };
  try {
    return evaluateExpression(text, {
      number: value => quantity(value, 'scalar'),
      identifier: name => name === 'pi' ? quantity(Math.PI, 'scalar') : lookup(name),
      unary: (op, value) => quantity(op === '-' ? -value.value : value.value, value.unit),
      finite: value => Number.isFinite(value?.value) && units.has(value?.unit),
      binary: (op, a, b) => {
        if (op === '+' || op === '-') {
          same(a, b); return quantity(op === '+' ? a.value + b.value : a.value - b.value, a.unit);
        }
        if (op === '*') {
          if (a.unit === 'mm' && b.unit === 'mm') mismatch('Area units are not supported; multiply a length by a scalar.');
          return quantity(a.value * b.value, a.unit === 'mm' || b.unit === 'mm' ? 'mm' : 'scalar');
        }
        if (op === '/') {
          if (b.value === 0) fail('PARAM_RANGE_INVALID', path, 'Division by zero.');
          if (a.unit === 'scalar' && b.unit === 'mm') mismatch('Inverse length units are not supported.');
          return quantity(a.value / b.value, a.unit === b.unit ? 'scalar' : 'mm');
        }
        fail('PARAM_EXPRESSION_INVALID', path, 'Named parameters support +, -, *, /; powers are not supported.');
      },
      call: (name, args) => {
        if (name === 'abs') return quantity(Math.abs(args[0].value), args[0].unit);
        if (name === 'min' || name === 'max') {
          args.forEach(arg => same(args[0], arg));
          return quantity(Math[name](...args.map(arg => arg.value)), args[0].unit);
        }
        if (args.some(arg => arg.unit !== 'scalar')) mismatch(`${name} requires a scalar argument.`);
        return quantity(Math[name](...args.map(arg => arg.value)), 'scalar');
      },
    });
  } catch (error) {
    if (error instanceof NamedParameterError) throw error;
    fail('PARAM_EXPRESSION_INVALID', path, error.message);
  }
}

function validateParameterName(name, path) {
  if (!/^[A-Za-z_][A-Za-z0-9_]{0,59}$/.test(name) || forbidden.has(name) || reserved.has(name)) {
    fail('PARAM_SCHEMA_INVALID', path, 'Use a nonreserved ASCII identifier of at most 60 characters.');
  }
}

/** Resolve an explicit parameter DAG without rewriting its saved expressions. */
export function evaluateNamedParameters(parameters = {}) {
  object(parameters, 'parameters');
  assertJsonValue(parameters, 'parameters');
  const names = Object.keys(parameters);
  if (names.length > NAMED_PARAMETER_LIMITS.parameters) fail('RESOURCE_LIMIT', 'parameters', 'At most 128 named parameters are supported.');
  for (const name of names) {
    const path = `parameters.${name}`;
    validateParameterName(name, path);
    const definition = parameters[name]; object(definition, path);
    if (Object.keys(definition).some(key => !['value', 'unit'].includes(key)) || !Object.hasOwn(definition, 'value') || !units.has(definition.unit)) {
      fail('PARAM_SCHEMA_INVALID', path, 'Parameter requires only value:number|string and unit:mm|scalar.');
    }
    if (typeof definition.value !== 'number' && typeof definition.value !== 'string') fail('PARAM_SCHEMA_INVALID', `${path}.value`, 'Expected a number or expression string.');
  }
  const values = Object.create(null), active = new Set(), stack = [];
  function resolve(name) {
    if (Object.hasOwn(values, name)) return values[name];
    if (!Object.hasOwn(parameters, name)) fail('PARAM_UNDEFINED', stack.length ? `parameters.${stack.at(-1)}.value` : 'parameters', `Undefined parameter: ${name}.`);
    if (active.has(name)) fail('PARAM_CYCLE', `parameters.${name}.value`, `Parameter cycle: ${[...stack, name].join(' -> ')}.`);
    if (stack.length >= NAMED_PARAMETER_LIMITS.dependencyDepth) fail('RESOURCE_LIMIT', `parameters.${name}.value`, 'Parameter dependency depth exceeds 64.');
    active.add(name); stack.push(name);
    const definition = parameters[name], path = `parameters.${name}.value`;
    try {
      const result = typeof definition.value === 'number' ? quantity(definition.value, definition.unit) : calculate(definition.value, resolve, path);
      if (!Number.isFinite(result.value)) fail('PARAM_RANGE_INVALID', path, 'A finite value is required.');
      if (result.unit !== definition.unit) fail('PARAM_UNIT_MISMATCH', path, `Expression yields ${result.unit}; declared unit is ${definition.unit}. Numeric literals in expressions are scalar.`);
      values[name] = result; return result;
    } finally { stack.pop(); active.delete(name); }
  }
  names.forEach(resolve);
  return Object.fromEntries(names.map(name => [name, { ...values[name] }]));
}

function pathTarget(feature, expressionPath, path) {
  if (expressionPath.length > NAMED_PARAMETER_LIMITS.pathLength || !/^[A-Za-z_][A-Za-z0-9_]*(?:\.(?:[A-Za-z_][A-Za-z0-9_]*|0|[1-9]\d*))*$/.test(expressionPath)) {
    fail('PARAM_PATH_INVALID', path, 'Expected a bounded dot path to an existing numeric parameter.');
  }
  const parts = expressionPath.split('.');
  if (parts.some(key => forbidden.has(key) || topologyFields.has(key))) fail('PARAM_PATH_INVALID', path, 'Expressions cannot change topology indices or prototype fields.');
  if (parts.some(key => angularFields.has(key) || key === 'areaMm2')) fail('PARAM_UNIT_MISMATCH', path, 'Angular and area expression fields are outside the mm/scalar milestone.');
  let schema = getOperation(feature.op).inputSchema;
  if (feature.op === 'quickModel') schema = schema.oneOf.find(candidate => candidate.properties.kind.const === feature.params.kind);
  if(feature.op==='deform'&&expressionPath==='angleDeg'&&['twist','bend'].includes(feature.params.kind))
    schema=schema.oneOf.find(option=>option.properties.kind.const===feature.params.kind);
  let parent = feature.params;
  for (let i = 0; i < parts.length; i++) {
    const key = parts[i];
    if (!parent || typeof parent !== 'object' || !Object.hasOwn(parent, key)
      || (Array.isArray(parent) && !/^(0|[1-9]\d*)$/.test(key))) fail('PARAM_PATH_INVALID', path, 'Expression path must already exist in feature.params.');
    if(feature.op==='subdBody'&&i===1&&parts[0]==='cage'&&schema?.oneOf){
      schema=schema.oneOf.find(option=>option.properties?.template?.const===parent.template);
      if(parent.template&&key.endsWith('Deg'))fail('PARAM_UNIT_MISMATCH',path,'Angle bindings are not supported.');
    }
    schema = Array.isArray(parent) ? schema?.items : schema?.properties?.[key];
    if (!schema) fail('PARAM_PATH_INVALID', path, 'This parameter path has no registered numeric contract.');
    if (i === parts.length - 1) {
      // Fillet radius also admits a variable law. Only its scalar length
      // alternative can be driven by a dimension expression.
      if(feature.op==='fillet'&&expressionPath==='radius'&&schema.oneOf&&Number.isFinite(parent[key])){
        const lengths=schema.oneOf.filter(s=>s.type==='number'&&s.unit==='mm');
        if(lengths.length===1)schema=lengths[0];
      }
      if (!['number', 'integer'].includes(schema.type) || typeof parent[key] !== 'number' || !Number.isFinite(parent[key])) fail('PARAM_PATH_INVALID', path, 'Expression target must be an existing finite numeric leaf.');
      const templateRatio=feature.op==='subdBody'&&parts[0]==='cage'&&feature.params.cage.template&&!key.endsWith('Mm');
      const ratio=feature.op==='rounding'&&expressionPath==='strength'&&schema.unit==='1';
      const degrees=expressionPath==='angleDeg'&&schema.unit==='deg'&&
        ['draftByPlane','draftFaces','profileRevolve','deform'].includes(feature.op);
      return { parent, key, schema, unit: scalarFields.has(parts[0])||templateRatio||ratio||degrees ? 'scalar' : 'mm',
        legacyLength:ratio||(degrees&&feature.op!=='deform') };
    }
    parent = parent[key];
  }
}

// In the original schema all three selectors were numeric leaves with an
// implicit length unit. Only replay a binding already in the committed recipe,
// and never allow its expression to retarget the protected topology.
const subdIndex = /^(?:cage\.faces\.\d+\.\d+|cage\.creases\.\d+\.edge\.\d+|brushes\.\d+\.protectVertexIds\.\d+)$/;
function protectedSubdIndex(previousDocument, feature, expressionPath, text, path) {
  if (feature.op !== 'subdBody' || !subdIndex.test(expressionPath)) return null;
  const prior = previousDocument?.features?.find(f => f.id === feature.id && f.op === feature.op);
  if (!prior || prior.expressions?.[expressionPath] !== text) {
    const error = new NamedParameterError('PARAM_PATH_INVALID', path, '控制笼面、折痕端点和笔刷保护点的顶点编号不能绑定尺寸表达式。请直接选择控制点。');
    throw Object.assign(error, { featureId: feature.id });
  }
  const saved = pathTarget(prior, expressionPath, path);
  return { index: saved.parent[saved.key], featureId: feature.id, path };
}

function evaluateBinding(text, target, values, path) {
  const result = calculate(text, name => {
    if (!Object.hasOwn(values, name)) fail('PARAM_UNDEFINED', path, `Undefined parameter: ${name}.`);
    return values[name];
  }, path);
  if (result.unit !== target.unit) fail('PARAM_UNIT_MISMATCH', path, `Expression yields ${result.unit}; target requires ${target.unit}.`);
  return result;
}

/** Pure pre-rebuild transformation. The caller owns atomic rebuild/commit and undo. */
export function evaluateDocumentParameters(document, { previousDocument, onWarning } = {}) {
  object(document, 'document');
  if (!Array.isArray(document.features)) fail('PARAM_SCHEMA_INVALID', 'features', 'Document features must be an array.');
  const prior = previousDocument ?? document;
  if (!Array.isArray(prior.features)) fail('PARAM_SCHEMA_INVALID', 'previousDocument.features', 'Previous document features must be an array.');
  const output = cloneAssetDocument(document);
  const values = evaluateNamedParameters(document.parameters === undefined ? {} : document.parameters);
  let priorValues;
  const warnings = [];
  let expressionCount = 0;
  for (let index = 0; index < output.features.length; index++) {
    const feature = output.features[index];
    if (feature.expressions === undefined) continue;
    const expressionRoot = `features.${index}.expressions`;
    object(feature.expressions, expressionRoot); assertJsonValue(feature.expressions, expressionRoot);
    const entries = Object.entries(feature.expressions);
    expressionCount += entries.length;
    if (entries.length > NAMED_PARAMETER_LIMITS.featureExpressions || expressionCount > NAMED_PARAMETER_LIMITS.documentExpressions) {
      fail('RESOURCE_LIMIT', expressionRoot, 'Expression count exceeds the per-feature (256) or document (2048) limit.');
    }
    for (const [expressionPath, text] of entries) {
      const path = `${expressionRoot}.${expressionPath}`;
      if (typeof text !== 'string') fail('PARAM_SCHEMA_INVALID', path, 'Feature expression must be a string.');
      const target = pathTarget(feature, expressionPath, path);
      const protectedIndex = protectedSubdIndex(previousDocument, feature, expressionPath, text, path);
      // Former releases validated these ratios and degree values as mm.
      // Replay only a pre-existing formula with its original parameter units.
      const old=target.legacyLength&&prior.features.find(f=>f.id===feature.id&&f.op===feature.op);
      if(old?.expressions?.[expressionPath]===text){
        priorValues??=prior===document?values:evaluateNamedParameters(prior.parameters??{});
        if(calculate(text,name=>priorValues[name],path).unit==='mm')target.unit='mm';
      }
      const result = evaluateBinding(text, target, values, path);
      if (protectedIndex) {
        const message = `旧工程的细分曲面绑定 ${expressionPath} 已锁定为顶点 ${protectedIndex.index}。修改尺寸不能更换顶点，请保留原参数值或重新选择控制点。`;
        if (target.parent[target.key] !== protectedIndex.index ||
            (previousDocument !== document && result.value !== protectedIndex.index)) {
          throw Object.assign(new NamedParameterError('UNSAFE_LEGACY_REFERENCE', path, message), { featureId: feature.id });
        }
        warnings.push({ code: 'SUBD_TOPOLOGY_BINDING_PROTECTED', ...protectedIndex, message });
        continue;
      }
      validateSchema(target.schema, result.value, path);
      target.parent[target.key] = result.value;
    }
    if (entries.length && migratedOperationIds.includes(feature.op)) normalizeOperationParams(feature.op, feature.params);
    else if (entries.length) validateSchema(getOperation(feature.op).inputSchema, feature.params, `features.${index}.params`);
  }
  assertHistoryEditSafe(prior,output);
  for (const warning of warnings) onWarning?.(warning);
  return output;
}

// Called only after patchDocumentParameters has validated and evaluated the graph.
// A different binding matters even when the two expressions currently evaluate alike.
export function unchangedParameterEdit(before,after){
  if(canonicalJson(before.parameters??{})!==canonicalJson(after.parameters??{}))return false;
  return before.features.every((feature,i)=>{
    const next=after.features[i];
    if(!feature.expressions&&!next.expressions)return true;
    return canonicalJson(feature.expressions??{})===canonicalJson(next.expressions??{})&&
      canonicalJson(feature.params)===canonicalJson(next.params);
  });
}

/**
 * Apply one parameter-table transaction. Resolve detached values against the
 * original definitions, then validate the final graph once. The returned
 * candidate still requires a successful geometry rebuild before commit.
 */
export function patchDocumentParameters(document, patch, { onWarning } = {}) {
  object(document, 'document');
  if (!Array.isArray(document.features)) fail('PARAM_SCHEMA_INVALID', 'features', 'Document features must be an array.');
  if (document.parameters !== undefined) object(document.parameters, 'parameters');
  object(patch, 'args');
  assertJsonValue(patch, 'args');
  if (Object.keys(patch).some(key => key !== 'parameters' && key !== 'bindings')) {
    fail('PARAM_SCHEMA_INVALID', 'args', 'Expected only parameters and bindings.');
  }
  const { parameters = {}, bindings = {} } = patch;
  object(parameters, 'args.parameters');
  object(bindings, 'args.bindings');
  const next = { ...document, features: document.features.slice() };
  if (Object.keys(parameters).length) next.parameters = { ...document.parameters };
  for (const [name, definition] of Object.entries(parameters)) {
    const path = 'args.parameters.' + name;
    validateParameterName(name, path);
    if (definition === null) {
      if (!Object.hasOwn(next.parameters, name)) fail('PARAM_UNDEFINED', path, 'Unknown parameter to remove.');
      delete next.parameters[name];
    } else next.parameters[name] = definition;
  }

  let originalValues;
  const indices = new Map(document.features.map((f,i) => [f.id, i]));
  for (const [id, changes] of Object.entries(bindings)) {
    const root = 'args.bindings.' + id;
    if (forbidden.has(id)) fail('PARAM_PATH_INVALID', root, 'Unsafe feature identifier.');
    if (!indices.has(id)) fail('STALE_REFERENCE', root, 'Unknown feature for expression binding.');
    object(changes, root);
    const index = indices.get(id), original = document.features[index];
    if (original.expressions !== undefined) object(original.expressions, 'features.' + index + '.expressions');
    const feature = { ...original, expressions: { ...original.expressions } };
    for (const [key, text] of Object.entries(changes)) {
      const path = root + '.' + key;
      if (key.split('.').some(part => forbidden.has(part))) fail('PARAM_PATH_INVALID', path, 'Unsafe binding path.');
      if (text !== null) {
        if (typeof text !== 'string') fail('PARAM_SCHEMA_INVALID', path, 'Expected an expression or null.');
        feature.expressions[key] = text;
        continue;
      }
      if (!Object.hasOwn(feature.expressions, key)) fail('PARAM_PATH_INVALID', path, 'No existing binding to remove.');
      if (feature.params === original.params) feature.params = structuredClone(original.params);
      const target = pathTarget(feature, key, path);
      // A historical selector is locked to the saved index even if the
      // original dimension evaluates to a different vertex number today.
      if (!(feature.op === 'subdBody' && subdIndex.test(key))) {
        originalValues ??= evaluateNamedParameters(document.parameters);
        const result = evaluateBinding(feature.expressions[key], target, originalValues, path);
        validateSchema(target.schema, result.value, path);
        target.parent[target.key] = result.value;
      }
      delete feature.expressions[key];
    }
    if (!Object.keys(feature.expressions).length) delete feature.expressions;
    next.features[index] = feature;
  }
  return evaluateDocumentParameters(next, { previousDocument: document, onWarning });
}
