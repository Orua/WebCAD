import { edgeKey } from '../../subd-catmark.js';
import { makeSurface } from '../../workbench/bspline-solid.js';
import { uniformSurfaceGrid } from '../../uniform-surface-grid.js';

// Walk the four oriented face fans instead of inferring neighbors from XYZ.
// With U along the first edge, the cyclic corner order is 00, 10, 11, 01.
const corners = [[1, 1], [2, 1], [2, 2], [1, 2]];
export function regularControlIndices(cage, faceIndex) {
  const face = cage.faces[faceIndex], grid = Array.from({ length: 4 }, () => Array(4));
  for (let i = 0; i < 4; i++) {
    const id = face[i], edges = cage.vertexEdges[id];
    if (edges.size !== 4 || cage.vertexFaces[id].length !== 4 || [...edges].some(e => cage.sharpness.has(e))) return null;
    const [u, v] = corners[i], [nu, nv] = corners[(i + 1) % 4], [pu, pv] = corners[(i + 3) % 4];
    grid[u][v] = id;
    // Rotate the two local axes by 90 degrees at each face in the fan.
    let dx = nu - u, dy = nv - v, ex = pu - u, ey = pv - v;
    let from = faceIndex, outgoing = face[(i + 1) % 4];
    const visited = new Set();
    for (let step = 0; step < 4; step++) {
      if (visited.has(from)) return null;
      visited.add(from);
      const f = cage.faces[from], k = f.indexOf(id);
      if (f[(k + 1) % 4] !== outgoing) return null;
      outgoing = f[(k + 3) % 4];
      if (step === 2) {
        grid[u + dx][v + dy] = f[(k + 1) % 4];
        grid[u + ex][v + ey] = outgoing;
        grid[u + dx + ex][v + dy + ey] = f[(k + 2) % 4];
      }
      from = cage.edgeFaces.get(edgeKey(id, outgoing)).find(index => index !== from);
      [dx, dy, ex, ey] = [ex, ey, -dx, -dy];
    }
    if (from !== faceIndex) return null;
  }
  return grid;
}

// Insert the two span endpoints until clamped. Applying this separately in
// U and V avoids a fit and preserves the surface's original parameterization.
function clampSpan([a, b, c, d]) {
  return [
    b.map((x, i) => (a[i] + 4 * x + c[i]) / 6),
    b.map((x, i) => (2 * x + c[i]) / 3),
    c.map((x, i) => (b[i] + 2 * x) / 3),
    c.map((x, i) => (b[i] + 4 * x + d[i]) / 6)
  ];
}
const transpose = grid => grid[0].map((_, i) => grid.map(row => row[i]));

export function regularPatch(cage, faceIndex, detail, sampler) {
  const indices = regularControlIndices(cage, faceIndex);
  if (!indices) return null;
  if (detail?.grid) {
    // One refinement of a regular chart consists of four C2 bicubic
    // spans. A tensor space with one simple half-knot therefore represents
    // the exact surface. Solve its 5 x 5 unisolvent collocation system only
    // where a child stencil actually touches a changed coefficient.
    const children = [0,1,2,3].map(i => regularControlIndices(detail.grid, 4*faceIndex+i));
    if (children.some(child => !child)) throw new Error('Invalid regular detail stencil');
    if (children.some(child => child.some(row => row.some(i => detail.moved.has(i))))) {
      const ticks = [0,.25,.5,.75,1];
      const {poles,u,v} = uniformSurfaceGrid(ticks.map(x => ticks.map(y => sampler.limitVertex(faceIndex,x,y))));
      return {version:1,poles,uDegree:3,vDegree:3,uKnotUnique:u.knots,uMult:u.multiplicities,
        vKnotUnique:v.knots,vMult:v.multiplicities};
    }
  }
  const grid = indices.map(row => row.map(i => cage.vertices[i]));
  const poles = transpose(transpose(grid.map(clampSpan)).map(clampSpan));
  const knots = [0, 0, 0, 0, 1, 1, 1, 1];
  return { version: 1, poles, uDegree: 3, vDegree: 3, uKnots: knots, vKnots: [...knots] };
}

export function makePatchFace(cad, patch, tolerance) {
  const oc = cad.getOC(), surface = makeSurface(cad, patch);
  let builder;
  try {
    builder = new oc.BRepBuilderAPI_MakeFace(surface, tolerance);
    if (!builder.IsDone()) throw new Error('SubD tensor patch construction failed');
    return cad.cast(builder.Face());
  } finally { builder?.delete(); surface.delete(); }
}
