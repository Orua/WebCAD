const LINEAR_TOL = 1e-5;
const NORMAL_TOL_DEG = 0.1;
const STATIONS = [0.025, 0.15, 0.35, 0.5, 0.65, 0.85, 0.975];
const dot = (a, b) => a.reduce((sum, n, i) => sum + n * b[i], 0);
const xyz = v => [v.X(), v.Y(), v.Z()];
const distance = (a, b) => Math.hypot(...a.map((n, i) => n - b[i]));
const dispose = object => object?.delete();

function need(test, code, message, details = {}) {
  if (!test) throw Object.assign(new Error(message), { code, details });
}

function using(fn) {
  const objects = [];
  try {
    return fn(object => { objects.push(object); return object; });
  } finally {
    objects.reverse().forEach(dispose);
  }
}

function history(list, oc, keep) {
  const copy = keep(new oc.NCollection_List_TopoDS_Shape(keep(list)));
  const items = [];
  while (copy.Size()) {
    items.push(keep(copy.First()));
    copy.RemoveFirst();
  }
  return items;
}

function faceBoundaries(faces, keep) {
  return faces.map(face => face.edges.map(keep));
}

function incident(edge, boundaries) {
  return boundaries.flatMap((list, id) => list.some(e => e.isSame(edge)) ? [id] : []);
}

function tryId(raw, shapes) {
  return shapes.findIndex(shape => raw.IsSame(shape.wrapped));
}

function surfaceStation(edge, face, t, oc) {
  return using(keep => {
    const uvCurve = keep(new oc.BRepAdaptor_Curve2d(edge.wrapped, face.wrapped));
    const parameter = uvCurve.FirstParameter() + t * (uvCurve.LastParameter() - uvCurve.FirstParameter());
    const uv = keep(uvCurve.Value(parameter));
    const props = keep(new oc.BRepGProp_Face(face.wrapped, false));
    const point = keep(new oc.gp_Pnt());
    const normal = keep(new oc.gp_Vec());
    props.Normal(uv.X(), uv.Y(), point, normal);
    const vector = xyz(normal), length = Math.hypot(...vector);
    need(length > 0 && Number.isFinite(length), 'GEOMETRY_INVALID', 'Undefined normal on the actual seam p-curve');
    return { point: xyz(point), normal: vector.map(n => n / length) };
  });
}

function seamAt(edge, a, b, t, oc, context = {}) {
  const first = surfaceStation(edge, a, t, oc);
  const second = surfaceStation(edge, b, t, oc);
  const edgePoint = using(keep => xyz(curvePoint(edge, t, oc, keep)));
  const sideGapsMm = [distance(first.point, edgePoint), distance(second.point, edgePoint)];
  const gapMm = Math.max(distance(first.point, second.point), ...sideGapsMm);
  const normalAngleDeg = Math.acos(Math.max(-1, Math.min(1, dot(first.normal, second.normal)))) * 180 / Math.PI;
  need(Number.isFinite(gapMm) && gapMm <= LINEAR_TOL && Number.isFinite(normalAngleDeg),
    'GEOMETRY_INVALID', 'The BRep seam exceeds the measured gap tolerance', { ...context, t, gapMm, sideGapsMm, nativeToleranceMm: oc.BRep_Tool.Tolerance(edge.wrapped), sameParameter: oc.BRep_Tool.SameParameter(edge.wrapped) });
  return { gapMm, normalAngleDeg };
}

function singleSolid(shape, cad, oc, keep) {
  if (shape instanceof cad.Solid) return shape;
  need(shape instanceof cad.Compound && shape.wrapped.NbChildren() === 1, 'SOLID_REQUIRED',
    'Expected one Solid or a Compound with one direct Solid child');
  const types = oc.TopAbs_ShapeEnum;
  const explorer = keep(new oc.TopExp_Explorer(shape.wrapped, types.TopAbs_SOLID, types.TopAbs_SHAPE));
  need(explorer.More() && explorer.Depth() === 1, 'SOLID_REQUIRED', 'Expected a direct Solid child');
  return keep(cad.cast(keep(explorer.Current())));
}

