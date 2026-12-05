import {createHash} from './workbench-hash.js';
import {WORKBENCH_SOURCE_PREAMBLE} from './provenance.js';
import {normalizeScriptExtensions, extensionDescriptors} from './contracts.js';

export function sourceHash(source) {
  return createHash(String(source ?? ''));
}

export function createFieldUI() {
  return {
    number(key, opts = {}) { return {type: 'number', key, ...opts}; },
    integer(key, opts = {}) { return {type: 'integer', key, ...opts}; },
    boolean(key, opts = {}) { return {type: 'boolean', key, ...opts}; },
    enum(key, opts = {}) { return {type: 'enum', key, ...opts}; },
    color(key, opts = {}) { return {type: 'color', key, ...opts}; },
    readonly(key, opts = {}) { return {type: 'readonly', key, readOnly: true, ...opts}; },
    group(label, fields) { return {type: 'group', label, fields}; },
    // Keep list field path in `key`; item identity lives in `itemKey` (scripts may still pass key:"id").
    list(key, opts = {}) {
      const {key: legacyItemKey, itemKey, ...rest} = opts || {};
      return {
        type: 'list',
        key,
        listKey: key,
        itemKey: itemKey || legacyItemKey || 'id',
        ...rest,
      };
    },
  };
}

export function evaluateWorkbenchScript(source, {apiVersion = 1} = {}) {
  let defined = null;
  const defineWorkbench = (def) => {
    if (!def || typeof def !== 'object') throw Object.assign(new Error('defineWorkbench requires an object'), {stage: 'script', code: 'WORKBENCH_SCRIPT_INVALID'});
    if (def.apiVersion !== apiVersion) throw Object.assign(new Error(`Unsupported workbench apiVersion ${def.apiVersion}`), {stage: 'script', code: 'WORKBENCH_API_VERSION'});
    if (typeof def.fields !== 'function' || typeof def.build !== 'function') throw Object.assign(new Error('fields and build must be functions'), {stage: 'script', code: 'WORKBENCH_SCRIPT_INVALID'});
    const extensions = normalizeScriptExtensions(def.extensions);
    defined = Object.freeze({...def, extensions});
  };
  const names = ['defineWorkbench','Math','Number','String','Boolean','Array','Object','JSON','Map','Set','WeakMap','WeakSet','Promise','Error','TypeError','RangeError','parseFloat','parseInt','isFinite','isNaN','Infinity','NaN','undefined','console','structuredClone'];
  const values = [defineWorkbench, Math, Number, String, Boolean, Array, Object, JSON, Map, Set, WeakMap, WeakSet, Promise, Error, TypeError, RangeError, parseFloat, parseInt, isFinite, isNaN, Infinity, NaN, undefined, {log(){}, warn(){}, error(){}, info(){}}, globalThis.structuredClone.bind(globalThis)];
  // Must execute inside a Worker (or Node worker_threads), never on the page UI thread.
  const runner = new Function(...names, `${WORKBENCH_SOURCE_PREAMBLE}${source}\n`);
  runner(...values);
  if (!defined) throw Object.assign(new Error('Script must call defineWorkbench({...})'), {stage: 'script', code: 'WORKBENCH_SCRIPT_INVALID'});
  return defined;
}

export function describeFields(definition, values) {
  const ui = createFieldUI();
  const fields = definition.fields(values ?? {}, ui);
  return Array.isArray(fields) ? fields : [fields];
}

export function describeExtensions(definition) {
  return extensionDescriptors(definition?.extensions || []);
}

export function invokeScriptExtension(definition, extensionId, args = {}) {
  const ext = (definition?.extensions || []).find(item => item.id === extensionId);
  if (!ext) throw Object.assign(new Error(`Unknown extension ${extensionId}`), {code: 'WORKBENCH_EXTENSION_NOT_FOUND', stage: 'extension'});
  if (!ext.callable || typeof ext.run !== 'function') {
    throw Object.assign(new Error(`Extension ${extensionId} is not callable via invokeExtension`), {
      code: 'WORKBENCH_EXTENSION_NOT_CALLABLE',
      stage: 'extension',
    });
  }
  const result = ext.run(args ?? {});
  // Ensure structured-cloneable payload for Worker postMessage.
  return typeof structuredClone === 'function' ? structuredClone(result) : JSON.parse(JSON.stringify(result ?? null));
}
