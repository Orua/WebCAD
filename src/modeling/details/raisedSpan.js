import {signedVolume} from '../precise-volume.js';
const number = (minimum, maximum) => ({type: 'number', minimum, maximum});
const integer = (minimum, maximum) => ({type: 'integer', minimum, maximum});
const array = (items, minItems, maxItems) => ({type: 'array', items, minItems, maxItems});
const object = (properties, required = Object.keys(properties)) =>
  ({type: 'object', properties, required, additionalProperties: false});
const xy = () => array(number(-10000, 10000), 2, 2);
const xyz = () => array(number(-10000, 10000), 3, 3);
const box = (point) => object({minMm: point(), maxMm: point()});

export const schema = object({
  stations: array(object({
    centerMm: xyz(),
    widthMm: number(0.1, 200),
    thicknessMm: number(0.1, 200),
    rollDeg: number(-180, 180)
  }, ['centerMm', 'widthMm', 'thicknessMm']), 3, 12),
  rootLengthMm: number(0.1, 80),
  tipLengthMm: number(0.1, 80),
  root: object({
    sourceIndex: integer(0, 7),
    zone: box(xyz),
    minOverlapMm3: number(0.001, 10000),
    maxOverlapMm3: number(0.001, 10000)
  }),
  protectedXY: array(box(xy), 0, 8),
  coverage: array(object({
    sourceIndex: integer(0, 7),
    xyMm: xy(),
    minGapMm: number(0, 20),
    maxGapMm: number(0, 50)
  }), 1, 16)
}, ['stations', 'rootLengthMm', 'tipLengthMm', 'root', 'coverage']);

const tolerance = 1e-5;
const maxSourceFaces = 256;
const plus = (a, b, scale = 1) => a.map((v, i) => v + scale * b[i]);
const sub = (a, b) => plus(a, b, -1);
const dot = (a, b) => a.reduce((sum, v, i) => sum + v * b[i], 0);
const length = (v) => Math.hypot(...v);
const unit = (v) => v.map(x => x / length(v));
const cross = ([a, b, c], [d, e, f]) => [b * f - c * e, c * d - a * f, a * e - b * d];
const coords = (p) => [p.X(), p.Y(), p.Z()];
const intersects = (aa, bb) => aa[0].every((v, i) => v <= bb[1][i] && aa[1][i] >= bb[0][i]);

function fail(code, message, info = {}) {
  throw Object.assign(new Error(message), {code, detailReport: info});
}

function validate(value, spec, path) {
  const bad = () => fail('INVALID_PARAMS', `参数不符合 schema：${path}`, {path});
  if (spec.type === 'object') {
    if (!value || ![null, Object.prototype].includes(Object.getPrototypeOf(value))) bad();
    for (const key of spec.required) if (!Object.hasOwn(value, key)) bad();
    for (const [key, entry] of Object.entries(value)) {
      if (!Object.hasOwn(spec.properties, key)) bad();
      validate(entry, spec.properties[key], `${path}.${key}`);
    }
  } else if (spec.type === 'array') {
    if (!Array.isArray(value) || value.length < spec.minItems || value.length > spec.maxItems) bad();
    for (let i = 0; i < value.length; i++) validate(value[i], spec.items, `${path}[${i}]`);
  } else if (!Number.isFinite(value) || value < spec.minimum || value > spec.maximum ||
      (spec.type === 'integer' && !Number.isInteger(value))) bad();
}

