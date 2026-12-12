import {
  withObjects, wrap, station, bounds, cutterPlane, runBoolean, shapeList,
  descendants, solidParts, oneSolid, validateSolid, onFace, cutBlock,
  verifyFaces, outputFaceIds, seamError, outsideSegment, fitCircle, pcurveUV, xyz, lerp,
} from './segmented-fillet.js';

const LINEAR_TOLERANCE = 2e-5;
const RADIUS_TOLERANCE = 1e-5;
const SEAM_ANGLE_TOLERANCE = 0.1;
const profileKnots = { taper: [0, .12, .88, 1], smooth: [0, 1 / 3, 2 / 3, 1] };

function fail(code, message, details = {}) {
  throw Object.assign(new Error(message), { code, details });
}

function distance(a, b) {
  return Math.hypot(...a.map((x, axis) => x - b[axis]));
}

// Integrate a quadratic spline over the ramp. The resulting piecewise
// cubics have zero first and second derivatives at the endpoints.
function ramp(t, knots) {
  if (t <= 0 || t >= 1) return Math.max(0, Math.min(1, t));
  return knots.reduce((sum, knot, i) => {
    const divisor = knots.reduce((product, other, j) => j === i ? product : product * (other - knot), 1);
    return sum + Math.max(0, t - knot) ** 3 / divisor;
  }, 0);
}

function createRoundedBlock(block, radius, fraction, knots, cad, oc, own) {
  const fillet = own(new oc.BRepFilletAPI_MakeFillet(block.piece.wrapped, oc.ChFi3d_FilletShape.ChFi3d_Rational));
  fillet.SetParams(1e-6, 1e-6, 1e-6, 1e-7, 1e-7, 1e-5);
  fillet.Add(block.edge.wrapped);
  if (fillet.NbContours() !== 1 || fillet.NbEdges(1) !== 1 ||
      !wrap(fillet.Edge(1, 1), cad, own).isSame(block.edge)) {
    fail('CHAIN_EXPANSION', '隔离区间未形成单条独立的圆角棱。');
  }
  const spineLengthMm = fillet.Length(1);
  if (!(spineLengthMm * Math.min(fraction, 1 - 2 * fraction) > 20 * LINEAR_TOLERANCE)) {
    fail('SEGMENT_TOO_SHORT', '收尾或恒半径主段太短。', { spineLengthMm });
  }

  // OCCT interpolates these points by arc length with zero outer derivatives.
  // The two transition laws and the intervening constant polynomial form one
  // C2 cubic spline, so its breakpoints specify the complete radius law.
  const stations = knots.map(t => [fraction * t, radius * ramp(t, knots)]);
  const samples = [...stations, ...stations.slice().reverse().map(([x, r]) => [1 - x, r])];
  const radii = own(new oc.NCollection_Array1_gp_Pnt2d(1, samples.length));
  samples.forEach(([x, r], i) => radii.SetValue(i + 1, own(new oc.gp_Pnt2d(x, r))));
  fillet.SetRadius(radii, 1, 1);
  fillet.Build();
  if (!fillet.IsDone()) {
    fail('NATIVE_FILLET_FAILED', 'OCCT 无法求解此区间的零端半径圆角。', {
      faultyContours: fillet.NbFaultyContours(),
    });
  }

  const rounded = oneSolid(wrap(fillet.Shape(), cad, own), cad, oc, own, 'FILLET_NOT_SINGLE_SOLID');
  const generated = shapeList(fillet.Generated(block.edge.wrapped), cad, own);
  if (generated.length !== 1 || !(generated[0] instanceof cad.Face)) {
    fail('BLEND_FACE_NOT_ISOLATED', '当前仅支持生成单一曲面且两端收尖的局部圆角。', {
      generatedCount: generated.length,
    });
  }
  const blockFaces = block.piece.faces.map(own);
  const mapFace = face => blockFaces.some(item => item.isSame(face)) ? descendants(fillet, face, cad, own) : [face];
  return { rounded, generated: generated[0], mapFace, spineLengthMm };
}

