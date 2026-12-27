import { captureTopologySelection, resolveTopologySelection, staleTopology } from './geometry.js';

import { extendedReferenceSlots, featureReferencesCover, readReferenceSelectors, validFeatureReferenceRecord } from './contract.js';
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

function rebindWholeSelection(geometry, record, operation) {
  const { bindings } = record;
  const face = geometry.faces.length === 1 ? geometry.faces[0] : null;
  const singleSheet = operation === 'splitSurface' && bindings.length === 1 && bindings[0].selection.kind === 'face' &&
    face?.type === 'BSPLINE_SURFACE' && face.wireCount === 1;
  const fullEdgeSet = (operation === 'fillet' || operation === 'chamfer') && bindings.length === geometry.edges.length &&
    bindings.every(({ path, selection }) => path[0] === 'edgeIds' && selection.kind === 'edge');
  if ((!singleSheet && !fullEdgeSet) ||
    !bindings.every(({ selection }) => selection.topologyGuard === geometry.topologyGuard)) return null;
  // The selected set has only one possible result. Its members need no
  // pairwise geometric correspondence for a constant blend or single-face split.
  return bindings.map(({ path, selection }, index) => ({
    path: [...path], kind: selection.kind, oldId: selection.anchors[0].id,
    id: singleSheet ? face.id : geometry.edges[index].id,
    method: singleSheet ? 'single-sheet' : 'complete-edge-set',
  }));
}

export function rebindFeatureReferences(geometry, record, { sourceFeatureId, params, operation }) {
  if (record?.sourceFeatureId !== sourceFeatureId) throw staleTopology('source', { sourceFeatureId });
  if (!validFeatureReferenceRecord(params, record, sourceFeatureId)) throw staleTopology('unsupported', { sourceFeatureId });
  const used = new Set();
  let bindings;
  try {
    bindings = record.bindings.map(({ path, selection }) => {
      const [binding] = resolveTopologySelection(geometry, selection, { sourceFeatureId }).bindings;
      const target = `${selection.kind}:${binding.id}`;
      if (used.has(target)) throw staleTopology('ambiguous', { sourceFeatureId, candidateIds: [binding.id] });
      used.add(target);
      return { path: [...path], kind: selection.kind, ...binding };
    });
  } catch (error) {
    if (error.code !== 'STALE_REFERENCE' || error.details?.reason !== 'missing') throw error;
    bindings = rebindWholeSelection(geometry, record, operation);
    if (!bindings) throw error;
  }

  const rebound = structuredClone(params);
  for (const binding of bindings) {
    const parent = binding.path.slice(0, -1).reduce((value, key) => value[key], rebound);
    parent[binding.path.at(-1)] = binding.id;
  }
  return { params: rebound, bindings };
}

function extendedGeometry(geometry) {
  const singleCurve = geometry.faces.length === 0 && geometry.edges.length === 1;
  return { ...geometry,
    faces: geometry.faces.map(face => ({ ...face, role:face.rodRole ?? face.role ?? (geometry.faces.length===1 && face.wireCount===1 ?
      `single-sheet:${face.type}:${face.orientation}` : null) })),
    edges: geometry.edges.map(edge => ({ ...edge, role: edge.projectedSheetRole ?? edge.role ?? edge.bridgeRole ??
      (singleCurve ? `single-curve:${edge.type}:${edge.closed}` : null) })),
  };
}

export function captureExtendedReferences(feature, geometries) {
  const bindings = extendedReferenceSlots(feature).map(({path, kind, id, sourceFeatureId}) => {
    const geometry = extendedGeometry(geometries.get(sourceFeatureId));
    const selection = captureTopologySelection(geometry,{sourceFeatureId,kind,ids:[id]});
    const direction = kind === 'edge' ? geometry.edges.find(edge => edge.id === id)?.parameterChord : null;
    return {path, selection, ...(direction ? {direction} : {})};
  });
  return {version:2,sourceFeatureIds:[...feature.refs],bindings};
}

export function rebindExtendedReferences(feature, geometries) {
  const record = feature.topologyReferences;
  if (!featureReferencesCover(feature, record)) throw staleTopology('unsupported', {featureId:feature.id});
  const params = structuredClone(feature.params), used = new Map();
  const bindings = record.bindings.map(({path, selection, direction}) => {
    const { kind, sourceFeatureId } = selection, geometry = extendedGeometry(geometries.get(sourceFeatureId));
    const [result] = resolveTopologySelection(geometry, selection, {sourceFeatureId}).bindings;
    if (direction) {
      const next = geometry.edges.find(edge => edge.id === result.id)?.parameterChord;
      if (!next || direction.reduce((sum,n,i) => sum + n*next[i],0) <= 0) throw staleTopology('unsupported', {
        sourceFeatureId, edgeId:result.id, cause:'parameter-direction-changed',
      });
    }
    const slot = JSON.stringify([sourceFeatureId,kind,result.id]);
    if (used.has(slot) && used.get(slot) !== result.oldId) throw staleTopology('ambiguous', {sourceFeatureId,candidateIds:[result.id]});
    used.set(slot,result.oldId);
    const parent = path.slice(0,-1).reduce((value,key) => value[key],params);
    parent[path.at(-1)] = result.id;
    return {...result,path,kind,sourceFeatureId};
  });
  return {params,bindings};
}