function prepare(p, sources) {
  validate(p, schema, 'p');
  if (!Array.isArray(sources) || sources.length < 1 || sources.length > 8 ||
      Array.from(sources).some(source => !source?.wrapped)) {
    fail('INVALID_SOURCES', 'sources 须为 1–8 个 replicad 单实体');
  }
  for (const item of [p.root.zone, ...(p.protectedXY ?? [])]) {
    if (!item.minMm.every((v, i) => item.maxMm[i] - v >= 0.05)) {
      fail('INVALID_PARAMS', '保护框和搭接区各轴跨度须至少 0.05 mm');
    }
  }
  if (p.root.sourceIndex >= sources.length || p.root.maxOverlapMm3 < p.root.minOverlapMm3 ||
      p.coverage.some(c => c.sourceIndex >= sources.length || c.maxGapMm < c.minGapMm)) {
    fail('INVALID_PARAMS', '参照索引或起止阈值无效');
  }
  const deltas = p.stations.slice(1).map((s, i) => sub(s.centerMm, p.stations[i].centerMm));
  if (deltas.some(d => length(d) < 0.1 || length(d) > 400)) {
    fail('INVALID_STATIONS', '相邻站点间距须为 0.1–400 mm');
  }
  const directions = deltas.map(unit);
  return p.stations.map((station, i) => {
    const left = directions[Math.max(i - 1, 0)], right = directions[Math.min(i, directions.length - 1)];
    const rollDeg = station.rollDeg ?? 0;
    const lastRollDeg = p.stations[Math.max(i - 1, 0)].rollDeg ?? 0;
    if (station.widthMm < station.thicknessMm || dot(left, right) < 0.25 ||
        Math.abs(rollDeg - lastRollDeg) > 60) {
      fail('INVALID_STATIONS', '截面须宽于或等于厚度，且相邻站点转向与滚转须渐变', {stationIndex: i});
    }
    const normal = unit(plus(left, right));
    // Transport the previous zero-roll frame. +Z sets the first thickness axis.
    const front = i === 0 ? (Math.abs(normal[2]) < 0.95 ? [0, 0, 1] : [0, 1, 0]) : undefined;
    const across = i === 0 ? unit(cross(front, normal)) : null;
    return {...station, normal, across, rollDeg};
  }).reduce((frames, frame, i) => {
    if (i > 0) {
      const previous = frames[i - 1];
      const axis = cross(previous.normal, frame.normal);
      const cosine = dot(previous.normal, frame.normal);
      const first = cross(axis, previous.across);
      frame.across = unit(plus(plus(previous.across, first), cross(axis, first), 1 / (1 + cosine)));
    }
    frames.push(frame);
    return frames;
  }, []);
}

function scope(fn) {
  const owned = [];
  const hold = value => { owned.push(value); return value; };
  try {
    return fn(hold);
  } finally {
    for (const value of owned.reverse()) value.delete();
  }
}

function holdBoolean(builder, hold) {
  hold({delete() {
    try { builder.Clear(); } finally { builder.delete(); }
  }});
  return builder;
}

function* topology(shape, kind, oc) {
  const explorer = new oc.TopExp_Explorer(shape, kind, oc.TopAbs_ShapeEnum.TopAbs_SHAPE);
  try {
    while (explorer.More()) {
      const item = explorer.Current();
      try { yield item; } finally { item.delete(); }
      explorer.Next();
    }
  } finally {
    explorer.delete();
  }
}

function loft(frames, p, cad, oc) {
  return scope(hold => {
    const builder = hold(new oc.BRepOffsetAPI_ThruSections(true, false, 1e-6));
    builder.CheckCompatibility(false);
    builder.SetMutableInput(false);
    builder.SetMaxDegree(3);

    function addEllipse(frame, scale = 1, offset = 0) {
      const angle = frame.rollDeg * Math.PI / 180;
      const thicknessAxis = cross(frame.normal, frame.across);
      const x = plus(frame.across.map(v => v * Math.cos(angle)), thicknessAxis, Math.sin(angle));
      const origin = hold(new oc.gp_Pnt(...plus(frame.centerMm, frame.normal, offset)));
      const normal = hold(new oc.gp_Dir(...frame.normal));
      const width = hold(new oc.gp_Dir(...x));
      const axes = hold(new oc.gp_Ax2(origin, normal, width));
      const ellipse = hold(new oc.gp_Elips(axes, frame.widthMm * scale / 2, frame.thicknessMm * scale / 2));
      const edge = hold(new oc.BRepBuilderAPI_MakeEdge(ellipse));
      const wire = hold(new oc.BRepBuilderAPI_MakeWire(hold(edge.Edge())));
      builder.AddWire(hold(wire.Wire()));
    }

    function addTip(frame, offset) {
      const tip = hold(cad.makeVertex(plus(frame.centerMm, frame.normal, offset)));
      builder.AddVertex(tip.wrapped);
    }

    const first = frames[0], last = frames.at(-1);
    addTip(first, -p.rootLengthMm);
    addEllipse(first, Math.sqrt(1 - 0.86 ** 2), -0.86 * p.rootLengthMm);
    addEllipse(first, Math.sqrt(0.75), -0.5 * p.rootLengthMm);
    for (const frame of frames) addEllipse(frame);
    addEllipse(last, Math.sqrt(0.75), 0.5 * p.tipLengthMm);
    addEllipse(last, Math.sqrt(1 - 0.86 ** 2), 0.86 * p.tipLengthMm);
    addTip(last, p.tipLengthMm);
    builder.Build();
    if (!builder.IsDone()) fail('LOFT_FAILED', '椭圆放样未完成', {nativeStatus: builder.GetStatus()});
    const shape = hold(builder.Shape());
    if (shape.IsNull()) fail('LOFT_FAILED', '椭圆放样返回空体');
    return cad.cast(shape);
  });
}

