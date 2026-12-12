import {supportsFor,collar,inspectNetwork,setbackPanels,refinePanels} from './boundary-network.js';
const TOL = 1e-6;
const GAP_LIMIT = 1e-5;
const STATIONS = [0, 0.05, 0.15, 0.3, 0.5, 0.7, 0.85, 0.95, 1];
const dispose = object => object?.delete();
const xyz = point => [point.X(), point.Y(), point.Z()];
const dot = (a, b) => a.reduce((sum, n, i) => sum + n * b[i], 0);
const sub = (a, b) => a.map((n, i) => n - b[i]);
const distance = (a, b) => Math.hypot(...sub(a, b));
const unit = a => a.map(n => n / Math.hypot(...a));
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const det = (a, b) => a[0] * b[1] - a[1] * b[0];
const orient = (a, b, p) => det(sub(b, a), sub(p, a));
const average = points => points[0].map((_, i) => points.reduce((sum, p) => sum + p[i], 0) / points.length);

function need(test, code, message, details = {}) {
  if (!test) throw Object.assign(new Error(message), { code, details });
}

function using(fn) {
  const objects = [];
  try { return fn(object => { objects.push(object); return object; }); }
  finally { objects.reverse().forEach(dispose); }
}

function readRefs(sources, refs, cad, oc, keep) {
  const rows = [], edgesBySource = new Map();
  for (const ref of refs) {
    const { sourceIndex, edgeId } = ref ?? {};
    const source = sources[sourceIndex];
    need(Number.isInteger(sourceIndex) && sourceIndex >= 0 && Number.isInteger(edgeId) && edgeId >= 0 &&
      (source instanceof cad.Face || source instanceof cad.Shell || source instanceof cad.Solid || source instanceof cad.Compound),
    'E_SOURCE', 'Each boundary reference requires an edge index on a face, shell, or solid', { sourceIndex, edgeId });
    if (!edgesBySource.has(sourceIndex)) {
      const copy = keep(new oc.BRepBuilderAPI_Transform(source.wrapped, keep(new oc.gp_Trsf()), true, false));
      edgesBySource.set(sourceIndex, { edges: source.edges.map(keep), copy });
    }
    const { edges, copy } = edgesBySource.get(sourceIndex);
    const sourceEdge = edges[edgeId];
    need(sourceEdge && !rows.some(row => row.sourceEdge.isSame(sourceEdge)),
      'E_EDGE', 'Every boundary edge must exist and be selected once', { sourceIndex, edgeId });
    const edge = keep(cad.cast(keep(copy.ModifiedShape(sourceEdge.wrapped))));
    const endpoints = [edge.startPoint, edge.endPoint].map(point => keep(point).toTuple());
    need(!oc.BRep_Tool.Degenerated(edge.wrapped) && distance(...endpoints) > TOL,
      'E_EDGE', 'Each boundary side must have two distinct ends', { sourceIndex, edgeId });
    rows.push({ sourceIndex, edgeId, sourceEdge, edge, endpoints, curved: edge.geomType !== 'LINE' });
  }
  return rows;
}

function orderLoop(rows) {
  const endpoints = rows.flatMap(row => row.endpoints);
  const mates = endpoints.map((point, i) => {
    const matches = endpoints.flatMap((other, j) => (j >> 1) !== (i >> 1) && distance(point, other) <= TOL ? [j] : []);
    need(matches.length === 1, 'E_ENDS', 'The selected boundaries must make one unbranched closed loop', { endpoint: point });
    return matches[0];
  });
  const ordered = [], visited = new Set();
  let start = 0;
  while (!visited.has(start >> 1)) {
    const i = start >> 1, reverse = Boolean(start % 2), exit = start ^ 1;
    visited.add(i);
    ordered.push({ ...rows[i], reverse, point: average([endpoints[start], endpoints[mates[start]]]) });
    start = mates[exit];
  }
  need(start === 0 && ordered.length === rows.length, 'E_ENDS', 'The selected boundaries contain more than one loop');
  return ordered;
}

function area2(points) {
  return points.reduce((total, a, i) => total + det(a, points[(i + 1) % points.length]), 0);
}

function segmentsTouch(a, b, c, d, eps) {
  const on = (p, q, r) => Math.abs(orient(p, q, r)) <= eps &&
    dot(sub(r, p), sub(r, q)) <= eps;
  const opposite = (x, y) => (x > eps && y < -eps) || (x < -eps && y > eps);
  return (opposite(orient(a, b, c), orient(a, b, d)) && opposite(orient(c, d, a), orient(c, d, b))) ||
    on(a, b, c) || on(a, b, d) || on(c, d, a) || on(c, d, b);
}

function projectionFor(points) {
  const origin = average(points);
  const local = points.map(p => sub(p, origin));
  const scale = Math.max(...local.map(p => Math.hypot(...p)));
  const normal = local.reduce((sum, a, i) => {
    const v = cross(a, local[(i + 1) % local.length]);
    return sum.map((n, j) => n + v[j]);
  }, [0, 0, 0]);
  const axes = [[1, 0, 0], [0, 1, 0], [0, 0, 1]];
  const normalCandidates = [...(Math.hypot(...normal) > TOL * scale ? [unit(normal)] : []),
    ...axes.map(axis => dot(axis, normal) >= 0 ? axis : axis.map(n => -n))];
  const eps = TOL * scale;
  for (const norm of normalCandidates) {
    const ref = [...axes].sort((a, b) => Math.abs(dot(a, norm)) - Math.abs(dot(b, norm)))[0];
    const x = unit(cross(ref, norm));
    const y = cross(norm, x);
    const project = p => { const d = sub(p, origin); return [dot(d, x), dot(d, y)]; };
    const uv = points.map(project);
    const a = area2(uv);
    if (Math.abs(a) <= eps || uv.some((p, i) => distance(p, uv[(i + 1) % uv.length]) <= TOL)) continue;
    const n = uv.length;
    const intersected = uv.some((p, i) => uv.some((q, j) => j > i + 1 && !(i === 0 && j === n - 1) &&
      segmentsTouch(p, uv[(i + 1) % n], q, uv[(j + 1) % n], eps)));
    if (!intersected) {
      const sign = a > 0 ? 1 : -1;

      return { project: p => { const [u, v] = project(p); return [u, sign * v]; },
        lift: ([u, v]) => origin.map((n, i) => n + u * x[i] + sign * v * y[i]),
        normalMm: norm.map(n => sign * n), scale, eps };
    }
  }
  need(false, 'E_ENDS', 'The selected loop crosses itself or has no regular simple projection');
}