function readTerminations(collapsedEdges, face, ends, resultEdges, oc, own) {
  const surface = own(new oc.BRepAdaptor_Surface(face.wrapped, true));
  const endsInFace = collapsedEdges.map(edge => {
    const pcurve = own(new oc.BRepAdaptor_Curve2d(edge.wrapped, face.wrapped));
    const uv = [0, .25, .5, .75, 1].map(t => pcurveUV(pcurve, t, own));
    const points = uv.map(point => xyz(own(surface.Value(...point))));
    const extentMm = Math.max(...points.flatMap(point => points.map(other => distance(point, other))));
    const resultEdgeId = resultEdges.findIndex(item => item.isSame(edge));
    return { uv, points, extentMm, resultEdgeId };
  });
  const first = endsInFace.findIndex(item => distance(item.points[0], ends[0].point) <= LINEAR_TOLERANCE);
  if (first === -1) fail('SHARP_END_NOT_VERIFIED', '圆角起端没有收至指定锐边。');
  const ordered = [endsInFace[first], endsInFace[1 - first]];
  const endpoints = ordered.map((item, index) => {
    const anchorDistanceMm = Math.max(...item.points.map(point => distance(point, ends[index].point)));
    if (Math.max(item.extentMm, anchorDistanceMm) > LINEAR_TOLERANCE || item.resultEdgeId < 0) {
      fail('SHARP_END_NOT_VERIFIED', '圆角端点未在精度内收敛到指定锐边。', {
        endpoint: index, anchorDistanceMm, extentMm: item.extentMm,
      });
    }
    return { ...ends[index], anchorDistanceMm, extentMm: item.extentMm, resultEdgeId: item.resultEdgeId };
  });
  const axes = [0, 1].filter(axis => ordered.every(item => {
    const [, , middle] = item.uv;
    const scale = Math.max(1, Math.abs(middle[axis]));
    return item.uv.every(uv => Math.abs(uv[axis] - middle[axis]) <= scale * 1e-8);
  }));
  if (axes.length !== 1) fail('SECTION_AXIS_UNVERIFIED', '无法从退化边定位圆角的截面方向。');
  const [axis] = axes;
  return { surface, axis, uvEnds: ordered.map(item => item.uv[2][axis]), endpoints };
}

function seamCrossing(pcurve, axis, value) {
  return withObjects(own => {
    let low = 0;
    let high = 1;
    const lowSign = pcurveUV(pcurve, low, own)[axis] - value;
    const highSign = pcurveUV(pcurve, high, own)[axis] - value;
    if (!(lowSign * highSign < 0)) fail('SECTION_OUTSIDE_TRIM', '截面不在圆角的两个实际支承接缝之间。');
    for (let step = 0; step < 38; step++) {
      const middle = (low + high) / 2;
      const sign = pcurveUV(pcurve, middle, own)[axis] - value;
      if (lowSign * sign > 0) low = middle;
      else high = middle;
    }
    return pcurveUV(pcurve, (low + high) / 2, own)[1 - axis];
  });
}

function planeSide(point, end, direction) {
  return direction * end.tangent.reduce((sum, x, axis) => sum + x * (point[axis] - end.point[axis]), 0);
}

