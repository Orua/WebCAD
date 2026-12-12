const LINEAR_TOLERANCE = 2e-5;
const CONSTRUCTION_TOLERANCE = 1e-7;
const ANGULAR_TOLERANCE = 1e-8;
const ARC_SAMPLES = [0.05, 0.2, 0.35, 0.5, 0.65, 0.8, 0.95];
const STATION_SAMPLES = [0, 0.125, 0.25, 0.375, 0.5, 0.625, 0.75, 0.875, 1];

const xyz = point => [point.X(), point.Y(), point.Z()];
const add = (a, b) => a.map((x, i) => x + b[i]);
const sub = (a, b) => a.map((x, i) => x - b[i]);
const scale = (a, k) => a.map(x => x * k);
const dot = (a, b) => a.reduce((sum, x, i) => sum + x * b[i], 0);
const cross = (a, b) => [
  a[1] * b[2] - a[2] * b[1],
  a[2] * b[0] - a[0] * b[2],
  a[0] * b[1] - a[1] * b[0],
];
const length = v => Math.hypot(...v);
const lerp = (first, last, t) => first + (last - first) * t;

function fail(code, message, details = {}) {
  throw Object.assign(new Error(message), { code, details });
}

function unit(v) {
  const magnitude = length(v);
  if (!(magnitude > 1e-14)) fail('DEGENERATE_GEOMETRY', '无法定义曲线切向或曲面法向。');
  return scale(v, 1 / magnitude);
}

function usingObjects(action) {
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
    if (raw.IsNull()) fail('EMPTY_SHAPE', '内核返回空拓扑。');
    return own(cad.cast(raw));
  } finally {
    raw.delete();
  }
}

function onFace(face, edge) {
  return usingObjects(own => face.edges.map(own).some(candidate => candidate.isSame(edge)));
}

function solveLinear(matrix, rhs) {
  const rows = matrix.map((row, i) => [...row, rhs[i]]);
  const n = rhs.length;
  for (let col = 0; col < n; col++) {
    let pivot = col;
    for (let i = col + 1; i < n; i++) {
      if (Math.abs(rows[i][col]) > Math.abs(rows[pivot][col])) pivot = i;
    }
    if (Math.abs(rows[pivot][col]) < 1e-13) return null;
    [rows[col], rows[pivot]] = [rows[pivot], rows[col]];
    const divisor = rows[col][col];
    for (let j = col; j <= n; j++) rows[col][j] /= divisor;
    for (let i = 0; i < n; i++) {
      if (i === col) continue;
      const factor = rows[i][col];
      for (let j = col; j <= n; j++) rows[i][j] -= factor * rows[col][j];
    }
  }
  return rows.map(row => row[n]);
}

function makeTracker(edge, faces, radius, oc, own) {
  const source = own(new oc.BRepAdaptor_Curve(edge.wrapped));
  const range = [source.FirstParameter(), source.LastParameter()];
  if (!range.every(Number.isFinite) || !(range[0] < range[1])) {
    fail('EDGE_RANGE_UNDEFINED', '所选边没有有限递增的参数范围。');
  }
  const surfaces = faces.map(face => own(new oc.BRepAdaptor_Surface(face.wrapped, false)));
  const pcurves = faces.map(face => own(new oc.BRepAdaptor_Curve2d(edge.wrapped, face.wrapped)));
  const signs = faces.map(face => face.orientation === 'backward' ? -1 : 1);
  const p = own(new oc.gp_Pnt());
  const vectors = Array.from({ length: 5 }, () => own(new oc.gp_Vec()));

  function edgeAt(t) {
    source.D1(t, p, vectors[0]);
    return { point: xyz(p), tangent: unit(xyz(vectors[0])) };
  }

  function offset(i, u, v) {
    surfaces[i].D2(u, v, p, ...vectors);
    const point = xyz(p);
    const [su, sv, suu, svv, suv] = vectors.map(xyz);
    const raw = cross(su, sv);
    const normal = scale(unit(raw), signs[i]);
    const normalFactor = signs[i] / length(raw);
    const derivative = d => scale(sub(d, scale(normal, dot(normal, d))), normalFactor);
    const nu = derivative(add(cross(suu, sv), cross(su, suv)));
    const nv = derivative(add(cross(suv, sv), cross(su, svv)));
    return {
      point, normal, nu, nv,
      center: sub(point, scale(normal, radius)),
      du: sub(su, scale(nu, radius)),
      dv: sub(sv, scale(nv, radius)),
    };
  }

  function station(parameter) {
    const at = edgeAt(parameter);
    const uvs = pcurves.flatMap(curve => usingObjects(keep => {
      const t = lerp(curve.FirstParameter(), curve.LastParameter(), (parameter - range[0]) / (range[1] - range[0]));
      const uv = keep(curve.Value(t));
      return [uv.X(), uv.Y()];
    }));
    const evaluate = ([u1, v1, u2, v2]) => {
      const a = offset(0, u1, v1), b = offset(1, u2, v2);
      const rawTangent = cross(a.normal, b.normal);
      const tangent = unit(rawTangent);
      const shift = sub(a.center, at.point);
      const residual = [...sub(a.center, b.center), dot(shift, tangent)];
      return { a, b, shift, tangent, rawTangent, residual, error: length(residual) };
    };
    let solution = uvs;
    let state = evaluate(solution);
    const seedError = Math.max(length(sub(state.a.point, at.point)), length(sub(state.b.point, at.point)));
    if (seedError > LINEAR_TOLERANCE) {
      fail('SUPPORT_SEAM_NOT_VERIFIED', '原边与支承面参数不对应。', { parameter, seedError });
    }
    for (let i = 0; i < 20 && state.error > 2e-11; i++) {
      const { a, b, shift, tangent, rawTangent, residual } = state;
      const matrix = a.du.map((_, axis) => [a.du[axis], a.dv[axis], -b.du[axis], -b.dv[axis]]);
      const derivative = d => dot(shift, sub(d, scale(tangent, dot(d, tangent)))) / length(rawTangent);
      matrix.push([
        dot(a.du, tangent) + derivative(cross(a.nu, b.normal)),
        dot(a.dv, tangent) + derivative(cross(a.nv, b.normal)),
        derivative(cross(a.normal, b.nu)), derivative(cross(a.normal, b.nv)),
      ]);
      const step = solveLinear(matrix, scale(residual, -1));
      if (!step) break;
      let accepted = false;
      for (const factor of [1, 0.5, 0.25, 0.125, 0.0625]) {
        const next = add(solution, scale(step, factor));
        const evaluated = evaluate(next);
        if (evaluated.error < state.error) {
          solution = next;
          state = evaluated;
          accepted = true;
          break;
        }
      }
      if (!accepted) break;
    }
    if (state.error > CONSTRUCTION_TOLERANCE) {
      fail('RADIUS_NOT_VERIFIED', '未能在原边站位收敛求得两个内偏置支承面的公共球心。', {
        parameter, offsetResidualMm: state.error,
      });
    }
    const { a, b } = state;
    const center = scale(add(a.center, b.center), 0.5);
    const contacts = [a.point, b.point];
    const normals = [a.normal, b.normal];
    // The common tangent to both regular offset sheets is the ball trajectory tangent.
    const normalA = unit(cross(a.du, a.dv)), normalB = unit(cross(b.du, b.dv));
    if (length(cross(normalA, normalB)) <= ANGULAR_TOLERANCE) {
      fail('DEGENERATE_GEOMETRY', '内偏置面在球心处相切，无法唯一确定连续球心轨迹。', { parameter });
    }
    let tangent = unit(cross(normalA, normalB));
    if (dot(tangent, at.tangent) < 0) tangent = scale(tangent, -1);
    const normalPlaneError = Math.max(...[at.point, ...contacts].map(point => Math.abs(dot(sub(point, center), tangent))));
    if (normalPlaneError > CONSTRUCTION_TOLERANCE) {
      fail('RADIUS_NOT_VERIFIED', '双接触点与球心轨迹法面不一致。', { parameter, normalPlaneError });
    }
    return { ...at, parameter, center, contacts, normals, contactUV: [solution.slice(0, 2), solution.slice(2)], centerTangent: tangent,
      offsetResidualMm: state.error, normalPlaneErrorMm: normalPlaneError };
  }

  return { source, range, edgeAt, station };
}

