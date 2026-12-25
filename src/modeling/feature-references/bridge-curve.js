import { contractHash } from '../../contracts/operation-schema.js';
import { curveReader, scope, tuple } from '../freeform/exact-input.js';

const stations = [0, 0.125, 0.25, 0.5, 0.75, 0.875, 1];
const q = value => Math.round(value * 1e7) / 1e7;
const difference = (a, b) => a.map((value, i) => value - b[i]);

/** Capture the native trimmed parameter direction used by buildSurfaceBridge. */
export function readBridgeCurve(edge, cad) {
  const type = edge.geomType;
  if (type !== 'CIRCLE' && type !== 'BSPLINE_CURVE') return null;
  const { hold, close } = scope(), oc = cad.getOC();
  try {
    const { curve, first, last, at } = curveReader(edge, oc, hold);
    const points = stations.map(at);
    if (!Number.isFinite(first) || !Number.isFinite(last) || last <= first ||
        points.some(point => point.some(value => !Number.isFinite(value))) ||
        Math.hypot(...difference(points.at(-1), points[0])) <= 1e-6) return null;
    let representation;
    if (type === 'CIRCLE') {
      const circle = hold(curve.Circle()), direction = hold(hold(circle.Axis()).Direction());
      const center = tuple(hold(circle.Location()));
      const normal = tuple(direction);
      representation = { center: difference(center, points[0]).map(q), radius: q(circle.Radius()),
        normal: normal.map(q), sweep: q(last - first) };
    } else {
      const spline = hold(curve.BSpline());
      const poleCount = spline.NbPoles(), knotCount = spline.NbKnots();
      if (spline.IsPeriodic() || poleCount > 256 || knotCount > 256) return null;
      const origin = spline.Knot(1), weight = spline.Weight(1);
      representation = {
        degree: spline.Degree(), trim: [q(first - origin), q(last - origin)],
        poles: Array.from({ length: poleCount }, (_, i) => difference(tuple(hold(spline.Pole(i + 1))), points[0]).map(q)),
        weights: Array.from({ length: poleCount }, (_, i) => q(spline.Weight(i + 1) / weight)),
        knots: Array.from({ length: knotCount }, (_, i) => [q(spline.Knot(i + 1) - origin), spline.Multiplicity(i + 1)]),
      };
    }
    return { type, points, basis: contractHash(representation) };
  } finally { close(); }
}

export function translatedWitnessPoints(points, delta) {
  return points.map(point => point.map((value, i) => value + delta[i]));
}

export function matchingWitnessPoints(a, b) {
  return a.length === b.length && a.every((value, i) => Math.hypot(...difference(value, b[i])) <= 2e-6);
}