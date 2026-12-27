import { contractHash } from '../../contracts/operation-schema.js';
import { surfaceBridgeReferenceSlots, surfaceBridgeReferencesCover } from './contract.js';
import { captureTopologySelection, resolveTopologySelection, staleTopology } from './geometry.js';
import { matchingWitnessPoints, translatedWitnessPoints } from './bridge-curve.js';

function bridgeGeometry(geometry) {
  return { ...geometry,
    topologyGuard: contractHash({ base: geometry.topologyGuard, boundaries: geometry.edges.map(edge => edge.bridgeRole ?? null).sort() }),
    edges: geometry.edges.map(edge => ({ ...edge, role: edge.bridgeRole ?? edge.role })),
  };
}

function resolveSide(geometry, side, sourceFeatureId, edgeId) {
  const edge = geometry.edges.find(candidate => candidate.id === edgeId);
  if ((!edge?.parameterDirection && !edge?.bridgeCurve) || !edge.adjacentFaceIds.includes(side.faceId)) {
    throw staleTopology('unsupported', { sourceFeatureId, edgeId, faceId: side.faceId });
  }
  return edge;
}

function chord(edge) {
  if (edge.parameterDirection) return [...edge.parameterDirection];
  const { points } = edge.bridgeCurve, vector = points.at(-1).map((value, i) => value - points[0][i]);
  const length = Math.hypot(...vector);
  return vector.map(value => value / length);
}

function faceDescription(face) {
  return { type: face.type, orientation: face.orientation, wireCount: face.wireCount };
}

function sameFaceDescription(face, expected) {
  return face?.type === expected.type && face.orientation === expected.orientation && face.wireCount === expected.wireCount;
}

export function captureSurfaceBridgeReferences(feature, geometries) {
  const slots = surfaceBridgeReferenceSlots(feature);
  const bindings = slots.map(slot => {
    const geometry = geometries.get(slot.sourceFeatureId), side = feature.params[slot.path[0]];
    const selection = captureTopologySelection(geometry, { sourceFeatureId: slot.sourceFeatureId, kind: slot.kind, ids: [slot.id] });
    const item = { path: slot.path, selection };
    if (slot.kind === 'edge') {
      const edge = resolveSide(geometry, side, slot.sourceFeatureId, slot.id);
      item.direction = chord(edge);
      if (edge.bridgeCurve) {
        const face = geometry.faces.find(row => row.id === side.faceId);
        item.curve = { ...edge.bridgeCurve, bounds: geometry.bounds, support: faceDescription(face), singleFace: geometry.faces.length === 1 };
      }
    }
    return item;
  });
  return { version: 2, sourceFeatureIds: [...feature.refs], bindings };
}

export function inspectSurfaceBridgeReferences(feature, readGeometry) {
  return new Map(feature.refs.map(id => [id, bridgeGeometry(readGeometry(id))]));
}

function translation(bounds, previous) {
  const delta = bounds[0].map((value, i) => value - previous[0][i]);
  return bounds[1].every((value, i) => Math.abs(value - previous[1][i] - delta[i]) <= 2e-6) ? delta : null;
}

function matchCurve(geometry, { selection, curve }) {
  const [anchor] = selection.anchors;
  const details = { sourceFeatureId: selection.sourceFeatureId, edgeId: anchor.id };
  const exact = geometry.edges.filter(edge => edge.exact === anchor.exact);
  if (exact.length > 1) throw staleTopology('ambiguous', details);
  const sameTopology = geometry.topologyGuard === selection.topologyGuard;
  const delta = exact.length ? [0, 0, 0] : sameTopology ? translation(geometry.bounds, curve.bounds) : null;
  if (!delta) throw staleTopology('missing', details);
  const expected = translatedWitnessPoints(curve.points, delta);
  const candidates = (exact.length ? exact : geometry.edges).filter(edge => edge.bridgeCurve?.type === curve.type);
  const matches = candidates.filter(({ bridgeCurve }) =>
    bridgeCurve.basis === curve.basis && matchingWitnessPoints(bridgeCurve.points, expected));
  if (matches.length > 1) throw staleTopology('ambiguous', details);
  if (!matches.length) {
    const reversed = candidates.some(({ bridgeCurve }) => matchingWitnessPoints([...bridgeCurve.points].reverse(), expected));
    throw staleTopology(reversed ? 'unsupported' : 'missing', {
      ...details, ...(reversed ? { cause: 'bridge-parameter-direction-changed' } : {}),
    });
  }
  return { id: matches[0].id, oldId: anchor.id, method: exact.length ? 'exact' : 'translated-curve' };
}

function faceBinding(geometry, snapshot, supports) {
  try { return resolveTopologySelection(geometry, snapshot, { sourceFeatureId: snapshot.sourceFeatureId }).bindings[0]; }
  catch (error) {
    if (error.details?.reason !== 'missing' || geometry.faces.length !== 1 ||
        geometry.topologyGuard !== snapshot.topologyGuard) throw error;
    const [face] = geometry.faces;
    const curve = supports.find(item => item.curve)?.curve;
    const rectangle = supports.some(({selection}) => geometry.edges.some(edge =>
      edge.rectangularBoundary && edge.role === selection.anchors[0].role));
    if (!rectangle && (!curve?.singleFace || !sameFaceDescription(face, curve.support))) throw error;
    return { oldId: snapshot.anchors[0].id, id: face.id, method: 'curve-support' };
  }
}

export function rebindSurfaceBridgeReferences(feature, geometries) {
  const record = feature.topologyReferences;
  if (!surfaceBridgeReferencesCover(feature, record)) throw staleTopology('unsupported', { featureId: feature.id });
  const params = structuredClone(feature.params);
  const edges = record.bindings.filter(item => item.selection.kind === 'edge');
  const bindings = record.bindings.map(item => {
    const { path, selection } = item, { kind, sourceFeatureId } = selection;
    const geometry = geometries.get(sourceFeatureId);
    const binding = kind === 'face' ? faceBinding(geometry, selection, edges.filter(edge => edge.path[0] === path[0])) :
      item.curve ? matchCurve(geometry, item) : resolveTopologySelection(geometry, selection, { sourceFeatureId }).bindings[0];
    const side = params[path[0]];
    if (path[1] === 'edgeIds') side.edgeIds[path[2]] = binding.id;
    else side[path[1]] = binding.id;
    return { ...binding, path, kind, sourceFeatureId };
  });
  for (const { path, selection, direction, curve } of edges) {
    const geometry = geometries.get(selection.sourceFeatureId), side = params[path[0]];
    const edgeId = path[1] === 'edgeIds' ? side.edgeIds[path[2]] : side.edgeId;
    const edge = resolveSide(geometry, side, selection.sourceFeatureId, edgeId);
    const actual = chord(edge), alignment = direction.reduce((sum, value, i) => sum + value * actual[i], 0);
    if (alignment < 1 - 1e-9) throw staleTopology('unsupported', {
      sourceFeatureId: selection.sourceFeatureId, edgeId: edge.id, cause: 'bridge-parameter-direction-changed',
    });
    if (curve && !sameFaceDescription(geometry.faces.find(face => face.id === side.faceId), curve.support)) {
      throw staleTopology('unsupported', { sourceFeatureId: selection.sourceFeatureId, edgeId: edge.id, cause: 'bridge-support-changed' });
    }
  }
  if (!surfaceBridgeReferenceSlots({...feature, params})) throw staleTopology('ambiguous', {featureId:feature.id});
  return { params, bindings };
}