function sectionArc(station, radius) {
  const [a, b] = station.normals;
  const angle = Math.atan2(length(cross(a, b)), dot(a, b));
  if (!(angle > 1e-4 && angle < Math.PI - 1e-4)) {
    fail('DEGENERATE_GEOMETRY', '两个接触法向无法定义唯一短圆弧。', { parameter: station.parameter });
  }
  const direction = unit(sub(b, scale(a, dot(a, b))));
  return fraction => add(station.center,
    scale(add(scale(a, Math.cos(fraction * angle)), scale(direction, Math.sin(fraction * angle))), radius));
}

function sourceInfo(source, p, cad, oc, own) {
  const { edgeIds, radius, segments, protectedFaceIds = [], radiusMode } = p ?? {};
  if (!(source instanceof cad.Solid)) fail('INVALID_SOURCE', '滚动球圆角需要单个实体。');
  if (radiusMode !== 'rolling' || !Number.isFinite(radius) || radius <= 0 ||
      !Array.isArray(edgeIds) || edgeIds.length !== 1 ||
      !Array.isArray(segments) || segments.length === 0 || segments.length > 4) {
    fail('PARAM_SCHEMA_INVALID', '滚动球圆角需要一个边 ID、正半径与 1–4 个分离区间。');
  }
  for (const [i, interval] of segments.entries()) {
    if (!interval || !Number.isFinite(interval.from) || !Number.isFinite(interval.to) ||
        !(interval.from > (i ? segments[i - 1].to : 0) && interval.from < interval.to && interval.to < 1)) {
      fail('PARAM_SCHEMA_INVALID', '分段区间须递增、互不相接，并严格位于原边参数范围内。');
    }
  }
  const [edgeId] = edgeIds;
  const edges = source.edges.map(own), faces = source.faces.map(own);
  const edge = edges[edgeId];
  if (!Number.isInteger(edgeId) || !edge) fail('EDGE_NOT_FOUND', '所选原边不存在。', { edgeId });
  if (oc.BRep_Tool.Degenerated(edge.wrapped)) fail('DEGENERATE_EDGE', '所选原边退化。', { edgeId });
  if (!Array.isArray(protectedFaceIds) ||
      !Array.from(protectedFaceIds).every(id => Number.isInteger(id) && faces[id])) {
    fail('STALE_REFERENCE', '保护面编号无效。');
  }
  const supportIds = faces.flatMap((face, id) => onFace(face, edge) ? [id] : []);
  if (supportIds.length !== 2) fail('SUPPORT_NOT_MANIFOLD', '原边需要且只能邻接两个支承面。', { supportIds });
  if (supportIds.some(id => protectedFaceIds.includes(id))) {
    fail('PROTECTED_SUPPORT', '圆角需要修剪指定的保护面。', { supportIds, protectedFaceIds });
  }
  return { edge, edgeId, faces, supportIds, protectedFaceIds: [...new Set(protectedFaceIds)], radius, segments };
}

function planeAt(point, tangent, oc, own) {
  return own(new oc.gp_Pln(own(new oc.gp_Pnt(...point)), own(new oc.gp_Dir(...tangent))));
}

function planeSection(shape, plane, cad, oc, own) {
  const section = own(new oc.BRepAlgoAPI_Section());
  section.Init1(shape.wrapped);
  section.Init2(plane);
  section.Approximation(true);
  section.SetNonDestructive(true);
  section.Build();
  if (!section.IsDone() || section.HasErrors()) fail('RADIUS_NOT_VERIFIED', '内核无法构造截面交线。');
  const raw = section.Shape();
  if (raw.IsNull()) {
    raw.delete();
    return [];
  }
  return wrap(raw, cad, own).edges.map(own);
}

function nearestOnCurve(curve, point, own) {
  const first = curve.FirstParameter(), last = curve.LastParameter();
  const sampled = t => {
    const value = curve.Value(t);
    try {
      return length(sub(xyz(value), point));
    } finally {
      value.delete();
    }
  };
  const count = 24;
  const ts = Array.from({ length: count + 1 }, (_, i) => lerp(first, last, i / count));
  const distances = ts.map(sampled);
  const i = distances.indexOf(Math.min(...distances));
  let a = ts[Math.max(0, i - 1)], b = ts[Math.min(count, i + 1)];
  for (let j = 0; j < 68; j++) {
    const left = (2 * a + b) / 3, right = (a + 2 * b) / 3;
    if (sampled(left) < sampled(right)) b = right;
    else a = left;
  }
  const t = (a + b) / 2;
  const parameter = sampled(t) < distances[i] ? t : ts[i];
  return { parameter, gap: sampled(parameter), point: xyz(own(curve.Value(parameter))) };
}

function trimSupportSection(face, plane, from, to, cad, oc, own) {
  const matches = [];
  for (const edge of planeSection(face, plane, cad, oc, own)) {
    if (oc.BRep_Tool.Degenerated(edge.wrapped)) continue;
    const curve = own(new oc.BRepAdaptor_Curve(edge.wrapped));
    const a = nearestOnCurve(curve, from, own), b = nearestOnCurve(curve, to, own);
    if (Math.max(a.gap, b.gap) <= CONSTRUCTION_TOLERANCE) matches.push({ edge, a, b });
  }
  if (matches.length !== 1) {
    fail('SUPPORT_SEAM_NOT_VERIFIED', '法面中的两个接触边界无法在原支承面上唯一配对。', {
      sectionMatches: matches.length, supportType: face.geomType, from, to,
    });
  }
  const { edge, a, b } = matches[0];
  const data = oc.BRep_Tool.Curve(edge.wrapped);
  try {
    const builder = own(new oc.BRepBuilderAPI_MakeEdge(data.returnValue, a.parameter, b.parameter));
    if (!builder.IsDone()) fail('SUPPORT_SEAM_NOT_VERIFIED', '内核无法按接触端点裁切支承面截线。');
    return wrap(builder.Edge(), cad, own);
  } finally {
    data[Symbol.dispose]();
  }
}

function makeProfile(station, faces, radius, cad, oc, own) {
  const arcAt = sectionArc(station, radius);
  const [p, q] = station.contacts;
  const corner = station.point;
  const pToQ = own(cad.makeThreePointArc(p, arcAt(0.5), q));
  const plane = planeAt(station.center, station.centerTangent, oc, own);
  const qToCorner = trimSupportSection(faces[1], plane, q, corner, cad, oc, own);
  const cornerToP = trimSupportSection(faces[0], plane, corner, p, cad, oc, own);
  return completeWire([pToQ, qToCorner, cornerToP], cad, oc, own);
}

function asSolid(shape, cad, oc, own, code) {
  if (shape instanceof cad.Solid) return shape;
  if (!(shape instanceof cad.Compound) || shape.wrapped.NbChildren() !== 1) {
    fail(code, '预期单个闭合实体。');
  }
  const types = oc.TopAbs_ShapeEnum;
  const explorer = own(new oc.TopExp_Explorer(shape.wrapped, types.TopAbs_SOLID, types.TopAbs_SHAPE));
  if (!explorer.More() || explorer.Depth() !== 1) fail(code, '结果包含非实体成分。');
  const solid = wrap(explorer.Current(), cad, own);
  explorer.Next();
  if (explorer.More()) fail(code, '结果包含多个实体。');
  return solid;
}

