import { captureTopologySelection, resolveTopologySelection, staleTopology } from './geometry.js';

import { readReferenceSelectors, validFeatureReferenceRecord } from './contract.js';
export { featureReferencesCover, supportedReferencePaths } from './contract.js';

const pathKey = path => JSON.stringify(path);

function selectedByPath(params) {
  const selected = readReferenceSelectors(params);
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

export function rebindFeatureReferences(geometry, record, { sourceFeatureId, params }) {
  if (record?.sourceFeatureId !== sourceFeatureId) throw staleTopology('source', { sourceFeatureId });
  if (!validFeatureReferenceRecord(params, record, sourceFeatureId)) throw staleTopology('unsupported', { sourceFeatureId });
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