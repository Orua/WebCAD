import { unitDirection } from './cage.js';

const dot = (a, b) => a.reduce((sum, value, i) => sum + value * b[i], 0);
const difference = (a, b) => a.map((value, i) => value - b[i]);

export function cageDistanceWeight(distance, radiusMm, falloff) {
  const t = Math.max(0, 1 - distance / radiusMm);
  return falloff === 'smooth' ? t * t * (3 - 2 * t) : t;
}

/** Weights are measured from the original selected positions, in the cage's millimeter frame. */
export function softCageWeights(vertices, vertexIds, { radiusMm, strength = 1, falloff = 'smooth', protectVertexIds = [] }) {
  if (!Number.isFinite(radiusMm) || radiusMm <= 0) throw new RangeError('软选择影响半径须大于 0 mm。');
  if (!Number.isFinite(strength) || strength < 0 || strength > 1) throw new RangeError('软选择跟随强度须在 0–1 之间。');
  if (!['smooth', 'linear'].includes(falloff)) throw new RangeError('未知软选择衰减方式。');
  const selected = new Set(vertexIds), protectedIds = new Set(protectVertexIds);
  if ([...selected, ...protectedIds].some(id => !Number.isInteger(id) || id < 0 || id >= vertices.length)) {
    throw new RangeError('控制笼顶点序号无效。');
  }
  const origins = [...selected].filter(id => !protectedIds.has(id)).map(id => vertices[id]);
  return vertices.map((point, id) => {
    if (protectedIds.has(id) || origins.length === 0) return 0;
    if (selected.has(id)) return 1;
    const nearest = origins.reduce((distance, origin) => Math.min(distance, Math.hypot(...difference(point, origin))), Infinity);
    return strength * cageDistanceWeight(nearest, radiusMm, falloff);
  });
}

function cageNormals(cage) {
  const normals = cage.vertices.map(() => [0, 0, 0]);
  for (const face of cage.faces) {
    // Sum both oriented triangles so a nonplanar quad contributes its full area.
    const [a, b, c, d] = face.map(id => cage.vertices[id]);
    const diagonal = difference(c, a), otherDiagonal = difference(d, b);
    const normal = diagonal.map((_, i) =>
      diagonal[(i + 1) % 3] * otherDiagonal[(i + 2) % 3] - diagonal[(i + 2) % 3] * otherDiagonal[(i + 1) % 3]);
    face.forEach(id => normal.forEach((component, axis) => { normals[id][axis] += component; }));
  }
  return normals;
}

/** A prepared gesture always applies total displacement from the same immutable baseline. */
export function prepareSoftCageMove(cage, vertexIds, options) {
  const vertices = cage.vertices.map(point => [...point]);
  const weights = softCageWeights(vertices, vertexIds, options);
  const normals = options.alongNormals ? cageNormals({ ...cage, vertices })
    .map((normal, id) => weights[id] === 0 ? null : unitDirection(normal)) : null;
  const movingIds = [...new Set(vertexIds)].filter(id => weights[id] > 0);
  let primaryDirection = null;
  if (normals && movingIds.length) {
    const sum = movingIds.reduce((total, id) => total.map((value, i) => value + normals[id][i]), [0, 0, 0]);
    primaryDirection = Math.hypot(...sum) > 1e-9 ? unitDirection(sum) : normals[movingIds[0]];
  }

  return {
    weights,
    primaryDirection,
    move({ deltaMm, distanceMm }) {
      if (deltaMm !== undefined && (!Array.isArray(deltaMm) || deltaMm.length !== 3 || !deltaMm.every(Number.isFinite))) {
        throw new TypeError('位移须为三个有限的毫米值。');
      }
      const amount = normals ? (distanceMm ?? (deltaMm && primaryDirection ? dot(deltaMm, primaryDirection) : 0)) : undefined;
      if (normals && !Number.isFinite(amount)) throw new TypeError('法向位移须为有限的毫米值。');
      if (!normals && deltaMm === undefined) throw new TypeError('请选择方向或输入三轴位移。');
      const next = vertices.map((point, id) => {
        if (!weights[id]) return [...point];
        const vector = normals ? normals[id].map(component => component * amount) : deltaMm;
        return point.map((value, axis) => value + weights[id] * vector[axis]);
      });
      if (next.some(point => !point.every(Number.isFinite))) throw new RangeError('变换后存在非有限控制点坐标。');
      return next;
    },
  };
}