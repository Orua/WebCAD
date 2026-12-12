import {add, cross, distance, dot, norm, scale, splineEdge, sub, unit} from '../../modeling/freeform/exact-input.js';
import {turnDegrees} from '../../modeling/sweep-continuity.js';

const radians = 2 * Math.PI;

export function circleThrough(a, b, c) {
  const ab = sub(b, a), ac = sub(c, a), perpendicular = cross(ab, ac);
  const planeNormal = unit(perpendicular);
  if (!planeNormal || norm(perpendicular) < norm(ab) * norm(ac) * 1e-5) return null;
  const offset = scale(sub(scale(cross(ac, perpendicular), dot(ab, ab)), scale(cross(ab, perpendicular), dot(ac, ac))),
    0.5 / dot(perpendicular, perpendicular));
  return {center: add(a, offset), radius: norm(offset), normal: planeNormal};
}

export function fitCircularLoop(points, tolerance) {
  if (points.length < 8) return null;
  const circle = circleThrough(points[0], points[Math.floor(points.length / 3)], points[Math.floor(2 * points.length / 3)]);
  if (!circle || !points.every(point => onCircle(point, circle, tolerance))) return null;
  let angle = 0;
  for (let index = 0; index < points.length; index++) {
    const a = sub(points[index], circle.center), b = sub(points[(index + 1) % points.length], circle.center);
    const step = Math.atan2(dot(cross(a, b), circle.normal), dot(a, b));
    if (step <= 0 || step >= Math.PI / 2) return null;
    angle += step;
  }
  return Math.abs(angle - radians) < 0.001 ? circle : null;
}

function onCircle(point, circle, tolerance) {
  const delta = sub(point, circle.center);
  return Math.abs(norm(delta) - circle.radius) <= tolerance && Math.abs(dot(delta, circle.normal)) <= tolerance;
}

export function loopCorners(points, angle = 32) {
  return points.flatMap((point, i) =>
    turnDegrees(sub(point, points.at(i - 1)), sub(points[(i + 1) % points.length], point)) > angle ? [i] : []);
}

function polylineIsStraight(points, tolerance) {
  const origin = points[0], direction = unit(sub(points.at(-1), origin));
  return direction && points.every(point => norm(cross(sub(point, origin), direction)) <= tolerance);
}

function openEdge(points, tolerance, cad, hold) {
  if (points.length === 2 || polylineIsStraight(points, tolerance))
    return hold(cad.makeLine(points[0], points.at(-1)));
  return splineEdge(points, {closed: false}, cad, hold);
}

// Profiles with corresponding stations share the same sharp vertices.
export function sectionWire(points, corners, tolerance, cad, hold) {
  if (!corners.length) return hold(cad.assembleWire([splineEdge(points, {closed: true}, cad, hold)]));
  const edges = corners.map((first, i) => {
    const next = i + 1 === corners.length ? corners[0] + points.length : corners[i + 1];
    const samples = Array.from({length: next - first + 1}, (_, offset) => points[(first + offset) % points.length]);
    return openEdge(samples, tolerance, cad, hold);
  });
  return hold(cad.assembleWire(edges));
}

// Recover sampled tangent arcs on a closed path or profile. Require enough
// supporting samples to distinguish a circular run from a general spline.
export function roundedLoopEdges(points, tolerance, cad, hold) {
  const longest = points.reduce((best, point, i) =>
    distance(point, points.at(i - 1)) > distance(points[best], points.at(best - 1)) ? i : best, 0);
  const ordered = [...points.slice(longest), ...points.slice(0, longest), points[longest]];
  const runs = [];
  for (let i = 0; i < ordered.length - 1;) {
    let last = i + 4;
    let circle;
    if (last < ordered.length) {
      circle = circleThrough(ordered[i], ordered[i + 2], ordered[last]);
      const stepAngle = turnDegrees(sub(ordered[i + 1], ordered[i]), sub(ordered[i + 2], ordered[i + 1]));
      if (!circle || stepAngle < 4 || stepAngle > 40 ||
          !ordered.slice(i + 1, last).every(point => onCircle(point, circle, tolerance))) circle = null;
    }
    if (circle) {
      while (last + 1 < ordered.length && onCircle(ordered[last + 1], circle, tolerance)) last++;
      runs.push({first: i, last, circle});
      i = last;
    } else {
      runs.push({first: i, last: i + 1});
      i++;
    }
  }
  if (runs.filter(run => run.circle).length < 2 || runs.length > points.length / 2) return null;
  return runs.map(({first, last, circle}) => hold(circle
    ? cad.makeThreePointArc(ordered[first], ordered[Math.floor((first + last) / 2)], ordered[last])
    : cad.makeLine(ordered[first], ordered[last])));
}