function solidVolume(solid, cad, oc) {
  need(solid instanceof cad.Solid, 'SOLID_REQUIRED', 'A single Solid is required');
  return using(keep => {
    const shells = [...cad.iterTopo(solid.wrapped, 'shell')].map(keep);
    need(shells.length > 0 && shells.every(shell => oc.BRep_Tool.IsClosed(shell)),
      'OPEN_SHELL', 'Every solid shell must be closed');
    const analyzer = keep(new oc.BRepCheck_Analyzer(solid.wrapped, true, false, true));
    need(analyzer.IsValid(), 'INVALID_SOLID', 'OpenCascade rejected the solid');
    const volume = volumeOf(solid.wrapped, oc);
    need(volume > 0, 'INVALID_SOLID', 'Expected a positive oriented solid volume');
    return volume;
  });
}

function volumeOf(raw, oc) {
  return using(keep => {
    const properties = keep(new oc.GProp_GProps());
    const error = oc.BRepGProp.VolumePropertiesGK(raw, properties, 1e-9, true, true, false, false, false);
    const volume = properties.Mass();
    need(Number.isFinite(error) && error >= 0 && Number.isFinite(volume),
      'VOLUME_NOT_VERIFIED', 'Adaptive volume integration failed');
    return volume;
  });
}

const minus = (a, b) => a.map((n, i) => n - b[i]);
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const normalized = a => a.map(n => n / Math.hypot(...a));

function booleanOperation(Type, from, to, oc, keep) {
  const operation = keep(new Type());
  const args = keep(new oc.NCollection_List_TopoDS_Shape());
  const tools = keep(new oc.NCollection_List_TopoDS_Shape());
  keep(args.Append(from.wrapped));
  keep(tools.Append(to.wrapped));
  operation.SetArguments(args);
  operation.SetTools(tools);
  operation.SetNonDestructive(true);
  operation.Build();
  need(operation.IsDone() && !operation.HasErrors(), 'BOOLEAN_FAILED', 'Local junction Boolean failed');
  return operation;
}

function nativeConstruction(copy, edges, ids, radius, oc, keep) {
  const history = keep(new oc.BRepFilletAPI_MakeFillet(copy.wrapped, oc.ChFi3d_FilletShape.ChFi3d_Rational));
  history.SetParams(1e-6, 1e-6, 1e-6, 1e-7, 1e-7, 1e-5);
  for (const id of ids) if (!history.Contour(edges[id].wrapped)) history.Add(radius, edges[id].wrapped);
  const actual = new Set();
  for (let c = 1; c <= history.NbContours(); c++) {
    for (let e = 1; e <= history.NbEdges(c); e++) actual.add(tryId(keep(history.Edge(c, e)), edges));
  }
  const expandedEdgeIds = [...actual].filter(id => !ids.includes(id));
  need(!expandedEdgeIds.length, 'CHAIN_EXPANSION', 'The native fillet propagated outside the selection', { expandedEdgeIds });
  need(ids.every(id => actual.has(id)), 'NATIVE_FILLET_FAILED', 'Not all selected edges entered the native contours');
  history.Build(keep(new oc.Message_ProgressRange()));
  need(history.IsDone(), 'NATIVE_FILLET_FAILED', 'Native equal-radius junction construction failed',
    { faultyContours: history.NbFaultyContours() });
  return { history, method: 'native equal-radius fillet', expandedEdgeIds };
}

function halfSpace(at, normal, shift, cad, oc, keep) {
  const origin = at.map((n, i) => n - shift * normal[i]);
  const point = keep(new oc.gp_Pnt(...origin));
  const direction = keep(new oc.gp_Dir(...normal));
  const plane = keep(new oc.gp_Pln(point, direction));
  const face = keep(new oc.BRepBuilderAPI_MakeFace(plane));
  const inside = keep(new oc.gp_Pnt(...minus(origin, normal)));
  const maker = keep(new oc.BRepPrimAPI_MakeHalfSpace(keep(face.Face()), inside));
  return keep(new cad.Solid(maker.Solid()));
}

