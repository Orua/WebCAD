import {newQuickJSWASMModuleFromVariant, newVariant} from 'quickjs-emscripten-core';
import wasmVariant from '@jitl/quickjs-wasmfile-release-sync';
import {contractError, validateSchema} from '../contracts/operation-schema.js';
import {normalizeScriptExtensions} from './contracts.js';
import {validateFlatBack} from './flat-back.js';
import {validateRadial} from './radial-grid.js';
import {validateBridge} from './grid-bridge.js';
import {validateRim} from './rim-bridge.js';
import {WORKBENCH_MODEL_LIMITS, WORKBENCH_MODEL_OPERATIONS} from './model-program.js';

const SCRIPT_FILE = 'workbench.user.js';
const TIMEOUT_MS = 8000;
let wasmModule;

// This function is serialized into QuickJS. Its arguments and every helper live in the guest.
function bootstrap(apiVersion, normalizeExtensions, checkFlatBack, checkRadial, checkBridge, checkRim, modelOps, modelLimits) {
  const encode = JSON.stringify.bind(JSON);
  const decode = JSON.parse.bind(JSON);
  const copy = value => decode(encode(value));
  let definition;
  let extensions;

  const fail = (code, message, stage = 'script', path = null) => {
    throw Object.assign(new Error(message), {code, stage, path});
  };
  Object.defineProperty(globalThis, 'defineWorkbench', {value(def) {
    if (!def || typeof def !== 'object') fail('WORKBENCH_SCRIPT_INVALID', 'defineWorkbench requires an object');
    if (def.apiVersion !== apiVersion) fail('WORKBENCH_API_VERSION', `Unsupported workbench apiVersion ${def.apiVersion}`);
    if (typeof def.fields !== 'function' || typeof def.build !== 'function') {
      fail('WORKBENCH_SCRIPT_INVALID', 'fields and build must be functions');
    }
    extensions = normalizeExtensions(def.extensions, apiVersion);
    definition = Object.freeze({...def, extensions});
  }});
  globalThis.structuredClone = copy;
  globalThis.console = Object.freeze({log() {}, warn() {}, error() {}, info() {}});

  const ui = Object.freeze({
    number(key, opts = {}) { return {type: 'number', key, ...opts}; },
    integer(key, opts = {}) { return {type: 'integer', key, ...opts}; },
    boolean(key, opts = {}) { return {type: 'boolean', key, ...opts}; },
    enum(key, opts = {}) { return {type: 'enum', key, ...opts}; },
    body(key, opts = {}) { return {type: 'body', key, ...opts}; },
    color(key, opts = {}) { return {type: 'color', key, ...opts}; },
    readonly(key, opts = {}) { return {type: 'readonly', key, readOnly: true, ...opts}; },
    group(label, fields) { return {type: 'group', label, fields}; },
    list(key, opts = {}) {
      const {key: legacyItemKey, itemKey, ...rest} = opts || {};
      return {type: 'list', key, listKey: key, itemKey: itemKey || legacyItemKey || 'id', ...rest};
    },
  });

  function build(values) {
    const shapes = new WeakMap();
    const outputs = [];
    const keys = new Set();
    const get = shape => {
      const recipe = shapes.get(shape);
      if (!recipe) fail('WORKBENCH_OUTPUT', 'A CAD shape handle is required', 'build');
      return recipe;
    };
    const handle = recipe => {
      const shape = Object.freeze(Object.create(null));
      shapes.set(shape, recipe);
      return shape;
    };
    const node = (op, params, inputs) => handle({op, params, inputs});
    function pack(shape, replaceInputs) {
      const nodes = [], visited = new Map();
      const visit = value => {
        if (visited.has(value)) return visited.get(value);
        if (visited.size >= modelLimits.nodes) fail('PARAM_RANGE_INVALID', 'Too many CAD steps in a workbench output', 'build');
        const recipe = get(value);
        visited.set(value, null);
        if (recipe.net) {
          const {top, wall, mirror} = recipe.net;
          const inputs = [];
          if (Object.values(recipe.placement).some(Boolean)) {
            inputs.push(nodes.push({op: 'splineSolid', params: {top, wall, mirror: !!mirror}, inputs: []}) - 1);
          }
          nodes.push(inputs.length ? {op: 'place', params: recipe.placement, inputs} :
            {op: 'splineSolid', params: {top, wall, mirror: !!mirror}, inputs});
        } else {
          const inputs = recipe.inputs.map(visit);
          nodes.push({op: recipe.op, params: recipe.params, inputs});
        }
        const index = nodes.length - 1;
        visited.set(value, index);
        return index;
      };
      visit(shape);
      if (nodes.length > modelLimits.nodes) fail('PARAM_RANGE_INVALID', 'Too many CAD steps in a workbench output', 'build');
      return {version: 1, nodes, replaceInputs: copy(replaceInputs)};
    }
    const place = (shape, {rotationDeg = 0, xMm = 0, yMm = 0, zMm = 0} = {}) => {
      if (![rotationDeg, xMm, yMm, zMm].every(Number.isFinite)) {
        fail('PARAM_SCHEMA_INVALID', 'CAD placement requires finite numbers', 'build');
      }
      const {net, placement: prev} = get(shape);
      if (!net) return node('place', {rotationDeg, xMm, yMm, zMm}, [shape]);
      const angle = rotationDeg * Math.PI / 180;
      const cos = Math.cos(angle), sin = Math.sin(angle);
      return handle({net, placement: {
        rotationDeg: prev.rotationDeg + rotationDeg,
        xMm: prev.xMm * cos - prev.yMm * sin + xMm,
        yMm: prev.xMm * sin + prev.yMm * cos + yMm,
        zMm: prev.zMm + zMm,
      }});
    };
    const cad = Object.freeze({
      input(bodyId) {
        if (typeof bodyId !== 'string' || !bodyId.trim() || bodyId.length > 150) {
          fail('PARAM_SCHEMA_INVALID', 'cad.input requires a current project body ID', 'build');
        }
        return node('input', {bodyId}, []);
      },
      model(op, params = {}, inputs = []) {
        if (!modelOps.includes(op)) fail('PARAM_SCHEMA_INVALID', `CAD operation ${op} is unavailable in this workbench`, 'build');
        if (!params || typeof params !== 'object' || Array.isArray(params) || !Array.isArray(inputs) || inputs.length > 12) {
          fail('PARAM_SCHEMA_INVALID', 'cad.model requires an object and an ordered array of CAD shape handles', 'build');
        }
        inputs.forEach(get);
        return node(op, copy(params), [...inputs]);
      },
      makeRimSolid(input) {
        checkRim(input,checkRadial,checkFlatBack);
        const {center,rings,attachments,part,baseZ=0}=input;
        const net={top:copy({center,rings,attachments,part}),wall:{kind:'rim-v1',baseZ}};
        return handle({net,placement:{rotationDeg:0,xMm:0,yMm:0,zMm:0}});
      },
      makeBridgedSolid(input) {
        checkBridge(input,checkFlatBack,checkRadial);
        const net={top:copy({grids:input.grids,joins:input.joins,capCenter:input.capCenter,capReliefs:input.capReliefs}),wall:{kind:'bridge-v1',baseZ:input.baseZ??0}};
        return handle({net,placement:{rotationDeg:0,xMm:0,yMm:0,zMm:0}});
      },
      makeRadialSolid(input) {
        checkRadial(input);
        const net={top:copy({center:input.center,rings:input.rings}),wall:{kind:'radial-v1',baseZ:input.baseZ??0}};
        return handle({net,placement:{rotationDeg:0,xMm:0,yMm:0,zMm:0}});
      },
      makeFlatBackSolid(input) {
        checkFlatBack(input);
        const net={top:{points:copy(input.points)},wall:{kind:'flat-back-v1',baseZ:input.baseZ??0}};
        return handle({net,placement:{rotationDeg:0,xMm:0,yMm:0,zMm:0}});
      },
      makeBSplineSolid(net) {
        if (!net?.top || !net?.wall) fail('PARAM_SCHEMA_INVALID', 'Expected top and wall spline control nets', 'build');
        return handle({net: copy(net), placement: {rotationDeg: 0, xMm: 0, yMm: 0, zMm: 0}});
      },
      place,
      rotate(shape, rotationDeg) { return place(shape, {rotationDeg}); },
      translate(shape, [xMm, yMm, zMm]) { return place(shape, {xMm, yMm, zMm}); },
      output({key, shape, color, name, parameterPath, sourceHint, replaceInputs = []}) {
        const id = String(key);
        if (keys.has(id)) fail('WORKBENCH_DUPLICATE_OUTPUT', `Duplicate output key ${id}`, 'build', `outputs.${id}`);
        if (!Array.isArray(replaceInputs) || replaceInputs.length > modelLimits.inputs) fail('PARAM_SCHEMA_INVALID', 'replaceInputs must list the project IDs used by this output', 'build');
        keys.add(id);
        const recipe = get(shape);
        const geometry = recipe.net && !replaceInputs.length ? recipe : {program: pack(shape, replaceInputs)};
        outputs.push({key: id, ...geometry, color, name, parameterPath, sourceHint, stack: new Error().stack});
      },
    });
    if (typeof definition.build(values, cad)?.then === 'function') {
      fail('WORKBENCH_SCRIPT_INVALID', 'build must be synchronous', 'build');
    }
    return outputs;
  }

  return input => {
    if (!definition) fail('WORKBENCH_SCRIPT_INVALID', 'Script must call defineWorkbench({...})');
    const {type, values = {}, extensionId, args = {}} = decode(input);
    if (type === 'invokeExtension') {
      const ext = extensions.find(item => item.id === extensionId);
      if (!ext) fail('WORKBENCH_EXTENSION_NOT_FOUND', `Unknown extension ${extensionId}`, 'extension');
      if (!ext.callable) fail('WORKBENCH_EXTENSION_NOT_CALLABLE', `Extension ${extensionId} is not callable`, 'extension');
      const result = ext.run(args);
      if (typeof result?.then === 'function') fail('WORKBENCH_SCRIPT_INVALID', 'Extension must be synchronous', 'extension');
      return encode({extensionId, result});
    }
    const declared = definition.fields(values, ui);
    if (typeof declared?.then === 'function') fail('WORKBENCH_SCRIPT_INVALID', 'fields must be synchronous');
    const result = {
      title: definition.title,
      apiVersion: definition.apiVersion,
      fields: Array.isArray(declared) ? declared : [declared],
      extensions: extensions.map(({run, ...card}) => ({...card, hasRunner: typeof run === 'function'})),
    };
    if (type === 'build') result.outputs = build(values);
    return encode(result);
  };
}