function kernelCenter(uv, scale) {
  let kernel = [[-scale, -scale], [scale, -scale], [scale, scale], [-scale, scale]];
  uv.forEach((a, i) => {
    const b = uv[(i + 1) % uv.length];
    kernel = kernel.flatMap((p, j) => {
      const q = kernel[(j + 1) % kernel.length];
      const dp = orient(a, b, p), dq = orient(a, b, q);
      const intersection = dp * dq < 0 ? [p.map((n, k) => n + (q[k] - n) * dp / (dp - dq))] : [];
      return dp >= 0 ? [p, ...intersection] : intersection;
    });
  });
  return kernel.length >= 3 ? average(kernel) : null;
}

function earTriangles(uv, eps) {
  const remaining = uv.map((_, i) => i), triangles = [];
  while (remaining.length > 3) {
    const i = remaining.findIndex((b, j) => {
      const a = remaining.at(j - 1), c = remaining[(j + 1) % remaining.length];
      return orient(uv[a], uv[b], uv[c]) > eps && remaining.every(d => [a, b, c].includes(d) ||
        [[a, b], [b, c], [c, a]].some(([u, v]) => orient(uv[u], uv[v], uv[d]) < -eps));
    });
    need(i >= 0, 'E_FACE', 'Could not partition this boundary into regular projected triangles');
    triangles.push([remaining.at(i - 1), remaining[i], remaining[(i + 1) % remaining.length]]);
    remaining.splice(i, 1);
  }
  need(orient(...remaining.map(i => uv[i])) > eps, 'E_FACE', 'The final projected cell is degenerate');
  return [...triangles, remaining];
}

function curveData(row, oc, keep) {
  const data = oc.BRep_Tool.Curve(row.edge.wrapped);
  try {
    const trimmed = keep(new oc.Geom_TrimmedCurve(data.returnValue, data.First, data.Last, true, false));
    const curve = keep(oc.GeomConvert.CurveToBSplineCurve(trimmed, oc.Convert_ParameterisationType.Convert_QuasiAngular));
    if (curve.IsPeriodic()) curve.SetNotPeriodic();
    curve.Segment(curve.FirstParameter(), curve.LastParameter(), 1e-12);
    if (row.reverse) curve.Reverse();
    const degree = curve.Degree(), knotCount = curve.NbKnots();
    need(curve.NbPoles() <= 128 && degree <= 12, 'E_CAPACITY', 'Boundary curve exceeds the local verification capacity');
    const readPoles = c => Array.from({ length: c.NbPoles() }, (_, i) => ({
      point: xyz(keep(c.Pole(i + 1))), weight: c.Weight(i + 1),
    }));
    const poles = readPoles(curve);
    const knots = Array.from({ length: knotCount }, (_, i) => curve.Knot(i + 1));
    const multiplicities = knots.map((_, i) => curve.Multiplicity(i + 1));
    const bezier = keep(new oc.Geom_BSplineCurve(curve));
    if (knotCount > 2) bezier.IncreaseMultiplicity(2, knotCount - 1, degree);
    const bezierPoles = readPoles(bezier);
    need(bezierPoles.length === (knotCount - 1) * degree + 1 &&
      bezierPoles.every(p => p.weight > 0 && Number.isFinite(p.weight)), 'E_EDGE', 'Cannot certify rational curve spans');
    const spans = Array.from({ length: knotCount - 1 }, (_, i) => bezierPoles.slice(i * degree, (i + 1) * degree + 1));
    return { degree, poles, knots, multiplicities, spans };
  } finally { data[Symbol.dispose](); }
}

function choose(n, k) {
  let result = 1;
  for (let i = 1; i <= k; i++) result *= (n - i + 1) / i;
  return result;
}

function sectorCertified(row, start, end, tip, proj) {
  if (orient(start, end, tip) <= proj.eps) return false;
  if (!row?.curve) return true;
  const low = sub(start, tip), high = sub(end, tip);
  // Positive rational weights preserve the wedge. The Bernstein
  // coefficients of det(A,A') certify increasing polar angle on each span,
  // where the projected rational curve relative to the apex is A/W.
  const degree = row.curve.degree;
  return row.curve.spans.every(span => {
    const rays = span.map(p => sub(proj.project(p.point), tip));
    if (rays.some(ray => det(low, ray) < -proj.eps * 1e-4 || det(ray, high) < -proj.eps * 1e-4)) return false;
    const points = rays.map((ray, i) => ray.map(n => n * span[i].weight / proj.scale));
    const derivative = points.slice(1).map((p, i) => sub(p, points[i]).map(n => degree * n));
    const coefficients = Array(2 * degree).fill(0);
    points.forEach((a, i) => derivative.forEach((b, j) => {
      coefficients[i + j] += det(a, b) * choose(degree, i) * choose(degree - 1, j) / choose(2 * degree - 1, i + j);
    }));
    return coefficients.some(value => value > 1e-12) && coefficients.every(value => value >= -1e-13);
  });
}

function makePlan(rows, points, proj, explicitCenter) {
  const uv = points.map(proj.project);
  const automatic = kernelCenter(uv, proj.scale);
  const center = explicitCenter ?? (automatic && proj.lift(automatic));
  const side = (a, b) => b === (a + 1) % rows.length ? rows[a] : undefined;
  const cell = (a, b, c, rail) => ({ points: [points[a], points[b], c], rail });
  if (center && rows.every((row, i) => sectorCertified(row, uv[i], uv[(i + 1) % uv.length], proj.project(center), proj))) {
    return { strategy: 'center fan', centerMm: center, patches: rows.map((row, i) => cell(i, (i + 1) % rows.length, center, row)) };
  }
  need(!explicitCenter, 'E_FACE', 'The supplied center cannot connect to every side without crossing or folding');
  const patches = earTriangles(uv, proj.eps).flatMap(ids => {
    const pairs = ids.map((a, i) => [a, ids[(i + 1) % 3], ids[(i + 2) % 3]]);
    const curved = pairs.filter(([a, b]) => side(a, b)?.curved);
    if (!curved.length) {
      const [a, b, c] = pairs[0];
      return [cell(a, b, points[c], side(a, b))];
    }
    if (curved.length === 1) {
      const [a, b, c] = curved[0];
      if (sectorCertified(side(a, b), uv[a], uv[b], uv[c], proj)) return [cell(a, b, points[c], side(a, b))];
    }
    const center = average(ids.map(i => points[i])), projected = proj.project(center);
    return pairs.map(([a, b]) => {
      const row = side(a, b);
      need(sectorCertified(row, uv[a], uv[b], projected, proj), 'E_FACE',
        'A curved side cannot be filled by a regular locally ruled cell', { sourceIndex: row?.sourceIndex, edgeId: row?.edgeId });
      return cell(a, b, center, row);
    });
  });
  return { strategy: 'ear partition', centerMm: null, patches };
}