function convexOffsetConstruction(copy, normals, junctionMm, radius, before, cad, oc, keep) {
  const [min, max] = keep(copy.boundingBox).bounds;
  const margin = Math.max(4 * radius, 2 * distance(min, max));
  let core = keep(cad.makeBox(min.map(n => n - margin), max.map(n => n + margin)));
  for (const [faceId, normal] of normals) {
    const half = halfSpace(junctionMm, normal, 0, cad, oc, keep);
    const outside = differenceVolume(copy, half, oc);
    need(Math.abs(outside) <= Math.max(1e-8, before * 1e-9), 'UNSUPPORTED_SUPPORTS',
      'The multi-valence planar supports must bound a convex corner', { faceId, outsideVolumeMm3: outside });
    const inward = halfSpace(junctionMm, normal, radius, cad, oc, keep);
    const intersect = booleanOperation(oc.BRepAlgoAPI_Common, core, inward, oc, keep);
    core = singleSolid(keep(cad.cast(keep(intersect.Shape()))), cad, oc, keep);
  }
  // Expanding the clipped inner core with an arc join constructs a
  // rolling-ball envelope. The artificial cap lies beyond every source face.
  const offset = keep(new oc.BRepOffsetAPI_MakeOffsetShape());
  offset.PerformByJoin(core.wrapped, radius, 1e-7, oc.BRepOffset_Mode.BRepOffset_Skin,
    false, false, oc.GeomAbs_JoinType.GeomAbs_Arc, false, keep(new oc.Message_ProgressRange()));
  need(offset.IsDone(), 'NATIVE_FILLET_FAILED', 'Could not construct the rolling-ball envelope');
  const expanded = singleSolid(keep(cad.cast(keep(offset.Shape()))), cad, oc, keep);
  solidVolume(expanded, cad, oc);
  const history = booleanOperation(oc.BRepAlgoAPI_Common, copy, expanded, oc, keep);
  return { history, method: 'convex planar rolling-ball envelope', expandedEdgeIds: [] };
}

function offsetBlendFace(spec, resultFaces, normals, junctionMm, end, radius, oc, keep) {
  const [a, b] = spec.supportFaceIds.map(id => normals.get(id));
  const denominator = 1 + dot(a, b);
  need(denominator > 1e-8, 'UNSUPPORTED_SUPPORTS', 'The selected supports do not define a stable offset edge');
  const axis = normalized(minus(end, junctionMm));
  const anchor = junctionMm.map((n, i) => n - radius * (a[i] + b[i]) / denominator);
  const matches = resultFaces.flatMap((face, id) => {
    if (face.geomType !== 'CYLINDRE') return [];
    const cylinder = keep(keep(new oc.BRepAdaptor_Surface(face.wrapped, true)).Cylinder());
    const cylinderAxis = keep(cylinder.Axis());
    const direction = xyz(keep(cylinderAxis.Direction())), location = xyz(keep(cylinderAxis.Location()));
    const directionError = Math.hypot(...cross(axis, direction));
    const axisOffset = Math.hypot(...cross(axis, minus(location, anchor)));
    if (directionError > 1e-7 || axisOffset > LINEAR_TOL || Math.abs(cylinder.Radius() - radius) > LINEAR_TOL) return [];
    const length = distance(end, junctionMm);
    const stations = [...face.edges].map(keep).flatMap(edge =>
      [keep(edge.startPoint).toTuple(), keep(edge.endPoint).toTuple()].map(p => dot(minus(p, junctionMm), axis)));
    return stations.length && Math.min(...stations) >= -LINEAR_TOL &&
      Math.max(...stations) <= length + 2 * radius + LINEAR_TOL ? [id] : [];
  });
  need(matches.length === 1, 'RADIUS_NOT_VERIFIED', 'Could not map the rolling-ball cylinder to exactly one selected edge',
    { edgeId: spec.edgeId, matches });
  return matches;
}

function differenceVolume(from, to, oc) {
  return using(keep => {
    const operation = booleanOperation(oc.BRepAlgoAPI_Cut, from, to, oc, keep);
    const shape = keep(operation.Shape());
    need(!shape.IsNull(), 'BOOLEAN_FAILED', 'Material difference returned no BRep');
    return shape.NbChildren() ? volumeOf(shape, oc) : 0;
  });
}

function faceArea(face, oc) {
  return using(keep => {
    const props = keep(new oc.GProp_GProps());
    oc.BRepGProp.SurfaceProperties(face.wrapped, props, 1e-9, false);
    return props.Mass();
  });
}

function curvePoint(edge, t, oc, keep) {
  const curve = keep(new oc.BRepAdaptor_Curve(edge.wrapped));
  return keep(curve.Value(curve.FirstParameter() + t * (curve.LastParameter() - curve.FirstParameter())));
}