function bounds(shape, oc) {
  return scope(hold => {
    const box = hold(new oc.Bnd_Box());
    oc.BRepBndLib.AddOptimal(shape, box, false, true);
    if (box.IsVoid()) fail('GEOMETRY_CHECK_FAILED', '几何包围盒为空');
    return [coords(hold(box.CornerMin())), coords(hold(box.CornerMax()))];
  });
}

function checkSingleSolid(shape, cad, oc, sourceIndex) {
  const source = sourceIndex !== undefined;
  const bad = () => fail(source ? 'INVALID_SOURCES' : 'INVALID_SOLID',
    '须为单一有效闭合实体', {sourceIndex});
  if (shape.wrapped.ShapeType() !== oc.TopAbs_ShapeEnum.TopAbs_SOLID) bad();
  return scope(hold => {
    let shells = 0;
    for (const item of topology(shape.wrapped, oc.TopAbs_ShapeEnum.TopAbs_SHELL, oc)) {
      if (!oc.BRep_Tool.IsClosed(item) || ++shells > 8) bad();
    }
    if (!shells) bad();
    let faceCount = 0;
    for (const item of topology(shape.wrapped, oc.TopAbs_ShapeEnum.TopAbs_FACE, oc)) {
      if (++faceCount > maxSourceFaces) bad();
    }
    const analyzer = hold(new oc.BRepCheck_Analyzer(shape.wrapped, true, false, false));
    if (!analyzer.IsValid()) bad();
    const volumeMm3 = signedVolume(shape,oc);
    if (!(Number.isFinite(volumeMm3) && volumeMm3 > 1e-8)) bad();
    return {volumeMm3, faceCount};
  });
}

function common(a, b, cad, oc) {
  return scope(hold => {
    const args = hold(new oc.NCollection_List_TopoDS_Shape());
    const tools = hold(new oc.NCollection_List_TopoDS_Shape());
    args.Append(a.wrapped);
    tools.Append(b.wrapped);
    const builder = holdBoolean(new oc.BRepAlgoAPI_Common(), hold);
    builder.SetArguments(args);
    builder.SetTools(tools);
    builder.SetNonDestructive(true);
    builder.SetToFillHistory(false);
    builder.Build();
    if (!builder.IsDone() || builder.HasErrors()) fail('GEOMETRY_CHECK_FAILED', '实体求交未完成');
    const result = hold(builder.Shape());
    if (result.IsNull()) fail('GEOMETRY_CHECK_FAILED', '实体求交结果为空句柄');
    let volumeMm3 = 0;
    const parts = [];
    for (const raw of topology(result, oc.TopAbs_ShapeEnum.TopAbs_SOLID, oc)) {
      const solid = hold(cad.cast(raw));
      const analyzer = hold(new oc.BRepCheck_Analyzer(solid.wrapped, true, false, false));
      const volume = signedVolume(solid,oc);
      if (!analyzer.IsValid() || !Number.isFinite(volume) || volume <= 0) {
        fail('GEOMETRY_CHECK_FAILED', '求交实体无法可靠测量');
      }
      volumeMm3 += volume;
      parts.push(bounds(solid.wrapped, oc));
    }
    return {volumeMm3, solidBoundsMm: parts};
  });
}

function verticalHits(shape, xy, low, high, cad, oc) {
  return scope(hold => {
    const line = hold(cad.makeLine([...xy, low], [...xy, high]));
    const builder = holdBoolean(new oc.BRepAlgoAPI_Section(shape.wrapped, line.wrapped, false), hold);
    builder.SetNonDestructive(true);
    builder.Build();
    if (!builder.IsDone() || builder.HasErrors()) fail('GEOMETRY_CHECK_FAILED', '覆盖测线求交未完成');
    const result = hold(builder.Shape());
    if (result.IsNull()) fail('GEOMETRY_CHECK_FAILED', '覆盖测线返回空句柄');
    let overlap = false;
    for (const edge of topology(result, oc.TopAbs_ShapeEnum.TopAbs_EDGE, oc)) {
      overlap = true;
      break;
    }
    const hits = [];
    for (const item of topology(result, oc.TopAbs_ShapeEnum.TopAbs_VERTEX, oc)) {
      const vertex = hold(oc.TopoDS.Vertex(item));
      hits.push(hold(oc.BRep_Tool.Pnt(vertex)).Z());
    }
    hits.sort((a, b) => a - b);
    return {overlap, hits: hits.filter((z, i) => i === 0 || z - hits[i - 1] > tolerance)};
  });
}