function solidVolume(solid, cad, oc, code) {
  return usingObjects(own => {
    const analyzer = own(new oc.BRepCheck_Analyzer(solid.wrapped, true, false, false));
    const shells = Array.from(cad.iterTopo(solid.wrapped, 'shell'), own);
    if (!shells.length || !shells.every(shell => oc.BRep_Tool.IsClosed(shell)) || !analyzer.IsValid()) {
      fail(code, '实体未通过 OCCT 几何有效性及封壳检查。');
    }
    const properties = own(new oc.GProp_GProps());
    const integrationError = oc.BRepGProp.VolumePropertiesGK(solid.wrapped, properties, 1e-10, true, true, false, false, false);
    const volume = properties.Mass();
    if (!Number.isFinite(integrationError) || integrationError < 0 || !(volume > 0)) {
      fail('VOLUME_NOT_VERIFIED', '自适应积分未得到有效正体积。', { volume, integrationError });
    }
    return volume;
  });
}

function runBoolean(Operator, shape, tools, oc, own, code) {
  const operation = own(new Operator());
  const args = own(new oc.NCollection_List_TopoDS_Shape());
  const cutters = own(new oc.NCollection_List_TopoDS_Shape());
  own(args.Append(shape.wrapped));
  for (const tool of tools) own(cutters.Append(tool.wrapped));
  operation.SetArguments(args);
  operation.SetTools(cutters);
  operation.SetNonDestructive(true);
  operation.SetToFillHistory(true);
  operation.Build();
  if (!operation.IsDone() || operation.HasErrors()) fail(code, '切削布尔未完成。');
  return operation;
}


function rotateVector(v, axis, angle) {
  const cosine = Math.cos(angle), sine = Math.sin(angle);
  return add(add(scale(v, cosine), scale(cross(axis, v), sine)), scale(axis, dot(axis, v) * (1 - cosine)));
}

function exactSweep(stations, tracker, faces, radius, cad, oc, own) {
  const [first, last] = [stations[0], stations.at(-1)];
  const types = oc.GeomAbs_CurveType;
  const type = tracker.source.GetType();
  if (type !== types.GeomAbs_Line && type !== types.GeomAbs_Circle) {
    fail('RADIUS_NOT_VERIFIED', '支承面的通用样条包络当前无法保证无碎面地替换原闭合实体。', {
      geometricReason: 'non-analytic-track',
      offsetResidualMm: Math.max(...stations.map(station => station.offsetResidualMm)),
      normalPlaneErrorMm: Math.max(...stations.map(station => station.normalPlaneErrorMm)),
    });
  }

  const linear = type === types.GeomAbs_Line;
  const axis = linear ? null : own(own(tracker.source.Circle()).Axis());
  const location = linear ? null : xyz(own(axis.Location()));
  const direction = linear ? first.tangent : xyz(own(axis.Direction()));
  const rotationAngle = last.parameter - first.parameter;
  let maxTransportErrorMm = 0;
  for (const station of stations) {
    const angle = station.parameter - first.parameter;
    const delta = sub(station.point, first.point);
    const localize = point => linear ? add(point, delta)
      : add(location, rotateVector(sub(point, location), direction, angle));
    const targets = [station.point, station.center, ...station.contacts];
    const transported = [first.point, first.center, ...first.contacts].map(localize);
    maxTransportErrorMm = Math.max(maxTransportErrorMm,
      ...targets.map((point, i) => length(sub(point, transported[i]))));
  }
  if (maxTransportErrorMm > CONSTRUCTION_TOLERANCE) {
    fail('RADIUS_NOT_VERIFIED', '原边位置与双偏置的球心、接触线不共同满足平移或回转。', { geometricReason: 'non-transport', maxTransportErrorMm });
  }

  const profile = makeProfile(first, faces, radius, cad, oc, own);
  const section = own(cad.makeFace(profile));
  const sweep = linear
    ? own(new oc.BRepPrimAPI_MakePrism(section.wrapped, own(new oc.gp_Vec(...sub(last.point, first.point))), true, true))
    : own(new oc.BRepPrimAPI_MakeRevol(section.wrapped, axis, rotationAngle, true));
  if (!sweep.IsDone()) fail('NATIVE_FILLET_FAILED', '精确法面圆弧不能生成切削实体。');

  const arcMatches = section.edges.map(own).filter(edge => {
    const curve = own(new oc.BRepAdaptor_Curve(edge.wrapped));
    return endsAgree(curvePoints(curve, [0, 1], own), first.contacts) <= CONSTRUCTION_TOLERANCE;
  });
  if (arcMatches.length !== 1) fail('BLEND_FACE_NOT_ISOLATED', '法截面中未能唯一识别固定 R 圆弧。');
  const generated = sweep.Generated(arcMatches[0].wrapped);
  let blend;
  try {
    if (generated.Size() !== 1) fail('BLEND_FACE_NOT_ISOLATED', '法截面圆弧未生成唯一圆角面。');
    blend = wrap(generated.First(), cad, own);
  } finally {
    generated.delete();
  }
  const tool = asSolid(wrap(sweep.Shape(), cad, own), cad, oc, own, 'FILLET_NOT_SINGLE_SOLID');
  return { tool, blend, kind: linear ? 'translation' : 'revolution', maxTransportErrorMm };
}

function curvePoints(curve, fractions, own) {
  return fractions.map(fraction => xyz(own(curve.Value(lerp(curve.FirstParameter(), curve.LastParameter(), fraction)))));
}

function principalRadiusAt(surface, uv, radius, oc, own) {
  const point = own(new oc.gp_Pnt());
  const vectors = Array.from({ length: 5 }, () => own(new oc.gp_Vec()));
  surface.D2(...uv, point, ...vectors);
  const [u, v, uu, vv, uv2] = vectors.map(xyz);
  const n = unit(cross(u, v));
  const E = dot(u, u), F = dot(u, v), G = dot(v, v);
  const e = dot(uu, n), f = dot(uv2, n), g = dot(vv, n);
  const determinant = E * G - F * F;
  if (!(determinant > 1e-14 * E * G)) fail('SECTION_DEGENERATE', '圆角面导数退化。');
  const mean = (e * G - 2 * f * F + g * E) / (2 * determinant);
  const delta = Math.sqrt(Math.max(0, mean ** 2 - (e * g - f * f) / determinant));
  const radii = [mean + delta, mean - delta].map(curvature => 1 / Math.abs(curvature));
  const near = Math.abs(radii[0] - radius) < Math.abs(radii[1] - radius) ? radii[0] : radii[1];
  if (!Number.isFinite(near)) fail('SECTION_DEGENERATE', '圆角面无可测的主曲率。');
  return near;
}

function circleFit(points, tangent) {
  const [origin, middle, end] = [points[0], points[Math.floor(points.length / 2)], points.at(-1)];
  const w = sub(middle, origin), v = sub(end, origin);
  const u = unit(w), transverse = unit(cross(tangent, u));
  const x = length(w) / 2;
  const y = (dot(v, v) / 2 - x * dot(v, u)) / dot(v, transverse);
  if (!Number.isFinite(y)) fail('SECTION_DEGENERATE', '截面圆弧退化。');
  const center = add(origin, add(scale(u, x), scale(transverse, y)));
  const radius = Math.hypot(x, y);
  const circleResidualMm = Math.max(...points.map(point => Math.abs(length(sub(point, center)) - radius)));
  return { center, radius, circleResidualMm };
}

function endsAgree(actual, expected) {
  const gap = order => Math.max(...actual.map((point, i) => length(sub(point, expected[order[i]]))));
  return Math.min(gap([0, 1]), gap([1, 0]));
}

