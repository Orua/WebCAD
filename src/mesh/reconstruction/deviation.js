import {add, cross, distance, dot, scale, scope, sub, tuple, unit} from '../../modeling/freeform/exact-input.js';

const midpoint = (a, b) => scale(add(a, b), 0.5);
const magnitudeSquared = vector => dot(vector, vector);
const median = (a, b, c) => scale(add(add(a, b), c), 1 / 3);
const clamp = value => Math.min(1, Math.max(0, value));

function nearestOnSegment(p, a, b) {
  const delta = sub(b, a), length = magnitudeSquared(delta);
  return length ? add(a, scale(delta, clamp(dot(sub(p, a), delta) / length))) : a;
}

function nearestOnTriangle(point, [a, b, c]) {
  const ab = sub(b, a), ac = sub(c, a), plane = unit(cross(ab, ac)), offset = sub(point, a);
  if (plane) {
    const projected = sub(offset, scale(plane, dot(offset, plane)));
    const aa = dot(ab, ab), bb = dot(ac, ac), abac = dot(ab, ac);
    const u = dot(projected, ab), v = dot(projected, ac), determinant = aa * bb - abac ** 2;
    const x = (u * bb - v * abac) / determinant, y = (v * aa - u * abac) / determinant;
    if (x >= 0 && y >= 0 && x + y <= 1) return add(a, projected);
  }
  const candidates = [[a, b], [b, c], [c, a]].map(([p, q]) => nearestOnSegment(point, p, q));
  return candidates.reduce((best, other) => magnitudeSquared(sub(point, other)) < magnitudeSquared(sub(point, best)) ? other : best);
}

function triangleTree(faces) {
  const min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity];
  for (const {xyz} of faces) for (const point of xyz) for (let i = 0; i < 3; i++) {
    min[i] = Math.min(min[i], point[i]);
    max[i] = Math.max(max[i], point[i]);
  }
  if (faces.length <= 12) return {min, max, faces};
  const span = sub(max, min), axis = span.indexOf(Math.max(...span));
  faces.sort((a, b) => a.center[axis] - b.center[axis]);
  const middle = Math.floor(faces.length / 2);
  return {min, max, children: [triangleTree(faces.slice(0, middle)), triangleTree(faces.slice(middle))]};
}

function nearestOnMesh(point, root) {
  let best = Infinity, nearest;
  const boxDistance = ({min, max}) => point.reduce((sum, x, i) => sum + Math.max(min[i] - x, x - max[i], 0) ** 2, 0);
  function visit(node) {
    if (boxDistance(node) > best) return;
    if (node.faces) {
      for (const triangle of node.faces) {
        const match = nearestOnTriangle(point, triangle.xyz), measured = magnitudeSquared(sub(match, point));
        if (measured < best) { best = measured; nearest = match; }
      }
    } else {
      const [a, b] = node.children;
      if (boxDistance(a) <= boxDistance(b)) { visit(a); visit(b); }
      else { visit(b); visit(a); }
    }
  }
  visit(root);
  return {distanceMm: Math.sqrt(best), closestMm: nearest};
}

function sampledTriangles(faces, budget) {
  const chosen = [];
  const count = Math.min(faces.length, budget);
  for (let i = 0; i < count; i++) chosen.push(faces[Math.floor((i + 0.5) * faces.length / count)]);
  return chosen;
}

function spatialOrder(a, b) {
  return a.center[0] - b.center[0] || a.center[1] - b.center[1] || a.center[2] - b.center[2];
}

function samplesForTriangle([a, b, c]) {
  return [a, b, c, midpoint(a, b), midpoint(b, c), midpoint(c, a), median(a, b, c)];
}

function edgeSpacing(faces) {
  return faces.reduce((total, {xyz: [a, b, c]}) => Math.max(total, distance(a, b), distance(b, c), distance(c, a)), 0);
}

function summarize(rows, threshold, rmsToleranceMm) {
  const sorted = rows.toSorted((a, b) => a.distanceMm - b.distanceMm);
  const over = sorted.filter(row => row.distanceMm > threshold);
  const rmsMm = Math.sqrt(rows.reduce((sum, row) => sum + row.distanceMm ** 2, 0) / rows.length);
  return {sampleCount: rows.length, maxMm: sorted.at(-1).distanceMm, rmsMm,
    ...(rmsToleranceMm === undefined ? {} : {rmsOverTolerance: rmsMm > rmsToleranceMm}),
    p95Mm: sorted[Math.ceil(sorted.length * 0.95) - 1].distanceMm,
    overToleranceCount: over.length, worst: sorted.slice(-8).reverse()};
}