function planarFace(a, b, tip, rail, cad, keep) {
  const lines = rail ? [rail] : [keep(cad.makeLine(a, b))];
  if (rail) {
    const ends = [rail.startPoint, rail.endPoint].map(p => keep(p).toTuple());
    if (distance(ends[0], a) > distance(ends[1], a)) ends.reverse();
    [a, b] = ends;
  }
  lines.push(keep(cad.makeLine(b, tip)), keep(cad.makeLine(tip, a)));
  return keep(cad.makeFace(keep(cad.assembleWire(lines))));
}

function actualPatch(patch, cad, oc, keep) {
  const { points: [a, b, tip], rail } = patch;
  if (!rail?.curved) return planarFace(a, b, tip, rail?.edge, cad, keep);
  const wire = keep(cad.assembleWire([rail.edge]));
  const loft = keep(new oc.BRepOffsetAPI_ThruSections(false, true, TOL / 10));
  loft.CheckCompatibility(false);
  loft.SetMutableInput(false);
  loft.AddWire(wire.wrapped);
  const point = keep(new oc.BRepBuilderAPI_MakeVertex(keep(new oc.gp_Pnt(...tip))));
  loft.AddVertex(keep(point.Vertex()));
  loft.Build(keep(new oc.Message_ProgressRange()));
  need(loft.IsDone(), 'E_FACE', 'Could not generate a ruled surface to the selected boundary curve');
  const shape = keep(cad.cast(keep(loft.Shape())));
  const faces = shape.faces.map(keep);
  need(faces.length === 1, 'E_FACE', 'The ruled patch did not return one bounded face');
  return faces[0];
}

function projectedEdge(data, proj, cad, oc, keep) {
  const array = (Type, values) => {
    const out = keep(new Type(1, values.length));
    values.forEach((value, i) => out.SetValue(i + 1, value));
    return out;
  };
  const poles = array(oc.NCollection_Array1_gp_Pnt, data.poles.map(p => keep(new oc.gp_Pnt(...proj.project(p.point), 0))));
  const weights = array(oc.NCollection_Array1_double, data.poles.map(p => p.weight));
  const knots = array(oc.NCollection_Array1_double, data.knots);
  const multiplicities = array(oc.NCollection_Array1_int, data.multiplicities);
  const curve = keep(new oc.Geom_BSplineCurve(poles, weights, knots, multiplicities, data.degree, false, true));
  const edge = keep(new oc.BRepBuilderAPI_MakeEdge(curve));
  need(edge.IsDone(), 'E_EDGE', 'Could not build the exact projected boundary curve');
  return keep(new cad.Edge(edge.Edge()));
}

function verifyNoOverlap(plan, proj, cad, oc, keep) {
  // A certified fan occupies disjoint angular sectors. Straight ear cells
  // partition a simple polygon. Curved ears additionally need exact checks
  // of projected face interiors and contacts outside planned dividers.
  if (plan.strategy === 'center fan' || !plan.patches.some(patch => patch.rail?.curved)) return;
  const projected = plan.patches.map(({ points, rail }) => {
    const vertices = points.map(point => [...proj.project(point), 0]);
    const edge = rail?.curve && projectedEdge(rail.curve, proj, cad, oc, keep);
    return { vertices, curved: Boolean(edge), face: planarFace(...vertices, edge, cad, keep) };
  });
  const allowed = (point, shared) => {
    if (shared.length === 1) return distance(point, shared[0]) <= TOL;
    if (shared.length !== 2) return false;
    const [a, b] = shared, length = distance(a, b);
    return Math.abs(orient(a, b, point)) <= TOL * length &&
      dot(sub(point, a), sub(point, b)) <= TOL * length;
  };
  const perform = (Type, a, b, own) => {
    const op = own(new Type());
    const args = own(new oc.NCollection_List_TopoDS_Shape()), tools = own(new oc.NCollection_List_TopoDS_Shape());
    own(args.Append(a.wrapped)); own(tools.Append(b.wrapped));
    op.SetArguments(args); op.SetTools(tools);
    op.SetNonDestructive(true);
    op.Build();
    need(op.IsDone() && !op.HasErrors(), 'E_FACE', 'Projected overlap check failed');
    return own(op.Shape());
  };
  for (let i = 0; i < projected.length; i++) for (let j = i + 1; j < projected.length; j++) {
    const a = projected[i], b = projected[j];
    if (!a.curved && !b.curved) continue;
    using(own => {
      const common = perform(oc.BRepAlgoAPI_Common, a.face, b.face, own);
      need(common.IsNull() || ![...cad.iterTopo(common, 'face')].map(own).length, 'E_FACE',
        'Projected patch interiors overlap', { patchIds: [i, j] });
      const contact = perform(oc.BRepAlgoAPI_Section, a.face, b.face, own);
      if (contact.IsNull()) return;
      const shared = a.vertices.filter(point => b.vertices.some(other => distance(point, other) <= TOL));
      const contactVertices = [...cad.iterTopo(contact, 'vertex')].map(own);
      const contactEdges = [...cad.iterTopo(contact, 'edge')].map(own);
      need(contactVertices.every(vertex => allowed(xyz(own(oc.BRep_Tool.Pnt(vertex))), shared)) &&
        contactEdges.every(edge => shared.length === 2 && own(new oc.BRepAdaptor_Curve(edge)).GetType() ===
          oc.GeomAbs_CurveType.GeomAbs_Line), 'E_FACE', 'Projected patches have contact outside the planned partition',
      { patchIds: [i, j] });
    });
  }
}

function edgeEndpoints(edge, keep) {
  return [edge.startPoint, edge.endPoint].map(p => keep(p).toTuple());
}

function edgePoint(curve, t, keep) {
  return keep(curve.Value(curve.FirstParameter() + t * (curve.LastParameter() - curve.FirstParameter())));
}

