import { refineCatmullClark } from '../../subd-catmark.js';
import { validateEditableCage } from './cage-topology.js';
import { scaleCageToEnvelope } from './periodic-quad-cage.js';

const divisions = [2, 4, 2];

function sphericalQuadCage(deform) {
  const vertices = [], faces = [], indices = new Map();
  function vertex(grid) {
    const key = grid.join(':');
    if (!indices.has(key)) {
      const cube = grid.map((value, axis) => 2 * value / divisions[axis] - 1);
      const length = Math.hypot(...cube);
      indices.set(key, vertices.length);
      vertices.push(deform(cube.map(value => value / length), cube));
    }
    return indices.get(key);
  }
  for (let axis = 0; axis < 3; axis++) {
    const row = (axis + 1) % 3, column = (axis + 2) % 3;
    for (const bound of [0, divisions[axis]]) {
      const at = (u, v) => {
        const grid = [];
        grid[axis] = bound;
        grid[row] = u;
        grid[column] = v;
        return vertex(grid);
      };
      for (let u = 0; u < divisions[row]; u++) {
        for (let v = 0; v < divisions[column]; v++) {
          const quad = [at(u, v), at(u + 1, v), at(u + 1, v + 1), at(u, v + 1)];
          faces.push(bound === 0 ? quad.reverse() : quad);
        }
      }
    }
  }
  return { vertices, faces };
}

/** Fixed dyadic cage refinement followed by the analytic smooth limit-point mask. */
export function smoothCageLimitBounds(cage, depth = 4) {
  if (!Number.isInteger(depth) || depth < 1 || depth > 4) throw new RangeError('模板包络细分层级须为 1–4。');
  const refined = refineCatmullClark(cage, depth), min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity];
  for (const [id, point] of refined.vertices.entries()) {
    const neighbors = [...refined.vertexEdges[id]].map(edge => edge.split(':').map(Number).find(vertex => vertex !== id));
    const diagonals = refined.vertexFaces[id].map(face => refined.faces[face])
      .map(face => face[(face.indexOf(id) + 2) % 4]);
    const valence = neighbors.length;
    for (let axis = 0; axis < 3; axis++) {
      const edgeSum = neighbors.reduce((sum, vertex) => sum + refined.vertices[vertex][axis], 0);
      const diagonalSum = diagonals.reduce((sum, vertex) => sum + refined.vertices[vertex][axis], 0);
      const position = (valence ** 2 * point[axis] + 4 * edgeSum + diagonalSum) / (valence * (valence + 5));
      min[axis] = Math.min(min[axis], position);
      max[axis] = Math.max(max[axis], position);
    }
  }
  return { min, max };
}

export function requireUnit(values) {
  if (values.some(value => !Number.isFinite(value) || value < 0 || value > 1)) throw new RangeError('造型参数须在 0–1。');
}

export function createSolidCage({ widthMm, lengthMm, thicknessMm }, deform) {
  const control = sphericalQuadCage(deform);
  const cage = scaleCageToEnvelope(control, smoothCageLimitBounds(control), [widthMm, lengthMm, thicknessMm]);
  validateEditableCage(cage);
  return cage;
}

export const WATERDROP_DEFAULTS = Object.freeze({
  widthMm: 18, lengthMm: 28, thicknessMm: 8, taper: 0.65, fullness: 0.3,
});
export const PEBBLE_DEFAULTS = Object.freeze({
  widthMm: 28, lengthMm: 21, thicknessMm: 5, irregularity: 0.6, crown: 0.3,
});
export const CRESCENT_MOON_DEFAULTS = Object.freeze({
  widthMm: 19, lengthMm: 25, thicknessMm: 4.5, bendDeg: 225, tipTaper: 0.4,
});

export function createWaterdropCage(input = {}) {
  const options = { ...WATERDROP_DEFAULTS, ...input };
  const { taper, fullness } = options;
  requireUnit([taper, fullness]);
  return createSolidCage(options, ([x, y, z]) => [
    x * (1 - 0.72 * taper * y) * (1 + 0.16 * fullness * (1 - y * y)),
    y + 0.06 * taper * (1 - y * y),
    z * (1 - 0.38 * taper * y) * (1 + 0.28 * fullness * (1 - y * y)),
  ]);
}

export function createPebbleCage(input = {}) {
  const options = { ...PEBBLE_DEFAULTS, ...input };
  const { irregularity, crown } = options;
  requireUnit([irregularity, crown]);
  return createSolidCage(options, ([x, y, z]) => [
    x * (1 + irregularity * (0.13 * y + 0.07 * z)) + 0.14 * irregularity * (1 - x * x) * y,
    y * (1 + irregularity * (0.11 * x - 0.05 * z)) - 0.08 * irregularity * (1 - y * y) * x,
    z * (1 + crown * (0.29 - 0.22 * x + 0.11 * y)) + irregularity * (0.09 * x - 0.06 * y),
  ]);
}

export function createCrescentMoonCage(input = {}) {
  const options = { ...CRESCENT_MOON_DEFAULTS, ...input };
  const { bendDeg, tipTaper } = options;
  requireUnit([tipTaper]);
  if (!Number.isFinite(bendDeg) || bendDeg < 195 || bendDeg > 260) throw new RangeError('月亮弯曲角度须为 195–260°。');
  const halfSweep = bendDeg * Math.PI / 360;
  return createSolidCage(options, ([x, y, z]) => {
    const angle = y * halfSweep, section = 1 - 0.55 * tipTaper * Math.abs(y) ** 1.6;
    const radius = 1 + 0.36 * x * section;
    return [radius * Math.cos(angle), radius * Math.sin(angle), z * section];
  });
}