export async function runWorkbenchScript({source, type = 'evaluate', apiVersion = 1, timeoutMs = TIMEOUT_MS, argumentSchema, ...inputs}, wasmLocation) {
  if (!['evaluate', 'build', 'invokeExtension'].includes(type)) throw new Error(`Unknown interpreter request ${type}`);
  if (apiVersion !== 1) throw Object.assign(new Error('Unsupported workbench API version'), {code: 'WORKBENCH_API_VERSION'});
  if (type === 'invokeExtension') {
    try {
      validateSchema(argumentSchema ?? {type: 'object'}, Object.hasOwn(inputs, 'args') ? inputs.args : {}, 'args');
    } catch (error) {
      contractError('PARAM_SCHEMA_INVALID', error.path ?? 'args', error.message);
    }
  }
  wasmModule ??= newQuickJSWASMModuleFromVariant(wasmLocation ? newVariant(wasmVariant, {wasmLocation}) : wasmVariant);
  const module = await wasmModule;
  const runtime = module.newRuntime();
  const boundedTimeout = Number.isFinite(timeoutMs) ? Math.min(Math.max(timeoutMs, 1), 30000) : TIMEOUT_MS;
  const deadline = performance.now() + boundedTimeout;
  const stage = type === 'build' ? 'build' : type === 'invokeExtension' ? 'extension' : 'script';
  runtime.setMemoryLimit(64 * 1024 * 1024);
  runtime.setMaxStackSize(1024 * 1024);
  runtime.setInterruptHandler(() => performance.now() >= deadline);
  try {
    const context = runtime.newContext();
    const unwrap = result => {
      if (!result.error) return result.value;
      const error = result.error.consume(value => context.dump(value));
      const frame = String(error?.stack ?? '').match(/workbench\.user\.js:(\d+)(?::(\d+))?/);
      const timedOut = error?.message === 'interrupted' && performance.now() >= deadline;
      throw Object.assign(new Error(timedOut ? `Workbench script timed out after ${boundedTimeout}ms` : error?.message || String(error)), {
        code: timedOut ? 'WORKBENCH_TIMEOUT' : error?.code || 'WORKBENCH_SCRIPT_INVALID',
        stage: error?.stage || stage,
        path: error?.path ?? null,
        line: frame ? Math.max(1, Number(frame[1]) - 1) : null,
        column: frame?.[2] ? Number(frame[2]) : null,
      });
    };
    try {
      const runner = unwrap(context.evalCode(`(${bootstrap})(${apiVersion}, (${normalizeScriptExtensions}), (${validateFlatBack}), (${validateRadial}), (${validateBridge}), (${validateRim}), ${JSON.stringify(Object.keys(WORKBENCH_MODEL_OPERATIONS))}, ${JSON.stringify(WORKBENCH_MODEL_LIMITS)})`, 'workbench.runtime.js'));
      try {
        unwrap(context.evalCode(`(function () { 'use strict';\n${source}\n})();`, SCRIPT_FILE)).dispose();
        const args = context.newString(JSON.stringify({type, ...inputs}));
        try {
          return unwrap(context.callFunction(runner, context.undefined, args)).consume(value => {
            const payload = context.getString(value);
            if (payload.length > 16 * 1024 * 1024) {
              throw Object.assign(new Error('Workbench result exceeds 16 MiB'), {code: 'WORKBENCH_OUTPUT', stage});
            }
            return JSON.parse(payload);
          });
        } finally { args.dispose(); }
      } finally { runner.dispose(); }
    } finally { context.dispose(); }
  } finally { runtime.dispose(); }
}