function certifySurfaceSpan({ surface, axis, endpoints }, directions, oc) {
  return withObjects(own => {
    if (surface.GetType() !== oc.GeomAbs_SurfaceType.GeomAbs_BSplineSurface) {
      fail('SECTION_AXIS_UNVERIFIED', '收尾圆角表面须可按实际 B 样条区间验证。');
    }
    const native = own(surface.BSpline());
    const trimmed = own(new oc.Geom_BSplineSurface(native));
    trimmed.Segment(surface.FirstUParameter(), surface.LastUParameter(),
      surface.FirstVParameter(), surface.LastVParameter());

    // Positive rational basis weights keep the entire surface inside the
    // convex hull of the poles. The UV rectangle is conservative for trims.
    let maxHullRangeOverrunMm = 0;
    for (let i = 1; i <= trimmed.NbUPoles(); i++) {
      for (let j = 1; j <= trimmed.NbVPoles(); j++) {
        if (!(trimmed.Weight(i, j) > 0)) fail('SECTION_AXIS_UNVERIFIED', '不能验证圆角面控制点包络。');
        const point = xyz(own(trimmed.Pole(i, j)));
        endpoints.forEach((end, index) => {
          maxHullRangeOverrunMm = Math.max(maxHullRangeOverrunMm, -planeSide(point, end, directions[index]));
        });
      }
    }
    const [degree, count, multiplicity] = axis === 0
      ? [trimmed.UDegree(), trimmed.NbUKnots(), i => trimmed.UMultiplicity(i)]
      : [trimmed.VDegree(), trimmed.NbVKnots(), i => trimmed.VMultiplicity(i)];
    let longitudinalParametricContinuity = degree;
    for (let i = 2; i < count; i++) {
      longitudinalParametricContinuity = Math.min(longitudinalParametricContinuity, degree - multiplicity(i));
    }
    return { maxHullRangeOverrunMm, longitudinalParametricContinuity };
  });
}

function readSections(face, seamEdges, terminations, segment, oc, own) {
  const { surface, axis, uvEnds, endpoints } = terminations;
  const { fraction, knots, radius, directions } = segment;
  const pcurves = seamEdges.map(edge => own(new oc.BRepAdaptor_Curve2d(edge.wrapped, face.wrapped)));
  const plateau = [0, .1, .25, .5, .75, .9, 1].map(t => lerp(fraction, 1 - fraction, t));
  const rampSamples = [.25, .5, .75, .9];
  const fractions = [...rampSamples.map(t => t * fraction), ...plateau,
    ...rampSamples.slice().reverse().map(t => 1 - t * fraction)];
  const sections = fractions.map((t, i) => {
    const at = lerp(...uvEnds, t);
    const across = pcurves.map(curve => seamCrossing(curve, axis, at));
    const points = Array.from({ length: 17 }, (_, j) => {
      const x = lerp(...across, j / 16);
      return xyz(own(surface.Value(...(axis === 0 ? [at, x] : [x, at]))));
    });
    const metrics = fitCircle(points);
    const main = i >= rampSamples.length && i < rampSamples.length + plateau.length;
    const expectedRadiusMm = main ? radius : radius * ramp(Math.min(t, 1 - t) / fraction, knots);
    const radiusErrorMm = Math.abs(metrics.radiusMm - expectedRadiusMm);
    const maxRangeOverrunMm = Math.max(0, ...points.flatMap(point => endpoints.map((end, index) =>
      -planeSide(point, end, directions[index]))));
    return { fraction: t, main, expectedRadiusMm, ...metrics, radiusErrorMm, maxRangeOverrunMm };
  });
  const maxMainRadiusErrorMm = Math.max(...sections.filter(item => item.main).map(item => item.radiusErrorMm));
  const maxRampRadiusErrorMm = Math.max(...sections.filter(item => !item.main).map(item => item.radiusErrorMm));
  const maxSectionResidualMm = Math.max(...sections.map(item => Math.max(item.circleResidualMm, item.planeResidualMm)));
  const maxRangeOverrunMm = Math.max(...sections.map(item => item.maxRangeOverrunMm));
  if (maxMainRadiusErrorMm > RADIUS_TOLERANCE || maxRampRadiusErrorMm > LINEAR_TOLERANCE ||
      maxSectionResidualMm > RADIUS_TOLERANCE || maxRangeOverrunMm > LINEAR_TOLERANCE) {
    fail('SECTION_NOT_VERIFIED', '实际圆角截面的半径、圆度或区间超差。', {
      maxMainRadiusErrorMm, maxRampRadiusErrorMm, maxSectionResidualMm, maxRangeOverrunMm, sections,
    });
  }
  return { maxMainRadiusErrorMm, maxRampRadiusErrorMm, maxSectionResidualMm, maxRangeOverrunMm, sections };
}

