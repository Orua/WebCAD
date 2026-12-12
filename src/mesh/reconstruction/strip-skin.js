import {add, cross, distance, dot, lerp, norm, scale, scope, sub, unit} from '../../modeling/freeform/exact-input.js';
import {makeSurface} from '../../workbench/bspline-solid.js';
import {sewFaces} from '../../surface-repair.js';

const faceKey = (a, b, c) => [a, b, c].sort((x, y) => x - y).join('/');
const maxSubdivisions = 16;

// A conforming band has two original triangles per cell. Their actual diagonal
// determines the affine interpolation on either side, independently in each cell.
function traceCells(graph, component, rings, sections, tolerance) {
  const count = rings[0].length;
  const ids = new Map([...component.vertices].map(id => [graph.points[id], id]));
  const triangles = new Set(component.faces.map(i => faceKey(...graph.triangles[i].ids)));
  const ringIds = rings.map(row => row.map(point => ids.get(point)));
  const levels = new Map(ringIds.flatMap((row, level) => row.map(id => [id, level])));
  const caps = [sections[0], sections.at(-1)].map(row => {
    const origin = row[0];
    const normal = unit(row.reduce((sum, p, i) => add(sum, cross(sub(row.at(i-1), origin), sub(p, origin))), [0,0,0]));
    return {origin, normal};
  });
  if (caps.some(cap => !cap.normal)) return null;
  let sideFaces = 0;
  for (const face of component.faces) {
    const vertices = graph.triangles[face].ids;
    const [a,b,c] = vertices.map(id => levels.get(id));
    if (a !== undefined && b !== undefined && c !== undefined && (a !== b || a !== c)) sideFaces++;
    else if (!caps.some(cap => vertices.every(id =>
      Math.abs(dot(sub(graph.points[id], cap.origin), cap.normal)) <= .0002))) return null;
  }
  if (sideFaces !== 2 * count * (rings.length - 1)) return null;
  const uSteps = Array(count).fill(1), vSteps = Array(rings.length - 1).fill(1), bands = [];
  let maxMixed = 0, planarizationMm = 0, linearizationMm = 0;
  for (const [j, row] of sections.entries()) for (const [i, point] of row.entries())
    planarizationMm = Math.max(planarizationMm, distance(point, rings[j][i]));
  for (let j = 0; j < vSteps.length; j++) {
    const band = [];
    for (let i = 0; i < count; i++) {
      const next = (i + 1) % count, a = ringIds[j][i], b = ringIds[j][next],
        c = ringIds[j + 1][next], d = ringIds[j + 1][i];
      const ac = triangles.has(faceKey(a,b,c)) && triangles.has(faceKey(a,c,d));
      const bd = triangles.has(faceKey(a,b,d)) && triangles.has(faceKey(b,c,d));
      if (ac === bd) return null;
      const bottom = sections[j], top = sections[j + 1];
      const mixed = sub(sub(top[next], top[i]), sub(bottom[next], bottom[i]));
      const magnitude = norm(mixed);
      maxMixed = Math.max(maxMixed, magnitude);
      // On a square of side 1/n cut by the diagonal, the greatest bilinear
      // error of the triangular hinge is |mixed|/(4n). Further dyadic splits
      // in either direction only reduce the interpolation error of this hinge.
      let n = 1;
      while (n <= maxSubdivisions && magnitude / (4 * n) > tolerance * .45) n *= 2;
      if (n > maxSubdivisions) return null;
      linearizationMm = Math.max(linearizationMm, magnitude / (4*n));
      uSteps[i] = Math.max(uSteps[i], n);
      vSteps[j] = Math.max(vSteps[j], n);
      band.push({origin: bottom[i], du: sub(bottom[next], bottom[i]), dv: sub(top[i], bottom[i]), mixed, ac});
    }
    bands.push(band);
  }
  return {bands, maxMixed, planarizationMm, linearizationMm, uSteps, vSteps};
}

function gridAxis(steps, start, end) {
  const axis = [];
  for (let cell = start; cell < end; cell++) {
    const n = steps[(cell % steps.length + steps.length) % steps.length];
    for (let i = 0; i < n; i++) axis.push(cell + i/n);
  }
  return [...axis, end];
}

function sourcePoint(bands, u, v) {
  const j = Math.min(Math.floor(v), bands.length - 1), t = v - j;
  const i = Math.floor(u), s = u - i, band = bands[j];
  const {origin, du, dv, mixed, ac} = band[(i % band.length + band.length) % band.length];
  const h = ac ? Math.min(s, t) : Math.max(0, s + t - 1);
  return add(add(origin, scale(du, s)), add(scale(dv, t), scale(mixed, h)));
}

