import { captureTopologySelection, resolveTopologySelection, staleTopology } from './geometry.js';

const scalarKinds = new Map([['edgeId', 'edge'], ['faceId', 'face'], ['neutralFaceId', 'face']]);
const listKinds = new Map([['edgeIds', 'edge'], ['faceIds', 'face']]);
const chosenId = value => Number.isInteger(value) && value >= 0;
const pathKey = path => JSON.stringify(path);

function selectors(params) {
  const found = [];
  function walk(value, path) {
    if (!value || typeof value !== 'object') return true;
    for (const [key, item] of Object.entries(value)) {
      // Array entries can contain nested selector objects.
      const next = [...path, Array.isArray(value) ? Number(key) : key];
      if (scalarKinds.has(key)) {
        if (!chosenId(item)) return false;
        found.push({ path: next, kind: scalarKinds.get(key), id: item });
      } else if (listKinds.has(key)) {
        if (!Array.isArray(item) || !item.every(chosenId) || new Set(item).size !== item.length) return false;
        found.push(...item.map((id, index) => ({ path: [...next, index], kind: listKinds.get(key), id })));
      } else if (!walk(item, next)) return false;
    }
    return true;
  }
  return walk(params, []) ? found : null;
}

function supportedFeature(feature) {
  const { op, refs, params } = feature || {};
  if (!Array.isArray(refs) || refs.length !== 1 || typeof refs[0] !== 'string' || !refs[0] ||
      !params || Array.isArray(params) || typeof params !== 'object') return null;

  const selected = selectors(params);
  if (!selected?.length) return null;
  if (op === 'faceHole') {
    if (selected.length !== 1 || pathKey(selected[0].path) !== '["faceId"]' ||
        !Array.isArray(params.point) || params.point.length !== 3 || !params.point.every(Number.isFinite)) return null;
    return selected;
  }
  const amount = params[op === 'fillet' ? 'radius' : 'distance'];
  if (!['fillet', 'chamfer'].includes(op) || params.allEdges === true || params.selector != null || params.blendLaw != null ||
      !Number.isFinite(amount) || amount <= 0) return null;
  return selected.every(item => item.path.length === 2 && item.path[0] === 'edgeIds') ? selected : null;
}

/** Null keeps the legacy topology guard active for every unsupported feature. */
export function supportedReferencePaths(feature) {
  return supportedFeature(feature)?.map(item => item.path) ?? null;
}

function selectedByPath(params) {
  const selected = selectors(params);
  if (!selected?.length) throw staleTopology('unsupported');
  return new Map(selected.map(item => [pathKey(item.path), item]));
}

export function captureFeatureReferences(geometry, { sourceFeatureId, params, paths }) {
  const selected = selectedByPath(params);
  if (!Array.isArray(paths) || paths.length !== selected.size || new Set(paths.map(pathKey)).size !== paths.length ||
      paths.some(path => !selected.has(pathKey(path)))) throw staleTopology('unsupported');
  const bindings = paths.map(path => {
    const { id, kind } = selected.get(pathKey(path));
    return { path: [...path], selection: captureTopologySelection(geometry, { sourceFeatureId, kind, ids: [id] }) };
  });
  return { version: 1, sourceFeatureId, bindings };
}

function validRecord(params, record, sourceFeatureId) {
  const current = selectors(params);
  if (!current?.length || record?.version !== 1 || record.sourceFeatureId !== sourceFeatureId ||
      !Array.isArray(record.bindings) || current.length !== record.bindings.length) return false;
  const expected = new Map(current.map(item => [pathKey(item.path), item]));
  const found = new Set();
  return record.bindings.every(binding => {
    if (!Array.isArray(binding?.path)) return false;
    const key = pathKey(binding.path), item = expected.get(key), snapshot = binding.selection;
    if (found.has(key) || !item || snapshot?.version !== 1 || snapshot.kind !== item.kind ||
        snapshot.sourceFeatureId !== sourceFeatureId || !Array.isArray(snapshot.anchors) || snapshot.anchors.length !== 1 ||
        snapshot.anchors[0]?.id !== item.id || typeof snapshot.anchors[0].exact !== 'string' || !snapshot.anchors[0].exact) return false;
    found.add(key);
    return true;
  });
}

export function featureReferencesCover(feature, record) {
  return supportedFeature(feature) !== null && validRecord(feature.params, record, feature.refs[0]);
}

export function rebindFeatureReferences(geometry, record, { sourceFeatureId, params }) {
  if (record?.sourceFeatureId !== sourceFeatureId) throw staleTopology('source', { sourceFeatureId });
  if (!validRecord(params, record, sourceFeatureId)) throw staleTopology('unsupported', { sourceFeatureId });
  const used = new Set();
  const bindings = record.bindings.map(({ path, selection }) => {
    const [binding] = resolveTopologySelection(geometry, selection, { sourceFeatureId }).bindings;
    const target = `${selection.kind}:${binding.id}`;
    if (used.has(target)) throw staleTopology('ambiguous', { sourceFeatureId, candidateIds: [binding.id] });
    used.add(target);
    return { path: [...path], kind: selection.kind, ...binding };
  });

  const rebound = structuredClone(params);
  for (const binding of bindings) {
    const parent = binding.path.slice(0, -1).reduce((value, key) => value[key], rebound);
    parent[binding.path.at(-1)] = binding.id;
  }
  return { params: rebound, bindings };
}