function pointEdgeGap(point, edge, oc, keep) {
  const vertex = keep(new oc.BRepBuilderAPI_MakeVertex(point));
  const check = keep(new oc.BRepExtrema_DistShapeShape(keep(vertex.Vertex()), edge.wrapped,
    oc.Extrema_ExtFlag.Extrema_ExtFlag_MIN, oc.Extrema_ExtAlgo.Extrema_ExtAlgo_Grad));
  need(check.IsDone(), 'GEOMETRY_INVALID', 'Could not measure the retained sharp-edge locus');
  return check.Value();
}

function verifyEdges(builder, edges, vertices, resultEdges, selected, touchedVertices, oc, keep) {
  const preserved = [];
  const touches = vertex => touchedVertices.some(end => end.IsSame(vertex));
  edges.forEach((edge, edgeId) => {
    const unchangedId = tryId(edge.wrapped, resultEdges);
    const changed = history(builder.Modified(edge.wrapped), oc, keep);
    if (selected.has(edgeId)) {
      need(unchangedId < 0 && changed.length === 0, 'GEOMETRY_INVALID',
        'Selected sharp edge remains in the result', { edgeId });
      return;
    }
    if (unchangedId >= 0) {
      preserved.push({ edgeId, resultEdgeId: unchangedId, lineage: 'unchanged', maxDriftMm: 0 });
      return;
    }
    const id = changed.length === 1 ? tryId(changed[0], resultEdges) : -1;
    need(id >= 0 && vertices[edgeId].some(touches) && edge.geomType === resultEdges[id].geomType,
      'CHAIN_EXPANSION', 'An unselected edge has no intact or locally trimmed descendant', { edgeId });
    const descendant = resultEdges[id];
    const samples = [0, ...STATIONS, 1].map(t => pointEdgeGap(curvePoint(descendant, t, oc, keep), edge, oc, keep));
    for (const vertex of vertices[edgeId].filter(v => !touches(v))) {
      samples.push(pointEdgeGap(keep(oc.BRep_Tool.Pnt(vertex)), descendant, oc, keep));
    }
    const maxDriftMm = Math.max(...samples);
    need(maxDriftMm <= LINEAR_TOL && descendant.length <= edge.length + LINEAR_TOL,
      'CHAIN_EXPANSION', 'Unselected edge moved away from its original sharp locus', { edgeId, maxDriftMm });
    preserved.push({ edgeId, resultEdgeId: id, lineage: 'locally trimmed', maxDriftMm });
  });
  return preserved;
}