function measureBlend(result, faces, blendFaceId, affectedFaces, segment, cad, oc, own) {
  const resultEdges = result.edges.map(own);
  const blend = faces[blendFaceId];
  const boundary = blend.edges.map(own);
  const finalSupports = affectedFaces.map(item => faces[item.resultFaceId]);
  const seams = finalSupports.map(face => boundary.filter(edge => onFace(face, edge)));
  const collapsed = boundary.filter(edge =>
    oc.BRep_Tool.Degenerated(edge.wrapped) && oc.BRep_Tool.IsClosed(edge.wrapped));
  if (boundary.length !== 4 || collapsed.length !== 2 || seams.some(set => set.length !== 1) ||
      seams[0][0].isSame(seams[1][0]) || seams.flat().some(edge => collapsed.some(end => end.isSame(edge)))) {
    fail('SHARP_END_NOT_VERIFIED', '圆角边界须由两条支承缝和两个退化尖端组成。');
  }

  const seamEdges = seams.flat();
  const measuredSeams = seamEdges.map((edge, i) => ({
    sourceFaceId: affectedFaces[i].faceId, ...seamError(blend, finalSupports[i], edge, oc),
  }));
  if (measuredSeams.some(item => item.maxAngleDeg > SEAM_ANGLE_TOLERANCE ||
      item.maxGapMm > LINEAR_TOLERANCE)) {
    fail('SEAM_NOT_TANGENT', '圆角和支承面接缝超差。', { seams: measuredSeams });
  }
  const resultEdgeIds = boundary.map(edge => resultEdges.findIndex(item => item.isSame(edge)));
  if (resultEdgeIds.includes(-1)) fail('BLEND_HISTORY_LOST', '不能确认圆角在最终实体上的边编号。');

  const terminations = readTerminations(collapsed, blend, segment.ends, resultEdges, oc, own);
  const surfaceSpan = certifySurfaceSpan(terminations, segment.directions, oc);
  if (surfaceSpan.maxHullRangeOverrunMm > LINEAR_TOLERANCE || surfaceSpan.longitudinalParametricContinuity < 1) {
    fail('SURFACE_SPAN_NOT_VERIFIED', '圆角整面超出限定区间或纵向连续性不足。', surfaceSpan);
  }
  const sectionMetrics = readSections(blend, seamEdges, terminations, segment, oc, own);
  const shared = finalSupports[0].edges.map(own).filter(edge => onFace(finalSupports[1], edge));
  const retainedSharpEdge = outsideSegment(segment.curve, ...segment.domain, segment.from, segment.to, shared, cad, oc);
  return { blendFaceId, resultEdgeIds, endpoints: terminations.endpoints, seams: measuredSeams, surfaceSpan, sectionMetrics, retainedSharpEdge };
}

function verifiedParams(source, p, cad) {
  if (!(source instanceof cad.Solid)) fail('INVALID_SOURCE', '局部收尾圆角要求单个实心实体。');
  const { edgeIds, radius, segments, endMode, transitionFraction, protectedFaceIds = [] } = p ?? {};
  const interval = segments?.[0];
  if (!Array.isArray(edgeIds) || edgeIds.length !== 1 || !Number.isInteger(edgeIds[0]) || edgeIds[0] < 0 ||
      !Array.isArray(segments) || segments.length !== 1 ||
      !Number.isFinite(interval?.from) || !Number.isFinite(interval?.to) ||
      !(0 < interval.from && interval.from < interval.to && interval.to < 1) ||
      !Number.isFinite(radius) || !(radius > 0) ||
      (endMode !== 'taper' && endMode !== 'smooth') ||
      !Number.isFinite(transitionFraction) || !(0 < transitionFraction && transitionFraction < .5) ||
      !Array.isArray(protectedFaceIds) || Array.from(protectedFaceIds).some(id => !Number.isInteger(id) || id < 0)) {
    fail('PARAM_SCHEMA_INVALID', '需要单条边、一个内部区间、正半径、taper 或 smooth、以及 0–0.5 之间的过渡占比。');
  }
  return { edgeId: edgeIds[0], radius, from: interval.from, to: interval.to, endMode,
    fraction: transitionFraction, protectedIds: [...new Set(protectedFaceIds)] };
}