function pointDistance(point, edge, oc, keep) {
  const maker = keep(new oc.BRepBuilderAPI_MakeVertex(point));
  const check = keep(new oc.BRepExtrema_DistShapeShape(keep(maker.Vertex()), edge.wrapped,
    oc.Extrema_ExtFlag.Extrema_ExtFlag_MIN, oc.Extrema_ExtAlgo.Extrema_ExtAlgo_Grad));
  need(check.IsDone(), 'E_EDGE', 'Could not measure the original boundary locus');
  return check.Value();
}

function edgeDrift(first, second, oc) {
  return using(keep => {
    const a = keep(new oc.BRepAdaptor_Curve(first.wrapped)), b = keep(new oc.BRepAdaptor_Curve(second.wrapped));
    return Math.max(...STATIONS.flatMap(t =>
      [pointDistance(edgePoint(a, t, keep), second, oc, keep), pointDistance(edgePoint(b, t, keep), first, oc, keep)]));
  });
}

function seamSample(edge, faces, t, oc) {
  return using(keep => {
    const curve = keep(new oc.BRepAdaptor_Curve(edge.wrapped));
    const point = xyz(edgePoint(curve, t, keep));
    const sides = faces.map(face => {
      const pc = keep(new oc.BRepAdaptor_Curve2d(edge.wrapped, face.wrapped));
      const uv = keep(pc.Value(pc.FirstParameter() + t * (pc.LastParameter() - pc.FirstParameter())));
      const props = keep(new oc.BRepGProp_Face(face.wrapped, false));
      const p = keep(new oc.gp_Pnt()), n = keep(new oc.gp_Vec());
      props.Normal(uv.X(), uv.Y(), p, n);
      const normal = xyz(n);
      return { p: xyz(p), n: Math.hypot(...normal) > 0 ? unit(normal) : null };
    });
    const gaps = sides.map(side => distance(side.p, point));
    if (sides.length === 2) gaps.push(distance(sides[0].p, sides[1].p));
    const normalAngleDeg = t > 0 && t < 1 && sides.length === 2 && sides.every(side => side.n) ?
      Math.acos(Math.max(-1, Math.min(1, dot(sides[0].n, sides[1].n)))) * 180 / Math.PI : null;
    return { gapMm: Math.max(...gaps), normalAngleDeg };
  });
}

function inspectShell(shell, solver, rows, patchCount, cad, oc, keep) {
  need(shell instanceof cad.Shell || (patchCount===1&&shell instanceof cad.Face), 'E_SEW', 'Patches must sew into a single connected Shell');
  const analyzer = keep(new oc.BRepCheck_Analyzer(shell.wrapped, true, false, true));
  need(analyzer.IsValid() && (!solver || (solver.NbDeletedFaces() === 0 && solver.NbMultipleEdges() === 0)),
    'E_SEW', 'Sewing produced missing or nonmanifold patch faces');
  const faces = shell.faces.map(keep), edges = shell.edges.map(keep);
  const faceEdges = faces.map(face => face.edges.map(keep));
  const area = faces.map(face => {
    const props = keep(new oc.GProp_GProps());
    oc.BRepGProp.SurfaceProperties(face.wrapped, props, 1e-9, false);
    return props.Mass();
  });
  need(faces.length === patchCount && area.every(a => a > TOL * TOL), 'E_FACE', 'The sewn shell has a missing or zero-area patch');
  const seams = [], free = [];
  edges.forEach((edge, edgeId) => {
    if (oc.BRep_Tool.Degenerated(edge.wrapped)) return;
    const adjacentFaceIds = faceEdges.flatMap((list, i) => list.some(e => e.isSame(edge)) ? [i] : []);
    need(adjacentFaceIds.length === 1 || adjacentFaceIds.length === 2, 'E_SEW', 'Unexpected patch edge incidence', { edgeId });
    if (adjacentFaceIds.length === 1) {
      free.push({ edge, edgeId, faceId: adjacentFaceIds[0], points: edgeEndpoints(edge, keep) });
      return;
    }
    const adjacent = adjacentFaceIds.map(i => faces[i]);
    const measurements = STATIONS.map(t => seamSample(edge, adjacent, t, oc));
    const maxGapMm = Math.max(...measurements.map(m => m.gapMm));
    const angles = measurements.map(m => m.normalAngleDeg).filter(n => n !== null);
    need(maxGapMm <= GAP_LIMIT, 'E_SEW', 'A dividing seam exceeds the positional tolerance', { edgeId, maxGapMm });
    seams.push({ edgeId, adjacentFaceIds, endpointsMm: edgeEndpoints(edge, keep),
      continuity: 'G0', maxGapMm, maxNormalAngleDeg: angles.length ? Math.max(...angles) : null,
      normalSamples: angles.length, gapSamples: measurements.length });
  });
  need(free.length === rows.length && seams.length === (solver?.NbContigousEdges()??0) &&
    seams.length >= faces.length - 1, 'E_SEW', 'Unexpected free edge or internal seam count',
    { freeEdges: free.length, sewnSeams: solver?.NbContigousEdges()??0, measuredSeams: seams.length });
  const matched = new Set();
  const boundary = rows.map(row => {
    const [a, b] = row.endpoints;
    const candidates = free.filter(f => !matched.has(f.edgeId) &&
      ((distance(a, f.points[0]) <= GAP_LIMIT && distance(b, f.points[1]) <= GAP_LIMIT) ||
       (distance(a, f.points[1]) <= GAP_LIMIT && distance(b, f.points[0]) <= GAP_LIMIT)));
    need(candidates.length === 1, 'E_SEW', 'Could not match one unique sewn edge to the original boundary',
      { sourceIndex: row.sourceIndex, edgeId: row.edgeId });
    const f = candidates[0], sourceCurveGapMm = edgeDrift(row.sourceEdge, f.edge, oc);
    const patchPcurveGapMm = Math.max(...STATIONS.map(t => seamSample(f.edge, [faces[f.faceId]], t, oc).gapMm));
    const maxGapMm = Math.max(sourceCurveGapMm, patchPcurveGapMm);
    need(maxGapMm <= GAP_LIMIT && Math.abs(row.sourceEdge.length - f.edge.length) <= GAP_LIMIT,
      'E_EDGE', 'The original trimmed boundary or the patch p-curve exceeds tolerance',
      { sourceIndex: row.sourceIndex, edgeId: row.edgeId, sourceCurveGapMm, patchPcurveGapMm });

    matched.add(f.edgeId);
    return { sourceIndex: row.sourceIndex, edgeId: row.edgeId, resultEdgeId: f.edgeId, resultFaceId: f.faceId,
      curveType: row.sourceEdge.geomType, maxGapMm, sourceCurveGapMm, patchPcurveGapMm, samplesPerDirection: STATIONS.length };
  });
  return { boundary, seams, areaMm2: area.reduce((sum, a) => sum + a, 0),
    faces: faces.map((face, faceId) => ({ faceId, surfaceType: face.geomType, areaMm2: area[faceId] })) };
}

