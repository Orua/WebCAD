import {add,cross,distance,dot,lerp,norm,scope,sub,unit} from '../../modeling/freeform/exact-input.js';
import {makeSurface} from '../../workbench/bspline-solid.js';
import {sewFaces} from '../../surface-repair.js';

function planarNormal(points) {
  const origin = points[0];
  return unit(points.reduce((sum, point, i) =>
    add(sum, cross(sub(points.at(i - 1), origin), sub(point, origin))), [0, 0, 0]));
}

export function alignThinSections(sections, corners) {
  if (corners.some(indices => indices.length !== 4)) return null;
  const axis = planarNormal(sections[0]);
  if (!axis) return null;
  let thickness;
  for (const [i, indices] of corners.entries()) {
    const points = indices.map(index => sections[i][index]);
    const deltas = points.map((point, j) => sub(points[(j + 1) % 4], point)), lengths = deltas.map(norm);
    // Determine common thickness direction from a reliable pair of opposite
    // short walls, then retain that direction even near a collapsing tip.
    if (Math.min(lengths[0], lengths[2]) > 1e-5 &&
        Math.max(lengths[0], lengths[2]) * 3 < Math.min(lengths[1], lengths[3]) &&
        dot(unit(deltas[0]), unit(deltas[2])) < -0.94) {
      thickness = unit(sub(unit(deltas[0]), unit(deltas[2])));
      break;
    }
  }
  if (!thickness) return null;
  const width = unit(cross(axis, thickness));
  if (!width) return null;
  const aligned = [];
  let forward;
  for (const row of sections) {
    const values = row.map((point, i) => ({i, u: dot(point, width), v: dot(point, thickness)}));
    const lo = Math.min(...values.map(p => p.u)), hi = Math.max(...values.map(p => p.u));
    const band = Math.max(1e-6, (hi - lo) * 0.048);
    const left = values.filter(p => p.u - lo <= band), right = values.filter(p => hi - p.u <= band);
    const pick = (group, direction) => group.reduce((best, p) => direction * (p.v - best.v) > 0 ? p : best).i;
    const ends = [pick(left, -1), pick(left, 1), pick(right, 1), pick(right, -1)];
    if (new Set(ends).size !== 4) return null;
    const first = ends[0], indices = ends.map(i => (i - first + row.length) % row.length);
    const forwardHere = indices[1] < indices[2] && indices[2] < indices[3];
    forward ??= forwardHere;
    if (forward !== forwardHere) return null;
    aligned.push({points: [...row.slice(first), ...row.slice(0, first)], corners: indices.sort((a, b) => a - b)});
  }
  return aligned;
}

function arclengthSamples(points, count) {
  const lengths = [0];
  for (let i = 1; i < points.length; i++) lengths.push(lengths.at(-1) + distance(points[i], points[i - 1]));
  let cursor = 1;
  return Array.from({length: count}, (_, i) => {
    if (i === 0) return points[0];
    if (i === count - 1) return points.at(-1);
    const length = lengths.at(-1) * i / (count - 1);
    while (lengths[cursor] < length) cursor++;
    return lerp(points[cursor - 1], points[cursor], (length - lengths[cursor - 1]) / (lengths[cursor] - lengths[cursor - 1]));
  });
}

// Shape-preserving cubic Hermite interpolation, expressed as a sequence of
// Bézier spans. The weighted harmonic derivative limits station overshoot.
function boundedPoles(values, parameters) {
  const intervals = parameters.slice(1).map((value, i) => value - parameters[i]);
  const secants = intervals.map((span, i) => values[i].map((x, j) => (values[i + 1][j] - x) / span));
  const slopes = [secants[0], ...secants.slice(1).map((next, i) => next.map((right, j) => {
    const left = secants[i][j];
    if (left * right <= 0) return 0;
    const a = 2 * intervals[i + 1] + intervals[i], b = intervals[i + 1] + 2 * intervals[i];
    return (a + b) / (a / left + b / right);
  })), secants.at(-1)];
  const poles = [values[0]];
  for (const [i, span] of intervals.entries())
    poles.push(values[i].map((p, j) => p + slopes[i][j] * span / 3),
      values[i + 1].map((p, j) => p - slopes[i + 1][j] * span / 3), values[i + 1]);
  return poles;
}

const knots = parameters => parameters.flatMap((z, i) =>
  Array(i === 0 || i === parameters.length - 1 ? 4 : 3).fill(z));

export function buildBoundedSectionSkin(sections, corners, cad) {
  const {hold, close} = scope(), oc = cad.getOC();
  try {
    let axis = planarNormal(sections[0]);
    if (!axis) throw new Error('截面法向退化');
    if (dot(sub(sections.at(-1)[0], sections[0][0]), axis) < 0) axis = axis.map(value => -value);
    const v = sections.map(row => dot(sub(row[0], sections[0][0]), axis));
    if (v.some((position, i) => i && position <= v[i - 1])) throw new Error('截面位置未按顺序排列');
    const ends = [[], []], faces = [];
    const u = Array.from({length: 25}, (_, i) => i / 24);
    for (let span = 0; span < corners[0].length; span++) {
      const profiles = sections.map((row, i) => {
        const first = corners[i][span], last = corners[i][span + 1];
        const points = last === undefined ? [...row.slice(first), row[0]] : row.slice(first, last + 1);
        return boundedPoles(arclengthSamples(points, u.length), u);
      });
      const poles = profiles[0].map((_, i) => boundedPoles(profiles.map(row => row[i]), v));
      const surface = hold(makeSurface(cad, {poles, uKnots: knots(u), vKnots: knots(v), uDegree: 3, vDegree: 3}));
      const face = hold(new oc.BRepBuilderAPI_MakeFace(surface, 1e-7));
      if (!face.IsDone()) throw new Error('相应截面之间无法建面');
      faces.push(hold(cad.cast(face.Face())));
      for (const [i, t] of [v[0], v.at(-1)].entries()) {
        const edge = hold(new oc.BRepBuilderAPI_MakeEdge(hold(surface.VIso(t))));
        if (!edge.IsDone()) throw new Error('截面端盖边界无法生成');
        ends[i].push(hold(cad.cast(edge.Edge())));
      }
    }
    for (const edges of ends) faces.push(hold(cad.makeFace(hold(cad.assembleWire(edges)))));
    return sewFaces({faces, tolerance: 1e-6, makeSolid: true}, cad);
  } finally { close(); }
}
