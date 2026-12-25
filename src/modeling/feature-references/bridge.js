import { contractHash } from '../../contracts/operation-schema.js';
import { surfaceBridgeReferenceSlots, surfaceBridgeReferencesCover } from './contract.js';
import { captureTopologySelection, resolveTopologySelection, staleTopology } from './geometry.js';

function bridgeGeometry(geometry) {
  return { ...geometry,
    topologyGuard: contractHash({ base: geometry.topologyGuard, boundaries: geometry.edges.map(edge => edge.bridgeRole ?? null).sort() }),
    edges: geometry.edges.map(edge => ({ ...edge, role: edge.bridgeRole ?? edge.role })),
  };
}

function resolveSide(geometry, side, sourceFeatureId) {
  const edge = geometry.edges.find(candidate => candidate.id === side.edgeId);
  if (!edge?.parameterDirection || !edge.adjacentFaceIds.includes(side.faceId)) {
    throw staleTopology('unsupported', { sourceFeatureId, edgeId: side.edgeId, faceId: side.faceId });
  }
  return edge;
}

export function captureSurfaceBridgeReferences(feature, geometries) {
  const slots = surfaceBridgeReferenceSlots(feature);
  const bindings = slots.map(slot => {
    const geometry = geometries.get(slot.sourceFeatureId);
    const edge = resolveSide(geometry, feature.params[slot.path[0]], slot.sourceFeatureId);
    const selection = captureTopologySelection(geometry, { sourceFeatureId: slot.sourceFeatureId, kind: slot.kind, ids: [slot.id] });
    return { path: slot.path, selection, ...(slot.kind === 'edge' ? { direction: [...edge.parameterDirection] } : {}) };
  });
  return { version: 2, sourceFeatureIds: [...feature.refs], bindings };
}

export function inspectSurfaceBridgeReferences(feature, readGeometry) {
  return new Map(feature.refs.map(id => [id, bridgeGeometry(readGeometry(id))]));
}

export function rebindSurfaceBridgeReferences(feature, geometries) {
  const record = feature.topologyReferences;
  if (!surfaceBridgeReferencesCover(feature, record)) throw staleTopology('unsupported', { featureId: feature.id });
  const params = structuredClone(feature.params);
  const bindings = record.bindings.map(({ path, selection }) => {
    const sourceFeatureId = selection.sourceFeatureId;
    const [binding] = resolveTopologySelection(geometries.get(sourceFeatureId), selection, { sourceFeatureId }).bindings;
    params[path[0]][path[1]] = binding.id;
    return { ...binding, path, kind: selection.kind, sourceFeatureId };
  });
  for (const { path, selection, direction } of record.bindings.filter(item => item.selection.kind === 'edge')) {
    const edge = resolveSide(geometries.get(selection.sourceFeatureId), params[path[0]], selection.sourceFeatureId);
    const alignment = direction.reduce((sum, value, i) => sum + value * edge.parameterDirection[i], 0);
    if (alignment < 1 - 1e-9) throw staleTopology('unsupported', {
      sourceFeatureId: selection.sourceFeatureId, edgeId: edge.id, cause: 'bridge-parameter-direction-changed',
    });
  }
  return { params, bindings };
}