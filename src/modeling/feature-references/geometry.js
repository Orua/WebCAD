import { contractHash } from '../../contracts/operation-schema.js';
import { logoFaceSignature } from '../../logo-face-signature.js';
import { topologyDetails } from '../rounding/topology.js';

const dispose = value => { try { value?.delete?.(); } catch {} };
const quantize = value => Math.round(value * 1e5) / 1e5;
const tuple = value => { try { return value.toTuple(); } finally { dispose(value); } };
const subtract = (a, b) => a.map((value, i) => value - b[i]);
const point = value => Array.isArray(value) && value.length === 3 && value.every(Number.isFinite);

function boundsOf(shape) {
  const box = shape.boundingBox;
  try { return box.bounds; } finally { dispose(box); }
}

function isoAxis(direction) {
  const length = Math.hypot(...direction);
  if (!Number.isFinite(length) || length === 0) return null;
  const axis = direction.findIndex(value => Math.abs(value / length) >= 1 - 1e-12);
  return axis < 0 ? null : { axis, side: direction[axis] < 0 ? 'min' : 'max' };
}

function close(a, b, bounds, axis) {
  return Math.abs(a - b) <= Math.max(2e-6, (bounds[1][axis] - bounds[0][axis]) * 1e-9);
}

function faceEvidence(face, id, bounds, cad) {
  const center = tuple(face.center);
  const type = face.geomType;
  const normal = type === 'PLANE' ? tuple(face.normalAt()) : null;
  const axisSide = normal ? isoAxis(normal) : null;
  const extreme = axisSide && close(center[axisSide.axis], bounds[axisSide.side === 'min' ? 0 : 1][axisSide.axis], bounds, axisSide.axis) ? axisSide : null;
  const wires = face.wires;
  try {
    const role = extreme ? `plane:${extreme.axis}:${extreme.side}` : null;
    return {
      id, type, center, normal, extreme, role, wireCount: wires.length,
      exact: contractHash({ geometry: logoFaceSignature(face, cad), orientation: face.orientation, normal: normal?.map(quantize) ?? null }),
    };
  } finally { wires.forEach(dispose); }
}

function circleEvidence(edge, cad) {
  const oc = cad.getOC();
  let adaptor, circle, location, axis, direction;
  try {
    adaptor = new oc.BRepAdaptor_Curve(edge.wrapped);
    circle = adaptor.Circle();
    location = circle.Location();
    axis = circle.Axis();
    direction = axis.Direction();
    return { center: [location.X(), location.Y(), location.Z()], radius: circle.Radius(),
      normal: [direction.X(), direction.Y(), direction.Z()] };
  } finally { [direction, axis, location, circle, adaptor].forEach(dispose); }
}

function edgeRole({ edgeType, supports, start, end, circle, length, bounds }) {
  if (supports.length !== 2) return null;
  if (edgeType === 'LINE') {
    const axisSide = isoAxis(subtract(end, start));
    if (!axisSide || supports.some(face => !face.extreme) ||
        supports[0].extreme.axis === supports[1].extreme.axis) return null;
    const axis = axisSide.axis;
    const endpoints = [start[axis], end[axis]].sort((a, b) => a - b);
    if (!close(endpoints[0], bounds[0][axis], bounds, axis) || !close(endpoints[1], bounds[1][axis], bounds, axis)) return null;
    return `full-line:${axis}:${supports.map(face => face.role).sort().join('|')}`;
  }

  const plane = supports.find(face => face.extreme), bore = supports.find(face => face.type === 'CYLINDRE');
  if (!circle || !plane || !bore || isoAxis(circle.normal)?.axis !== plane.extreme.axis ||
      Math.abs(length - 2 * Math.PI * circle.radius) > 1e-5) return null;
  const transverse = circle.center.filter((_, i) => i !== plane.extreme.axis).map(quantize);
  return `bore-rim:${plane.role}:${transverse.join(',')}`;
}

function edgeEvidence(edge, { edgeId: id, adjacentFaceIds }, faces, bounds, cad) {
  const edgeType = edge.geomType;
  const supports = adjacentFaceIds.map(index => faces[index]);
  const start = tuple(edge.startPoint), end = tuple(edge.endPoint);
  const length = cad.measureLength(edge);
  if (!Number.isFinite(length) || length <= 1e-8) return { id, type: edgeType, role: null, exact: null, supportKinds: [] };
  const circle = edgeType === 'CIRCLE' ? circleEvidence(edge, cad) : null;
  const supportKinds = supports.map(face => face.normal ? `plane:${face.normal.map(quantize).join(',')}` : face.type).sort();
  const geom = circle ? {
    center: circle.center.map(quantize), radius: quantize(circle.radius),
    normal: (circle.normal.find(n => Math.abs(n) > 1e-9) < 0 ? circle.normal.map(n => -n) : circle.normal).map(quantize),
    ...(Math.abs(length - 2 * Math.PI * circle.radius) <= 1e-5 ? {} :
      {trim: [start, tuple(edge.pointAt(0.5)), end].map(item => JSON.stringify(item.map(quantize))).sort()}),
  } : { samples: [start, tuple(edge.pointAt(0.2)), tuple(edge.pointAt(0.5)), tuple(edge.pointAt(0.8)), end]
    .map(item => JSON.stringify(item.map(quantize))).sort() };
  const role = edgeRole({ edgeType, supports, start, end, circle, length, bounds });
  return { id, type: edgeType, role, supportKinds, exact: contractHash({ edgeType, length: quantize(length), geom, supportKinds }) };
}