function measureSections(face, stations, radius, cad, oc) {
  return usingObjects(own => {
    const surface = own(new oc.BRepAdaptor_Surface(face.wrapped, true));
    const geometry = own(oc.BRep_Tool.Surface(face.wrapped));
    const measurements = stations.map(station => usingObjects(keep => {
      const plane = planeAt(station.center, station.centerTangent, oc, keep);
      const curves = planeSection(face, plane, cad, oc, keep)
        .filter(edge => !oc.BRep_Tool.Degenerated(edge.wrapped))
        .map(edge => keep(new oc.BRepAdaptor_Curve(edge.wrapped)));
      const candidates = curves.map(curve => {
        const endGap = endsAgree(curvePoints(curve, [0, 1], keep), station.contacts);
        return { curve, endGap };
      }).filter(candidate => candidate.endGap <= LINEAR_TOLERANCE);
      if (candidates.length !== 1 || curves.length !== 1) {
        fail('SECTION_OUTSIDE_TRIM', '最终圆角法截面未从一个接触点连续到另一接触点。', {
          parameter: station.parameter, sectionCount: curves.length, matchingSections: candidates.length,
        });
      }
      const { curve, endGap } = candidates[0];
      const points = curvePoints(curve, ARC_SAMPLES, keep);
      const fitted = circleFit(points, station.centerTangent);
      const principalRadii = points.map(coordinates => {
        const point = keep(new oc.gp_Pnt(...coordinates));
        const projection = keep(new oc.GeomAPI_ProjectPointOnSurf(point, geometry, 1e-10));
        if (!projection.NbPoints() || projection.LowerDistance() > LINEAR_TOLERANCE) {
          fail('RADIUS_NOT_VERIFIED', '法截面测点未能回查到圆角面。', { parameter: station.parameter });
        }
        const { U, V } = projection.LowerDistanceParameters();
        return principalRadiusAt(surface, [U, V], radius, oc, keep);
      });
      return {
        parameter: station.parameter,
        radiusMm: fitted.radius,
        circleResidualMm: fitted.circleResidualMm,
        centerErrorMm: length(sub(fitted.center, station.center)),
        contactEndpointErrorMm: endGap,
        maxPrincipalRadiusDeviationMm: Math.max(...principalRadii.map(value => Math.abs(value - radius))),
      };
    }));
    const maxSectionRadiusErrorMm = Math.max(...measurements.map(item => Math.abs(item.radiusMm - radius)));
    const maxPrincipalRadiusDeviationMm = Math.max(...measurements.map(item => item.maxPrincipalRadiusDeviationMm));
    const maxSectionCenterErrorMm = Math.max(...measurements.map(item => item.centerErrorMm));
    const maxSectionFitResidualMm = Math.max(...measurements.map(item => item.circleResidualMm));
    if (Math.max(maxSectionRadiusErrorMm, maxPrincipalRadiusDeviationMm, maxSectionCenterErrorMm, maxSectionFitResidualMm) > 1e-5) {
      fail('RADIUS_NOT_VERIFIED', '最终圆角的球心、法截面或主曲率半径超差。', {
        maxSectionRadiusErrorMm, maxPrincipalRadiusDeviationMm, maxSectionCenterErrorMm, maxSectionFitResidualMm,
      });
    }
    return { method: 'BREP intersection with the ball trajectory normal planes', measurements,
      maxSectionRadiusErrorMm, maxPrincipalRadiusDeviationMm, maxSectionCenterErrorMm, maxSectionFitResidualMm };
  });
}

function traceFaces(before, after, supportIds, protectedIds, descendants, oc) {
  return before.map((face, faceId) => {
    const lineage = descendants(face);
    const resultFaceId = lineage.length === 1 ? after.findIndex(item => item.isSame(lineage[0])) : -1;
    const support = supportIds.includes(faceId);
    const code = protectedIds.includes(faceId) ? 'PROTECTED_FACE_CHANGED' : 'SOURCE_FACE_CHANGED';
    if (resultFaceId < 0) {
      fail(code, '支承面之外的边界或支承面谱系发生变化。', { faceId, resultFaceId, descendants: lineage.length });
    }
    const beforeAreaMm2 = area(face, oc);
    const afterAreaMm2 = area(after[resultFaceId], oc);
    if (support && !(afterAreaMm2 < beforeAreaMm2)) {
      fail('SOURCE_FACE_CHANGED', '支承面没有按预期修剪。', { faceId, beforeAreaMm2, afterAreaMm2 });
    }
    const metrics = !support ? unchangedFace(face, after[resultFaceId], beforeAreaMm2, afterAreaMm2, oc, code, faceId) : {};
    return { faceId, resultFaceId, lineage: support ? 'trimmed' : 'unchanged', beforeAreaMm2, afterAreaMm2, ...metrics };
  });
}

function traceStops(stations, stopEdges, faces, blendFaceId, supportFaces, edges, oc, own) {
  if (stopEdges.length !== 2) fail('EXTRA_REJOIN_FACES', '每段只应有两条终止圆弧。');
  return [stations[0], stations.at(-1)].map((station, endpoint) => {
    const hits = stopEdges.filter(edge => usingObjects(keep => {
      const curve = keep(new oc.BRepAdaptor_Curve(edge.wrapped));
      const samples = curvePoints(curve, [0, 0.5, 1], keep);
      return endsAgree([samples[0], samples[2]], station.contacts) <= LINEAR_TOLERANCE
        && samples.every(point => Math.abs(dot(sub(point, station.point), station.centerTangent)) <= LINEAR_TOLERANCE);
    }));
    if (hits.length !== 1) fail('SEGMENT_NOT_ISOLATED', '终止圆弧未落在指定原边参数的球心法面。', { endpoint });
    const stop = hits[0];
    const caps = faces.flatMap((face, id) => id !== blendFaceId && onFace(face, stop) ? [id] : []);
    if (caps.length !== 1 || faces[caps[0]].geomType !== 'PLANE') {
      fail('EXTRA_REJOIN_FACES', '终止圆弧未邻接唯一平面端盖。', { endpoint, caps });
    }
    const [capFaceId] = caps;
    const capEdges = faces[capFaceId].edges.map(own);
    const cornerGap = Math.min(...capEdges.flatMap(edge => {
      const curve = own(new oc.BRepAdaptor_Curve(edge.wrapped));
      return curvePoints(curve, [0, 1], own).map(point => length(sub(point, station.point)));
    }));
    if (capEdges.length !== 3 || cornerGap > LINEAR_TOLERANCE ||
        !supportFaces.every(face => capEdges.some(edge => onFace(face, edge)))) {
      fail('SEGMENT_NOT_ISOLATED', '端盖边界未同时连接两个支承面及选定原边位置。', {
        endpoint, capFaceId, cornerGap,
      });
    }
    return { parameter: station.parameter, point: station.point, center: station.center,
      tangent: station.centerTangent, cornerErrorMm: cornerGap, capFaceId,
      resultEdgeId: edges.findIndex(edge => edge.isSame(stop)) };
  });
}

