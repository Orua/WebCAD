import { validateSubdCage } from '../../subd-catmark.js';
import { cagePointCenter, unitDirection } from './cage.js';

const key = ([a, b]) => a < b ? `${a}:${b}` : `${b}:${a}`;
const mix = (a, b, fraction) => a.map((value, i) => value + fraction * (b[i] - value));
const difference = (a, b) => a.map((value, i) => value - b[i]);
const cross = (a, b) => a.map((_, i) => a[(i + 1) % 3] * b[(i + 2) % 3] - a[(i + 2) % 3] * b[(i + 1) % 3]);
const dot = (a, b) => a.reduce((total, value, i) => total + value * b[i], 0);

export function validateEditableCage(cage) {
  const topology = validateSubdCage(cage);
  if (cage.vertices.length > 256 || cage.faces.length > 64 || (cage.creases?.length ?? 0) > 256) {
    throw new RangeError('控制笼超过 256 个顶点、64 个四边面或 256 条锐边的上限。');
  }

  const faces = new Set();
  for (const face of cage.faces) {
    const signature = [...face].sort((a, b) => a - b).join(':');
    if (faces.has(signature)) throw new Error('控制笼存在重复四边面。');
    faces.add(signature);
    const [a, b, c, d] = face.map(id => cage.vertices[id]);
    const edges = [difference(b, a), difference(c, b), difference(d, c), difference(a, d)];
    const edgeLengths = edges.map(edge => Math.hypot(...edge));
    const size = Math.max(...edgeLengths);
    if (!Number.isFinite(size) || edgeLengths.some(length => length <= size * 1e-10)) throw new Error('控制笼存在退化边。');
    const faceNormal = cross(difference(c, a), difference(d, b));
    if (Math.hypot(...faceNormal) <= size * size * 1e-10 ||
        edges.some((edge, i) => Math.hypot(...cross(edge, edges[(i + 1) % 4])) <= size * size * 1e-10)) {
      throw new Error('控制笼存在退化四边面。');
    }
    const unit = unitDirection(faceNormal);
    const orientation = (p, q, r) => dot(cross(difference(q, p), difference(r, p)), unit);
    const crosses = (p, q, r, s) => orientation(p, q, r) * orientation(p, q, s) < 0 &&
      orientation(r, s, p) * orientation(r, s, q) < 0;
    if (crosses(a, b, c, d) || crosses(b, c, d, a)) throw new Error('控制笼存在交叉四边面。');
  }

  topology.vertexFaces.forEach((incident, id) => {
    const linked = new Set([incident[0]]);
    const queue = [incident[0]];
    while (queue.length) {
      const faceId = queue.pop();
      const face = topology.faces[faceId], corner = face.indexOf(id);
      for (const neighbor of [face[(corner + 1) % 4], face[(corner + 3) % 4]]) {
        for (const next of topology.edgeFaces.get(key([id, neighbor]))) {
          if (linked.has(next)) continue;
          linked.add(next);
          queue.push(next);
        }
      }
    }
    if (linked.size !== incident.length) throw new Error('控制点连接了多个不相连的面扇。');
  });
  return topology;
}

function checked(candidate) {
  validateEditableCage(candidate);
  return candidate;
}

function boundedRatio(ratio, label) {
  if (!Number.isFinite(ratio) || ratio <= 0 || ratio >= 1) throw new RangeError(`${label}须大于 0 且小于 1。`);
}

