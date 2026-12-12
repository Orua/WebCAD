/**
 * Portable workbench definition packages + field upgrade diffs.
 * Schema versioned; instances keep their own parameters and can preview/refuse/undo upgrades.
 */
import {sourceHash} from './workbench-hash.js';
import {contractHash} from '../contracts/operation-schema.js';
import {WORKBENCH_API_VERSION,WORKBENCH_RUNTIME_EXTENSIONS} from './contracts.js';

export const DEFINITION_PACK_SCHEMA = 2;
const runtimeIds=new Set(WORKBENCH_RUNTIME_EXTENSIONS.map(x=>x.id));
const safeTag=/^[A-Za-z0-9][A-Za-z0-9_.-]{0,79}$/;
function definitionDigest(pack){
  return contractHash({
    schemaVersion:pack.schemaVersion,definitionId:pack.definitionId,version:pack.version,
    apiVersion:pack.apiVersion,title:pack.title,source:pack.source,fields:pack.fields,fieldUnits:pack.fieldUnits,
    requiredExtensions:pack.requiredExtensions,
  });
}

function clone(value) {
  return typeof structuredClone === 'function' ? structuredClone(value) : JSON.parse(JSON.stringify(value));
}

function flattenFields(fields, out = []) {
  for (const field of fields || []) {
    if (!field || typeof field !== 'object') continue;
    if (field.type === 'group') flattenFields(field.fields || [], out);
    else if (field.type === 'list') {
      out.push(field);
      flattenFields(field.fields || [], out);
    } else out.push(field);
  }
  return out;
}

export function exportDefinitionPack({
  title,
  source,
  fields,
  apiVersion = 1,
  definitionId = null,
  version = '1',
  fieldUnits = null,
} = {}) {
  const text = String(source ?? '');
  if (!text.trim()) throw Object.assign(new Error('source required'), {code: 'WORKBENCH_DEFINITION_INVALID'});
  const hash = sourceHash(text);
  const pack={
    schemaVersion: DEFINITION_PACK_SCHEMA,
    kind: 'webcad-workbench-definition',
    definitionId: definitionId || `def_${hash.slice(5, 21)}`,
    version: String(version),
    apiVersion,
    title: title || '脚本工作台',
    sourceHash: hash,
    source: text,
    fields: Array.isArray(fields) ? fields : [],
    fieldUnits: fieldUnits && typeof fieldUnits === 'object' ? fieldUnits : {},
    exportedAt: new Date().toISOString(),
    requiredExtensions:[...runtimeIds].filter(id=>text.includes(id)).sort(),
  };
  return {...pack,definitionHash:definitionDigest(pack)};
}

export function validateDefinitionPack(pack) {
  if (!pack || typeof pack !== 'object') throw Object.assign(new Error('Invalid definition pack'), {code: 'WORKBENCH_DEFINITION_INVALID'});
  if (pack.kind !== 'webcad-workbench-definition') throw Object.assign(new Error('Not a workbench definition pack'), {code: 'WORKBENCH_DEFINITION_INVALID'});
  if (![1,DEFINITION_PACK_SCHEMA].includes(pack.schemaVersion)) throw Object.assign(new Error(`Unsupported definition schema ${pack.schemaVersion}`), {code: 'WORKBENCH_DEFINITION_SCHEMA'});
  if (typeof pack.source !== 'string' || !pack.source.trim()) throw Object.assign(new Error('Definition source missing'), {code: 'WORKBENCH_DEFINITION_INVALID'});
  if(typeof pack.definitionId!=='string'||!safeTag.test(pack.definitionId)||
      typeof pack.version!=='string'||!safeTag.test(pack.version)||pack.apiVersion!==WORKBENCH_API_VERSION)
    throw Object.assign(new Error('定义编号、版本或脚本运行版本无效。'),{code:'WORKBENCH_DEFINITION_SCHEMA'});
  if(pack.source.length>128000||!Array.isArray(pack.fields)||pack.fields.length>256||
     pack.fieldUnits===null||typeof pack.fieldUnits!=='object'||Array.isArray(pack.fieldUnits))
    throw Object.assign(new Error('定义脚本、字段或单位超出允许范围。'),{code:'WORKBENCH_DEFINITION_SCHEMA'});
  if(pack.schemaVersion===DEFINITION_PACK_SCHEMA){
    if(!Array.isArray(pack.requiredExtensions)||pack.requiredExtensions.some(id=>!runtimeIds.has(id)))
      throw Object.assign(new Error('定义需要当前版本没有的 CAD 扩展。'),{code:'WORKBENCH_DEFINITION_SCHEMA'});
    if(typeof pack.definitionHash!=='string'||definitionDigest(pack)!==pack.definitionHash)
      throw Object.assign(new Error('定义的参数、单位或源码指纹未通过核对。'),{code:'WORKBENCH_DEFINITION_HASH'});
  }
  const hash = sourceHash(pack.source);
  if (pack.sourceHash && pack.sourceHash !== hash) throw Object.assign(new Error('Definition sourceHash mismatch'), {code: 'WORKBENCH_DEFINITION_HASH'});
  return {...pack, sourceHash: hash};
}

/**
 * Diff two field definition lists for upgrade preview.
 * Supports added fields, renames (via renameMap), unit changes, and same-name type conflicts.
 */
