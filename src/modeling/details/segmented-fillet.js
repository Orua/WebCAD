export {
  withObjects, wrap, station, bounds, cutterPlane, runBoolean, shapeList,
  descendants, solidParts, oneSolid, validateSolid, onFace, cutBlock,
  verifyFaces, outputFaceIds, seamError, outsideSegment, fitCircle, pcurveUV, xyz, lerp,
};

const LINEAR_TOLERANCE = 2e-5;
const SEAM_LIMIT_DEG = 0.1;
const SEAM_SAMPLES = [0.025, 0.1, 0.25, 0.5, 0.75, 0.9, 0.975];

const xyz = p => [p.X(), p.Y(), p.Z()];
const subtract = (a, b) => a.map((x, i) => x - b[i]);
const dot = (a, b) => a.reduce((total, x, i) => total + x * b[i], 0);
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const length = a => Math.hypot(...a);
const lerp = (a, b, t) => a + (b - a) * t;

function fail(code, message, details = {}) {
  throw Object.assign(new Error(message), { code, details });
}

function unit(a) {
  const size = length(a);
  if (!Number.isFinite(size) || size <= 1e-14) fail('DEGENERATE_GEOMETRY', 'Undefined curve tangent or face normal');
  return a.map(x => x / size);
}

function withObjects(action) {
  const objects = [];
  const own = object => { objects.push(object); return object; };
  try {
    return action(own);
  } finally {
    for (const object of objects.reverse()) object.delete();
  }
}

function wrap(raw, cad, own) {
  try {
    if (raw.IsNull()) fail('EMPTY_SHAPE', 'OpenCascade returned an empty shape');
    return own(cad.cast(raw));
  } finally {
    raw.delete();
  }
}

function station(curve, parameter, oc) {
  return withObjects(own => {
    const point = own(new oc.gp_Pnt());
    const tangent = own(new oc.gp_Vec());
    curve.D1(parameter, point, tangent);
    return { parameter, point: xyz(point), tangent: unit(xyz(tangent)) };
  });
}

function curveSamples(edge, fractions, oc) {
  return withObjects(own => {
    const curve = own(new oc.BRepAdaptor_Curve(edge.wrapped));
    return fractions.map(t => xyz(own(curve.Value(lerp(curve.FirstParameter(), curve.LastParameter(), t)))));
  });
}

function bounds(shape) {
  return withObjects(own => {
    const box = own(shape.boundingBox);
    const [min, max] = box.bounds;
    return { min, max, span: length(subtract(max, min)) };
  });
}

function cutterPlane(at, extent, oc, cad, own) {
  const point = own(new oc.gp_Pnt(...at.point));
  const normal = own(new oc.gp_Dir(...at.tangent));
  const plane = own(new oc.gp_Pln(point, normal));
  const builder = own(new oc.BRepBuilderAPI_MakeFace(plane, -extent, extent, -extent, extent));
  return wrap(builder.Face(), cad, own);
}

function runBoolean(Operator, shape, tools, oc, own, code) {
  const operation = own(new Operator());
  const argumentsList = own(new oc.NCollection_List_TopoDS_Shape());
  const toolsList = own(new oc.NCollection_List_TopoDS_Shape());
  own(argumentsList.Append(shape.wrapped));
  for (const tool of tools) own(toolsList.Append(tool.wrapped));
  operation.SetArguments(argumentsList);
  operation.SetTools(toolsList);
  operation.SetToFillHistory(true);
  operation.SetNonDestructive(true);
  operation.Build();
  if (!operation.IsDone() || operation.HasErrors()) fail(code, 'OpenCascade could not complete the Boolean operation');
  return operation;
}

function shapeList(list, cad, own) {
  const out = [];
  // Snapshot a history list without mutating the operator's list.
  try {
    const copy = new list.constructor(list);
    try {
      while (copy.Size()) {
        out.push(wrap(copy.First(), cad, own));
        copy.RemoveFirst();
      }
    } finally {
      copy.delete();
    }
  } finally {
    list.delete();
  }
  return out;
}

function descendants(op, shape, cad, own) {
  const modified = shapeList(op.Modified(shape.wrapped), cad, own);
  if (modified.length) return modified;
  return op.IsDeleted(shape.wrapped) ? [] : [shape];
}

function solidParts(shape, cad, oc, own) {
  if (shape instanceof cad.Solid) return [shape];
  if (!(shape instanceof cad.Compound)) return [];
  const types = oc.TopAbs_ShapeEnum;
  const explorer = own(new oc.TopExp_Explorer(shape.wrapped, types.TopAbs_SOLID, types.TopAbs_SHAPE));
  const solids = [];
  while (explorer.More()) {
    if (explorer.Depth() !== 1) return [];
    solids.push(wrap(explorer.Current(), cad, own));
    explorer.Next();
  }
  return solids.length === shape.wrapped.NbChildren() ? solids : [];
}

function oneSolid(shape, cad, oc, own, code) {
  const solids = solidParts(shape, cad, oc, own);
  if (solids.length !== 1) fail(code, 'Expected one solid and no other shape components', { solidCount: solids.length });
  return solids[0];
}

function mass(shape, oc) {
  return withObjects(own => {
    const properties = own(new oc.GProp_GProps());
    const error = oc.BRepGProp.VolumePropertiesGK(shape.wrapped, properties, 1e-10, true, true, false, false, false);
    const mm3 = properties.Mass();
    if (!Number.isFinite(error) || error < 0 || !Number.isFinite(mm3) || mm3 <= 0) {
      fail('VOLUME_NOT_VERIFIED', 'Adaptive BREP volume integration failed', { mm3, error });
    }
    return mm3;
  });
}

function validateSolid(shape, cad, oc, code) {
  return withObjects(own => {
    const checker = own(new oc.BRepCheck_Analyzer(shape.wrapped, true, false, false));
    let count = 0;
    for (const shell of cad.iterTopo(shape.wrapped, 'shell')) {
      own(shell);
      count++;
      if (!oc.BRep_Tool.IsClosed(shell)) fail(code, 'Solid contains an open shell');
    }
    if (!count || !checker.IsValid()) fail(code, 'Solid failed the OpenCascade BREP validity check');
    return mass(shape, oc);
  });
}

