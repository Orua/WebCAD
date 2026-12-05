import {evaluateWorkbenchScript, describeFields, sourceHash} from './runtime.js';
import {buildBSplineSolid, placeSolid} from './bspline-solid.js';
import {
  buildProvenanceRecord,
  calibrateSourceStartAnonLine,
  refreshProvenance,
} from './provenance.js';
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
    sourceHash: wb.sourceHash,
    draftSourceHash: wb.draftSourceHash ?? wb.sourceHash,
    parameters: wb.draftParameters ?? wb.parameters ?? {},
    committedParameters: wb.parameters ?? {},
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
  // Prefer Worker-prevalidated definition; never evaluate arbitrary source on the UI thread.
  const def = definition || (typeof DedicatedWorkerGlobalScope !== 'undefined'
    ? evaluateWorkbenchScript(text)
    : null);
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

export function runWorkbenchBuild(cad, document, {workbenchId, useDraft = true}) {
  const wb = ensureWorkbenches(document)[workbenchId];
  if (!wb) throw Object.assign(new Error('Workbench not found'), {code: 'WORKBENCH_NOT_FOUND'});
  const source = useDraft ? (wb.draftSource ?? wb.source) : wb.source;
  const values = useDraft ? (wb.draftParameters ?? wb.parameters ?? {}) : (wb.parameters ?? {});
  const def = evaluateWorkbenchScript(source);
  const fields = describeFields(def, values);
  const outputs = [];
  const seen = new Set();
  const sourceStartAnonLine = calibrateSourceStartAnonLine();
  const hash = sourceHash(source);
  cad.__workbenchBuildBSplineSolid = (net) => buildBSplineSolid(cad, net);
  cad.__workbenchPlaceSolid = (shape, placement) => placeSolid(shape, placement);
  const facade = {
    makeBSplineSolid(net) {
      const shape = buildBSplineSolid(cad, net);
      shape.__workbenchNet = net;
      shape.__workbenchPlacement = {rotationDeg:0,xMm:0,yMm:0,zMm:0};
      return shape;
    },
    place(shape, placement) {
      const next = placeSolid(shape, placement);
      if (shape.__workbenchNet) next.__workbenchNet = shape.__workbenchNet;
      next.__workbenchPlacement = {...(shape.__workbenchPlacement||{}), ...placement};
      return next;
    },
    rotate(shape, deg) {
      const next = shape.rotate(deg, [0,0,0], [0,0,1]);
      if (shape.__workbenchNet) next.__workbenchNet = shape.__workbenchNet;
      const prev = shape.__workbenchPlacement || {rotationDeg:0,xMm:0,yMm:0,zMm:0};
      next.__workbenchPlacement = {...prev, rotationDeg:(prev.rotationDeg||0)+deg};
      return next;
    },
    translate(shape, xyz) {
      const next = shape.translate(xyz);
      if (shape.__workbenchNet) next.__workbenchNet = shape.__workbenchNet;
      const prev = shape.__workbenchPlacement || {rotationDeg:0,xMm:0,yMm:0,zMm:0};
      next.__workbenchPlacement = {...prev, xMm:(prev.xMm||0)+(xyz[0]||0), yMm:(prev.yMm||0)+(xyz[1]||0), zMm:(prev.zMm||0)+(xyz[2]||0)};
      return next;
    },
    output({key, shape, color, name, parameterPath, sourceHint}) {
      const k = String(key);
      if (seen.has(k)) throw Object.assign(new Error(`Duplicate output key ${k}`), {stage:'build', code:'WORKBENCH_DUPLICATE_OUTPUT', path:`outputs.${k}`});
      seen.add(k);
      if (!shape) throw Object.assign(new Error('output shape required'), {stage:'build', code:'WORKBENCH_OUTPUT'});
      const stack = new Error().stack;
      let provenance = buildProvenanceRecord({
        instanceId: workbenchId,
        outputKey: k,
        sourceHash: hash,
        source,
        stack,
        fields,
        values,
        parameterPath: parameterPath || sourceHint?.parameterPath,
        revision: wb.provenanceRevision ?? null,
        sourceStartAnonLine,
      });
      // Optional explicit range from generator (face/edge only when reliable); body-level always from stack.
      if (sourceHint?.sourceRange && provenance.status !== 'ok') {
        provenance = {...provenance, sourceRange: sourceHint.sourceRange, status: 'ok', reason: null};
      }
      outputs.push({
        key:k,
        shape,
        color,
        name,
        net: shape.__workbenchNet || null,
        placement: shape.__workbenchPlacement || null,
        provenance,
      });
    },
  };
  try {
    def.build(values, facade);
  } catch (error) {
    throw Object.assign(error, {stage: error.stage || 'build'});
  }
  return {definition: def, values, source, sourceHash: hash, outputs, fields};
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
  defs[id] = {
    ...valid,
    // Keep one record per definitionId; versions stacked lightly.
    versions: {
      ...(defs[id]?.versions || {}),
      [String(valid.version)]: {
        version: String(valid.version),
        sourceHash: valid.sourceHash,
        source: valid.source,
        fields: valid.fields,
        fieldUnits: valid.fieldUnits || {},
        title: valid.title,
        apiVersion: valid.apiVersion,
      },
    },
    latestVersion: String(valid.version),
    title: valid.title,
    sourceHash: valid.sourceHash,
  };
  return {definitionId: id, version: String(valid.version), sourceHash: valid.sourceHash};
}

export function readDefinitionPack(document, definitionId, version) {
  const defs = ensureDefinitions(document);
  const entry = defs[definitionId];
  if (!entry) throw Object.assign(new Error('Definition not found'), {code: 'WORKBENCH_DEFINITION_NOT_FOUND'});
  const ver = String(version || entry.latestVersion);
  const pack = entry.versions?.[ver];
  if (!pack) throw Object.assign(new Error('Definition version not found'), {code: 'WORKBENCH_DEFINITION_NOT_FOUND'});
  return validateDefinitionPack({
    schemaVersion: 1,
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

export {sourceHash, evaluateWorkbenchScript, describeFields, uid, refreshProvenance, exportDefinitionPack, validateDefinitionPack, diffFieldDefinitions, upgradeInstanceParameters};