function resultSegment(record, tracker, affectedFaces, faces, edges, descendants, radius, cad, oc, own) {
  const history = descendants(record.blend);
  const blendFaceId = history.length === 1 ? faces.findIndex(face => face.isSame(history[0])) : -1;
  if (blendFaceId < 0) fail('BLEND_HISTORY_LOST', '最终实体无唯一的滚动圆角面。', { descendants: history.length });
  const blend = faces[blendFaceId];
  const boundary = blend.edges.map(own);
  const supports = affectedFaces.map(({ resultFaceId }) => faces[resultFaceId]);
  const seamEdges = supports.map((support, i) => {
    const shared = boundary.filter(edge => onFace(support, edge));
    if (shared.length !== 1) {
      fail('SUPPORT_SEAM_NOT_VERIFIED', '圆角面未沿唯一连续接触线连接支承面。', {
        sourceFaceId: affectedFaces[i].faceId, contactEdgeCount: shared.length,
      });
    }
    return shared[0];
  });
  const resultEdgeIds = boundary.map(edge => edges.findIndex(candidate => candidate.isSame(edge)));
  if (resultEdgeIds.includes(-1)) fail('BLEND_HISTORY_LOST', '最终圆角边编号无法追溯。');
  const seams = seamEdges.map((edge, i) => usingObjects(keep => {
    const curve = keep(new oc.BRepAdaptor_Curve(edge.wrapped));
    const contactTrackErrorMm = Math.max(...record.stations.map(station =>
      nearestOnCurve(curve, station.contacts[i], keep).gap));
    const { maxNormalErrorDeg, maxGapMm } = measureSeam(edge, blend, supports[i], oc);
    const metrics = { sourceFaceId: affectedFaces[i].faceId, resultEdgeId: edges.findIndex(item => item.isSame(edge)),
      maxNormalErrorDeg, maxGapMm, contactTrackErrorMm };
    if (maxNormalErrorDeg > 0.1 || Math.max(maxGapMm, contactTrackErrorMm) > LINEAR_TOLERANCE) {
      fail('SEAM_NOT_TANGENT', '最终接触线的切向、间隙或双偏置位置超差。', metrics);
    }
    return metrics;
  }));
  const endpoints = traceStops(record.stations, boundary.filter(edge => !seamEdges.some(seam => seam.isSame(edge))),
    faces, blendFaceId, supports, edges, oc, own);
  const sectionMetrics = measureSections(blend, record.stations.slice(1, -1), radius, cad, oc);
  return { ...record.interval, sourceCurveParameters: [...tracker.range], blendFaceId, resultEdgeIds, endpoints, seams,
    maxNormalSeamErrorDeg: Math.max(...seams.map(seam => seam.maxNormalErrorDeg)),
    sectionMetrics, maxTransportErrorMm: record.maxTransportErrorMm,
    maxSectionRadiusErrorMm: sectionMetrics.maxSectionRadiusErrorMm,
    maxPrincipalRadiusDeviationMm: sectionMetrics.maxPrincipalRadiusDeviationMm,
    maxOffsetResidualMm: Math.max(...record.stations.map(s => s.offsetResidualMm)),
    maxNormalPlaneErrorMm: Math.max(...record.stations.map(s => s.normalPlaneErrorMm)),
  };
}

function retainedSharpEdges(tracker, segments, faces, edges, oc, own) {
  const retained = faces[0].edges.map(own).filter(edge => onFace(faces[1], edge));
  const curves = retained.map(edge => own(new oc.BRepAdaptor_Curve(edge.wrapped)));
  const stops = segments.flatMap(segment => segment.endpoints.map(endpoint => endpoint.parameter));
  const boundaries = [tracker.range[0], ...stops, tracker.range[1]];
  const outside = [];
  if (retained.length !== segments.length + 1) {
    fail('SEGMENT_NOT_ISOLATED', '原锐边在选区外的分段数量不一致。', { retainedEdgeCount: retained.length });
  }
  for (let i = 0; i < boundaries.length - 1; i += 2) {
    const [from, to] = boundaries.slice(i, i + 2);
    const expected = [0, 0.25, 0.5, 0.75, 1].map(t => tracker.edgeAt(lerp(from, to, t)).point);
    const matches = curves.flatMap((curve, j) => {
      const actual = curvePoints(curve, [0, 1], own);
      if (endsAgree(actual, [expected[0], expected.at(-1)]) > LINEAR_TOLERANCE) return [];
      const maxGapMm = Math.max(...expected.map(point => nearestOnCurve(curve, point, own).gap));
      return maxGapMm <= LINEAR_TOLERANCE ? [{ resultEdgeId: edges.findIndex(edge => edge.isSame(retained[j])), maxGapMm }] : [];
    });
    if (matches.length !== 1 || matches[0].resultEdgeId < 0) {
      fail('SEGMENT_NOT_ISOLATED', '选区外的原锐边未能按原参数唯一回查。', { from, to, matches });
    }
    outside.push({ sourceCurveParameters: [from, to], ...matches[0] });
  }
  if (new Set(outside.map(item => item.resultEdgeId)).size !== retained.length) {
    fail('SEGMENT_NOT_ISOLATED', '多个原锐边参数区间指向同一个结果边。');
  }
  return outside;
}

// Interpolate colocated values and first and second derivatives with quintic
// Bezier pieces. The derivatives here are with respect to one uniform span.
function quintic(values) {
  function derivative(i) {
    const a = add(values[i - 2], scale(values[i - 1], -8));
    const b = add(scale(values[i + 1], 8), scale(values[i + 2], -1));
    return scale(add(a, b), 1 / 12);
  }
  function second(i) {
    const a = add(scale(add(values[i - 2], values[i + 2]), -1), scale(add(values[i - 1], values[i + 1]), 16));
    return scale(sub(a, scale(values[i], 30)), 1 / 12);
  }
  const poles = [values[2]];
  for (let i = 2; i + 3 < values.length; i++) {
    const a = values[i], b = values[i + 1];
    const next = add(a, scale(derivative(i), 1 / 5));
    const prior = sub(b, scale(derivative(i + 1), 1 / 5));
    const next2 = add(sub(scale(next, 2), a), scale(second(i), 1 / 20));
    const prior2 = add(sub(scale(prior, 2), b), scale(second(i + 1), 1 / 20));
    poles.push(next, next2, prior2, prior, b);
  }
  return poles;
}

function array1(Type, values, own) {
  const object = own(new Type(1, values.length));
  values.forEach((value, i) => object.SetValue(i + 1, value));
  return object;
}

function trackKnots(spans, oc, own) {
  return [
    array1(oc.NCollection_Array1_double, Array.from({length: spans + 1}, (_,i) => i / spans), own),
    array1(oc.NCollection_Array1_int, Array.from({length: spans + 1}, (_,i) => i === 0 || i === spans ? 6 : 5), own),
  ];
}

function buildEnvelope(stations, radius, spans, cad, oc, own) {
  const circlePoles = stations.map(station => {
    const [a, b] = station.normals;
    const w = Math.sqrt((1 + dot(a, b)) / 2);
    const mid = add(station.center, scale(unit(add(a, b)), radius / w));
    return [[...station.contacts[0],1], [...scale(mid, w),w], [...station.contacts[1],1]];
  });
  const rows = [0, 1, 2].map(i => quintic(circlePoles.map(poles => poles[i])));
  const poles = own(new oc.NCollection_Array2_gp_Pnt(1, 3, 1, rows[0].length));
  const weights = own(new oc.NCollection_Array2_double(1, 3, 1, rows[0].length));
  rows.forEach((row, i) => row.forEach(([x,y,z,w], j) => usingObjects(keep => {
    poles.SetValue(i+1,j+1,keep(new oc.gp_Pnt(x/w,y/w,z/w)));
    weights.SetValue(i+1,j+1,w);
  })));
  const arcKnots = array1(oc.NCollection_Array1_double,[0,1],own);
  const arcMults = array1(oc.NCollection_Array1_int,[3,3],own);
  const [vKnots,vMults] = trackKnots(spans,oc,own);
  const surface = own(new oc.Geom_BSplineSurface(poles,weights,arcKnots,vKnots,arcMults,vMults,2,5,false,false));
  const builder = own(new oc.BRepBuilderAPI_MakeFace(surface,0,1,0,1,1e-8));
  if (!builder.IsDone()) fail('BLEND_FACE_NOT_ISOLATED','无法创建有理圆弧包络面。');
  return wrap(builder.Face(),cad,own);
}

function edgeOnSurface(pcurve, surface, first, last, cad, oc, own) {
  const op = own(new oc.BRepBuilderAPI_MakeEdge(pcurve,surface,first,last));
  if (!op.IsDone()) fail('SUPPORT_SEAM_NOT_VERIFIED','无法构造支承面参数边。');
  const edge = wrap(op.Edge(),cad,own);
  if (!oc.BRepLib.BuildCurve3d(edge.wrapped,1e-9,oc.GeomAbs_Shape.GeomAbs_C1,12,384)) {
    fail('SUPPORT_SEAM_NOT_VERIFIED','无法恢复支承面参数边的三维曲线。');
  }
  return edge;
}