function area(face, oc) {
  return withObjects(own => {
    const properties = own(new oc.GProp_GProps());
    oc.BRepGProp.SurfaceProperties(face.wrapped, properties, 1e-9, false);
    return properties.Mass();
  });
}

function agreesOnSegment(edge, start, end, middle, oc) {
  if (oc.BRep_Tool.Degenerated(edge.wrapped)) return false;
  const [a, m, b] = curveSamples(edge, [0, 0.5, 1], oc);
  const near = (p, q) => length(subtract(p, q)) <= LINEAR_TOLERANCE;
  return near(m, middle) && ((near(a, start) && near(b, end)) || (near(b, start) && near(a, end)));
}

function onFace(face, edge) {
  return withObjects(own => face.edges.map(own).some(item => item.isSame(edge)));
}

function cutBlock(splitter, edge, pieces, start, end, middle, cad, oc, own) {
  const edgePieces = descendants(splitter, edge, cad, own);
  const matches = [];
  for (const piece of pieces) {
    const edges = piece.edges.map(own);
    for (const candidate of edges) {
      if (edgePieces.some(child => child.isSame(candidate)) &&
          agreesOnSegment(candidate, start.point, end.point, middle, oc)) {
        matches.push({ piece, edge: candidate });
      }
    }
  }
  if (matches.length !== 1) {
    fail('SEGMENT_NOT_ISOLATED', 'Cut planes did not isolate one unambiguous descendant of the selected edge', { matches: matches.length });
  }
  return matches[0];
}

function filletBlock(block, radius, cad, oc, own) {
  const { piece, edge } = block;
  const fillet = own(new oc.BRepFilletAPI_MakeFillet(piece.wrapped, oc.ChFi3d_FilletShape.ChFi3d_Rational));
  // Refine native surface approximation without changing the requested radius.
  fillet.SetParams(1e-6, 1e-6, 1e-6, 1e-7, 1e-7, 1e-5);
  fillet.Add(radius, edge.wrapped);
  const contourCount = fillet.NbContours();
  const contourEdges = contourCount === 1 ? fillet.NbEdges(1) : 0;
  if (!contourCount) fail('NO_SHARP_CONTOUR', 'Native fillet found no sharp contour on the isolated segment');
  if (contourCount !== 1 || contourEdges !== 1 || !wrap(fillet.Edge(1, 1), cad, own).isSame(edge)) {
    fail('CHAIN_EXPANSION', 'Native fillet would propagate beyond the isolated segment', { contourCount, contourEdges });
  }
  fillet.Build();
  if (!fillet.IsDone()) {
    fail('NATIVE_FILLET_FAILED', 'Fixed-radius fillet failed on the isolated segment', { faultyContours: fillet.NbFaultyContours() });
  }
  const rounded = oneSolid(wrap(fillet.Shape(), cad, own), cad, oc, own, 'FILLET_NOT_SINGLE_SOLID');
  const generated = shapeList(fillet.Generated(edge.wrapped), cad, own);
  // Analytic cylinders and tori need no approximated surface. Use the actual
  // generated face and its final trimmed geometry as the authority.
  if (generated.length !== 1 || !(generated[0] instanceof cad.Face)) {
    fail('BLEND_FACE_NOT_ISOLATED', 'Expected exactly one face generated by the selected segment', { generatedCount: generated.length });
  }
  const blockFaces = block.piece.faces.map(own);
  const mapFace = original => {
    if (!blockFaces.some(face => face.isSame(original))) return [original];
    return descendants(fillet, original, cad, own);
  };
  return { rounded, generated: generated[0], mapFace };
}

function fitCircle(points) {
  const origin = points[0];
  const u = unit(subtract(points[Math.floor(points.length / 2)], origin));
  const w = unit(cross(u, subtract(points.at(-1), origin)));
  const v = cross(w, u);
  const deltas = points.map(point => subtract(point, origin));
  const xy = deltas.map(d => [dot(d, u), dot(d, v)]);
  const mx = xy.reduce((sum, p) => sum + p[0], 0) / xy.length;
  const my = xy.reduce((sum, p) => sum + p[1], 0) / xy.length;
  let xx = 0, yy = 0, xySum = 0, xz = 0, yz = 0;
  for (const [px, py] of xy) {
    const x = px - mx, y = py - my, z = x * x + y * y;
    xx += x * x;
    yy += y * y;
    xySum += x * y;
    xz += x * z;
    yz += y * z;
  }
  const det = xx * yy - xySum * xySum;
  if (det <= 1e-12 * xx * yy || !Number.isFinite(det)) fail('SECTION_DEGENERATE', 'Cannot fit a circle to this surface section');
  const cx = (xz * yy - yz * xySum) / (2 * det) + mx;
  const cy = (yz * xx - xz * xySum) / (2 * det) + my;
  const distances = xy.map(([x, y]) => Math.hypot(x - cx, y - cy));
  const radiusMm = distances.reduce((sum, d) => sum + d, 0) / distances.length;
  return {
    radiusMm,
    circleResidualMm: Math.max(...distances.map(d => Math.abs(d - radiusMm))),
    planeResidualMm: Math.max(...deltas.map(d => Math.abs(dot(d, w)))),
  };
}

function pcurveUV(pcurve, fraction, own) {
  const uv = own(pcurve.Value(lerp(pcurve.FirstParameter(), pcurve.LastParameter(), fraction)));
  return [uv.X(), uv.Y()];
}

