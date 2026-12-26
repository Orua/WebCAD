import {validateSchema} from '../contracts/operation-schema.js';
import {freeformOperations, list, object, xyz} from '../modeling/freeform/freeform-contracts.js';
import {profileSolidOperations, profileSolidRefCounts} from '../modeling/profiles/profile-solid-contracts.js';
import {PRECISION_MODEL_OPERATIONS} from './precision-contracts.js';

export const WORKBENCH_MODEL_LIMITS = Object.freeze({nodes: 48, totalNodes: 120, inputs: 16, characters: 2 * 1024 * 1024});
const id = {type: 'string', minLength: 1, maxLength: 150};
const length = {type: 'number', exclusiveMinimum: 0, maximum: 10000};
const flag = {type: 'boolean'};
const coordinate = {type: 'number', minimum: -10000, maximum: 10000};
const integer = {type: 'integer', minimum: 0};
const empty = object({});
const operation = (schema, min = 0, max = min) => Object.freeze({schema, min, max});

const profileOperations = Object.fromEntries(Object.entries(profileSolidOperations).map(([key, {paramsSchema}]) => {
  const {operation: mode, ...properties} = paramsSchema.properties;
  const {min, max} = profileSolidRefCounts[key].newBody;
  return [key, operation(object(properties, paramsSchema.required), min, max)];
}));

const splineSchema = freeformOperations.spatialSpline.paramsSchema;
export const WORKBENCH_MODEL_OPERATIONS = Object.freeze({
  ellipse: operation(object({center: xyz, normal: xyz, xDirection: xyz, majorRadius: length, minorRadius: length})),
  cylinder: operation(object({center: xyz, direction: xyz, radius: length, height: length})),
  box: operation(object({width: length, depth: length, height: length})),
  spatialSpline: operation(object({...splineSchema.properties, points: list(xyz, 2, 64)}, splineSchema.required)),
  ...profileOperations,
  surfaceFill: operation(object({points: list(xyz, 0, 64), toleranceMm: {type: 'number', minimum: 1e-5, maximum: .1}, thicknessMm: length}, []), 1, 12),
  surfaceTrim: operation(object({mode: {enum: ['common', 'cut']}}, []), 2),
  sewFaces: operation(object({tolerance: {type: 'number', minimum: 1e-7, maximum: .1}, makeSolid: flag}, []), 1, 12),
  union: operation(object({seamRadiusMm: length}, []), 2),
  cut: operation(empty, 2),
  intersect: operation(empty, 2),
  checkClearance: operation(object({maxOverlapMm3: {type: 'number', minimum: 0, maximum: 1}}, []), 2),
  ...PRECISION_MODEL_OPERATIONS,
});

const internal = {
  input: operation(object({bodyId: id})),
  place: operation(object({rotationDeg: coordinate, xMm: coordinate, yMm: coordinate, zMm: coordinate}), 1),
  splineSolid: operation(object({top: {type: 'object'}, wall: {type: 'object'}, mirror: flag}, ['top', 'wall'])),
};

export const WORKBENCH_PROGRAM_SCHEMA = object({
  version: {const: 1},
  nodes: list(object({op: id, params: {type: 'object'}, inputs: {...list(integer, 0, 12), uniqueItems: true}}), 1, WORKBENCH_MODEL_LIMITS.nodes),
  replaceInputs: {...list(id, 0, WORKBENCH_MODEL_LIMITS.inputs), uniqueItems: true},
});

export function workbenchModelOperations() {
  return Object.entries(WORKBENCH_MODEL_OPERATIONS).map(([op, {schema, min, max}]) => ({op, paramsSchema: structuredClone(schema), minInputs: min, maxInputs: max}));
}

export function checkWorkbenchProgram(program, path = 'params.program') {
  const fail = (message, at = path) => { throw Object.assign(new Error(message), {code: 'PARAM_SCHEMA_INVALID', stage: 'build', path: at}); };
  if (!Array.isArray(program?.nodes) || program.nodes.length > WORKBENCH_MODEL_LIMITS.nodes ||
      JSON.stringify(program).length > WORKBENCH_MODEL_LIMITS.characters) fail('工作台建模配方超出容量，或缺少操作步骤。');
  validateSchema(WORKBENCH_PROGRAM_SCHEMA, program, path);
  const refs = new Set();
  const reachable = new Set([program.nodes.length - 1]);
  for (let index = program.nodes.length - 1; index >= 0; index--) {
    const node = program.nodes[index];
    const at = `${path}.nodes.${index}`;
    const spec = Object.hasOwn(internal, node.op) ? internal[node.op] : Object.hasOwn(WORKBENCH_MODEL_OPERATIONS, node.op) ? WORKBENCH_MODEL_OPERATIONS[node.op] : null;
    if (!spec) fail(`工作台未开放操作 ${node.op}。`, `${at}.op`);
    if (!reachable.has(index) || node.inputs.length < spec.min || node.inputs.length > spec.max || node.inputs.some(i => i >= index)) {
      fail('建模步骤必须从输出可达，只能引用前面的步骤，且输入数须符合操作契约。', `${at}.inputs`);
    }
    validateSchema(spec.schema, node.params, `${at}.params`);
    node.inputs.forEach(i => reachable.add(i));
  }
  for (const node of program.nodes) if (node.op === 'input') refs.add(node.params.bodyId);
  if (refs.size > WORKBENCH_MODEL_LIMITS.inputs || program.replaceInputs.some(id => !refs.has(id))) {
    fail('替换范围只能包含当前输出实际引用的工程来源。', `${path}.replaceInputs`);
  }
  return [...refs];
}

export function workbenchSolidGeometry({program, top, wall, mirror, placement}) {
  return program ? {program} : {top, wall, mirror, placement};
}