// The two simple knots on either side of a slope jump replace it with a
// tangent quadratic transition. Its largest displacement is d*|jump|/4.
// Bounds hold for the other parameter by convexity of the spline weights.
function roundAxis(axis, tracks, budget) {
  const knots = Array(3).fill(axis[0]);
  for (let i = 1; i < axis.length - 1; i++) {
    const before = axis[i] - axis[i - 1], after = axis[i + 1] - axis[i];
    let jump = 0;
    for (const points of tracks) {
      const left = scale(sub(points[i], points[i-1]), 1/before);
      const right = scale(sub(points[i+1], points[i]), 1/after);
      jump = Math.max(jump, norm(sub(right, left)));
    }
    if (jump < 1e-12) continue;
    const d = Math.min(.45 * Math.min(before, after), 4 * budget / jump);
    knots.push(axis[i] - d, axis[i] + d);
  }
  knots.push(...Array(3).fill(axis.at(-1)));
  // Greville abscissae reproduce every affine span exactly.
  let cell = 0;
  const samples = knots.slice(1, -2).map((k, i) => {
    const value = (k + knots[i+2])/2;
    while (cell < axis.length-2 && value > axis[cell+1]) cell++;
    return {cell, fraction: (value-axis[cell])/(axis[cell+1]-axis[cell])};
  });
  return {knots, samples};
}

function surfaceNet(cells, us, vs, v, budget) {
  const rows = vs.map(v => us.map(u => sourcePoint(cells.bands, u, v)));
  const u = roundAxis(us, rows, budget);
  if (u.samples.length * v.samples.length > 36000) return null;
  const poles = u.samples.map(({cell: i, fraction: s}) => v.samples.map(({cell: j, fraction: t}) =>
    lerp(lerp(rows[j][i], rows[j][i+1], s), lerp(rows[j+1][i], rows[j+1][i+1], s), t)));
  return {poles, uDegree: 2, vDegree: 2, uKnots: u.knots, vKnots: v.knots};
}

export function buildStripSkin(graph, component, rings, sections, sharp, tolerance, cad) {
  if (!(tolerance > 0) || !Number.isFinite(tolerance)) return null;
  const cells = traceCells(graph, component, rings, sections, tolerance);
  if (!cells || cells.maxMixed <= tolerance || cells.planarizationMm > tolerance * .1) return null;
  const size = rings[0].length, end = rings.length - 1, budget = tolerance * .12;
  // Partition at measured corners common to the source sections. A smooth
  // profile without persistent corners uses two parameter domains.
  let rails = sharp[0].filter(i => sharp.every(row => row.includes(i)));
  const measuredCreases = new Set(rails);
  if (rails.length > 12) return null;
  if (!rails.length) rails = [0];
  if (rails.length === 1) rails.push((rails[0] + Math.floor(size / 2)) % size);
  rails.sort((a,b) => a-b);
  const vs = gridAxis(cells.vSteps, 0, end);
  const allU = gridAxis(cells.uSteps, 0, size);
  if (allU.length * vs.length > 50000) return null;
  const columns = allU.map(u => vs.map(v => sourcePoint(cells.bands, u, v)));
  const vPlan = roundAxis(vs, columns, budget);
  const nets = [];
  for (const [i, start] of rails.entries()) {
    const stop = rails[i+1] ?? rails[0]+size;
    // At an artificial patch cut, fit through the adjacent cell on both
    // sides before trimming. Both faces inherit the same tangent at the cut.
    const left = measuredCreases.has(start) ? start : start - 1;
    const right = measuredCreases.has(stop % size) ? stop : stop + 1;
    const us = gridAxis(cells.uSteps, left, right);
    if (us.length * vs.length > 18000) return null;
    const net = surfaceNet(cells, us, vs, vPlan, budget);
    if (!net) return null;
    nets.push({net, start, stop, trim: left !== start || right !== stop});
  }
  const {hold, close} = scope(), oc = cad.getOC();
  try {
    const faces = [], caps = [[], []];
    for (const {net, start, stop, trim} of nets) {
      const surface = hold(makeSurface(cad, net));
      if (trim) surface.Segment(start, stop, 0, end, 1e-12, 1e-12);
      const maker = hold(new oc.BRepBuilderAPI_MakeFace(surface, 1e-7));
      if (!maker.IsDone()) throw new Error('无法构造网格站间曲面');
      faces.push(hold(cad.cast(maker.Face())));
      for (const [i,t] of [0,end].entries()) {
        const edge = hold(new oc.BRepBuilderAPI_MakeEdge(hold(surface.VIso(t))));
        if (!edge.IsDone()) throw new Error('无法构造网格站间端盖轮廓');
        caps[i].push(hold(cad.cast(edge.Edge())));
      }
    }
    for (const edges of caps) faces.push(hold(cad.makeFace(hold(cad.assembleWire(edges)))));
    return {shape: sewFaces({faces, tolerance: 1e-6, makeSolid: true}, cad),
      construction: {method: 'mesh-strip-spline', sections, rails, creaseRails: [...measuredCreases], sourceStationCount: rings.length,
        sourceCellCount: size * end, panelCount: nets.length, maxMixedDifferenceMm: cells.maxMixed,
        interpolationBudgetMm: cells.linearizationMm, roundingBudgetMmPerDirection: budget,
        planarizationMm: cells.planarizationMm}};
  } catch (error) {
    if (error instanceof WebAssembly.RuntimeError) throw error;
    // A singular cap or failed sew leaves the original section fitter available.
    return null;
  } finally { close(); }
}