export function softFillet(source, p, cad, oc) {
  const { edgeId, radius, from, to, endMode, fraction, protectedIds } = verifiedParams(source, p, cad);
  let phase = 'source';
  try {
    return withObjects(own => {
      const sourceFaces = source.faces.map(own);
      const edge = source.edges.map(own)[edgeId];
      if (!edge) fail('EDGE_NOT_FOUND', '指定的源边不存在。');
      if (protectedIds.some(id => !sourceFaces[id])) fail('STALE_REFERENCE', '指定的保护面不存在。');
      if (oc.BRep_Tool.Degenerated(edge.wrapped) || oc.BRep_Tool.IsClosed(edge.wrapped)) {
        fail('DEGENERATE_EDGE', '仅支持具有可用三维曲线的非闭合锐边。');
      }
      const supports = sourceFaces.flatMap((face, i) => onFace(face, edge) ? [i] : []);
      if (supports.length !== 2) fail('SUPPORT_NOT_MANIFOLD', '指定的源边须有两个支承面。');
      if (supports.some(id => protectedIds.includes(id))) fail('PROTECTED_SUPPORT', '圆角会裁剪指定的保护面。');
      const sourceVolumeMm3 = validateSolid(source, cad, oc, 'INVALID_SOURCE');
      const curve = own(new oc.BRepAdaptor_Curve(edge.wrapped));
      const domain = [curve.FirstParameter(), curve.LastParameter()];
      if (!domain.every(Number.isFinite) || !(domain[0] < domain[1])) {
        fail('EDGE_RANGE_UNDEFINED', '无法定位源边的有限参数范围。');
      }
      const ends = [from, to].map(t => station(curve, lerp(...domain, t), oc));
      const middle = xyz(own(curve.Value(lerp(...domain, (from + to) / 2))));
      const knots = profileKnots[endMode];
      const signedMiddle = ends.map(end => planeSide(middle, end, 1));
      if (signedMiddle.some(value => !Number.isFinite(value) || Math.abs(value) <= LINEAR_TOLERANCE)) {
        fail('SEGMENT_NOT_ISOLATED', '无法确定圆角区间在端点切面内的方向。');
      }
      const directions = signedMiddle.map(Math.sign);
      const segment = { from, to, radius, fraction, knots, curve, domain, ends, directions };

      phase = 'split';
      const extent = bounds(source).span * 1.01;
      const planes = ends.map(end => cutterPlane(end, extent, oc, cad, own));
      const copy = own(new oc.BRepBuilderAPI_Transform(source.wrapped, own(new oc.gp_Trsf()), true, false));
      const working = wrap(copy.Shape(), cad, own);
      const workingEdge = wrap(copy.ModifiedShape(edge.wrapped), cad, own);
      const workingFaces = sourceFaces.map(face => wrap(copy.ModifiedShape(face.wrapped), cad, own));
      const split = runBoolean(oc.BRepAlgoAPI_Splitter, working, planes, oc, own, 'SPLIT_FAILED');
      const pieces = solidParts(wrap(split.Shape(), cad, own), cad, oc, own);
      if (pieces.length < 2) fail('SEGMENT_NOT_ISOLATED', '端点切面未能隔离选定区间。');
      const block = cutBlock(split, workingEdge, pieces, ...ends, middle, cad, oc, own);
      const pieceVolumes = pieces.map(piece => validateSolid(piece, cad, oc, 'INVALID_SPLIT_BLOCK'));
      const splitVolumeMm3 = pieceVolumes.reduce((sum, value) => sum + value, 0);
      const blockVolumeMm3 = pieceVolumes[pieces.indexOf(block.piece)];

      phase = 'fillet';
      const rounded = createRoundedBlock(block, radius, fraction, knots, cad, oc, own);
      const roundedVolumeMm3 = validateSolid(rounded.rounded, cad, oc, 'INVALID_FILLET_BLOCK');

      phase = 'rejoin';
      const fuse = runBoolean(oc.BRepAlgoAPI_Fuse, rounded.rounded, pieces.filter(piece => piece !== block.piece),
        oc, own, 'REJOIN_FAILED');
      fuse.SimplifyResult(true, true, 1e-7);
      const result = oneSolid(wrap(fuse.Shape(), cad, own), cad, oc, own, 'RESULT_NOT_SINGLE_SOLID');
      const resultVolumeMm3 = validateSolid(result, cad, oc, 'INVALID_RESULT');
      const removedVolumeMm3 = sourceVolumeMm3 - resultVolumeMm3;
      const localRemovedMm3 = blockVolumeMm3 - roundedVolumeMm3;
      const volumeToleranceMm3 = Math.max(1e-6, sourceVolumeMm3 * 2e-8);
      if (!(removedVolumeMm3 > volumeToleranceMm3) ||
          Math.abs(removedVolumeMm3 - localRemovedMm3) > volumeToleranceMm3 ||
          Math.abs(splitVolumeMm3 - sourceVolumeMm3) > volumeToleranceMm3) {
        fail('MATERIAL_BALANCE_FAILED', '最终实体去料与隔离件的去料不一致。', {
          removedVolumeMm3, localRemovedMm3, volumeToleranceMm3,
        });
      }

      phase = 'verify';
      const finalFaces = result.faces.map(own);
      const faces = verifyFaces(sourceFaces, workingFaces, finalFaces, supports, protectedIds, split, rounded, fuse, cad, oc, own);
      const blendIds = outputFaceIds(finalFaces, descendants(fuse, rounded.generated, cad, own));
      if (blendIds.length !== 1 || finalFaces.length !== sourceFaces.length + 1 ||
          faces.some(item => item.resultFaceId === blendIds[0])) {
        fail('EXTRA_REJOIN_FACES', '拼合后须只新增一张圆角面且无端盖。', { blendIds });
      }
      const affectedFaces = supports.map(id => faces[id]);
      const measurements = measureBlend(result, finalFaces, blendIds[0], affectedFaces, segment, cad, oc, own);
      const output = result.clone();
      output.detailReport = {
        maxSectionRadiusErrorMm: measurements.sectionMetrics.maxMainRadiusErrorMm,
        radiusBasis: 'constant-middle-with-variable-ends',
        strategy: 'isolated-variable-radius-fillet', endTreatment: 'sharp-ends', endMode, transitionFraction: fraction,
        sourceEdgeIds: [edgeId], expandedEdgeIds: [], radiusMm: radius, affectedFaces,
        protectedFaces: protectedIds.map(id => faces[id]),
        verifiedUnchangedFaces: faces.filter(item => !supports.includes(item.faceId)),
        sourceVolumeMm3, resultVolumeMm3, removedVolumeMm3, localRemovedMm3, volumeToleranceMm3,
        segments: [{ from, to, sourceCurveParameters: domain, spineLengthMm: rounded.spineLengthMm, ...measurements }],
      };
      return output;
    });
  } catch (error) {
    throw Object.assign(new Error(error?.code ? error.message : '局部收尾圆角求解或验证失败。', { cause: error }), {
      code: error?.code || 'KERNEL_EXCEPTION',
      details: { phase, edgeId, from, to, endMode, ...error?.details },
    });
  }
}