/** Read current OpenCascade topology in the same face/edge index convention as kernel operations. */
export function inspectReferenceGeometry(shape, cad) {
  const nativeFaces = shape.faces, nativeEdges = shape.edges;
  try {
    const bounds = boundsOf(shape);
    const faces = nativeFaces.map((face, id) => faceEvidence(face, id, bounds, cad));
    const edges = topologyDetails(shape, { connectivityOnly: true })
      .map(entry => edgeEvidence(nativeEdges[entry.edgeId], entry, faces, bounds, cad));
    const topologyGuard = contractHash({
      faces: faces.map(face => JSON.stringify([face.type, face.role, face.wireCount])).sort(),
      edges: edges.map(edge => JSON.stringify([edge.type, edge.role, edge.supportKinds])).sort(),
    });
    return { faces, edges, topologyGuard };
  } finally { [...nativeFaces, ...nativeEdges].forEach(dispose); }
}

export function staleTopology(reason, details = {}) {
  const descriptions = {
    ambiguous: '选中的几何对应多个当前面或边，请重新选择。',
    missing: '选中的面或边已失效，请重新选择。',
    unsupported: '缺少可靠的几何对应关系，请重新选择。',
    source: '引用的源特征已经改变，请重新选择。',
  };
  return Object.assign(new Error(descriptions[reason]), {
    code: 'STALE_REFERENCE', recoveryAction: 'RESELECT_TOPOLOGY', details: { reason, ...details },
  });
}

function parts(geometry, kind) {
  if (kind === 'face') return geometry.faces;
  if (kind === 'edge') return geometry.edges;
  throw staleTopology('unsupported', { kind });
}

export function captureTopologySelection(geometry, { sourceFeatureId, kind, ids, point: hitPoint }) {
  if (typeof sourceFeatureId !== 'string' || !sourceFeatureId || !Array.isArray(ids) || !ids.length ||
      ids.some(id => !Number.isInteger(id) || id < 0) || new Set(ids).size !== ids.length ||
      (hitPoint !== undefined && !point(hitPoint))) throw staleTopology('unsupported', { kind });
  const rows = parts(geometry, kind);
  const anchors = ids.map(id => {
    const item = rows.find(row => row.id === id);
    if (!item) throw staleTopology('missing', { kind, id });
    if (!item.exact) throw staleTopology('unsupported', { kind, id });
    const exactMatches = rows.filter(row => row.exact === item.exact).length;
    if (exactMatches !== 1) throw staleTopology('ambiguous', { kind, id });
    const role = item.role && rows.filter(row => row.role === item.role).length === 1 ? item.role : null;
    return { id, exact: item.exact, role };
  });
  return { version: 1, sourceFeatureId, kind, anchors, topologyGuard: geometry.topologyGuard,
    ...(hitPoint !== undefined ? { point: [...hitPoint] } : {}) };
}

export function resolveTopologySelection(geometry, snapshot, { sourceFeatureId }) {
  if (snapshot?.version !== 1 || !Array.isArray(snapshot.anchors) || !snapshot.anchors.length ||
      (snapshot.point !== undefined && !point(snapshot.point))) throw staleTopology('unsupported');
  if (snapshot.sourceFeatureId !== sourceFeatureId) throw staleTopology('source', { sourceFeatureId });
  const rows = parts(geometry, snapshot.kind), used = new Set();
  const bindings = snapshot.anchors.map(anchor => {
    if (!Number.isInteger(anchor?.id) || typeof anchor.exact !== 'string' || !anchor.exact) throw staleTopology('unsupported');
    const details = { kind: snapshot.kind, id: anchor.id, sourceFeatureId };
    let method = 'exact';
    let matches = rows.filter(row => row.exact === anchor.exact);
    if (!matches.length && anchor.role && snapshot.topologyGuard === geometry.topologyGuard) {
      method = 'unique-role';
      matches = rows.filter(row => row.role === anchor.role);
    }
    if (!matches.length) throw staleTopology('missing', details);
    if (matches.length > 1 || used.has(matches[0].id)) throw staleTopology('ambiguous', { ...details, candidateIds: matches.map(row => row.id) });
    const [candidate] = matches;
    used.add(candidate.id);
    return { oldId: anchor.id, id: candidate.id, method };
  });
  return { kind: snapshot.kind, sourceFeatureId, ids: bindings.map(row => row.id), bindings,
    ...(snapshot.point ? { originalPoint: [...snapshot.point] } : {}) };
}