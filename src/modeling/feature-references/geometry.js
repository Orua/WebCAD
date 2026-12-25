import { contractHash } from '../../contracts/operation-schema.js';
import { logoFaceSignature } from '../../logo-face-signature.js';
import { topologyDetails } from '../rounding/topology.js';
import { readBridgeCurve } from './bridge-curve.js';

const dispose = value => { try { value?.delete?.(); } catch {} };
const quantize = value => Math.round(value * 1e5) / 1e5;
const tuple = value => { try { return value.toTuple(); } finally { dispose(value); } };
const subtract = (a, b) => a.map((value, i) => value - b[i]);
const point = value => Array.isArray(value) && value.length === 3 && value.every(Number.isFinite);

const dot = (a, b) => a.reduce((sum, value, i) => sum + value * b[i], 0);
const cross = (a, b) => a.map((_, i) => a[(i + 1) % 3] * b[(i + 2) % 3] - a[(i + 2) % 3] * b[(i + 1) % 3]);
const unit = direction => {
  const length = Math.hypot(...direction);
  return Number.isFinite(length) && length > 0 ? direction.map(value => value / length) : null;
};

function directionRole(direction) {
  const normalized = unit(direction);
  if (!normalized) return null;
  const axis = normalized.findIndex(value => Math.abs(value) >= 1 - 1e-12);
  if (axis >= 0) {
    const vector = [0, 0, 0];
    vector[axis] = 1;
    return { axis, key: String(axis), vector, side: normalized[axis] < 0 ? 'min' : 'max' };
  }
  const sign = normalized.find(value => Math.abs(value) > 1e-9) < 0 ? -1 : 1;
  const vector = normalized.map(value => value * sign);
  const key = vector.map(value => Math.round(value * 1e9) / 1e9).join(',');
  return { axis: null, key, vector, side: sign < 0 ? 'min' : 'max' };
}

function optimalBounds(nativeShape, oc) {
  let box, lower, upper;
  try {
    box = new oc.Bnd_Box();
    oc.BRepBndLib.AddOptimal(nativeShape, box, false, false);
    lower = box.CornerMin();
    upper = box.CornerMax();
    return [[lower.X(), lower.Y(), lower.Z()], [upper.X(), upper.Y(), upper.Z()]];
  } finally { [upper, lower, box].forEach(dispose); }
}

function directionalBoundsReader(shape, cad) {
  const oc = cad.getOC(), world = optimalBounds(shape.wrapped, oc), known = new Map();
  return direction => {
    if (direction.axis !== null) return world.map(point => point[direction.axis]);
    if (known.has(direction.key)) return known.get(direction.key);
    const z = direction.vector, seed = Math.abs(z[0]) < 0.9 ? [1, 0, 0] : [0, 1, 0];
    const x = unit(cross(seed, z)), y = cross(z, x);
    let transform, builder, transformed;
    try {
      transform = new oc.gp_Trsf();
      transform.SetValues(...x, 0, ...y, 0, ...z, 0);
      builder = new oc.BRepBuilderAPI_Transform(shape.wrapped, transform, false, false);
      transformed = builder.Shape();
      const range = optimalBounds(transformed, oc).map(point => point[2]);
      known.set(direction.key, range);
      return range;
    } finally { [transformed, builder, transform].forEach(dispose); }
  };
}