// A section measured in a spine plane can be oblique to the surface normal.
// Derive the two principal curvatures using the fundamental forms and report
// the nearer absolute curvature radius separately from the fitted section R.
function principalRadiusReader(surface, radius, oc, own) {
  const point = own(new oc.gp_Pnt());
  const vectors = Array.from({length:5}, () => own(new oc.gp_Vec()));
  return (u,v) => {
    surface.D2(u, v, point, ...vectors);
    const [a,b,aa,bb,ab] = vectors.map(xyz);
    const n = unit(cross(a,b));
    const E = dot(a,a), F = dot(a,b), G = dot(b,b);
    const e = dot(n,aa), f = dot(n,ab), g = dot(n,bb);
    const det = E*G-F*F;
    if (!(det > 1e-14*E*G)) fail('SECTION_DEGENERATE', '圆角面导数退化，无法复核主曲率。');
    const mean = (e*G-2*f*F+g*E)/(2*det);
    const delta = Math.sqrt(Math.max(0,mean*mean-(e*g-f*f)/det));
    const radii = [mean+delta,mean-delta].map(k => 1/Math.abs(k));
    const nearest = Math.abs(radii[0]-radius)<Math.abs(radii[1]-radius) ? radii[0] : radii[1];
    if (!Number.isFinite(nearest)) fail('SECTION_DEGENERATE', '圆角面无可测的主曲率半径。');
    return nearest;
  };
}

// The generated face is bounded by two longitudinal seams and two cuts. Bracket
// each surface isocurve by its intersections with the actual trimmed seams.
function radiusSections(blend, seams, radius, oc) {
  return withObjects(own => {
    const surface = own(new oc.BRepAdaptor_Surface(blend.wrapped, true));
    const pcurves = seams.map(seam => own(new oc.BRepAdaptor_Curve2d(seam.wrapped, blend.wrapped)));
    function crossing(curve, axis, stationValue) {
      return withObjects(keep => {
        let from = 0, to = 1;
        const first = pcurveUV(curve, from, keep)[axis] - stationValue;
        const last = pcurveUV(curve, to, keep)[axis] - stationValue;
        if (first * last >= 0) fail('SECTION_OUTSIDE_TRIM', 'Isocurve could not be bracketed by the trimmed seam');
        for (let i = 0; i < 37; i++) {
          const mid = (from + to) / 2;
          const current = pcurveUV(curve, mid, keep)[axis] - stationValue;
          if (first * current > 0) from = mid;
          else to = mid;
        }
        return pcurveUV(curve, (from + to) / 2, keep)[1 - axis];
      });
    }
    const candidates = [], diagnostics = [];
    const principalRadius = principalRadiusReader(surface, radius, oc, own);
    for (const axis of [0, 1]) {
      try {
        const ranges = pcurves.map(curve => [pcurveUV(curve, 0, own)[axis], pcurveUV(curve, 1, own)[axis]].sort((a, b) => a - b));
        const lo = Math.max(...ranges.map(range => range[0]));
        const hi = Math.min(...ranges.map(range => range[1]));
        if (!(hi > lo)) {
          diagnostics.push({ uvAxis: axis, reason: 'No common seam parameter interval' });
          continue;
        }
        const sections = [0.125, 0.3, 0.5, 0.7, 0.875].map(fraction => {
          const at = lerp(lo, hi, fraction);
          const [first, last] = pcurves.map(curve => crossing(curve, axis, at));
          const principalRadii = [];
          const points = Array.from({ length: 17 }, (_, i) => {
            const along = lerp(first, last, (i + 0.5) / 17);
            const uv = axis === 0 ? [at, along] : [along, at];
            principalRadii.push(principalRadius(...uv));
            return xyz(own(surface.Value(...uv)));
          });
          return { fraction, ...fitCircle(points), nearestPrincipalRadiusRangeMm:
            [Math.min(...principalRadii),Math.max(...principalRadii)] };
        });
        const maxRadiusErrorMm = Math.max(...sections.map(s => Math.abs(s.radiusMm - radius)));
        const maxSectionFitResidualMm = Math.max(...sections.map(s => s.circleResidualMm));
        const maxPlaneResidualMm = Math.max(...sections.map(s => s.planeResidualMm));
        const metrics = {
          method: 'trimmed BREP surface isocurve circle fit', uvAxis: axis, sections,
          radiusMm: sections.reduce((sum, s) => sum + s.radiusMm, 0) / sections.length,
          maxRadiusErrorMm, maxSectionFitResidualMm, maxPlaneResidualMm,
          maxPrincipalRadiusDeviationMm: Math.max(...sections.flatMap(s =>
            s.nearestPrincipalRadiusRangeMm.map(r => Math.abs(r-radius)))),
        };
        diagnostics.push(metrics);
        if (Math.max(maxRadiusErrorMm, maxSectionFitResidualMm, maxPlaneResidualMm) <= 1e-5) candidates.push(metrics);
      } catch (error) {
        if (!error?.code) throw error;
        diagnostics.push({ uvAxis: axis, reason: error.message });
      }
    }
    if (!candidates.length) {
      fail('RADIUS_NOT_VERIFIED', 'Trimmed blend isocurves do not verify the requested fixed radius', { requestedRadiusMm: radius, diagnostics });
    }
    return candidates.sort((a, b) => a.maxRadiusErrorMm - b.maxRadiusErrorMm)[0];
  });
}

function seamError(blend, support, edge, oc) {
  return withObjects(own => {
    const surfaces = [blend, support].map(face => own(new oc.BRepAdaptor_Surface(face.wrapped, true)));
    const pcurves = [blend, support].map(face => own(new oc.BRepAdaptor_Curve2d(edge.wrapped, face.wrapped)));
    const samples = SEAM_SAMPLES.map(fraction => {
      const points = [], normals = [];
      surfaces.forEach((surface, i) => {
        const [u, v] = pcurveUV(pcurves[i], fraction, own);
        const point = own(new oc.gp_Pnt());
        const du = own(new oc.gp_Vec()), dv = own(new oc.gp_Vec());
        surface.D1(u, v, point, du, dv);
        points.push(xyz(point));
        const normal = unit(cross(xyz(du), xyz(dv)));
        normals.push([blend, support][i].orientation === 'backward' ? normal.map(x => -x) : normal);
      });
      const gapMm = length(subtract(points[0], points[1]));
      const angleDeg = Math.atan2(length(cross(...normals)), dot(...normals)) * 180 / Math.PI;
      return { fraction, gapMm, angleDeg };
    });
    return {
      maxGapMm: Math.max(...samples.map(s => s.gapMm)),
      maxAngleDeg: Math.max(...samples.map(s => s.angleDeg)),
      samples,
    };
  });
}

