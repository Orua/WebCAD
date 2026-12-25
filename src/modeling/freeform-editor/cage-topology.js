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
    function crosses(p, q, r, s) {
      const fromPQ = orientation(p, q, r), toPQ = orientation(p, q, s);
      const fromRS = orientation(r, s, p), toRS = orientation(r, s, q);
      if (fromPQ * toPQ >= 0 || fromRS * toRS >= 0) return false;
      const hitPQ = mix(p, q, fromRS / (fromRS - toRS));
      const hitRS = mix(r, s, fromPQ / (fromPQ - toPQ));
      // Projected segments can cross even when opposite edges are skew in space.
      return Math.hypot(...difference(hitPQ, hitRS)) <= size * 1e-10;
    }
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

function cageNeighbors(topology, id) {
  return [...topology.vertexEdges[id]].map(edge => edge.split(':').map(Number).find(vertex => vertex !== id));
}

function oppositeVertex(topology, prev, current) {
  const neighbors = cageNeighbors(topology, current);
  if (neighbors.length !== 4) throw new Error('环滑动需要经过四价控制点。');
  const adjacent = new Set([prev]);
  for (const id of topology.edgeFaces.get(key([prev, current]))) {
    const face = topology.faces[id], corner = face.indexOf(current);
    adjacent.add(face[(corner + 1) % 4]);
    adjacent.add(face[(corner + 3) % 4]);
  }
  const opposite = neighbors.filter(id => !adjacent.has(id));
  if (opposite.length !== 1) throw new Error('控制边在该顶点处不存在唯一连续边环。');
  return opposite[0];
}

export function slideCageEdgeRing(cage, edge, fraction, pinIds = []) {
  const topology = validateEditableCage(cage);
  if (!Array.isArray(edge) || edge.length !== 2 || !topology.edgeFaces.has(key(edge))) throw new Error('请选择边环上的一条现有控制边。');
  if (!Number.isFinite(fraction) || Math.abs(fraction) >= 1) throw new RangeError('环滑动比例须在 -1 和 1 之间。');
  const [first, second] = edge;
  const loop = [first], visited = new Set(loop), pins = new Set(pinIds);
  let previous = first, current = second;
  while (current !== first) {
    if (visited.has(current)) throw new Error('边环滑动仅支持没有自交的闭合控制边环。');
    visited.add(current);
    loop.push(current);
    [previous, current] = [current, oppositeVertex(topology, previous, current)];
  }
  if (oppositeVertex(topology, previous, first) !== second) throw new Error('边环在闭合处跨越不同方向。');

  const firstRails = cageNeighbors(topology, first).filter(id => id !== second && id !== loop.at(-1)).sort((a, b) => a - b);
  const rails = [firstRails];
  for (const [i, vertex] of loop.entries()) {
    const next = loop[(i + 1) % loop.length];
    const faces = topology.edgeFaces.get(key([vertex, next])).map(id => topology.faces[id]);
    const nextRails = rails[i].map(rail => {
      const face = faces.find(row => row.includes(rail));
      if (!face) throw new Error('找不到边环一侧的连续滑动方向。');
      const corner = face.indexOf(next);
      return [face[(corner + 1) % 4], face[(corner + 3) % 4]].find(id => id !== vertex);
    });
    if (nextRails[0] === nextRails[1]) throw new Error('边环两侧重合，无法滑动。');
    rails.push(nextRails);
  }
  if (firstRails.some((id, side) => id !== rails.at(-1)[side])) throw new Error('边环两侧滑动方向在闭合处不一致。');

  const result = structuredClone(cage);
  loop.forEach((id, i) => {
    if (!pins.has(id)) result.vertices[id] = mix(cage.vertices[id], cage.vertices[rails[i][fraction < 0 ? 0 : 1]], Math.abs(fraction));
  });
  return checked(result);
}

