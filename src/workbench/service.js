import {sourceHash} from './workbench-hash.js';
import {refreshProvenance} from './provenance.js';
import {
  exportDefinitionPack,
  validateDefinitionPack,
  diffFieldDefinitions,
  upgradeInstanceParameters,
} from './definition-pack.js';

function uid(prefix='wb'){return `${prefix}_${Math.random().toString(36).slice(2,10)}${Date.now().toString(36)}`;}

export function ensureWorkbenches(document) {
  if (!document.workbenches || typeof document.workbenches !== 'object') document.workbenches = {};
  return document.workbenches;
}

export function assertWorkbenchRecipes(document, workbenches=Object.values(document.workbenches||{})) {
  const byId = new Map((document.features||[]).map(f=>[f.id,f]));
  for (const wb of workbenches) for (const output of wb.outputs||[]) {
    const feature = byId.get(output.featureId);
    if (feature?.op !== 'jsWorkbenchSolid' || feature.params?.workbenchId !== wb.workbenchId ||
        String(feature.params?.outputKey) !== String(output.key)) {
      throw Object.assign(new Error('工程快照缺少工作台输出的原始配方。请使用可重算的源工程。'), {code: 'HISTORY_INVALID',featureId:output.featureId});
    }
  }
}

export function listWorkbenches(document) {
  const items = ensureWorkbenches(document);
  return Object.values(items).map(wb => ({
    workbenchId: wb.workbenchId,
    title: wb.title,
    sourceHash: wb.sourceHash,
    draftSourceHash: wb.draftSourceHash ?? wb.sourceHash,
    parameterHash: wb.parameterHash,
    status: wb.status ?? 'idle',
    outputKeys: (wb.outputs || []).map(o => o.key),
    error: wb.error ?? null,
  }));
}

export function readWorkbench(document, workbenchId) {
  const wb = ensureWorkbenches(document)[workbenchId];
  if (!wb) throw Object.assign(new Error('Workbench not found'), {code: 'WORKBENCH_NOT_FOUND'});
  const fields = Array.isArray(wb.fields) ? wb.fields : [];
  return {
    workbenchId: wb.workbenchId,
    title: wb.title,
    apiVersion: wb.apiVersion ?? 1,
    source: wb.draftSource ?? wb.source,
    activeSource: wb.source,
    definitionId: wb.definitionId ?? null,
    definitionVersion: wb.definitionVersion ?? null,
    definitionSourceHash: wb.definitionSourceHash ?? null,
    sourceHash: wb.sourceHash,
    draftSourceHash: wb.draftSourceHash ?? wb.sourceHash,
    parameters: wb.draftParameters ?? wb.parameters ?? {},
    committedParameters: wb.parameters ?? {},
    parameterHash: wb.parameterHash,
    fields,
    extensions: Array.isArray(wb.extensions) ? wb.extensions : [],
    outputs: wb.outputs || [],
    provenance: (wb.outputs || []).map(o => o.provenance).filter(Boolean),
    status: wb.status ?? 'idle',
    error: wb.error ?? null,
    lastReceipt: wb.lastReceipt ?? null,
  };
}

export function putScript(document, {workbenchId, source, expectedSourceHash, title, definition, fields, extensions}) {
  const items = ensureWorkbenches(document);
  const text = String(source ?? '');
  const hash = sourceHash(text);
  const def = definition;
  if (!def || typeof def !== 'object') {
    throw Object.assign(new Error('Workbench script must be validated in the interpreter Worker before putScript'), {code: 'WORKBENCH_SCRIPT_INVALID', stage: 'script'});
  }
  if (def.apiVersion !== 1) {
    throw Object.assign(new Error(`Unsupported workbench apiVersion ${def.apiVersion}`), {code: 'WORKBENCH_API_VERSION', stage: 'script'});
  }
  if (!workbenchId) {
    const id = uid('wb');
    items[id] = {
      workbenchId: id,
      title: title || def.title || '脚本工作台',
      apiVersion: def.apiVersion,
      source: text,
      sourceHash: hash,
      draftSource: text,
      draftSourceHash: hash,
      parameters: {},
      draftParameters: {},
      parameterHash: sourceHash('{}'),
      outputs: [],
      status: 'draft',
      fields: Array.isArray(fields) ? fields : [],
      extensions: Array.isArray(extensions) ? extensions : [],
      provenanceRevision: null,
    };
    return {workbenchId: id, sourceHash: hash, draftSourceHash: hash, title: items[id].title, created: true, fields: items[id].fields, extensions: items[id].extensions};
  }
  const wb = items[workbenchId];
  if (!wb) throw Object.assign(new Error('Workbench not found'), {code: 'WORKBENCH_NOT_FOUND'});
  const current = wb.draftSourceHash ?? wb.sourceHash;
  if (expectedSourceHash && expectedSourceHash !== current) {
    throw Object.assign(new Error('expectedSourceHash conflict'), {code: 'WORKBENCH_SOURCE_CONFLICT', sourceHash: current, source: wb.draftSource ?? wb.source});
  }
  wb.draftSource = text;
  wb.draftSourceHash = hash;
  wb.title = title || def.title || wb.title;
  wb.apiVersion = def.apiVersion;
  wb.status = 'draft';
  wb.error = null;
  if (Array.isArray(fields)) wb.fields = fields;
  if (Array.isArray(extensions)) wb.extensions = extensions;
  // Script rewrite invalidates prior source ranges until the next successful build/apply.
  if (Array.isArray(wb.outputs)) {
    wb.outputs = wb.outputs.map(o => ({
      ...o,
      provenance: o.provenance
        ? {...o.provenance, status: 'stale', reason: 'SOURCE_REWRITTEN', sourceHash: o.provenance.sourceHash}
        : o.provenance,
    }));
  }
  return {workbenchId, sourceHash: wb.sourceHash, draftSourceHash: hash, title: wb.title, created: false, fields: wb.fields || [], extensions: wb.extensions || []};
}