function makeContact(stations,supportIndex,surface,spans,cad,oc,own) {
  const uv = quintic(stations.map(station => station.contactUV[supportIndex]));
  const poles = array1(oc.NCollection_Array1_gp_Pnt2d, uv.map(([u,v]) => own(new oc.gp_Pnt2d(u,v))), own);
  const [knots,mults] = trackKnots(spans,oc,own);
  const curve = own(new oc.Geom2d_BSplineCurve(poles,knots,mults,5,false));
  return edgeOnSurface(curve,surface,0,1,cad,oc,own);
}

function pcurveOnFace(edge,face,oc,create) {
  return usingObjects(own => {
    const pcurve = own(new oc.BRepAdaptor_Curve2d(edge.wrapped,face.wrapped));
    return create(own(pcurve.Curve()),pcurve.FirstParameter(),pcurve.LastParameter());
  });
}

function capSide(station,support,face,surface,cad,oc,own) {
  const plane = planeAt(station.center,station.centerTangent,oc,own);
  const op = own(new oc.BRepAlgoAPI_Section());
  op.Init1(face.wrapped);
  op.Init2(plane);
  op.Approximation(true);
  op.ComputePCurveOn1(true);
  op.SetNonDestructive(true);
  op.Build();
  if (!op.IsDone() || op.HasErrors()) fail('SEGMENT_NOT_ISOLATED','无法与原支承面求端界截线。');
  const edges = wrap(op.Shape(),cad,own).edges.map(own);
  for (const edge of edges) {
    if (oc.BRep_Tool.Degenerated(edge.wrapped)) continue;
    const curve = own(new oc.BRepAdaptor_Curve(edge.wrapped));
    const start = nearestOnCurve(curve,station.point,own);
    const end = nearestOnCurve(curve,station.contacts[support],own);
    if (Math.max(start.gap,end.gap) <= 1e-7) {
      return pcurveOnFace(edge,face,oc,pcurve => edgeOnSurface(pcurve,surface,start.parameter,end.parameter,cad,oc,own));
    }
  }
  fail('SEGMENT_NOT_ISOLATED','终止法面上的接触点与原边未由同一支承截线连接。');
}

function completeWire(edges,cad,oc,own) {
  const list = own(new oc.NCollection_List_TopoDS_Shape());
  for (const edge of edges) own(list.Append(edge.wrapped));
  const op = own(new oc.BRepBuilderAPI_MakeWire());
  op.Add(list);
  if (!op.IsDone() || op.Error() !== oc.BRepBuilderAPI_WireError.BRepBuilderAPI_WireDone) {
    fail("SUPPORT_SEAM_NOT_VERIFIED","局部替换线框包含断边。",{count:edges.length,error:op.Error().value});
  }
  const wire=wrap(op.Wire(),cad,own);
  if (!oc.BRep_Tool.IsClosed(wire.wrapped)) fail("SUPPORT_SEAM_NOT_VERIFIED","局部替换线框未闭合。");
  return wire;
}

export function supportReplacement(face, originalEdge, surface, replacementEdges, cad, oc, own) {
  const outerWire = wrap(oc.BRepTools.OuterWire(face.wrapped),cad,own);
  const outer = outerWire.edges.map(own);
  if (outer.filter(edge => edge.isSame(originalEdge)).length !== 1) {
    fail('SUPPORT_SEAM_NOT_VERIFIED','所选边不在唯一支承面外环上。');
  }
  const edges = outer.flatMap(edge => edge.isSame(originalEdge) ? replacementEdges : [edge]);
  const wire = completeWire(edges,cad,oc,own);
  const builder = own(new oc.BRepBuilderAPI_MakeFace(surface,wire.wrapped,true));
  for (const hole of face.wires.map(own).filter(wire=>!wire.isSame(outerWire))) builder.Add(hole.wrapped);
  if (!builder.IsDone()) fail('SUPPORT_SEAM_NOT_VERIFIED','无法重建修剪后的支承面。');
  const replacement = wrap(builder.Face(),cad,own);
  replacement.wrapped.Orientation(face.wrapped.Orientation());
  return replacement;
}

function stopFace(station, sides, envelope, cad, oc, own) {
  const arc = envelope.edges.map(own).find(edge => {
    const curve = own(new oc.BRepAdaptor_Curve(edge.wrapped));
    return [curve.FirstParameter(),curve.LastParameter()].every(t => {
      const p = xyz(own(curve.Value(t)));
      return station.contacts.some(q=>length(sub(q,p)) < 1e-8);
    });
  });
  if (!arc) fail('SEGMENT_NOT_ISOLATED','无法识别滚动包络的终止圆弧。');
  const plane = planeAt(station.center,station.centerTangent,oc,own);
  const wire = completeWire([arc,...sides],cad,oc,own);
  const builder = own(new oc.BRepBuilderAPI_MakeFace(plane,wire.wrapped,true));
  if (!builder.IsDone()) fail('SEGMENT_NOT_ISOLATED','无法构造圆角平面端盖。');
  return wrap(builder.Face(),cad,own);
}

function sewFaces(faces,cad,oc,own) {
  const sewing = own(new oc.BRepBuilderAPI_Sewing(1e-6, true, true, false, false));
  for (const face of faces) sewing.Add(face.wrapped);
  sewing.Perform();
  if (sewing.NbFreeEdges() || sewing.NbMultipleEdges()) fail('INVALID_RESULT','替换面边界未缝成闭壳。',{ freeEdges: sewing.NbFreeEdges(), multipleEdges: sewing.NbMultipleEdges() });
  const shell = wrap(sewing.SewedShape(),cad,own);
  if (!(shell instanceof cad.Shell) || !oc.BRep_Tool.IsClosed(shell.wrapped)) {
    fail('INVALID_RESULT','局部换面后未得到单一闭壳。');
  }
  const op = own(new oc.BRepBuilderAPI_MakeSolid(shell.wrapped));
  const solid = wrap(op.Solid(),cad,own);
  if (!oc.BRepLib.OrientClosedSolid(solid.wrapped)) fail('INVALID_RESULT','换面实体无法一致定向。');
  return {solid,sewing};
}



function unchangedFace(before, after, areaBefore, areaAfter, oc, code, faceId) {
  if (before.isSame(after)) return { boundaryErrorMm: 0, perimeterErrorMm: 0, sameTopology: true };
  return usingObjects(own => {
    const boundary = [before, after].map(face => face.edges.map(own));
    const curves = boundary.map(edges => edges.map(edge => own(new oc.BRepAdaptor_Curve(edge.wrapped))));
    const perimeter = boundary.map(edges => edges.reduce((sum, edge) => sum + edge.length, 0));
    const perimeterErrorMm = Math.abs(perimeter[0] - perimeter[1]);
    const matched = new Set();
    let boundaryErrorMm = 0;
    if (curves[0].length !== curves[1].length || before.geomType !== after.geomType ||
        Math.abs(areaBefore - areaAfter) > Math.max(2e-6, areaBefore * 2e-7) || perimeterErrorMm > LINEAR_TOLERANCE) {
      fail(code, '换面改变了非支承面的曲面类型、面积或边界拓扑。', { faceId, perimeterErrorMm });
    }
    const fractions = [0, 0.2, 0.4, 0.6, 0.8, 1];
    for (const original of curves[0]) {
      const points = curvePoints(original, fractions, own);
      const matches = curves[1].flatMap((candidate, i) => {
        const reverse = curvePoints(candidate, fractions, own);
        if (endsAgree([points[0], points.at(-1)], [reverse[0], reverse.at(-1)]) > LINEAR_TOLERANCE) return [];
        const gap = Math.max(...points.map(point => nearestOnCurve(candidate, point, own).gap),
          ...reverse.map(point => nearestOnCurve(original, point, own).gap));
        return gap <= LINEAR_TOLERANCE ? [{ i, gap }] : [];
      }).filter(item => !matched.has(item.i));
      if (matches.length !== 1) fail(code, '换面后非支承面边界未能唯一回查。', { faceId });
      matched.add(matches[0].i);
      boundaryErrorMm = Math.max(boundaryErrorMm, matches[0].gap);
    }
    const surfaces = [before, after].map(face => own(new oc.BRepAdaptor_Surface(face.wrapped, true)));
    const uvRange = surface => [surface.FirstUParameter(), surface.LastUParameter(), surface.FirstVParameter(), surface.LastVParameter()];
    const [a, b] = surfaces.map(uvRange);
    if (a.some((value, i) => Math.abs(value - b[i]) > LINEAR_TOLERANCE)) {
      fail(code, '换面后非支承面的参数裁剪范围变化。', { faceId });
    }
    for (const u of [0.2, 0.5, 0.8]) {
      for (const v of [0.2, 0.5, 0.8]) {
        const first = xyz(own(surfaces[0].Value(lerp(a[0], a[1], u), lerp(a[2], a[3], v))));
        const second = xyz(own(surfaces[1].Value(lerp(b[0], b[1], u), lerp(b[2], b[3], v))));
        if (length(sub(first, second)) > LINEAR_TOLERANCE) fail(code, '换面后非支承面的几何位置变化。', { faceId });
      }
    }
    return { boundaryErrorMm, perimeterErrorMm, sameTopology: false };
  });
}

