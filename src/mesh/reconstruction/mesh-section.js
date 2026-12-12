import {distance,dot,lerp,scale,sub} from '../../modeling/freeform/exact-input.js';

function tracePlane(graph, component, relative, project) {
  const epsilon = 1e-7;
  const nodes = new Map(), edges = new Set(), sourceFaces = [];
  let coplanarFaces = 0, coincidentSegments = 0;
  function node(key, point) {
    if (!nodes.has(key)) nodes.set(key, {point, neighbours: new Set()});
    return key;
  }
  for (const index of component.faces) {
    const triangle = graph.triangles[index];
    const points = triangle.ids.map(id => graph.points[id]);
    const values = points.map(point => {
      const offset = relative(point);
      return Math.abs(offset) <= epsilon ? 0 : offset;
    });
    if (values.every(value => value === 0)) {
      coplanarFaces++;
      continue;
    }
    const hits = new Set();
    for (const [i, first] of triangle.ids.entries()) {
      const j = (i + 1) % 3, second = triangle.ids[j];
      if (values[i] === 0) hits.add(node('v' + first, project(points[i])));
      if (values[i] * values[j] < 0) {
        const t = values[i] / (values[i] - values[j]);
        const sample = project(lerp(points[i], points[j], t));
        hits.add(node([Math.min(first, second), Math.max(first, second)].join(':'), sample));
      }
    }
    if (hits.size !== 2) continue;
    const [a, b] = hits;
    const key = [a, b].sort().join('/');
    if (edges.has(key)) {
      coincidentSegments++;
      continue;
    }
    edges.add(key);
    nodes.get(a).neighbours.add(b);
    nodes.get(b).neighbours.add(a);
    sourceFaces.push(triangle.sourceFace);
  }
  const live = [...nodes.entries()].filter(([, value]) => value.neighbours.size);
  const branchPoints = live.filter(([, value]) => value.neighbours.size > 2).map(([, value]) => value.point);
  if (branchPoints.length || coplanarFaces || coincidentSegments)
    return {status: 'ambiguous', coplanarFaces, coincidentSegments, branchPoints: branchPoints.slice(0, 32), contours: []};
  const ordered = live.toSorted((a, b) => a[1].neighbours.size - b[1].neighbours.size || a[0].localeCompare(b[0]));
  const remaining = new Set(ordered.map(([key]) => key)), contours = [];
  while (remaining.size && contours.length < 32) {
    let [current] = remaining, previous;
    const first = current, samples = [];
    while (remaining.delete(current)) {
      const {point, neighbours} = nodes.get(current);
      samples.push(point);
      const next = [...neighbours].find(key => key !== previous);
      previous = current;
      current = next;
    }
    const closed = current === first && samples.length > 2;
    const lengthMm = samples.reduce((sum, point, i) => sum + (i ? distance(point, samples[i - 1]) : 0), 0)
      + (closed ? distance(samples[0], samples.at(-1)) : 0);
    if (samples.length >= (closed ? 3 : 2))
      contours.push({closed, lengthMm, pointCount: samples.length, pointsMm: samples});
  }
  return {status: contours.length ? 'traced' : 'empty', contours, truncated: remaining.size > 0,
    sourceTriangleCount: sourceFaces.length};
}


export function traceMeshPlane(graph, component, origin, normal) {
  const relative = point => dot(sub(point, origin), normal);
  return tracePlane(graph, component, relative, point => sub(point, scale(normal, relative(point))));
}

export function sectionMeshComponent(graph, component, {axis, positionMm}) {
  const coordinate = ['X', 'Y', 'Z'].indexOf(axis);
  const source = tracePlane(graph, component, point => point[coordinate] - positionMm, point =>
    point.map((value, index) => index === coordinate ? positionMm : value));
  return {axis, positionMm, ...source, contours: source.contours.map(contour => ({...contour,
    pointsMm: contour.pointsMm.slice(0, 64), reusable: contour.pointCount <= 64}))};
}