export function setParameters(document, {workbenchId, parameters, patch}) {
  const wb = ensureWorkbenches(document)[workbenchId];
  if (!wb) throw Object.assign(new Error('Workbench not found'), {code: 'WORKBENCH_NOT_FOUND'});
  const base = {...(wb.draftParameters ?? wb.parameters ?? {})};
  const next = parameters ? structuredClone(parameters) : structuredClone(base);
  if (patch && typeof patch === 'object') Object.assign(next, patch);
  wb.draftParameters = next;
  wb.parameterHash = sourceHash(JSON.stringify(next));
  wb.status = 'draft';
  return {workbenchId, parameters: next, parameterHash: wb.parameterHash};
}

export function attachProvenanceToWorkbench(wb, outputs, {revision = null} = {}) {
  const byKey = new Map((outputs || []).map(o => [String(o.key), o]));
  wb.provenanceRevision = revision;
  wb.outputs = (wb.outputs || []).map(existing => {
    const fresh = byKey.get(String(existing.key));
    if (!fresh?.provenance) return existing;
    return {...existing, provenance: {...fresh.provenance, revision, instanceId: wb.workbenchId}};
  });
  // Ensure outputs created in this apply carry provenance even before map rewrite.
  for (const item of outputs || []) {
    if (!item?.provenance) continue;
    const found = wb.outputs.find(o => String(o.key) === String(item.key));
    if (!found) continue;
    found.provenance = {...item.provenance, revision, instanceId: wb.workbenchId};
  }
  return wb.outputs;
}

export function ensureDefinitions(document) {
  if (!document.workbenchDefinitions || typeof document.workbenchDefinitions !== 'object') document.workbenchDefinitions = {};
  return document.workbenchDefinitions;
}

export function saveDefinitionPack(document, pack) {
  const valid = validateDefinitionPack(pack);
  const defs = ensureDefinitions(document);
  const id = valid.definitionId;
  const key=String(valid.version), previous=defs[id]?.versions?.[key];
  if(previous&&(previous.sourceHash!==valid.sourceHash||
      previous.definitionHash&&valid.definitionHash&&previous.definitionHash!==valid.definitionHash||
      JSON.stringify(previous.fields)!==JSON.stringify(valid.fields)||
      JSON.stringify(previous.fieldUnits||{})!==JSON.stringify(valid.fieldUnits||{}))){
    throw Object.assign(new Error('同一定义编号与版本已存在不同内容，请使用新的版本编号。'),{code:'WORKBENCH_DEFINITION_HASH'});
  }
  defs[id] = {
    ...valid,
    // Keep one record per definitionId; versions stacked lightly.
    versions: {
      ...(defs[id]?.versions || {}),
      [String(valid.version)]: {
        version: String(valid.version),
        sourceHash: valid.sourceHash,
        schemaVersion:valid.schemaVersion,
        definitionHash:valid.definitionHash,
        requiredExtensions:valid.requiredExtensions,
        source: valid.source,
        fields: valid.fields,
        fieldUnits: valid.fieldUnits || {},
        title: valid.title,
        apiVersion: valid.apiVersion,
      },
    },
    latestVersion: previous?defs[id].latestVersion:key,
    title: valid.title,
    sourceHash: valid.sourceHash,
  };
  return {definitionId: id, version: String(valid.version), sourceHash: valid.sourceHash};
}

export function listDefinitionPacks(document,query=''){
  const tokens=query.trim().toLocaleLowerCase().split(/\s+/).filter(Boolean);
  return Object.values(document.workbenchDefinitions||{}).flatMap(entry=>
    Object.values(entry.versions||{}).map(version=>({
      definitionId:entry.definitionId,title:version.title||entry.title,version:version.version,
      apiVersion:version.apiVersion,latest:version.version===entry.latestVersion,
    }))).filter(entry=>{
      const index=[entry.definitionId,entry.title,entry.version].join(' ').toLocaleLowerCase();
      return tokens.every(token=>index.includes(token));
    }).slice(0,100);
}

export function readDefinitionPack(document, definitionId, version) {
  const defs = ensureDefinitions(document);
  const entry = defs[definitionId];
  if (!entry) throw Object.assign(new Error('Definition not found'), {code: 'WORKBENCH_DEFINITION_NOT_FOUND'});
  const ver = String(version || entry.latestVersion);
  const pack = entry.versions?.[ver];
  if (!pack) throw Object.assign(new Error('Definition version not found'), {code: 'WORKBENCH_DEFINITION_NOT_FOUND'});
  return validateDefinitionPack({
    schemaVersion: pack.schemaVersion||1,
    definitionHash:pack.definitionHash,
    requiredExtensions:pack.requiredExtensions,
    kind: 'webcad-workbench-definition',
    definitionId,
    version: ver,
    apiVersion: pack.apiVersion || 1,
    title: pack.title || entry.title,
    sourceHash: pack.sourceHash,
    source: pack.source,
    fields: pack.fields || [],
    fieldUnits: pack.fieldUnits || {},
  });
}

export function bindWorkbenchDefinition(wb, {definitionId, version, sourceHash}) {
  wb.definitionId = definitionId;
  wb.definitionVersion = String(version);
  wb.definitionSourceHash = sourceHash;
  return wb;
}

export {sourceHash, uid, refreshProvenance, exportDefinitionPack, validateDefinitionPack, diffFieldDefinitions, upgradeInstanceParameters};