function interpolationStations(tracker, from, to, spans) {
  const interpolate = i => lerp(from, to, i / spans);
  const stations = Array.from({ length: spans + 5 }, (_, i) => {
    const t = interpolate(i - 2);
    return t >= tracker.range[0] && t <= tracker.range[1] ? tracker.station(t) : null;
  });
  const extrapolate = (points, x) => points[0].map((_, axis) => {
    return points.reduce((sum, point, i) => {
      const coefficient = points.reduce((product, __, j) => j === i ? product : product * (x - j) / (i - j), 1);
      return sum + coefficient * point[axis];
    }, 0);
  });
  const substitute = (index, start) => {
    if (stations[index]) return;
    const samples = stations.slice(start, start + 5);
    const field = pick => extrapolate(samples.map(pick), index - start);
    stations[index] = {
      center: field(sample => sample.center),
      contacts: [0, 1].map(i => field(sample => sample.contacts[i])),
      normals: [0, 1].map(i => unit(field(sample => sample.normals[i]))),
      contactUV: [0, 1].map(i => field(sample => sample.contactUV[i])),
    };
  };
  substitute(0, 2);
  substitute(1, 2);
  substitute(spans + 3, spans - 2);
  substitute(spans + 4, spans - 2);
  return stations;
}

function buildLocalSurface(surface, edges, cad, oc, own) {
  const wire = completeWire(edges, cad, oc, own);
  const builder = own(new oc.BRepBuilderAPI_MakeFace(surface, wire.wrapped, true));
  if (!builder.IsDone()) fail('SUPPORT_SEAM_NOT_VERIFIED', '无法构造此次去料的支承面片。');
  return wrap(builder.Face(), cad, own);
}

function buildReplacements(source, info, cad, oc, own) {
  // Sewing can update subshape tolerances. Perform it exclusively on a geometry copy.
  const transform = own(new oc.BRepBuilderAPI_Transform(source.wrapped, own(new oc.gp_Trsf()), true, false));
  const working = wrap(transform.Shape(), cad, own);
  if (!(working instanceof cad.Solid)) fail('INVALID_SOURCE', '无法获得用于局部换面的工作实体。');
  const edge = wrap(transform.ModifiedShape(info.edge.wrapped), cad, own);
  const inputFaces = info.faces.map(face => {
    const copy = wrap(transform.ModifiedShape(face.wrapped), cad, own);
    copy.wrapped.Orientation(face.wrapped.Orientation());
    return copy;
  });
  const supportFaces = info.supportIds.map(id => inputFaces[id]);
  const tracker = makeTracker(edge, supportFaces, info.radius, oc, own);
  const surfaces = supportFaces.map(face => own(oc.BRep_Tool.Surface(face.wrapped)));
  const patchSpans = 64;
  const records = info.segments.map(interval => {
    const from = lerp(...tracker.range, interval.from), to = lerp(...tracker.range, interval.to);
    const samples = interpolationStations(tracker, from, to, patchSpans);
    const ends = [samples[2], samples.at(-3)];
    const stations = [ends[0], ...[0.125, 0.2, 0.31, 0.48, 0.63, 0.8, 0.9].map(t =>
      tracker.station(lerp(from, to, t))), ends[1]];
    const blend = buildEnvelope(samples, info.radius, patchSpans, cad, oc, own);
    const contacts = surfaces.map((surface, i) => makeContact(samples, i, surface, patchSpans, cad, oc, own));
    const sides = ends.map(station => supportFaces.map((face, i) => capSide(station, i, face, surfaces[i], cad, oc, own)));
    const caps = ends.map((station, i) => stopFace(station, sides[i], blend, cad, oc, own));
    return { blend, interval, stations, contacts, sides, caps, materialFaces: [] };
  });

  const replacements = supportFaces.map((face, i) => {
    return pcurveOnFace(edge, face, oc, (curve, first, last) => {
      const pcurveParameter = t => lerp(first, last, t);
      const ranges = [0, ...info.segments.flatMap(interval => [interval.from, interval.to]), 1];
      const inserted = [];
      for (const [j, record] of records.entries()) {
        const [head, start, end] = ranges.slice(2 * j, 2 * j + 3).map(pcurveParameter);
        const trimmed = edgeOnSurface(curve, surfaces[i], head, start, cad, oc, own);
        const central = edgeOnSurface(curve, surfaces[i], start, end, cad, oc, own);
        const localEdges = [...record.sides.map(sides => sides[i]), record.contacts[i]];
        record.materialFaces.push(buildLocalSurface(surfaces[i], [central, ...localEdges], cad, oc, own));
        inserted.push(trimmed, ...localEdges);
      }
      inserted.push(edgeOnSurface(curve, surfaces[i], pcurveParameter(ranges.at(-2)), last, cad, oc, own));
      return supportReplacement(face, edge, surfaces[i], inserted, cad, oc, own);
    });
  });

  function sewOnCopies(faces) {
    return faces.map(face => {
      const copy = own(new oc.BRepBuilderAPI_Transform(face.wrapped, own(new oc.gp_Trsf()), true, false));
      return wrap(copy.Shape(), cad, own);
    });
  }

  for (const record of records) {
    // Sew the complementary local stock separately, with separate topology.
    const pieces = sewOnCopies([...record.materialFaces, record.blend, ...record.caps]);
    const removed = sewFaces(pieces, cad, oc, own).solid;
    record.volume = solidVolume(removed, cad, oc, 'INVALID_FILLET_BLOCK');
  }
  const allFaces = inputFaces.map((face, i) => replacements[info.supportIds.indexOf(i)] ?? face);
  const { solid, sewing } = sewFaces([...allFaces, ...records.flatMap(record => [record.blend, ...record.caps])], cad, oc, own);
  const ids = new Map(info.faces.map((face, i) => [face, allFaces[i]]));
  const descendants = shape => {
    const workingFace = ids.get(shape) ?? shape;
    return [sewing.IsModified(workingFace.wrapped) ? wrap(sewing.Modified(workingFace.wrapped), cad, own) : workingFace];
  };
  return { solid, descendants, records, tracker, trajectory: 'spatial' };
}