// Homogeneous Bernstein representation of a graph over a convex polygon.
// Wachspress weights reproduce straight edges exactly. The optional bubble
// vanishes along every side, leaving the original trim curves in place.
function polygonGraph(rows,proj,center,oc,keep){
  const points=rows.map(r=>r.point),n=points.length;
  const xy=points.map(proj.project);
  const lo=[0,1].map(k=>Math.min(...xy.map(p=>p[k])));
  const size=[0,1].map(k=>Math.max(...xy.map(p=>p[k]))-lo[k]);
  const local=p=>p.map((v,k)=>(v-lo[k])/size[k]);
  const world=uv=>proj.lift(uv.map((v,k)=>lo[k]+v*size[k]));
  const uv=xy.map(local),height=p=>dot(sub(p,proj.lift(proj.project(p))),proj.normalMm);
  const lines=uv.map((a,i)=>{
    const b=uv[(i+1)%n];
    return [orient(a,b,[0,0]),a[1]-b[1],b[0]-a[0]];
  });
  const evaluate=([c,x,y],[u,v])=>c+x*u+y*v;
  const factors=uv.map((a,i)=>orient(uv[(i+n-1)%n],a,uv[(i+1)%n]));
  need(factors.every(x=>x>1e-8),'E_FOLD','整体曲面要求凸投影和非共线角点。');
  const weights=uv.map((_,i)=>lines.filter((_,j)=>j!==i&&j!==(i+n-1)%n));
  const product=(list,p)=>list.reduce((v,l)=>v*evaluate(l,p),1);
  let lift=0;
  if(center){
    const mid=local(proj.project(center));
    need(lines.every(l=>evaluate(l,mid)>1e-6),'E_FACE','指定控制点须投影在开口内部。');
    lift=weights.reduce((sum,list,i)=>sum+(height(center)-height(points[i]))*factors[i]*product(list,mid),0)/product(lines,mid);
  }
  const degree=n;
  // Expand products of affine factors in the power basis, then transform
  // coefficients to Bernstein form without a fitting solve.
  function poly(factors){
    let terms=[[0,0,1]];
    for(const [c,x,y] of factors){
      const next=Array.from({length:degree+1},()=>Array(degree+1).fill(0));
      for(const [i,j,w] of terms){
        next[i][j]+=w*c;
        next[i+1][j]+=w*x;
        next[i][j+1]+=w*y;
      }
      terms=next.flatMap((row,i)=>row.flatMap((v,j)=>v?[[i,j,v]]:[]));
    }
    return (i,j)=>terms.reduce((s,[a,b,w])=>i<a||j<b?s:
      s+w*(choose(i,a)/choose(degree,a))*(choose(j,b)/choose(degree,b)),0);
  }
  const bubble=poly(lines),base=world([0,0]);
  const dx=sub(world([1,0]),base),dy=sub(world([0,1]),base);
  const polys=weights.map(list=>[poly(list),poly([...list,[0,1,0]]),poly([...list,[0,0,1]])]);
  const poles=keep(new oc.NCollection_Array2_gp_Pnt(1,n+1,1,n+1));
  const ws=keep(new oc.NCollection_Array2_double(1,n+1,1,n+1));
  for(let i=0;i<=n;i++)for(let j=0;j<=n;j++){
    let w=0,u=0,v=0,h=lift*bubble(i,j);
    polys.forEach(([p,a,b],k)=>{
      const c=factors[k],r=c*p(i,j);
      w+=r;u+=c*a(i,j);v+=c*b(i,j);h+=height(points[k])*r;
    });
    need(w>1e-10,'E_FOLD','投影矩形内出现不稳定的有理权重，无法构造整体曲面。');
    const pos=base.map((x,k)=>x+(dx[k]*u+dy[k]*v+proj.normalMm[k]*h)/w);
    poles.SetValue(i+1,j+1,keep(new oc.gp_Pnt(...pos)));ws.SetValue(i+1,j+1,w);
  }
  const knots=values(oc.NCollection_Array1_double,[0,1],keep);
  const mult=values(oc.NCollection_Array1_int,[n+1,n+1],keep);
  const surface=keep(new oc.Geom_BSplineSurface(poles,ws,knots,knots,mult,mult,n,n,false,false));
  return {surface,uv,at:p=>local(proj.project(p))};
}

function values(Type,list,keep){
  const result=keep(new Type(1,list.length));list.forEach((x,i)=>result.SetValue(i+1,x));return result;
}

function trimGraph(surface,uv,oc,cad,keep){
  const wire=keep(new oc.BRepBuilderAPI_MakeWire());
  uv.forEach((p,i)=>{
    const pair=[p,uv[(i+1)%uv.length]];
    const line=keep(new oc.Geom2d_BSplineCurve(
      values(oc.NCollection_Array1_gp_Pnt2d,pair.map(p=>keep(new oc.gp_Pnt2d(...p))),keep),
      values(oc.NCollection_Array1_double,[0,1],keep),values(oc.NCollection_Array1_int,[2,2],keep),1,false));
    const make=keep(new oc.BRepBuilderAPI_MakeEdge(line,surface,0,1));
    need(make.IsDone(),'E_EDGE','整体曲面无法裁边。');
    const edge=keep(make.Edge());
    need(oc.BRepLib.BuildCurve3d(edge,1e-9,oc.GeomAbs_Shape.GeomAbs_C1,12,384),'E_EDGE','无法恢复三维边界。');
    wire.Add(edge);
  });
  need(wire.IsDone()&&keep(wire.Wire()).Closed(),'E_ENDS','整体裁剪环未闭合。');
  const make=keep(new oc.BRepBuilderAPI_MakeFace(surface,keep(wire.Wire()),true));
  need(make.IsDone(),'E_FACE','无法生成裁剪面。');
  return keep(new cad.Face(make.Face()));
}