function distanceFromPoint(point, boundary, oc) {
  return withObjects(own => {
    const p = own(new oc.gp_Pnt(...point));
    const builder = own(new oc.BRepBuilderAPI_MakeVertex(p));
    const vertex = own(builder.Vertex());
    const extrema = own(new oc.BRepExtrema_DistShapeShape());
    extrema.LoadS1(vertex);
    extrema.LoadS2(boundary.wrapped);
    extrema.SetDeflection(1e-8);
    if (!extrema.Perform() || !extrema.IsDone()) fail('BOUNDARY_NOT_VERIFIED', 'Could not measure point to BREP boundary');
    return extrema.Value();
  });
}

function boundaryError(before, after, cad, oc) {
  if (before.isSame(after)) return { boundaryErrorMm: 0, perimeterErrorMm: 0 };
  return withObjects(own => {
    const wireSets = [before, after].map(face => face.wires.map(own));
    if (wireSets[0].length !== wireSets[1].length) {
      return { boundaryErrorMm: Infinity, perimeterErrorMm: Infinity };
    }
    const perimeters = wireSets.map(wires => wires.reduce((sum, wire) => {
      const prop = own(new oc.GProp_GProps());
      oc.BRepGProp.LinearProperties(wire.wrapped, prop, false, false);
      return sum + prop.Mass();
    }, 0));
    const boundaries = [before, after].map(face => face.edges.map(own));
    let error = 0;
    for (const direction of [0, 1]) {
      const from = boundaries[direction], to = boundaries[1 - direction];
      const compound = own(cad.makeCompound(to.map(e => own(e.clone()))));
      for (const edge of from) {
        if (to.some(other => other.isSame(edge))) continue;
        if (oc.BRep_Tool.Degenerated(edge.wrapped)) continue;
        for (const point of curveSamples(edge, [0, 0.125, 0.25, 0.375, 0.5, 0.625, 0.75, 0.875, 1], oc)) {
          error = Math.max(error, distanceFromPoint(point, compound, oc));
        }
      }
    }
    return { boundaryErrorMm: error, perimeterErrorMm: Math.abs(perimeters[1] - perimeters[0]) };
  });
}

function outputFaceIds(faces, lineage) {
  return faces.flatMap((face, id) => lineage.some(item => item.isSame(face)) ? [id] : []);
}

function verifyFaces(sourceFaces, workingFaces, outputFaces, supports, protectedIds, split, rounded, fuse, cad, oc, own) {
  const used = new Set();
  return sourceFaces.map((face, faceId) => {
    const children = descendants(split, workingFaces[faceId], cad, own)
      .flatMap(rounded.mapFace)
      .flatMap(item => descendants(fuse, item, cad, own));
    const ids = outputFaceIds(outputFaces, children);
    const code = protectedIds.includes(faceId) ? 'PROTECTED_FACE_CHANGED' : 'SOURCE_FACE_CHANGED';
    if (ids.length !== 1 || used.has(ids[0])) {
      fail(code, 'Rejoin did not preserve one distinct face for each source face', { faceId, resultFaceIds: ids });
    }
    const [resultFaceId] = ids;
    used.add(resultFaceId);
    const finalFace = outputFaces[resultFaceId];
    const beforeAreaMm2 = area(face, oc), afterAreaMm2 = area(finalFace, oc);
    const areaTolerance = Math.max(2e-6, beforeAreaMm2 * 2e-7);
    if (supports.includes(faceId)) {
      if (!(afterAreaMm2 < beforeAreaMm2 - areaTolerance)) {
        fail('SUPPORT_NOT_TRIMMED', 'The blend did not trim both original support faces', { faceId, beforeAreaMm2, afterAreaMm2 });
      }
      return { faceId, resultFaceId, beforeAreaMm2, afterAreaMm2, lineage: 'trimmed' };
    }
    const boundary = boundaryError(face, finalFace, cad, oc);
    if (Math.max(boundary.boundaryErrorMm, boundary.perimeterErrorMm) > LINEAR_TOLERANCE ||
        Math.abs(afterAreaMm2 - beforeAreaMm2) > areaTolerance) {
      fail(code, 'A face outside the blend supports changed area or boundary', { faceId, resultFaceId, ...boundary, beforeAreaMm2, afterAreaMm2 });
    }
    return { faceId, resultFaceId, beforeAreaMm2, afterAreaMm2, ...boundary, lineage: face.isSame(finalFace) ? 'identical' : 'rejoined' };
  });
}

function verifyEnds(ends, endEdges, faces, blendFaceId, oc) {
  if (endEdges.length !== 2) fail('END_RANGE_NOT_VERIFIED', 'Expected two transverse blend edges');
  const caps = [];
  return ends.map((at, index) => {
    const attempts = endEdges.map(edge => {
      const offsets = curveSamples(edge, [0, ...SEAM_SAMPLES, 1], oc).map(point => subtract(point, at.point));
      const distances = offsets.map(offset => dot(offset, at.tangent));
      return {
        edge,
        maxPlaneDistanceMm: Math.max(...distances.map(Math.abs)),
        signedPlaneRangeMm: [Math.min(...distances), Math.max(...distances)],
        maxOffsetFromAnchorMm: Math.max(...offsets.map(length)),
      };
    });
    const matches = attempts.filter(item => item.maxPlaneDistanceMm <= LINEAR_TOLERANCE);
    if (matches.length !== 1) fail('END_RANGE_NOT_VERIFIED', 'A transverse blend edge does not match the requested endpoint plane', { endpoint: index, distancesMm: attempts.map(x => x.maxPlaneDistanceMm) });
    const { edge, ...metrics } = matches[0];
    const capIds = faces.flatMap((face, j) => j !== blendFaceId && onFace(face, edge) ? [j] : []);
    if (capIds.length !== 1 || caps.includes(capIds[0]) || faces[capIds[0]].geomType !== 'PLANE') {
      fail('END_CAP_NOT_VERIFIED', 'The blend end must touch its own planar termination face', { endpoint: index, capIds });
    }
    const [capFaceId] = capIds;
    caps.push(capFaceId);
    const anchorDistanceMm = distanceFromPoint(at.point, faces[capFaceId], oc);
    if (anchorDistanceMm > LINEAR_TOLERANCE) {
      fail('END_CAP_NOT_VERIFIED', 'The planar termination does not meet the original sharp edge', { endpoint: index, capFaceId, anchorDistanceMm });
    }
    return { ...at, capFaceId, anchorDistanceMm, ...metrics };
  });
}