export function insertCageEdgeRing(cage, edge, fraction = 0.5) {
  boundedRatio(fraction, '环插入位置');
  const topology = validateEditableCage(cage);
  if (!Array.isArray(edge) || edge.length !== 2 || !topology.edgeFaces.has(key(edge))) throw new Error('请选择一条现有控制边。');
  const oriented = new Map([[key(edge), edge]]);
  const crossings = new Map();
  const queue = [edge];
  while (queue.length) {
    const [start, end] = queue.pop(), currentKey = key([start, end]);
    for (const faceId of topology.edgeFaces.get(currentKey)) {
      const face = cage.faces[faceId];
      const corner = face.findIndex((id, i) => key([id, face[(i + 1) % 4]]) === currentKey);
      const opposing = [face[(corner + 3) % 4], face[(corner + 2) % 4]];
      if (face[corner] !== start) opposing.reverse();
      const oppositeKey = key(opposing);
      const crossing = crossings.get(faceId);
      if (crossing && !crossing.includes(currentKey)) throw new Error('边环在同一四边面内交叉，无法保持闭合拓扑。');
      if (!crossing) crossings.set(faceId, [currentKey, oppositeKey]);
      const previously = oriented.get(oppositeKey);
      if (previously && previously[0] !== opposing[0]) throw new Error('边环方向在闭合处不一致。');
      if (previously) continue;
      oriented.set(oppositeKey, opposing);
      queue.push(opposing);
    }
  }
  if (cage.faces.length + crossings.size > 64) throw new RangeError('插入后将超过 64 个四边面。');

  const candidate = structuredClone(cage), midpoints = new Map(), added = [];
  oriented.forEach(([a, b], edgeKey) => {
    midpoints.set(edgeKey, candidate.vertices.length);
    candidate.vertices.push(mix(cage.vertices[a], cage.vertices[b], fraction));
  });
  crossings.forEach(([crossing], faceId) => {
    const face = cage.faces[faceId];
    const start = face.findIndex((id, i) => key([id, face[(i + 1) % 4]]) === crossing);
    const [a, b, c, d] = [0, 1, 2, 3].map(i => face[(start + i) % 4]);
    const left = midpoints.get(key([a, b])), right = midpoints.get(key([c, d]));
    candidate.faces[faceId] = [a, left, right, d];
    candidate.faces.push([left, b, c, right]);
    added.push([left, right]);
  });
  if (candidate.creases) candidate.creases = candidate.creases.flatMap(crease => {
    const midpoint = midpoints.get(key(crease.edge));
    return midpoint === undefined ? [crease] : crease.edge.map(id => ({ edge: [id, midpoint], sharpness: crease.sharpness }));
  });
  return { cage: checked(candidate), addedEdges: added };
}

function surroundFace(cage, faceId, positions) {
  const face = cage.faces[faceId];
  if (!face) throw new Error('请选择一个控制面。');
  if (cage.faces.length + 4 > 64) throw new RangeError('调整后将超过 64 个四边面。');
  const candidate = structuredClone(cage);
  const innerIds = positions.map((_, i) => candidate.vertices.length + i);
  candidate.vertices.push(...positions);
  candidate.faces[faceId] = innerIds;
  face.forEach((id, i) => candidate.faces.push([id, face[(i + 1) % 4], innerIds[(i + 1) % 4], innerIds[i]]));
  return checked(candidate);
}

export function subdivideCageFace(cage, faceId, inset = 0.5) {
  validateEditableCage(cage);
  boundedRatio(inset, '细分内收比例');
  const face = cage.faces[faceId];
  if (!face) throw new Error('请选择一个控制面。');
  const center = cagePointCenter(cage.vertices, face);
  return surroundFace(cage, faceId, face.map(id => mix(cage.vertices[id], center, inset)));
}

export function extrudeCageFace(cage, faceId, distanceMm) {
  validateEditableCage(cage);
  if (!Number.isFinite(distanceMm) || distanceMm === 0) throw new RangeError('挤出距离须为非零的有限毫米值。');
  const face = cage.faces[faceId];
  if (!face) throw new Error('请选择一个控制面。');
  const points = face.map(id => cage.vertices[id]);
  const [a, b, c, d] = points;
  const normal = unitDirection(cross(difference(c, a), difference(d, b)));
  return surroundFace(cage, faceId, points.map(point => point.map((value, i) => value + normal[i] * distanceMm)));
}

export function setCageCreaseWeight(cage, edges, sharpness) {
  const topology = validateEditableCage(cage);
  if (!Number.isFinite(sharpness) || sharpness < 0 || sharpness > 1) throw new RangeError('锐边权重须在 0–1 之间。');
  if (!edges.length || edges.some(edge => !Array.isArray(edge) || edge.length !== 2 || !topology.edgeFaces.has(key(edge)))) {
    throw new Error('请选择现有控制边。');
  }
  const candidate = structuredClone(cage);
  const creases = new Map((candidate.creases ?? []).map(crease => [key(crease.edge), crease]));
  for (const edge of edges) {
    if (sharpness === 0) creases.delete(key(edge));
    else creases.set(key(edge), { edge: [...edge], sharpness });
  }
  candidate.creases = [...creases.values()];
  return checked(candidate);
}