// On a parallelogram with coplanar support the two independent end
// profiles form a separable C2 height field. Its partials cannot reverse
// inside a ramp. Restrict this field to each planned trapezoid.
function parallelNetwork(rows,proj,refs,p,cad,oc,keep){
  if(rows.length!==4||!refs.rails.every(r=>r.planar))return null;
  const points=rows.map(r=>r.point),a=points[0],x=sub(points[1],a),y=sub(points[3],a);
  if(distance(points[2],a.map((v,i)=>v+x[i]+y[i]))>1e-8)return null;
  const n=proj.normalMm;
  if(!refs.rails.every(r=>Math.abs(dot(r.at(.5).normal,n))>1-1e-11))return null;
  const center=p.centerMm??average(points),d=sub(center,a);
  const height=dot(d,n),xx=dot(x,x),yy=dot(y,y),xy=dot(x,y),det=xx*yy-xy*xy;
  const u=(yy*dot(d,x)-xy*dot(d,y))/det,v=(xx*dot(d,y)-xy*dot(d,x))/det;
  need([u,v].every(q=>q>1e-4&&q<1-1e-4),'E_FOLD','控制中心必须在四边口内部。');
  const steps=q=>[0,p.bandFraction*q,1-p.bandFraction*(1-q),1];
  const U=steps(u),V=steps(v);
  const knot=K=>values(oc.NCollection_Array1_double,K,keep);
  const multiplicities=values(oc.NCollection_Array1_int,[6,5,5,6],keep);
  const controls=K=>K.slice(1).flatMap((stop,i)=>{
    const w=[[0,0,0,1,1,1],[1,1,1,1,1,1],[1,1,1,0,0,0]][i];
    return w.map((h,j)=>[K[i]+(stop-K[i])*j/5,h]).slice(i?1:0);
  });
  const poles=keep(new oc.NCollection_Array2_gp_Pnt(1,16,1,16));
  const xs=controls(U),ys=controls(V);
  xs.forEach(([s,hs],i)=>ys.forEach(([t,ht],j)=>{
    const point=a.map((z,k)=>z+s*x[k]+t*y[k]+n[k]*height*hs*ht);
    poles.SetValue(i+1,j+1,keep(new oc.gp_Pnt(...point)));
  }));
  const graph=keep(new oc.Geom_BSplineSurface(poles,knot(U),knot(V),multiplicities,multiplicities,5,5,false,false));
  for(const i of [2,3])need(graph.RemoveUKnot(i,3,1e-9)&&graph.RemoveVKnot(i,3,1e-9),'E_CURVE','五次过渡不能恢复二阶连续性。');
  const du=keep(new oc.gp_Vec()),dv=keep(new oc.gp_Vec()),point=keep(new oc.gp_Pnt());
  for(let i=0;i<=32;i++)for(let j=0;j<=32;j++){
    const s=i/32,t=j/32;graph.D1(s,t,point,du,dv);
    const z=dot(sub(xyz(point),a),n);
    need(z>=Math.min(height,0)-1e-7&&z<=Math.max(height,0)+1e-7&&
      dot(xyz(du),n)*height*(u-s)>=-1e-7&&dot(xyz(dv),n)*height*(v-t)>=-1e-7,
      'E_FOLD','双向过渡出现反向起伏。');
  }
  const outer=[[0,0],[1,0],[1,1],[0,1]],inner=[[U[1],V[1]],[U[2],V[1]],[U[2],V[2]],[U[1],V[2]]];
  const panels=outer.map((pt,i)=>trimGraph(graph,[pt,outer[(i+1)%4],inner[(i+1)%4],inner[i]],oc,cad,keep));
  panels.push(trimGraph(graph,inner,oc,cad,keep));
  const fairing=p.fairing?refinePanels([graph],p,n,oc,keep,true):undefined;
  return {panels,center,method:'separable-quintic',monotonicitySamples:1089,fairing};
}