function outsideSegment(sourceCurve, first, last, from, to, sharedEdges, cad, oc) {
  if (!sharedEdges.length) fail('OUTSIDE_EDGE_NOT_RETAINED', 'The source sharp edge outside the interval was not retained');
  return withObjects(own => {
    const boundary = own(cad.makeCompound(sharedEdges.map(edge => own(edge.clone()))));
    const fractions = [[0, from], [to, 1]].flatMap(([a, b]) =>
      [0, 0.125, 0.25, 0.5, 0.75, 0.875, 1].map(t => lerp(a, b, t)));
    const points = fractions.map(t => own(sourceCurve.Value(lerp(first, last, t))));
    const maxDistanceMm = Math.max(...points.map(point => distanceFromPoint(xyz(point), boundary, oc)));
    const middle = own(sourceCurve.Value(lerp(first, last, (from + to) / 2)));
    const midDistanceMm = distanceFromPoint(xyz(middle), boundary, oc);
    if (maxDistanceMm > LINEAR_TOLERANCE || midDistanceMm <= LINEAR_TOLERANCE) {
      fail('OUTSIDE_EDGE_NOT_RETAINED', 'The sharp edge does not end at the requested bounds', { maxDistanceMm, midDistanceMm });
    }
    return { maxDistanceMm, midDistanceMm };
  });
}

