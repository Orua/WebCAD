import { adaptivePatch } from './adaptive-grid.js';
import { uniformSurfaceGrid } from '../../uniform-surface-grid.js';

const delta = (a, b) => a.map((x, k) => x - b[k]);
const dot = (a, b) => a.reduce((s, x, k) => s + x * b[k], 0);
const cross = ([x,y,z], [a,b,c]) => [y*c-z*b, z*a-x*c, x*b-y*a];
function unit(direction) {
  const length = Math.hypot(...direction);
  if (!(length > 1e-12)) throw new Error('Singular SubD corner derivative');
  return direction.map(x => x / length);
}

function tensorPatch(sampler, fi, divisions) {
  const ticks = Array.from({ length: divisions + 1 }, (_, i) => i / divisions);
  const points = ticks.map(u => ticks.map(v => sampler.limitVertex(fi, u, v)));
  const { poles, u, v } = uniformSurfaceGrid(points);
  return {
    version: 1, poles, uDegree: u.degree, vDegree: v.degree,
    uKnotUnique: u.knots, uMult: u.multiplicities, vKnotUnique: v.knots, vMult: v.multiplicities
  };
}

// Clamped cubic endpoint derivatives are positive multiples of the adjacent
// pole differences. Only the two boundary handles at this corner may move.
function cornerHandles(poles, corner) {
  const u = corner === 1 || corner === 2 ? poles.length - 1 : 0;
  const v = corner >= 2 ? poles[0].length - 1 : 0;
  const origin = poles[u][v], a = poles[u ? u - 1 : 1][v], b = poles[u][v ? v - 1 : 1];
  const [next, prev] = corner % 2 ? [b, a] : [a, b];
  return { origin, next, prev, normal: () => unit(cross(delta(next, origin), delta(prev, origin))) };
}

function spread(normals) {
  let max = 0;
  for (let i = 0; i < normals.length; i++) for (let j = 0; j < i; j++) {
    const a = normals[i], b = normals[j];
    max = Math.max(max, Math.atan2(Math.hypot(...cross(a, b)), dot(a, b)));
  }
  return max * 180 / Math.PI;
}

// Fit all nonregular charts on the same symmetric stations. A smooth
// extraordinary vertex belongs only to fitted charts, never an exact patch.
export function fitExtraordinary(cage, sampler, regular, fitGrid, stations) {
  const divisions = 2 ** Math.floor(Math.log2(fitGrid - 1));
  const cache = new Map();
  const patches = regular.map((patch, fi) => patch ?? (stations?.[fi]
    ? adaptivePatch(sampler, fi, stations[fi], cache) : tensorPatch(sampler, fi, divisions)));
  const tangentPlanes = { vertexCount: 0, valences: {}, maxBeforeDeg: 0, maxAfterDeg: 0 };
  cage.vertexFaces.forEach((ring, vertex) => {
    if (ring.length === 4) return;
    const corners = ring.map(fi => cornerHandles(patches[fi].poles, cage.faces[fi].indexOf(vertex)));
    const normals = corners.map(c => c.normal());
    const axis = unit(normals.reduce((sum, n) => sum.map((x, k) => x + n[k]), [0,0,0]));
    if (normals.some(n => dot(n, axis) <= 0)) throw new Error(`Folded SubD star at vertex ${vertex}`);
    for (const { origin, next, prev } of corners) for (const handle of [next, prev]) {
      const offset = dot(delta(handle, origin), axis);
      for (let k = 0; k < 3; k++) handle[k] -= offset * axis[k];
    }
    const after = spread(corners.map(c => c.normal()));
    if (after > 1e-6) throw new Error(`SubD tangent plane mismatch at vertex ${vertex}`);
    tangentPlanes.vertexCount++;
    tangentPlanes.valences[ring.length] = (tangentPlanes.valences[ring.length] ?? 0) + 1;
    tangentPlanes.maxBeforeDeg = Math.max(tangentPlanes.maxBeforeDeg, spread(normals));
    tangentPlanes.maxAfterDeg = Math.max(tangentPlanes.maxAfterDeg, after);
  });
  return { patches, tangentPlanes, interpolationGrid: divisions + 1 };
}