// Multiply scalar tensor Bernstein coefficients by an affine factor
// represented by its four corner values. The product stays polynomial.
function multiplyLinear(net,d) {
  const n=net.length;
  const out=Array.from({length:n+1},()=>Array(n+1).fill(0));
  for(let i=0;i<n;i++)for(let j=0;j<n;j++)for(let a=0;a<=1;a++)for(let b=0;b<=1;b++){
    out[i+a][j+b]+=net[i][j]*d[a][b]*(a?i+1:n-i)*(b?j+1:n-j)/(n*n);
  }
  return out;
}
function rampProduct(net,d){
  const complement=d.map(row=>row.map(x=>1-x));
  // Multiply by the quintic smoothstep (Bezier ordinates 0,0,0,1,1,1).
  let chain=[net,net,net,net,net,net].map((a,i)=>i<3?a.map(row=>row.map(()=>0)):a);
  for(let k=0;k<5;k++)chain=chain.slice(1).map((other,i)=>{
    const left=multiplyLinear(chain[i],complement),right=multiplyLinear(other,d);
    return left.map((row,x)=>row.map((v,y)=>v+right[x][y]));
  });
  return chain[0];
}
function clipCell(polygon,level,sign,eps){
  const points=[];
  for(const [i,p] of polygon.entries()){
    const q=polygon[(i+1)%polygon.length];
    const a=(level(p)-1)*sign,b=(level(q)-1)*sign;
    if(a>=-eps)points.push(p);
    if(a*b<0&&Math.min(Math.abs(a),Math.abs(b))>eps)
      points.push(p.map((x,k)=>x+(q[k]-x)*a/(a-b)));
  }
  return points;
}
function productNetwork(rows,proj,refs,p,cad,oc,keep) {
  const normal=proj.normalMm,points=rows.map(row=>row.point);
  if(!refs.rails.every(r=>r.planar&&Math.abs(dot(normal,r.at(.5).normal))>1-1e-11)||
      rows.some(r=>r.curved)||points.some(x=>distance(proj.lift(proj.project(x)),x)>1e-7))return null;
  const outer=points.map(proj.project),center=p.centerMm??average(points),c=proj.project(center);
  const height=dot(sub(center,points[0]),normal);
  if(outer.some((a,i)=>outer.some(q=>orient(a,outer[(i+1)%outer.length],q)<-proj.eps)))return null;
  const levels=outer.map((a,i)=>{
    const b=outer[(i+1)%outer.length],size=orient(a,b,c)*p.bandFraction;
    need(size>proj.eps,'E_FOLD','过渡中心必须在闭环内部。');
    return q=>orient(a,b,q)/size;
  });
  // Split at the actual active-set boundaries of the ramp functions. Along
  // each dividing line the new factor equals 1 and both derivatives vanish.
  let cells=[{uv:outer,active:[]}];
  for(const level of levels){
    cells=cells.flatMap(cell=>[-1,1].flatMap(sign=>{
      const uv=clipCell(cell.uv,level,sign,1e-10);
      if(uv.length<3||area2(uv)<1e-10)return [];
      return [{uv,active:sign<0?[...cell.active,level]:cell.active}];
    }));
  }
  need(cells.length<=48&&Math.abs(cells.reduce((a,x)=>a+area2(x.uv),0)-area2(outer))<1e-6,
    'E_FOLD','分块投影覆盖不完整。');
  const lines=[],reports=[];
  let monotonicitySamples=0;
  const panels=cells.map(({uv,active},index)=>{
    need(active.length<=4,'E_CAPACITY','过渡带重叠超过四重，请缩小带宽。');
    const min=[0,1].map(k=>Math.min(...uv.map(p=>p[k])));
    const range=min.map((q,k)=>Math.max(...uv.map(p=>p[k]))-q);
    const at=(u,v)=>[min[0]+range[0]*u,min[1]+range[1]*v];
    const local=uv.map(pt=>pt.map((v,k)=>(v-min[k])/range[k]));
    let net=active.length?[[1]]:[[1,1],[1,1]];
    for(const level of active)net=rampProduct(net,[0,1].map(u=>[0,1].map(v=>level(at(u,v)))));
    const m=net.length;
    const poles=keep(new oc.NCollection_Array2_gp_Pnt(1,m,1,m));
    for(let i=0;i<m;i++)for(let j=0;j<m;j++){
      const pt=proj.lift(at(i/(m-1),j/(m-1))).map((x,k)=>x+normal[k]*height*net[i][j]);
      poles.SetValue(i+1,j+1,keep(new oc.gp_Pnt(...pt)));
    }
    const knots=values(oc.NCollection_Array1_double,[0,1],keep),mult=values(oc.NCollection_Array1_int,[m,m],keep);
    const surface=keep(new oc.Geom_BSplineSurface(poles,knots,knots,mult,mult,m-1,m-1,false,false));
    const face=trimGraph(surface,local,oc,cad,keep);
    const pt=keep(new oc.gp_Pnt()),vecs=Array.from({length:5},()=>keep(new oc.gp_Vec()));
    let peak=0,energy=0,links=0;
    const grid=new Map();
    for(let i=0;i<=24;i++)for(let j=0;j<=24;j++){
      const q=[i/24,j/24];
      if(local.some((a,k)=>orient(a,local[(k+1)%local.length],q)<-1e-10))continue;
      surface.D2(...q,pt,...vecs);
      const [du,dv,duu,dvv,duv]=vecs.map(xyz),u=at(...q);
      const relative=dot(sub(xyz(pt),points[0]),normal);
      const along=dot(du,normal)*(c[0]-u[0])/range[0]+dot(dv,normal)*(c[1]-u[1])/range[1];
      need(relative>=Math.min(height,0)-1e-6&&relative<=Math.max(height,0)+1e-6&&height*along>=-1e-6,
        'E_FOLD','分片在物理高度上发生反向波动。',{index});
      monotonicitySamples++;
      const jac=cross(du,dv),n=unit(jac),e=dot(du,du),f=dot(du,dv),g=dot(dv,dv);
      const a=dot(duu,n)/e,b=(dot(duv,n)-f*a)/Math.hypot(...jac);
      const h=(dot(dvv,n)*e-2*f*dot(duv,n)+f*f*a)/(e*g-f*f);
      const value=Math.abs((a+h)/2)+Math.hypot((a-h)/2,b);
      peak=Math.max(peak,value);
      const point=xyz(pt),id=i*25+j;
      for(const last of [i?grid.get(id-25):null,j?grid.get(id-1):null])if(last){
        energy+=((value-last.value)/distance(point,last.point))**2;links++;
      }
      grid.set(id,{point,value});
    }
    const score=Math.sqrt(energy/Math.max(1,links));
    reports.push({index,before:score,after:score,peakBefore:peak,peakAfter:peak,samples:grid.size,applied:false,
      reason:'protected-monotone-field',sampledDriftMm:0,driftUpperBoundMm:0});
    for(const [j,a] of uv.entries()){
      const b=uv[(j+1)%uv.length];
      const i=levels.findIndex(level=>Math.abs(level(a))<1e-8&&Math.abs(level(b))<1e-8);
      if(i<0)continue;
      const row=rows[i],start=proj.lift(a),stop=proj.lift(b),total=distance(...row.endpoints);
      lines.push({...row,index:i,point:start,endpoints:[start,stop],sourceEdge:keep(cad.makeLine(start,stop)),
        range:[distance(start,row.point)/total,distance(stop,row.point)/total]});
    }
    return face;
  });
  const stats={curvatureVariationRmsPerMm2:Math.sqrt(reports.reduce((a,r)=>a+r.before**2,0)/reports.length),
    maxAbsPrincipalCurvaturePerMm:Math.max(...reports.map(r=>r.peakBefore))};
  const fairing=p.fairing?{mode:p.fairing,applied:false,repaired:[],panels:reports,method:'trimmed-peak-variation',
    reason:p.fairing==='audit'?'audit':'protected-monotone-field',sampledDriftMm:0,driftUpperBoundMm:0,before:stats,after:stats}:undefined;
  return {center,panels,lines,method:'convex-distance-product',fairing,monotonicitySamples};
}

function singlePatch(rows,proj,center,cad,oc,keep) {
  const flat=rows.every(row=>distance(row.point,proj.lift(proj.project(row.point)))<1e-8);
  if(flat&&!center){
    const list=keep(new oc.NCollection_List_TopoDS_Shape());
    for(const row of rows)keep(list.Append(row.edge.wrapped));
    const wire=keep(new oc.BRepBuilderAPI_MakeWire());wire.Add(list);
    need(wire.IsDone(),'E_ENDS','无法建立平面边界环。');
    const maker=keep(new oc.BRepBuilderAPI_MakeFace(keep(wire.Wire()),true));
    need(maker.IsDone(),'E_FACE','外边界不共面。');
    return keep(new cad.Face(maker.Face()));
  }
  need(!rows.some(r=>r.curved),'E_CURVE','空间整体裁剪要求直线轮廓，曲边可用分区补面。');
  const g=polygonGraph(rows,proj,center,oc,keep);
  const result=trimGraph(g.surface,g.uv,oc,cad,keep);
  if(center)need(pointDistance(keep(new oc.gp_Pnt(...center)),result,oc,keep)<GAP_LIMIT,'E_FACE','曲面控制点不在裁剪面内。');
  return result;
}