function buildPass(source, { edgeId, radius, protectedFaceIds, from, to }, cad, oc) {
  let phase = 'source';
  let accepted;
  try {
    return withObjects(own => {
      const sourceEdges = source.edges.map(own);
      const sourceFaces = source.faces.map(own);
      if (!Number.isInteger(edgeId) || !sourceEdges[edgeId]) fail('EDGE_NOT_FOUND', 'Invalid zero-based edge ID', { edgeId });
      if (!Array.isArray(protectedFaceIds) || !protectedFaceIds.every(id => Number.isInteger(id) && sourceFaces[id])) {
        fail('STALE_REFERENCE', 'Invalid zero-based protected face ID');
      }
      const protectedIds = protectedFaceIds;
      const edge = sourceEdges[edgeId];
      if (oc.BRep_Tool.Degenerated(edge.wrapped)) fail('DEGENERATE_EDGE', 'The selected edge has no usable 3D curve');
      const supports = sourceFaces.flatMap((face, i) => onFace(face, edge) ? [i] : []);
      if (supports.length !== 2) fail('SUPPORT_NOT_MANIFOLD', 'Expected exactly two original faces adjacent to the edge', { supports });
      if (supports.some(id => protectedIds.includes(id))) {
        fail('PROTECTED_SUPPORT', 'The requested fillet would trim a protected support face', { supports, protectedIds });
      }
      const sourceVolumeMm3 = validateSolid(source, cad, oc, 'INVALID_SOURCE');
      const curve = own(new oc.BRepAdaptor_Curve(edge.wrapped));
      const first = curve.FirstParameter(), last = curve.LastParameter();
      if (!Number.isFinite(first) || !Number.isFinite(last) || !(first < last)) fail('EDGE_RANGE_UNDEFINED', 'The selected 3D edge has no finite forward parameter domain');
      const ends = [from, to].map(t => station(curve, lerp(first, last, t), oc));
      const middle = xyz(own(curve.Value(lerp(first, last, (from + to) / 2))));
      if (length(subtract(ends[0].point, ends[1].point)) <= LINEAR_TOLERANCE) fail('SEGMENT_TOO_SHORT', 'Segment bounds cannot be resolved spatially');

      phase = 'split';
      const extent = bounds(source).span * 1.01;
      const planes = ends.map(at => cutterPlane(at, extent, oc, cad, own));
      // Copy the entire solid before splitting: every block must share the copied
      // surface handles so that same-domain rejoin can restore the support faces.
      const identity = own(new oc.gp_Trsf());
      const copy = own(new oc.BRepBuilderAPI_Transform(source.wrapped, identity, true, false));
      const working = wrap(copy.Shape(), cad, own);
      const workingEdge = wrap(copy.ModifiedShape(edge.wrapped), cad, own);
      const workingFaces = sourceFaces.map(face => wrap(copy.ModifiedShape(face.wrapped), cad, own));
      const split = runBoolean(oc.BRepAlgoAPI_Splitter, working, planes, oc, own, 'SPLIT_FAILED');
      const pieces = solidParts(wrap(split.Shape(), cad, own), cad, oc, own);
      if (pieces.length < 2) fail('SEGMENT_NOT_ISOLATED', 'End planes did not divide the original solid into closed blocks');
      const block = cutBlock(split, workingEdge, pieces, ...ends, middle, cad, oc, own);
      const blockVolumes = pieces.map(piece => validateSolid(piece, cad, oc, 'INVALID_SPLIT_BLOCK'));
      const stockVolumeMm3 = blockVolumes[pieces.indexOf(block.piece)];
      const splitVolumeMm3 = blockVolumes.reduce((sum, volume) => sum + volume, 0);

      phase = 'fillet';
      const rounded = filletBlock(block, radius, cad, oc, own);
      const roundedVolumeMm3 = validateSolid(rounded.rounded, cad, oc, 'INVALID_FILLET_BLOCK');
      const localRemovedMm3 = stockVolumeMm3 - roundedVolumeMm3;
      if (!(localRemovedMm3 > 1e-7)) fail('NO_MATERIAL_REMOVED', 'The isolated blend must remove positive material', { localRemovedMm3 });

      phase = 'rejoin';
      const fuse = runBoolean(oc.BRepAlgoAPI_Fuse, rounded.rounded, pieces.filter(piece => piece !== block.piece), oc, own, 'REJOIN_FAILED');
      fuse.SimplifyResult(true, true, 1e-7);
      const result = oneSolid(wrap(fuse.Shape(), cad, own), cad, oc, own, 'RESULT_NOT_SINGLE_SOLID');
      const resultVolumeMm3 = validateSolid(result, cad, oc, 'INVALID_RESULT');
      const removedMm3 = sourceVolumeMm3 - resultVolumeMm3;
      const volumeToleranceMm3 = Math.max(1e-6, sourceVolumeMm3 * 2e-8);
      if (!(removedMm3 > volumeToleranceMm3) || Math.abs(removedMm3 - localRemovedMm3) > volumeToleranceMm3 ||
          Math.abs(splitVolumeMm3 - sourceVolumeMm3) > volumeToleranceMm3) {
        fail('MATERIAL_BALANCE_FAILED', 'The rejoined material differs from the measured stock and local removal',
          { sourceVolumeMm3, splitVolumeMm3, resultVolumeMm3, removedMm3, localRemovedMm3, volumeToleranceMm3 });
      }

      phase = 'verify';
      const outputFaces = result.faces.map(own);
      const faces = verifyFaces(sourceFaces, workingFaces, outputFaces, supports, protectedIds, split, rounded, fuse, cad, oc, own);
      const blendFaces = outputFaceIds(outputFaces, descendants(fuse, rounded.generated, cad, own));
      if (blendFaces.length !== 1 || faces.some(face => face.resultFaceId === blendFaces[0])) {
        fail('BLEND_HISTORY_LOST', 'The generated face could not be identified after rejoining', { blendFaces });
      }
      const [blendFaceId] = blendFaces;
      const affectedFaces = supports.map(id => faces[id]);
      const finalSupports = affectedFaces.map(face => outputFaces[face.resultFaceId]);
      const segment = measureBlend({from, to, sourceCurveParameters: [first, last], nativeContourEdgeCount: 1,
        blendFaceId, endpoints: ends}, affectedFaces, radius, outputFaces, result.edges.map(own), oc, own);
      const {endpoints} = segment;
      const introducedIds = [blendFaceId, ...endpoints.map(end => end.capFaceId)];
      if (outputFaces.length !== sourceFaces.length + 3 || introducedIds.some(id => faces.some(face => face.resultFaceId === id))) {
        fail('EXTRA_REJOIN_FACES', 'Rejoin left faces beyond the blend and two local termination faces');
      }
      const originalSharp = finalSupports[0].edges.map(own).filter(edge => onFace(finalSupports[1], edge));
      const retainedSharpEdge = outsideSegment(curve, first, last, from, to, originalSharp, cad, oc);

      accepted = result.clone();
      accepted.detailReport = {
        affectedFaces, faces, segment: {...segment, retainedSharpEdge},
        material: { sourceVolumeMm3, splitVolumeMm3, resultVolumeMm3, removedMm3, localRemovedMm3, volumeToleranceMm3 },
        splitSolidCount: pieces.length,
      };
      return accepted;
    });
  } catch (error) {
    accepted?.delete();
    if (error?.code) {
      error.details = { phase, edgeId, radiusMm: radius, from, to, ...error.details };
      throw error;
    }
    throw Object.assign(new Error('OpenCascade failure during ' + phase, { cause: error }), {
      code: 'KERNEL_EXCEPTION', details: { phase, nativeError: String(error) },
    });
  }
}

// Match the original curve parameter and the two traced support faces. An
// ambiguous or reparameterized remainder is never selected by index alone.
function remainder(shape, original, supports, interval, oc) {
  return withObjects(own => {
    const faces = shape.faces.map(own);
    const ends = [interval.from, interval.to].map(t => lerp(original.FirstParameter(), original.LastParameter(), t));
    const probes = [0, .25, .5, .75, 1].map(t => lerp(...ends, t));
    const hits = [];
    shape.edges.map(own).forEach((edge, edgeId) => {
      if (!supports.every(id => onFace(faces[id], edge)) || oc.BRep_Tool.Degenerated(edge.wrapped)) return;
      const curve = own(new oc.BRepAdaptor_Curve(edge.wrapped));
      const first = curve.FirstParameter(), last = curve.LastParameter();
      if (!(first < ends[0] && ends[1] < last)) return;
      if (probes.every(t => own(original.Value(t)).Distance(own(curve.Value(t))) < LINEAR_TOLERANCE)) {
        hits.push({ edgeId, from: (ends[0] - first) / (last - first), to: (ends[1] - first) / (last - first) });
      }
    });
    if (hits.length !== 1) fail('SEGMENT_NOT_ISOLATED', '无法在保留的锐边上唯一定位下一段。');
    return hits[0];
  });
}