export function build(sources, p, cad, oc) {
  const frames = prepare(p, sources);
  const workingSources = [];
  let result;
  const report = {method: 'elliptic-section-loft', frontDirection: [0, 0, 1],
    stationCount: frames.length, generatedSectionCount: frames.length + 6, relations: [], protectedXY: [], coverage: []};
  try {
    // Native queries may cache flags even in non-destructive Boolean mode.
    // Keep their topology and geometry separate from the caller's shapes.
    for (const source of sources) {
      workingSources.push(cad.deserializeShape(source.serialize()));
    }
    const sourceBounds = workingSources.map((source, i) => {
      checkSingleSolid(source, cad, oc, i);
      return bounds(source.wrapped, oc);
    });
    result = loft(frames, p, cad, oc);
    Object.assign(report, checkSingleSolid(result, cad, oc), {closed: true, solidCount: 1});
    report.boundsMm = bounds(result.wrapped, oc);
    const lo = report.boundsMm[0][2] - 1, hi = report.boundsMm[1][2] + 1;
    for (const [index, item] of (p.protectedXY ?? []).entries()) {
      const prism = [[...item.minMm, lo], [...item.maxMm, hi]];
      const hit = intersects(report.boundsMm, prism) && scope(hold => {
        const guard = hold(cad.makeBox(...prism));
        return common(result, guard, cad, oc).volumeMm3 > 0;
      });
      report.protectedXY.push({index, clear: !hit});
      if (hit) fail('PROTECTED_REGION', '新体进入受保护 XY 投影区', {index});
    }
    for (const [sourceIndex, source] of workingSources.entries()) {
      const intersection = intersects(report.boundsMm, sourceBounds[sourceIndex])
        ? common(result, source, cad, oc) : {volumeMm3: 0, solidBoundsMm: []};
      const isRoot = sourceIndex === p.root.sourceIndex;
      report.relations.push({sourceIndex, isRoot, ...intersection});
      if (isRoot) {
        const {minMm, maxMm} = p.root.zone;
        const {volumeMm3, solidBoundsMm} = intersection;
        if (volumeMm3 < p.root.minOverlapMm3) fail('ROOT_DISCONNECTED', '肩根有效搭接体积不足', {sourceIndex});
        if (volumeMm3 > p.root.maxOverlapMm3 || solidBoundsMm.length !== 1 ||
            solidBoundsMm.some(([a, b]) => a.some((v, i) => v < minMm[i] - tolerance || b[i] > maxMm[i] + tolerance))) {
          fail('ROOT_OUTSIDE_ZONE', '肩根交集超出允许区、允许体积或形成多块', {sourceIndex});
        }
      } else if (intersection.volumeMm3 > 0) {
        fail('SOURCE_COLLISION', '新体穿入非肩根参照体', {sourceIndex});
      }
    }
    for (const [index, c] of p.coverage.entries()) {
      const [frontMin, frontMax] = sourceBounds[c.sourceIndex];
      const low = Math.min(lo, frontMin[2] - 1), high = Math.max(hi, frontMax[2] + 1);
      const arm = verticalHits(result, c.xyMm, low, high, cad, oc);
      const source = verticalHits(workingSources[c.sourceIndex], c.xyMm, low, high, cad, oc);
      const gapMm = arm.hits[0] - source.hits[1];
      report.coverage.push({index, sourceIndex: c.sourceIndex, xyMm: [...c.xyMm],
        armZMm: arm.hits, sourceZMm: source.hits, gapMm: Number.isFinite(gapMm) ? gapMm : null});
      if (arm.overlap || source.overlap || arm.hits.length !== 2 || source.hits.length !== 2 ||
          gapMm < c.minGapMm - tolerance || gapMm > c.maxGapMm + tolerance) {
        fail('COVERAGE_FAILED', '覆盖点未形成要求的从后到前叠放和间距', {index});
      }
    }
    report.demold = {status: 'undercut-risk', axis: [0, 0, 1],
      witnessProbeIndices: report.coverage.filter(c => c.gapMm > tolerance).map(c => c.index),
      scope: 'assembly-sampled', message: '搭覆区在 Z 向存在投影遮挡。若连续连接，一次直拔可能困料，需复核分型或分件。'};
    result.detailReport = report;
    return result;
  } catch (error) {
    result?.delete();
    if (error instanceof Error) {
      error.code ??= 'KERNEL_FAILED';
      error.detailReport = {...report, ...error.detailReport};
      throw error;
    }
    fail('KERNEL_FAILED', `OCCT 异常：${String(error)}`, report);
  } finally {
    workingSources.reverse().forEach(source => source.delete());
  }
}