export function polygonPatch(sources, p, cad, oc) {
  let output;
  try {
    return using(keep => {
      const refs = p?.boundary, center = p?.centerMm;
      need(p?.mode === 'polygon' && Array.isArray(sources) && sources.length > 0 && Array.isArray(refs) &&
        refs.length >= 3 && refs.length <= 8 && (center === undefined ||
          (Array.isArray(center) && center.length === 3 && center.every(Number.isFinite))),
      'E_PARAMS', 'Expected a polygon boundary of three to eight edges and an optional 3D center');
      const rows = orderLoop(readRefs(sources, refs, cad, oc, keep));
      const points = rows.map(row => row.point);
      const proj = projectionFor(points);
      if(p.layout==='single'){
        const face=singlePatch(rows,proj,center,cad,oc,keep);
        const checks=inspectShell(face,null,rows,1,cad,oc,keep);
        output=face.clone();
        output.detailReport={mode:'polygon',layout:'single',solidCount:0,closed:false,valid:true,bridgeFaces:1,
          faces:checks.faces,areaMm2:checks.areaMm2,partition:{strategy:'trimmed-single',centerMm:center,planeNormal:proj.normalMm},
          continuity:'G0',boundary:checks.boundary,divisions:[],freeEdges:rows.length,
          seamValidation:{joinedEdges:0,nonManifoldEdges:0,maxBoundaryGapMm:Math.max(...checks.boundary.map(b=>b.maxGapMm)),maxSeamGapMm:0,toleranceMm:GAP_LIMIT}};
        return output;
      }
      const refsForSurface=['collar','network','setback'].includes(p.layout)?supportsFor(sources,rows,p,oc,keep):null;
      let plan,patches,actualRows=rows;
      if(p.layout==='setback'){
        const data=setbackPanels(rows,refsForSurface,p,cad,oc,keep);
        plan={strategy:data.method,centerMm:center,axis:data.axis,setback:data.setback};patches=data.panels;actualRows=data.lines;
      }else if(refsForSurface){
        const band=(p.layout==='network'?(parallelNetwork(rows,proj,refsForSurface,p,cad,oc,keep)??
          productNetwork(rows,proj,refsForSurface,p,cad,oc,keep)):null)??collar(rows,proj,refsForSurface,p,cad,oc,keep);
        actualRows=band.lines??rows;
        plan={strategy:band.method??(p.layout==='network'?'shared-seam-network':'boundary-collar'),centerMm:band.center,monotonicitySamples:band.monotonicitySamples,fairing:band.fairing};patches=band.panels;
      }else{
        for(const row of rows)if(row.curved)row.curve=curveData(row,oc,keep);
        plan=makePlan(rows,points,proj,center);
        verifyNoOverlap(plan,proj,cad,oc,keep);
        patches=plan.patches.map(patch=>actualPatch(patch,cad,oc,keep));
      }
      const solver = keep(new oc.BRepBuilderAPI_Sewing(TOL, true, false, true, false));
      solver.SetMaxTolerance(GAP_LIMIT);
      for (const patch of patches) solver.Add(patch.wrapped);
      solver.Perform(keep(new oc.Message_ProgressRange()));
      output = cad.cast(keep(solver.SewedShape()));
      const checks = inspectShell(output, solver, actualRows, patches.length, cad, oc, keep);
      if(plan.fairing){
        for(const panel of plan.fairing.panels){
          const hit=checks.boundary[panel.index];
          if(plan.strategy==='convex-distance-product'){
            const faceId=output.faces.map(keep).findIndex(f=>f.wrapped.IsSame(solver.IsModified(patches[panel.index].wrapped)?
              keep(solver.Modified(patches[panel.index].wrapped)):patches[panel.index].wrapped));
            need(faceId>=0,'E_SEW','无法追溯分区质量来源。');panel.resultFaceIds=[faceId];
          }else if(plan.monotonicitySamples)panel.resultFaceIds=checks.faces.map(f=>f.faceId);
          else Object.assign(panel,{resultFaceIds:[hit.resultFaceId],sourceIndex:hit.sourceIndex,edgeId:hit.edgeId});
        }
      }
      if(plan.setback)checks.boundary=checks.boundary.map((item,i)=>actualRows[i].corner===undefined?item:
        {...item,cornerIndex:actualRows[i].corner,kind:'replacement-arc'});
      const joint=p.layout==='network'||p.layout==='setback';
      output.detailReport = {
        mode: 'polygon', solidCount: 0, closed: false, valid: true, bridgeFaces: checks.faces.length, faces: checks.faces, areaMm2: checks.areaMm2,
        partition: { strategy: plan.strategy, centerMm: plan.centerMm, planeNormal: plan.axis??proj.normalMm,...(plan.monotonicitySamples?{monotonicitySamples:plan.monotonicitySamples}:{}) },
        ...(refsForSurface?{layout:p.layout,boundaryContinuity:p.continuity,bandFraction:p.bandFraction,
          ...(plan.fairing?{fairing:plan.fairing}:{}),...(plan.setback?{setback:plan.setback}:{}),networkCheck:inspectNetwork(output,checks,actualRows,refsForSurface,p,oc,keep)}:{}),
        continuity: joint?p.continuity:'G0', boundary: checks.boundary, divisions: joint?checks.seams.map(seam=>({...seam,continuity:p.continuity})):checks.seams, freeEdges: checks.boundary.length,
        seamValidation: { joinedEdges: checks.seams.length, nonManifoldEdges: 0,
          maxBoundaryGapMm: Math.max(...checks.boundary.map(edge => edge.maxGapMm)),
          maxSeamGapMm: Math.max(...checks.seams.map(edge => edge.maxGapMm)), toleranceMm: GAP_LIMIT },
      };
      return output;
    });
  } catch (error) {
    dispose(output);
    if (error?.code) throw error;
    throw Object.assign(new Error('OpenCascade polygon patch construction or verification failed', { cause: error }), { code: 'E_FACE' });
  }
}