function measureBlend(segment, supports, radius, faces, edges, oc, own) {
  const face = faces[segment.blendFaceId], boundary = face.edges.map(own);
  const seamEdges = supports.map(({resultFaceId}) => {
    const matches = boundary.filter(edge => onFace(faces[resultFaceId], edge));
    if (matches.length !== 1) fail('SUPPORT_SEAM_NOT_VERIFIED', '拼合后原圆角纵缝无法确认。');
    return matches[0];
  });
  const ends = boundary.filter(edge => !seamEdges.some(item => edge.isSame(item)));
  const endpoints = verifyEnds(segment.endpoints, ends, faces, segment.blendFaceId, oc);
  const seams = seamEdges.map((edge,i) => ({
    sourceFaceId: supports[i].faceId, ...seamError(face, faces[supports[i].resultFaceId], edge, oc),
  }));
  if (seams.some(s => s.maxAngleDeg > SEAM_LIMIT_DEG || s.maxGapMm > LINEAR_TOLERANCE)) {
    fail('SEAM_NOT_TANGENT', '拼合后原圆角的接缝超差。');
  }
  const resultEdgeIds = boundary.map(edge => edges.findIndex(item => item.isSame(edge)));
  if (resultEdgeIds.includes(-1)) fail('BLEND_HISTORY_LOST', '无法追溯最终圆角边。');
  return { ...segment, resultEdgeIds, endpoints, seams,
    maxNormalSeamErrorDeg: Math.max(...seams.map(s => s.maxAngleDeg)),
    sectionMetrics: radiusSections(face, seamEdges, radius, oc) };
}

export function segmentedFillet(source, p, cad, oc) {
  const { edgeIds, radius, segments, protectedFaceIds = [] } = p;
  if (edgeIds.length !== 1 || !Array.isArray(segments) || !segments.length || segments.length > 4 ||
      !Array.from(segments).every((s, i) => s && Object.getPrototypeOf(s) === Object.prototype &&
        Object.keys(s).length === 2 && Object.hasOwn(s, 'from') && Object.hasOwn(s, 'to') &&
        Number.isFinite(s.from) && Number.isFinite(s.to) && s.from > (i ? segments[i-1].to : 0) &&
        s.from < s.to && s.to < 1)) {
    fail('PARAM_SCHEMA_INVALID', '分段圆角需单条锐边和 1–4 个递增且分离的区间，须满足 0 < 起点 < 终点 < 1。');
  }
  return withObjects(own => {
    const edgeId = edgeIds[0], edge = source.edges.map(own)[edgeId];
    if (oc.BRep_Tool.Degenerated(edge.wrapped)) fail('DEGENERATE_EDGE', '所选边没有可用的三维曲线。');
    const curve = own(new oc.BRepAdaptor_Curve(edge.wrapped));
    const domain = [curve.FirstParameter(), curve.LastParameter()];
    let current = source, history, supports;
    const done = [], passes = [];
    for (const [index, interval] of segments.entries()) {
      try {
        const target = index ? remainder(current, curve, supports.map(id => history[id].resultFaceId), interval, oc)
          : { edgeId, ...interval };
        const locks = protectedFaceIds.map(id => index ? history[id].resultFaceId : id);
        current = own(buildPass(current, { ...target, radius, protectedFaceIds: locks }, cad, oc));
        const q = current.detailReport;
        const map = q.faces;
        if (!index) {
          supports = q.affectedFaces.map(f => f.faceId);
          history = map;
        } else {
          if (!supports.every(id => map[history[id].resultFaceId].lineage === 'trimmed')) {
            fail('SOURCE_FACE_CHANGED', '下一段的支承面与原边不一致。');
          }
          history = history.map(before => {
            const next = map[before.resultFaceId];
            return { ...next, faceId: before.faceId, beforeAreaMm2: before.beforeAreaMm2 };
          });
          for (const prior of done) prior.blendFaceId = map[prior.blendFaceId].resultFaceId;
        }
        const segment = q.segment;
        done.push({ ...segment, ...interval, sourceCurveParameters: domain });
        passes.push({ ...target, splitSolidCount: q.splitSolidCount, material: q.material });
      } catch (error) {
        throw Object.assign(new Error('第 ' + (index+1) + ' 段未通过，本次全部保留原状。' + (error.message || '内核求解失败。')), {
          code: error.code || 'KERNEL_FAILED', details: { ...error.details, segmentIndex: index, sourceEdgeId: edgeId, interval },
        });
      }
    }
    const affectedFaces = supports.map(id => history[id]);
    // Check earlier blends again on the final solid, including the two stops.
    const originalFaces = source.faces.map(own), finalFaces = current.faces.map(own);
    const finalEdges = current.edges.map(own);
    const verified = done.map((segment, i) => i === done.length-1 ? segment :
      measureBlend(segment, affectedFaces, radius, finalFaces, finalEdges, oc, own));
    const unchanged = history.filter(f => !supports.includes(f.faceId));
    if (segments.length > 1) for (const item of unchanged) {
      const delta = boundaryError(originalFaces[item.faceId], finalFaces[item.resultFaceId], cad, oc);
      if (Math.max(delta.boundaryErrorMm, delta.perimeterErrorMm) > LINEAR_TOLERANCE ||
          Math.abs(item.beforeAreaMm2 - item.afterAreaMm2) > Math.max(2e-6, item.beforeAreaMm2 * 2e-7)) {
        fail('PROTECTED_FACE_CHANGED', '分段累计改变了非支承面。', {faceId:item.faceId});
      }
      Object.assign(item, delta);
    }
    const sourceVolumeMm3 = passes[0].material.sourceVolumeMm3;
    const resultVolumeMm3 = passes.at(-1).material.resultVolumeMm3;
    const result = current.clone();
    result.detailReport = {
      strategy: 'segmented-native-fillet', endTreatment: 'planar-stops', radiusBasis: 'circular-section',
      maxSectionRadiusErrorMm: Math.max(...verified.map(s => s.sectionMetrics.maxRadiusErrorMm)),
      maxPrincipalRadiusDeviationMm: Math.max(...verified.map(s => s.sectionMetrics.maxPrincipalRadiusDeviationMm)),
      sourceEdgeIds: [edgeId], expandedEdgeIds: [], lockedFaceIds: [...protectedFaceIds], radiusMm: radius,
      sourceVolumeMm3, resultVolumeMm3, removedVolumeMm3: sourceVolumeMm3 - resultVolumeMm3,
      affectedFaces, protectedFaces: protectedFaceIds.map(id => history[id]),
      verifiedUnchangedFaces: unchanged, segments: verified, passes,
    };
    return result;
  });
}