function splineRadius(surface, requested, oc) {
  const starts = [surface.FirstUParameter(), surface.FirstVParameter()];
  const spans = [surface.LastUParameter() - starts[0], surface.LastVParameter() - starts[1]];
  const subtract = (a, b) => a.map((n, i) => n - b[i]);
  const cross = (a, b) => [
    a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0],
  ];
  const stations = [0.125, 0.3, 0.5, 0.7, 0.875];
  for (const axis of [0, 1]) {
    const sections = stations.map(s => using(keep => {
      const points = Array.from({ length: 17 }, (_, i) => {
        const t = (i + 0.5) / 17;
        const uv = axis === 0 ? [s, t] : [t, s];
        return xyz(keep(surface.Value(...uv.map((n, j) => starts[j] + n * spans[j]))));
      });
      const a = points[0], u = subtract(points[8], a), v = subtract(points[16], a);
      const normal = cross(u, v);
      const ds = 2 * dot(normal, normal);
      if (!(ds > 1e-24)) return null;
      const first = cross(v, normal), second = cross(normal, u);
      const center = a.map((n, i) => n + (dot(u, u) * first[i] + dot(v, v) * second[i]) / ds);
      const radius = distance(a, center);
      return {
        radius,
        radialError: Math.max(...points.map(point => Math.abs(distance(point, center) - radius))),
        planarError: Math.max(...points.map(point => Math.abs(dot(subtract(point, a), normal)) / Math.hypot(...normal))),
      };
    }));
    if (sections.some(section => !section)) continue;
    const radiusErrorMm = Math.max(...sections.map(s => Math.abs(s.radius - requested)));
    const maxRadialResidualMm = Math.max(...sections.map(s => s.radialError));
    const maxPlaneResidualMm = Math.max(...sections.map(s => s.planarError));
    if (Math.max(radiusErrorMm, maxRadialResidualMm, maxPlaneResidualMm) <= LINEAR_TOL) {
      return { measuredRadiusMm: sections.reduce((sum, s) => sum + s.radius, 0) / sections.length,
        radiusErrorMm, maxRadialResidualMm, maxPlaneResidualMm,
        radiusMethod: 'sampled BRep isocurve sections', sectionCount: sections.length };
    }
  }
  return null;
}
function measuredRadius(face, requested, oc, keep) {
  const adaptor = keep(new oc.BRepAdaptor_Surface(face.wrapped, true));
  const surfaceType = face.geomType;
  let measuredRadiusMm, centerMm;
  if (surfaceType === 'CYLINDRE') measuredRadiusMm = keep(adaptor.Cylinder()).Radius();
  if (surfaceType === 'TORUS') measuredRadiusMm = keep(adaptor.Torus()).MinorRadius();
  if (surfaceType === 'SPHERE') {
    const sphere = keep(adaptor.Sphere());
    measuredRadiusMm = sphere.Radius();
    centerMm = xyz(keep(sphere.Location()));
  }
  if (surfaceType === 'BSPLINE_SURFACE' || surfaceType === 'BEZIER_SURFACE') {
    const metrics = splineRadius(adaptor, requested, oc);
    if (metrics) return { surfaceType, ...metrics };
  }
  const radiusErrorMm = Math.abs(measuredRadiusMm - requested);
  need(radiusErrorMm <= LINEAR_TOL, 'RADIUS_NOT_VERIFIED', 'No matching analytic section radius on the generated face',
    { surfaceType, measuredRadiusMm, requestedRadiusMm: requested });
  return { surfaceType, measuredRadiusMm, radiusErrorMm, ...(centerMm && { centerMm }) };
}

function verifyJoins(resultEdges, resultFaces, boundaries, sourceFaceIds, blends, centers, terminals, radius, oc, keep) {
  const blendById = new Map(blends.map(face => [face.faceId, face]));
  const centerIds = new Set(centers.map(face => face.faceId));
  const centerLinks = new Set();
  const seams = [];
  resultEdges.forEach((edge, edgeId) => {
    const ids = incident(edge, boundaries);
    if (!ids.some(id => blendById.has(id) || centerIds.has(id))) return;
    if (oc.BRep_Tool.Degenerated(edge.wrapped)) {
      seams.push({ edgeId, adjacentFaceIds: ids, type: 'degenerate boundary' });
      return;
    }
    if (ids.length === 1 && oc.BRep_Tool.IsClosed(edge.wrapped, resultFaces[ids[0]].wrapped)) {
      seams.push({ edgeId, adjacentFaceIds: ids, type: 'periodic seam' });
      return;
    }
    need(ids.length === 2, 'OPEN_SHELL', 'A generated face has a free or nonmanifold edge', { edgeId, ids });
    const context = { edgeId, faceIds: ids, types: ids.map(id => resultFaces[id].geomType) };
    const samples = STATIONS.map(t => seamAt(edge, resultFaces[ids[0]], resultFaces[ids[1]], t, oc, context));
    const maxGapMm = Math.max(...samples.map(s => s.gapMm));
    const maxNormalAngleDeg = Math.max(...samples.map(s => s.normalAngleDeg));
    const central = ids.some(id => centerIds.has(id));
    const blend = ids.map(id => blendById.get(id)).find(Boolean);
    const original = ids.find(id => sourceFaceIds.has(id));
    const at = blend && terminals.get(original)?.get(blend.sourceEdgeId);
    const endTrim = !central && at && maxNormalAngleDeg > NORMAL_TOL_DEG &&
      STATIONS.every(t => distance(xyz(curvePoint(edge, t, oc, keep)), at) <= radius * 2 + LINEAR_TOL);
    need(endTrim || maxNormalAngleDeg <= NORMAL_TOL_DEG, 'GEOMETRY_INVALID',
      'The transition is not tangent at an interior seam', { edgeId, ids, maxNormalAngleDeg });
    if (central && blend) centerLinks.add(blend.sourceEdgeId);
    seams.push({ edgeId, adjacentFaceIds: ids, type: endTrim ? 'end trim' : central ? 'center join' : 'blend join',
      continuity: endTrim ? 'G0' : 'G1 sampled', maxGapMm, maxNormalAngleDeg, samples: samples.length });
  });
  const sides = new Map();
  for (const seam of seams.filter(seam => seam.type === 'blend join')) {
    const blend = seam.adjacentFaceIds.map(id => blendById.get(id)).find(Boolean);
    const original = seam.adjacentFaceIds.find(id => sourceFaceIds.has(id));
    if (!blend || original === undefined) continue;
    if (!sides.has(blend.sourceEdgeId)) sides.set(blend.sourceEdgeId, new Set());
    sides.get(blend.sourceEdgeId).add(sourceFaceIds.get(original));
  }
  need(blends.every(face => centerLinks.has(face.sourceEdgeId) &&
    face.supportFaceIds.every(id => sides.get(face.sourceEdgeId)?.has(id))), 'GEOMETRY_INVALID',
  'A source edge lacks a verified link from both support faces through its blend to the center');
  const central = seams.filter(seam => seam.type === 'center join');
  const joined = new Set([centers[0].faceId]);
  for (const id of joined) for (const seam of central) {
    if (seam.adjacentFaceIds.includes(id)) {
      seam.adjacentFaceIds.filter(faceId => centerIds.has(faceId)).forEach(faceId => joined.add(faceId));
    }
  }
  need(joined.size === centers.length, 'GEOMETRY_INVALID', 'Center transition faces do not form one connected group');
  return { seams, maxGapMm: Math.max(...seams.map(seam => seam.maxGapMm ?? 0)),
    maxTangentAngleDeg: Math.max(...seams.filter(seam => seam.continuity === 'G1 sampled').map(seam => seam.maxNormalAngleDeg)),
    positionToleranceMm: LINEAR_TOL, tangentAngleToleranceDeg: NORMAL_TOL_DEG,
    centerSeamEdgeIds: central.map(seam => seam.edgeId) };
}