function buildSweeps(source, info, cad, oc, own) {
  const { edge, faces, supportIds, radius, segments } = info;
  const supportFaces = supportIds.map(id => faces[id]);
  const tracker = makeTracker(edge, supportFaces, radius, oc, own);
  const types = oc.GeomAbs_CurveType;
  if (![types.GeomAbs_Line, types.GeomAbs_Circle].includes(tracker.source.GetType())) {
    return buildReplacements(source, info, cad, oc, own);
  }

  let records;
  try {
    records = segments.map(interval => {
      const stations = STATION_SAMPLES.map(fraction =>
        tracker.station(lerp(...tracker.range, lerp(interval.from, interval.to, fraction))));
      const sweep = exactSweep(stations, tracker, supportFaces, radius, cad, oc, own);
      const volume = solidVolume(sweep.tool, cad, oc, 'INVALID_FILLET_BLOCK');
      return { ...sweep, stations, interval, volume };
    });
  } catch (error) {
    if (error.details?.geometricReason === 'non-transport') return buildReplacements(source, info, cad, oc, own);
    throw error;
  }
  const cut = runBoolean(oc.BRepAlgoAPI_Cut, source, records.map(sweep => sweep.tool), oc, own, 'REJOIN_FAILED');
  const solid = asSolid(wrap(cut.Shape(), cad, own), cad, oc, own, 'RESULT_NOT_SINGLE_SOLID');
  return { solid, records, tracker, trajectory: records[0].kind, descendants: face => modifiedFaces(cut, face, cad, own) };
}

export function rollingSegment(source, p, cad, oc) {
  let phase = 'source';
  let activeInterval;
  try {
    return usingObjects(own => {
      const info = sourceInfo(source, p, cad, oc, own);
      const { edgeId, faces, supportIds, protectedFaceIds, radius } = info;
      const sourceVolumeMm3 = solidVolume(source, cad, oc, 'INVALID_SOURCE');

      phase = 'construct';
      const { solid, descendants, records, tracker, trajectory } = buildSweeps(source, info, cad, oc, own);
      const resultVolumeMm3 = solidVolume(solid, cad, oc, 'INVALID_RESULT');
      const removedVolumeMm3 = sourceVolumeMm3 - resultVolumeMm3;
      const cutterVolumeMm3 = records.reduce((sum, record) => sum + record.volume, 0);
      const volumeToleranceMm3 = Math.max(1e-7, Math.min(cutterVolumeMm3 * 1e-5, sourceVolumeMm3 * 2e-8));
      if (removedVolumeMm3 <= volumeToleranceMm3 || Math.abs(removedVolumeMm3 - cutterVolumeMm3) > volumeToleranceMm3) {
        fail('MATERIAL_BALANCE_FAILED', '最终去料与独立测量的局部刀具体积不一致。', {
          sourceVolumeMm3, resultVolumeMm3, removedVolumeMm3, cutterVolumeMm3, volumeToleranceMm3,
        });
      }

      phase = 'verify';
      const resultFaces = solid.faces.map(own), resultEdges = solid.edges.map(own);
      const lineage = traceFaces(faces, resultFaces, supportIds, protectedFaceIds, descendants, oc);
      const affectedFaces = supportIds.map(id => lineage[id]);
      const protectedFaces = protectedFaceIds.map(id => lineage[id]);
      const segments = records.map(record => {
        activeInterval = record.interval;
        return resultSegment(record, tracker, affectedFaces, resultFaces, resultEdges, descendants, radius, cad, oc, own);
      });
      activeInterval = undefined;
      const mappedFaces = new Set([
        ...lineage.map(face => face.resultFaceId),
        ...segments.flatMap(segment => [segment.blendFaceId, ...segment.endpoints.map(endpoint => endpoint.capFaceId)]),
      ]);
      if (mappedFaces.size !== resultFaces.length || resultFaces.length !== faces.length + 3 * segments.length) {
        fail('EXTRA_REJOIN_FACES', '减材结果出现未追溯的局部面或退化分面。');
      }
      const retainedSharpEdge = retainedSharpEdges(tracker, segments,
        affectedFaces.map(face => resultFaces[face.resultFaceId]), resultEdges, oc, own);
      const report = {
        strategy: 'spatial-rolling-ball', trajectory, radiusMode: 'rolling',
        radiusBasis: 'double-inward-offset', endTreatment: 'ball-normal-plane-stops',
        sourceEdgeIds: [edgeId], expandedEdgeIds: [], lockedFaceIds: protectedFaceIds, radiusMm: radius,
        sourceVolumeMm3, resultVolumeMm3, removedVolumeMm3, cutterVolumeMm3, volumeToleranceMm3,
        affectedFaces, protectedFaces, retainedSharpEdge, segments,
        maxSectionRadiusErrorMm: Math.max(...segments.map(segment => segment.sectionMetrics.maxSectionRadiusErrorMm)),
        maxPrincipalRadiusDeviationMm: Math.max(...segments.map(segment => segment.sectionMetrics.maxPrincipalRadiusDeviationMm)),
        maxNormalSeamErrorDeg: Math.max(...segments.map(segment => segment.maxNormalSeamErrorDeg)),
      };
      const accepted = solid.clone();
      accepted.detailReport = report;
      return accepted;
    });
  } catch (error) {
    const details = { phase, interval: activeInterval, radiusMm: p?.radius, sourceEdgeIds: p?.edgeIds };
    if (error?.code) {
      error.details = { ...details, ...error.details };
      throw error;
    }
    throw Object.assign(new Error('滚动球圆角内核执行失败。', { cause: error }), {
      code: 'KERNEL_EXCEPTION', details: { ...details, nativeError: String(error) },
    });
  }
}


function modifiedFaces(operation, face, cad, own) {
  const pending = operation.Modified(face.wrapped);
  try {
    const copy = own(new pending.constructor(pending));
    const result = [];
    while (copy.Size()) {
      result.push(wrap(copy.First(), cad, own));
      copy.RemoveFirst();
    }
    return result.length ? result : (operation.IsDeleted(face.wrapped) ? [] : [face]);
  } finally {
    pending.delete();
  }
}

function surfaceNormal(surface, uv, point, du, dv, reversed) {
  surface.D1(...uv, point, du, dv);
  return scale(unit(cross(xyz(du), xyz(dv))), reversed ? -1 : 1);
}

function uvAt(pcurve, fraction, own) {
  const uv = own(pcurve.Value(lerp(pcurve.FirstParameter(), pcurve.LastParameter(), fraction)));
  return [uv.X(), uv.Y()];
}

function measureSeam(edge, blend, support, oc) {
  return usingObjects(own => {
    const faces = [blend, support];
    const surfaces = faces.map(face => own(new oc.BRepAdaptor_Surface(face.wrapped, true)));
    const pcurves = faces.map(face => own(new oc.BRepAdaptor_Curve2d(edge.wrapped, face.wrapped)));
    const point = own(new oc.gp_Pnt());
    const du = own(new oc.gp_Vec()), dv = own(new oc.gp_Vec());
    let maxNormalErrorDeg = 0, maxGapMm = 0;
    for (const fraction of [0, ...ARC_SAMPLES, 1]) {
      const samples = surfaces.map((surface, i) => {
        const normal = surfaceNormal(surface, uvAt(pcurves[i], fraction, own), point, du, dv, faces[i].orientation === 'backward');
        return { normal, point: xyz(point) };
      });
      const a = samples[0].normal, b = samples[1].normal;
      maxNormalErrorDeg = Math.max(maxNormalErrorDeg, Math.atan2(length(cross(a, b)), dot(a, b)) * 180 / Math.PI);
      maxGapMm = Math.max(maxGapMm, length(sub(samples[0].point, samples[1].point)));
    }
    return { maxNormalErrorDeg, maxGapMm };
  });
}

function area(face, oc) {
  return usingObjects(own => {
    const properties = own(new oc.GProp_GProps());
    oc.BRepGProp.SurfaceProperties(face.wrapped, properties, 1e-9, false);
    return properties.Mass();
  });
}