export function symmetrizeCage(cage, { axis, offsetMm = 0, toleranceMm = 0.01, protectVertexIds = [] }) {
  validateEditableCage(cage);
  const index = ['x', 'y', 'z'].indexOf(axis);
  if (index < 0 || !Number.isFinite(offsetMm) || !Number.isFinite(toleranceMm) || toleranceMm <= 0) {
    throw new RangeError('对称调整需要有效坐标轴、镜像偏移及正配对容差。');
  }
  const candidate = structuredClone(cage);
  const mirrorIds = new Map(), pins = new Set(protectVertexIds);
  const reflect = point => point.map((value, i) => i === index ? 2 * offsetMm - value : value);

  for (const [id, point] of cage.vertices.entries()) {
    if (mirrorIds.has(id)) continue;
    if (Math.abs(point[index] - offsetMm) <= toleranceMm) {
      if (pins.has(id) && point[index] !== offsetMm) throw new Error('镜像平面上的固定点无法吸附到平面。');
      candidate.vertices[id][index] = offsetMm;
      mirrorIds.set(id, id);
      continue;
    }
    const reflected = reflect(point);
    const matches = cage.vertices.flatMap((other, partner) =>
      partner !== id && !mirrorIds.has(partner) && Math.sign(other[index] - offsetMm) !== Math.sign(point[index] - offsetMm) &&
      Math.abs(other[index] - offsetMm) > toleranceMm && Math.hypot(...difference(other, reflected)) <= toleranceMm ? [partner] : []);
    if (matches.length !== 1) throw new Error(`控制点 ${id} 缺少唯一镜像配对。`);
    const [partner] = matches, other = cage.vertices[partner];
    if (pins.has(id) && pins.has(partner) && other.some((value, i) => value !== reflected[i])) {
      throw new Error('两个固定控制点不满足镜像关系。');
    }
    const average = pins.has(id) ? point : pins.has(partner) ? reflect(other) : mix(point, reflect(other), 0.5);
    candidate.vertices[id] = [...average];
    candidate.vertices[partner] = pins.has(partner) ? [...other] : reflect(average);
    mirrorIds.set(id, partner);
    mirrorIds.set(partner, id);
  }

  const faceKeys = new Set(cage.faces.map(face => [...face].sort((a, b) => a - b).join(':')));
  if (cage.faces.some(face => !faceKeys.has(face.map(id => mirrorIds.get(id)).sort((a, b) => a - b).join(':')))) {
    throw new Error('控制笼的四边面连接关系不满足镜像配对。');
  }
  if (candidate.creases) {
    const adjusted = new Map(candidate.creases.map(crease => [key(crease.edge), crease]));
    for (const { edge, sharpness } of cage.creases) {
      const mirrorEdge = edge.map(id => mirrorIds.get(id)), mirrorKey = key(mirrorEdge);
      const value = Math.max(sharpness, adjusted.get(mirrorKey)?.sharpness ?? 0);
      adjusted.set(key(edge), { edge, sharpness: value });
      adjusted.set(mirrorKey, { edge: mirrorEdge, sharpness: value });
    }
    candidate.creases = [...adjusted.values()];
  }
  return checked(candidate);
}

/** Repairs closed seam candidates after merging explicitly provided coincident pairs. */
export function weldCageVertices(cage, pairs, { toleranceMm = 0.01, protectVertexIds = [] } = {}) {
  if (!Number.isFinite(toleranceMm) || toleranceMm <= 0 || !Array.isArray(pairs) || !pairs.length) {
    throw new RangeError('焊接须指定控制点对和正距离容差。');
  }
  const candidate = structuredClone(cage), protectedIds = new Set(protectVertexIds);
  const map = cage.vertices.map((_, id) => id);
  const representative = id => {
    while (map[id] !== id) id = map[id];
    return id;
  };
  for (const pair of pairs) {
    if (!Array.isArray(pair) || pair.length !== 2 || pair.some(id => !Number.isInteger(id) || !cage.vertices[id])) {
      throw new Error('焊接点须为现有控制点。');
    }
    const [keep, drop] = pair.map(representative);
    if (keep === drop) continue;
    if (protectedIds.has(drop)) throw new Error('无法移除用于保护的固定控制点。');
    if (Math.hypot(...difference(cage.vertices[keep], cage.vertices[drop])) > toleranceMm) throw new Error('控制点间距超过焊接容差。');
    map[drop] = keep;
  }
  const vertexIndex = new Map();
  candidate.vertices = candidate.vertices.filter((_, id) => {
    if (map[id] !== id) return false;
    vertexIndex.set(id, vertexIndex.size);
    return true;
  });
  const vertexIndexMap = map.map((_, id) => vertexIndex.get(representative(id)));
  candidate.faces = cage.faces.map(face => face.map(id => vertexIndexMap[id]));
  if (candidate.faces.some(face => new Set(face).size !== 4)) throw new Error('焊接会使四边面退化，请保留当前控制笼。');
  if (candidate.creases) {
    const creases = new Map();
    for (const { edge, sharpness } of cage.creases) {
      const remapped = edge.map(id => vertexIndexMap[id]);
      if (remapped[0] === remapped[1]) continue;
      const creaseKey = key(remapped);
      creases.set(creaseKey, { edge: remapped, sharpness: Math.max(sharpness, creases.get(creaseKey)?.sharpness ?? 0) });
    }
    candidate.creases = [...creases.values()];
  }
  return { cage: checked(candidate), vertexIndexMap };
}