export function junctionFillet(source, p, cad, oc) {
  let output;
  try {
    return using(keep => {
      const ids = p?.edgeIds;
      const protect = p?.protectedFaceIds === undefined ? [] : p.protectedFaceIds;
      const radius = p?.radius;
      need(p?.junction === true && !Object.hasOwn(p, 'segments') && Number.isFinite(radius) && radius >= 0.01 && radius <= 100
        && Array.isArray(ids) && ids.length >= 3 && new Set(ids).size === ids.length && Array.isArray(protect)
        && new Set(protect).size === protect.length, 'PARAM_SCHEMA_INVALID', 'Expected explicit junction, unique edge IDs and a radius from 0.01 to 100 mm');
      const solid = singleSolid(source, cad, oc, keep);
      const before = solidVolume(solid, cad, oc);
      const copier = keep(new oc.BRepBuilderAPI_Transform(solid.wrapped, keep(new oc.gp_Trsf()), true, false));
      const originalEdges = solid.edges.map(keep), originalFaces = solid.faces.map(keep);
      const exists = (id, shapes) => Number.isInteger(id) && id >= 0 && id < shapes.length;
      need(ids.every(id => exists(id, originalEdges)) && protect.every(id => exists(id, originalFaces)),
        'PARAM_SCHEMA_INVALID', 'A selected edge or protected face ID is out of bounds');
      const copy = keep(cad.cast(keep(copier.Shape())));
      const edges = originalEdges.map(edge => keep(cad.cast(keep(copier.ModifiedShape(edge.wrapped)))));
      const faces = originalFaces.map(face => keep(cad.cast(keep(copier.ModifiedShape(face.wrapped)))));
      const boundaries = faceBoundaries(faces, keep);
      const vertices = edges.map(edge => [...cad.iterTopo(edge.wrapped, 'vertex')].map(keep));
      const selected = new Set(ids);
      const candidates = vertices[ids[0]].filter(v => ids.every(id => vertices[id].some(end => end.IsSame(v))));
      need(candidates.length === 1 && ids.every(id => vertices[id].length === 2),
        'UNSUPPORTED_EDGE', 'Selected sharp edges must share exactly one BRep vertex');
      const vertex = candidates[0];
      const junctionMm = xyz(keep(oc.BRep_Tool.Pnt(vertex)));
      const specs = ids.map(edgeId => {
        const edge = edges[edgeId];
        const supportFaceIds = incident(edge, boundaries);
        need(!oc.BRep_Tool.Degenerated(edge.wrapped) && supportFaceIds.length === 2,
          'UNSUPPORTED_SUPPORTS', 'Each selected edge requires two manifold support faces', { edgeId, supportFaceIds });
        const [a, b] = supportFaceIds.map(id => faces[id]);
        const sourceSharpnessDeg = STATIONS.map(t => seamAt(edge, a, b, t, oc).normalAngleDeg);
        need(Math.min(...sourceSharpnessDeg) > 1, 'UNSUPPORTED_EDGE', 'Each selected edge must be sharp', { edgeId });
        need(supportFaceIds.every(id => !protect.includes(id)), 'PROTECTED_SUPPORT', 'A selected edge touches a protected support', { edgeId });
        return { edgeId, supportFaceIds, minSourceSharpnessDeg: Math.min(...sourceSharpnessDeg),
          end: vertices[edgeId].find(v => !v.IsSame(vertex)) };
      });
      // The solver may trim an original face only where it meets selected edge geometry.
      const touchedVertices = [vertex, ...specs.map(spec => spec.end)];
      const faceVertices = faces.map(face => [...cad.iterTopo(face.wrapped, 'vertex')].map(keep));
      const touches = (faceId, at) => faceVertices[faceId].some(v => at.IsSame(v));
      const touchedFaces = new Set(faces.flatMap((_, id) => touchedVertices.some(v => touches(id, v)) ? [id] : []));
      const supportIds = [...new Set(specs.flatMap(spec => spec.supportFaceIds))];
      const useOffset = ids.length > 3 && ids.every(id => edges[id].geomType === 'LINE')
        && supportIds.every(id => faces[id].geomType === 'PLANE')
        && faces.every((_, id) => !touches(id, vertex) || supportIds.includes(id))
        && vertices.every((ends, id) => selected.has(id) || !ends.some(end => vertex.IsSame(end)));
      const normals = new Map(useOffset ? supportIds.map(id => {
        const spec = specs.find(item => item.supportFaceIds.includes(id));
        return [id, surfaceStation(edges[spec.edgeId], faces[id], 0.5, oc).normal];
      }) : []);
      const { history: builder, method, expandedEdgeIds } = useOffset ?
        convexOffsetConstruction(copy, normals, junctionMm, radius, before, cad, oc, keep) :
        nativeConstruction(copy, edges, ids, radius, oc, keep);
      output = singleSolid(keep(cad.cast(keep(builder.Shape()))), cad, oc, keep).clone();
      const after = solidVolume(output, cad, oc);
      const resultFaces = output.faces.map(keep), resultEdges = output.edges.map(keep);
      const resultBoundaries = faceBoundaries(resultFaces, keep);
      const originals = new Map(), affectedFaces = [], protectedFaces = [], terminals = new Map();

      faces.forEach((face, faceId) => {
        const sameId = tryId(face.wrapped, resultFaces);
        const changed = history(builder.Modified(face.wrapped), oc, keep);
        const resultFaceId = sameId >= 0 ? sameId : changed.length === 1 ? tryId(changed[0], resultFaces) : -1;
        const protectedFace = protect.includes(faceId) || !touchedFaces.has(faceId);
        need(!protectedFace || sameId >= 0, 'PROTECTED_FACE_CHANGED', 'A protected face or its boundary changed', { faceId });
        need(resultFaceId >= 0 && !originals.has(resultFaceId) && resultFaces[resultFaceId].geomType === face.geomType,
          'GEOMETRY_INVALID', 'An original support face has no unique same-type descendant', { faceId });
        originals.set(resultFaceId, faceId);
        if (protectedFace) protectedFaces.push({ faceId, resultFaceId, boundaryErrorMm: 0, explicit: protect.includes(faceId) });
        if (sameId < 0) {
          const beforeAreaMm2 = faceArea(face, oc), afterAreaMm2 = faceArea(resultFaces[resultFaceId], oc);
          need(afterAreaMm2 > 0 && afterAreaMm2 <= beforeAreaMm2 + LINEAR_TOL,
            'GEOMETRY_INVALID', 'A trimmed face did not preserve its material-side support', { faceId, beforeAreaMm2, afterAreaMm2 });
          affectedFaces.push({ faceId, resultFaceId, beforeAreaMm2, afterAreaMm2 });
        }
        terminals.set(resultFaceId, new Map(specs.filter(spec => touches(faceId, spec.end)
          && !spec.supportFaceIds.includes(faceId)).map(spec => [spec.edgeId, xyz(keep(oc.BRep_Tool.Pnt(spec.end)))])));
      });
      const retainedUnselectedEdges =
        verifyEdges(builder, edges, vertices, resultEdges, selected, touchedVertices, oc, keep);
      const blends = specs.flatMap(spec => {
        const { edgeId, supportFaceIds, minSourceSharpnessDeg } = spec;
        const faceIds = useOffset ?
          offsetBlendFace(spec, resultFaces, normals, junctionMm, xyz(keep(oc.BRep_Tool.Pnt(spec.end))), radius, oc, keep) :
          history(builder.Generated(edges[edgeId].wrapped), oc, keep).map(raw => tryId(raw, resultFaces));
        need(faceIds.length > 0, 'RADIUS_NOT_VERIFIED', 'No generated face mapped to the selected edge', { edgeId });
        return faceIds.map(faceId => {
          need(faceId >= 0 && !originals.has(faceId), 'GEOMETRY_INVALID', 'Generated blend missing from result', { edgeId });
          return { sourceEdgeId: edgeId, faceId, supportFaceIds, minSourceSharpnessDeg,
            ...measuredRadius(resultFaces[faceId], radius, oc, keep) };
        });
      });
      const generatedIds = new Set(blends.map(face => face.faceId));
      need(generatedIds.size === blends.length, 'GEOMETRY_INVALID', 'Generated blend faces have ambiguous source edges');
      const centerIds = useOffset ?
        resultFaces.flatMap((_, id) => originals.has(id) || generatedIds.has(id) ? [] : [id]) :
        history(builder.Generated(vertex), oc, keep).map(raw => tryId(raw, resultFaces));
      const centers = centerIds.map(faceId => {
        need(faceId >= 0 && !originals.has(faceId) && !generatedIds.has(faceId), 'GEOMETRY_INVALID',
          'Center transition is absent or overlaps the blend history');
        const face = resultFaces[faceId];
        return { faceId, areaMm2: faceArea(face, oc), surfaceType: face.geomType,
          ...(useOffset || face.geomType === 'SPHERE' ? measuredRadius(face, radius, oc, keep) : {}) };
      });
      const accounted = new Set([...originals.keys(), ...generatedIds, ...centers.map(face => face.faceId)]);
      need(centers.length > 0 && centers.every(face => face.areaMm2 > 0) && accounted.size === resultFaces.length,
        'GEOMETRY_INVALID', 'Result contains missing or unassigned center transition faces');
      const seamValidation = verifyJoins(resultEdges, resultFaces, resultBoundaries, originals, blends, centers, terminals, radius, oc, keep);
      const addedVolumeMm3 = differenceVolume(output, solid, oc);
      const removedVolumeMm3 = differenceVolume(solid, output, oc);
      const volumeTolerance = Math.max(1e-8, before * 1e-9);
      need(removedVolumeMm3 > 1e-9 && Math.abs(addedVolumeMm3) <= volumeTolerance
        && Math.abs(before - after - removedVolumeMm3 + addedVolumeMm3) <= volumeTolerance,
        'VOLUME_NOT_VERIFIED', 'Junction must remove material without added volume',
        { before, after, removedVolumeMm3, addedVolumeMm3 });
      output.detailReport = { sourceEdgeIds: [...ids], expandedEdgeIds, radiusMm: radius,
        method, affectedFaces, protectedFaces, blendFaces: blends, retainedUnselectedEdges,
        centerTransition: { sourceVertexMm: junctionMm, faces: centers, seamEdgeIds: seamValidation.centerSeamEdgeIds },
        seamValidation, closed: true, solidCount: 1, beforeVolumeMm3: before, resultVolumeMm3: after,
        removedVolumeMm3, addedVolumeMm3 };
      return output;
    });
  } catch (error) {
    dispose(output);
    if (error?.code) throw error;
    throw Object.assign(new Error('OpenCascade junction construction or verification failed', { cause: error }),
      { code: 'NATIVE_FILLET_FAILED' });
  }
}