function exactProbe(shape, cad, hold) {
  const query = hold(new (cad.getOC().BRepExtrema_DistShapeShape)());
  query.LoadS2(shape.wrapped);
  return point => {
    const vertex = cad.makeVertex(point);
    try {
      query.LoadS1(vertex.wrapped);
      query.Perform();
      if (!query.IsDone() || !query.NbSolution()) throw new Error('精确曲面距离求解未收敛');
      const closest = query.PointOnShape2(1);
      try { return {distanceMm: query.Value(), closestMm: tuple(closest)}; }
      finally { closest.delete(); }
    } finally { vertex.delete(); }
  };
}

export function sampleDeviation(graph, component, shape, {toleranceMm, rmsToleranceMm, budget = 48}, cad) {
  const {hold, close} = scope();
  try {
    const sourceFaces = component.faces.map(index => {
      const xyz = graph.triangles[index].ids.map(id => graph.points[id]);
      return {xyz, center: median(...xyz)};
    }).sort(spatialOrder);
    const sourceSamples = sampledTriangles(sourceFaces, budget);
    const faces = shape.faces.map(hold);
    const shell = hold(cad.compoundShapes(faces.map(face => face.clone())));
    const probe = exactProbe(shell, cad, hold);
    const fromSource = sourceSamples.flatMap(({xyz}) => samplesForTriangle(xyz).map(pointMm => ({pointMm, ...probe(pointMm)})));
    const tree = triangleTree(sourceFaces);
    const fromBRep = [];
    const sampledFaceIds = [];
    let maxTargetEdge = 0;
    const deflection = Math.max(0.004, Math.min(0.02, toleranceMm / 4));
    const perFace = Math.max(2, Math.floor(budget / faces.length));
    for (const [faceId, face] of faces.slice(0, 96).entries()) {
      const mesh = face.mesh({tolerance: deflection, angularTolerance: 0.15});
      const facets = [];
      for (let i = 0; i < mesh.triangles.length; i += 3) {
        const xyz = Array.from(mesh.triangles.slice(i, i + 3), id => Array.from(mesh.vertices.slice(id * 3, id * 3 + 3)));
        facets.push({xyz, center: median(...xyz)});
      }
      const selected = sampledTriangles(facets.sort(spatialOrder), perFace);
      if (!selected.length) continue;
      sampledFaceIds.push(faceId);
      const faceProbe = exactProbe(face, cad, hold);
      maxTargetEdge = Math.max(maxTargetEdge, edgeSpacing(selected));
      for (const {xyz} of selected) for (const seed of samplesForTriangle(xyz)) {
        const pointMm = faceProbe(seed).closestMm;
        fromBRep.push({pointMm, ...nearestOnMesh(pointMm, tree)});
      }
    }
    if (!fromBRep.length) throw new Error('无法取得候选面内采样点');
    const sampled = new Set(sampledFaceIds);
    const unmeasuredFaceIds = faces.flatMap((_, faceId) => sampled.has(faceId) ? [] : [faceId]);
    return {toleranceMm, ...(rmsToleranceMm === undefined ? {} : {rmsToleranceMm}),
      sourceToBrep: summarize(fromSource, toleranceMm, rmsToleranceMm), brepToSource: summarize(fromBRep, toleranceMm, rmsToleranceMm),
      sampling: {sourceTrianglesTotal: sourceFaces.length, sourceTrianglesSampled: sourceSamples.length,
        sourceSampleTriangleMaxEdgeMm: edgeSpacing(sourceSamples), brepSampleTriangleMaxEdgeMm: maxTargetEdge,
        brepSeedDeflectionMm: deflection, sampledFaces: sampledFaceIds.length, totalBrepFaces: faces.length,
        unmeasuredFaceCount: unmeasuredFaceIds.length, unmeasuredFaceIds: unmeasuredFaceIds.slice(0, 128),
        candidateCoverageComplete: unmeasuredFaceIds.length === 0,
        samples: 'triangle vertices, edge midpoints and barycentres; target seeds projected to trimmed exact faces'},
      isGlobalBound: false, reference: 'source-triangle-surface', designTruth: 'not-checked'};
  } finally { close(); }
}