function close(a, b, range) {
  return Math.abs(a - b) <= Math.max(2e-6, (range[1] - range[0]) * 1e-9);
}
function faceEvidence(face, id, directionalBounds, cad) {
  const center = tuple(face.center);
  const type = face.geomType;
  const normal = type === 'PLANE' ? tuple(face.normalAt()) : null;
  const direction = normal ? directionRole(normal) : null;
  const range = direction ? directionalBounds(direction) : null;
  const extreme = range && close(dot(center, direction.vector), range[direction.side === 'min' ? 0 : 1], range) ? direction : null;
  const wires = face.wires;
  try {
    const role = extreme ? `plane:${extreme.key}:${extreme.side}` : null;
    return {
      id, type, center, normal, extreme, role, wireCount: wires.length, orientation: face.orientation,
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

function edgeRole({ edgeType, supports, start, end, circle, length, directionalBounds }) {
  if (supports.length !== 2) return null;
  if (edgeType === 'LINE') {
    const direction = directionRole(subtract(end, start));
    if (!direction || supports.some(face => !face.extreme) || supports[0].extreme.key === supports[1].extreme.key) return null;
    const range = directionalBounds(direction);
    const endpoints = [dot(start, direction.vector), dot(end, direction.vector)].sort((a, b) => a - b);
    if (!close(endpoints[0], range[0], range) || !close(endpoints[1], range[1], range)) return null;
    return `full-line:${direction.key}:${supports.map(face => face.role).sort().join('|')}`;
  }

  const plane = supports.find(face => face.extreme), bore = supports.find(face => face.type === 'CYLINDRE');
  if (!circle || !plane || !bore || directionRole(circle.normal)?.key !== plane.extreme.key ||
      Math.abs(length - 2 * Math.PI * circle.radius) > 1e-5) return null;
  const direction = plane.extreme, along = dot(circle.center, direction.vector);
  const transverse = direction.axis === null ? circle.center.map((value, i) => value - along * direction.vector[i]) :
    circle.center.filter((_, i) => i !== direction.axis);
  return `bore-rim:${plane.role}:${transverse.map(quantize).join(',')}`;
}
function sheetBoundaryRole(edgeType, supports, start, end, directionalBounds) {
  if (edgeType !== 'LINE' || supports.length !== 1 || !supports[0].extreme) return null;
  const support = supports[0], along = directionRole(subtract(end, start));
  if (!along) return null;
  const lateral = directionRole(cross(support.normal, along.vector));
  if (!lateral) return null;
  const span = directionalBounds(along), crossSpan = directionalBounds(lateral);
  const endpoints = [dot(start, along.vector), dot(end, along.vector)].sort((a, b) => a - b);
  if (!close(endpoints[0], span[0], span) || !close(endpoints[1], span[1], span)) return null;
  const coordinate = dot(start, lateral.vector);
  const sides = crossSpan.flatMap((value, index) => close(coordinate, value, crossSpan) ? [index === 0 ? 'min' : 'max'] : []);
  if (sides.length !== 1 || !close(dot(end, lateral.vector), coordinate, crossSpan)) return null;
  return JSON.stringify(['sheet-boundary', support.role, along.key, lateral.key, sides[0]]);
}

function edgeEvidence(edge, { edgeId: id, adjacentFaceIds }, faces, directionalBounds, cad, bridgeCurves) {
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
  const role = edgeRole({ edgeType, supports, start, end, circle, length, directionalBounds });
  return { id, type: edgeType, role, supportKinds, adjacentFaceIds,
    bridgeRole: faces.length === 1 ? sheetBoundaryRole(edgeType, supports, start, end, directionalBounds) : null,
    parameterDirection: edgeType === 'LINE' ? unit(subtract(end, start)) : null,
    exact: contractHash({ edgeType, length: quantize(length), geom, supportKinds }),
    ...(bridgeCurves ? { bridgeCurve: readBridgeCurve(edge, cad) } : {}) };
}

/** Read current OpenCascade topology in the same face/edge index convention as kernel operations. */
export function inspectReferenceGeometry(shape, cad, { bridgeCurves = false } = {}) {
  const nativeFaces = shape.faces, nativeEdges = shape.edges;
  try {
    // Viewport recovery and persistent history share the same inspection cap.
    if (nativeFaces.length > 512 || nativeEdges.length > 2048) throw staleTopology('unsupported', {
      faceCount: nativeFaces.length, edgeCount: nativeEdges.length,
    });
    const bounds = optimalBounds(shape.wrapped, cad.getOC());
    const directionalBounds = directionalBoundsReader(shape, cad, bounds);
    const faces = nativeFaces.map((face, id) => faceEvidence(face, id, directionalBounds, cad));
    const edges = topologyDetails(shape, { connectivityOnly: true })
      .map(entry => edgeEvidence(nativeEdges[entry.edgeId], entry, faces, directionalBounds, cad, bridgeCurves));
    const topologyGuard = contractHash({
      faces: faces.map(face => JSON.stringify([face.type, face.role, face.wireCount])).sort(),
      edges: edges.map(edge => JSON.stringify([edge.type, edge.role, edge.supportKinds])).sort(),
    });
    return { faces, edges, topologyGuard, ...(bridgeCurves ? { bounds } : {}) };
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
    if (!matches.length && anchor.role) {
      const roleMatches = rows.filter(row => row.role === anchor.role);
      if (roleMatches.length > 1) throw staleTopology('ambiguous', { ...details, candidateIds: roleMatches.map(row => row.id) });
      if (snapshot.topologyGuard === geometry.topologyGuard) {
        method = 'unique-role';
        matches = roleMatches;
      }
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