// A station is only a clearance estimate. Do not call a span successful
// until its actual split, blend, rejoin and protected-boundary checks pass.
function planRanges(source, p, cad, oc) {
  return withObjects(own => {
    const edge = source.edges.map(own)[p.edgeIds[0]];
    if (oc.BRep_Tool.Degenerated(edge.wrapped)) fail('DEGENERATE_EDGE','所选边没有可用的三维曲线。');
    const supports = source.faces.map(own).filter(face => onFace(face,edge));
    if (supports.length !== 2) fail('SUPPORT_NOT_MANIFOLD','选边需要两张相邻面。');
    const other = supports.flatMap(face => face.edges.map(own))
      .filter(e => !e.isSame(edge) && !oc.BRep_Tool.Degenerated(e.wrapped));
    const obstacle = other.length ? own(cad.makeCompound(other.map(e => own(e.clone())))) : null;
    const curve = own(new oc.BRepAdaptor_Curve(edge.wrapped));
    const a = curve.FirstParameter(), b = curve.LastParameter();
    const position = own(new oc.gp_Pnt()), d1 = own(new oc.gp_Vec()), d2 = own(new oc.gp_Vec());
    const uv = own(new oc.gp_Pnt2d()), du = own(new oc.gp_Vec()), dv = own(new oc.gp_Vec());
    const readers = supports.map(face => {
      const line = own(new oc.BRepAdaptor_Curve2d(edge.wrapped,face.wrapped));
      const surface = own(new oc.BRepAdaptor_Surface(face.wrapped,false));
      return t => {
        line.D0(t,uv);
        surface.D1(uv.X(),uv.Y(),position,du,dv);
        const n = unit(cross(xyz(du),xyz(dv)));
        return face.orientation === 'backward' ? n.map(v => -v) : n;
      };
    });
    // Use approximate abscissa to keep end clearances in mm even where
    // the original knot spacing is very non-uniform.
    const count = 96, arclength = [0];
    let previous;
    for(let i=0;i<=count;i++){
      curve.D0(lerp(a,b,i/count),position);
      const point=xyz(position);
      if(i) arclength.push(arclength[i-1]+length(subtract(point,previous)));
      previous=point;
    }
    const total=arclength[count], radius=p.radius;
    if(!(total>0))fail('SHORT_EDGE','原边没有有效长度。');
    const sample = u => {
      const t=lerp(a,b,u),i=Math.min(count-1,Math.floor(u*count));
      const along=lerp(arclength[i],arclength[i+1],u*count-i);
      const endClearance=Math.min(along,total-along);
      if(endClearance<Math.max(radius*1.5,total/count))return {state:'reserved',reason:'end-margin'};
      curve.D2(t,position,d1,d2);
      const point=xyz(position);
      if(d1.Magnitude()<1e-10)return {state:'uncertain',reason:'singular-curve'};
      const bend=radius*length(cross(xyz(d1),xyz(d2)))/d1.Magnitude()**3;
      if(!(bend<.8))return {state:'uncertain',reason:'tight-turn'};
      const cosine=dot(...readers.map(read=>read(t)));
      if(!(cosine<.999998&&cosine>-.999998))return {state:'uncertain',reason:'unstable-wedge'};
      const offset=radius*Math.sqrt((1-cosine)/(1+cosine));
      const clearance=obstacle ? Math.min(endClearance,distanceFromPoint(point,obstacle,oc)) : endClearance;
      if(clearance<offset)return {state:'reserved',reason:'trim-clearance'};
      if(clearance<Math.max(offset*1.25,.7*radius))return {state:'uncertain',reason:'near-trim'};
      return {state:'candidate',reason:'clear'};
    };
    const windows=[];
    let start=0, last=sample(0), probes=1;
    for(let i=1;i<=count;i++){
      const u=i/count, next=sample(u);probes++;
      if(last.reason===next.reason)continue;
      let lo=(i-1)/count,hi=u;
      // Refine state transitions, moving the candidate boundary inwards.
      for(let j=0;j<6;j++){
        if(sample((lo+hi)/2).reason===last.reason)lo=(lo+hi)/2;
        else hi=(lo+hi)/2;
        probes++;
      }
      const end=last.state==='candidate'?lo:hi;
      windows.push({from:start,to:end,...last});
      last=next; start=end;
    }
    windows.push({from:start,to:1,...last});
    const distanceAt=u=>{
      const k=Math.min(count-1,Math.floor(u*count));
      return lerp(arclength[k],arclength[k+1],u*count-k);
    };
    for(const w of windows){
      w.lengthMm=distanceAt(w.to)-distanceAt(w.from);
      if(w.state==='candidate' && w.lengthMm<Math.max(.01,radius*.5)){
        w.state='uncertain';w.reason='short-span';
      }
    }
    const ranked=windows.filter(w=>w.state==='candidate').sort((x,y)=>y.lengthMm-x.lengthMm);
    for(const w of ranked.slice(4)){w.state='reserved';w.reason='capacity';}
    return {method:'curvature-and-trim-clearance',lengthMm:total,probes,windows};
  });
}

export function autoFillet(source,p,cad,oc,build=segmentedFillet){
  if(p.edgeIds.length!==1||p.segments!==undefined)fail('PARAM_SCHEMA_INVALID','自动选段只适用于一条边，不可另填区间。');
  const plan=planRanges(source,p,cad,oc);
  const selected=plan.windows.filter(w=>w.state==='candidate');
  if(!selected.length)fail('SEGMENT_NOT_ISOLATED','没有筛出可试算的区间，请查看净空和转弯位置。',{plan});
  const segments=selected.map(({from,to})=>({from,to}));
  const {autoRange,...input}=p;
  try{
    const result=build(source,{...input,segments},cad,oc);
    for(const w of selected){w.state='verified';w.reason='geometry-checked';}
    result.detailReport.rangePlan=plan;
    return result;
  }catch(error){
    const failed=selected[error.details?.segmentIndex ?? (selected.length===1?0:-1)];
    if(failed){failed.state='rejected';failed.reason=error.code||'KERNEL_FAILED';}
    error.details={...error.details,plan};
    throw error;
  }
}