export function diffFieldDefinitions(fromFields, toFields, {
  renameMap = {},
  unitMapFrom = {},
  unitMapTo = {},
  values = {},
} = {}) {
  const from = flattenFields(fromFields);
  const to = flattenFields(toFields);
  const fromByKey = new Map(from.map(f => [f.key, f]));
  const toByKey = new Map(to.map(f => [f.key, f]));
  const changes = [];

  // Renames: oldKey -> newKey
  const renamedTargets = new Set(Object.values(renameMap));
  for (const [oldKey, newKey] of Object.entries(renameMap)) {
    const prev = fromByKey.get(oldKey);
    const next = toByKey.get(newKey);
    changes.push({
      kind: 'rename',
      fromKey: oldKey,
      toKey: newKey,
      fromType: prev?.type || null,
      toType: next?.type || null,
      value: values?.[oldKey],
    });
  }

  for (const field of to) {
    if (renamedTargets.has(field.key)) continue;
    const prev = fromByKey.get(field.key);
    if (!prev) {
      changes.push({
        kind: 'add',
        key: field.key,
        type: field.type,
        default: field.default ?? field.value ?? null,
        unit: unitMapTo[field.key] || field.unit || null,
      });
      continue;
    }
    if (prev.type && field.type && prev.type !== field.type) {
      changes.push({
        kind: 'typeConflict',
        key: field.key,
        fromType: prev.type,
        toType: field.type,
        requiresExplicitMigration: true,
        value: values?.[field.key],
      });
      continue;
    }
    const fromUnit = unitMapFrom[field.key] || prev.unit || null;
    const toUnit = unitMapTo[field.key] || field.unit || null;
    if (fromUnit && toUnit && fromUnit !== toUnit) {
      changes.push({
        kind: 'unitChange',
        key: field.key,
        fromUnit,
        toUnit,
        value: values?.[field.key],
      });
    }
  }

  for (const field of from) {
    if (renameMap[field.key]) continue;
    if (toByKey.has(field.key)) continue;
    if (renamedTargets.has(field.key)) continue;
    changes.push({
      kind: 'remove',
      key: field.key,
      type: field.type,
      value: values?.[field.key],
    });
  }

  return {
    status: changes.some(c => c.kind === 'typeConflict') ? 'needsMigration' : 'ok',
    changes,
  };
}

export function applyDefinitionUpgrade(parameters, diff, {
  renameMap = {},
  accept = true,
  unitConverters = {},
} = {}) {
  if (!accept) return {status: 'rejected', parameters: clone(parameters), applied: []};
  const next = clone(parameters || {});
  const applied = [];
  for (const change of diff.changes || []) {
    if (change.kind === 'typeConflict') {
      throw Object.assign(new Error(`Field ${change.key} type conflict requires explicit migration`), {
        code: 'WORKBENCH_DEFINITION_TYPE_CONFLICT',
        path: change.key,
      });
    }
    if (change.kind === 'rename') {
      if (Object.prototype.hasOwnProperty.call(next, change.fromKey)) {
        next[change.toKey] = next[change.fromKey];
        delete next[change.fromKey];
        applied.push(change);
      }
      continue;
    }
    if (change.kind === 'add') {
      if (!Object.prototype.hasOwnProperty.call(next, change.key)) {
        next[change.key] = change.default;
        applied.push(change);
      }
      continue;
    }
    if (change.kind === 'unitChange') {
      const converter = unitConverters[`${change.fromUnit}->${change.toUnit}`] || unitConverters[change.key];
      if (typeof converter === 'function' && Object.prototype.hasOwnProperty.call(next, change.key)) {
        next[change.key] = converter(next[change.key], change);
        applied.push(change);
      } else if(typeof converter==='number'&&Number.isFinite(converter)&&typeof next[change.key]==='number') {
        next[change.key] *= converter;
        applied.push(change);
      } else {
        applied.push({...change, converted: false});
      }
      continue;
    }
    if (change.kind === 'remove') {
      // Keep orphan values unless explicitly dropped; report only.
      applied.push({...change, kept: Object.prototype.hasOwnProperty.call(next, change.key)});
    }
  }
  // Also apply renameMap entries not listed (safety).
  for (const [fromKey, toKey] of Object.entries(renameMap)) {
    if (Object.prototype.hasOwnProperty.call(next, fromKey) && !Object.prototype.hasOwnProperty.call(next, toKey)) {
      next[toKey] = next[fromKey];
      delete next[fromKey];
    }
  }
  return {status: 'applied', parameters: next, applied};
}

/**
 * Deep-upgrade list item parameter bags using the same field diff (e.g. petals[].parameters).
 */
export function upgradeInstanceParameters(parameters, diff, options = {}) {
  const root = applyDefinitionUpgrade(parameters, diff, options);
  const next = root.parameters;
  const listKey = options.listKey || 'petals';
  if (Array.isArray(next[listKey]) && options.itemParameterKey) {
    next[listKey] = next[listKey].map(item => {
      const bag = item?.[options.itemParameterKey];
      if (!bag || typeof bag !== 'object') return item;
      const upgraded = applyDefinitionUpgrade(bag, diff, options);
      return {...item, [options.itemParameterKey]: upgraded.parameters};
    });
  }
  return root.status === 'rejected'
    ? root
    : {...root, parameters: next};
}
