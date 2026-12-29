const MAX_TOOLS = 32;
const MAX_CELLS = 512;
const MAX_SWEEP_PATCHES = 128;
const now = () => performance.now();

export const schema = {
  type: 'object',
  additionalProperties: false,
  description: 'Uses sources[0] as stock, followed by 1 to 32 solid tools. Lengths are in mm.',
  properties: {
    minRemovedMm3: {type: 'number', minimum: 1e-9, maximum: 1, default: 1e-7},
    volumeAbsToleranceMm3: {type: 'number', minimum: 1e-6, maximum: 0.05, default: 0.002},
    volumeRelativeTolerance: {type: 'number', minimum: 1e-8, maximum: 1e-4, default: 1e-6},
    sweepSpansPerPatch: {type: 'integer', minimum: 4, maximum: 16, default: 10},
    trimAirFraction: {type: 'number', minimum: 0, maximum: 0.2, default: 0,
      description:'Fraction of each end of a dense periodic sweep to exclude only after checking separation from stock.'},
  },
};

function fail(code, message, details = {}) {
  throw Object.assign(new Error(message), {code, details});
}

function settings(p) {
  if (!p || (Object.getPrototypeOf(p) !== Object.prototype && Object.getPrototypeOf(p) !== null)) {
    fail('PARAM_SCHEMA_INVALID', 'Expected a JSON parameter object.');
  }
  const result = {};
  for (const key of Reflect.ownKeys(p)) {
    if (!Object.hasOwn(schema.properties, key)) fail('PARAM_SCHEMA_INVALID', 'Unknown parameter.', {parameter: String(key)});
  }
  for (const [key, rule] of Object.entries(schema.properties)) {
    const value = Object.hasOwn(p, key) ? p[key] : rule.default;
    if (!Number.isFinite(value) || value < rule.minimum || value > rule.maximum ||
        (rule.type === 'integer' && !Number.isInteger(value))) {
      fail('PARAM_SCHEMA_INVALID', 'Parameter is outside its finite range.', {parameter: key});
    }
    result[key] = value;
  }
  return result;
}

function scope(run) {
  const owned = [];
  const keep = item => (owned.push(item), item);
  const take = item => {
    owned.splice(owned.indexOf(item), 1);
    return item;
  };
  try { return run(keep, take); }
  finally {
    for (const item of owned.reverse()) item.delete();
  }
}

function closedSolid(solid, oc, details) {
  scope(keep => {
    const t = oc.TopAbs_ShapeEnum;
    const checker = keep(new oc.BRepCheck_Analyzer(solid.wrapped, true, false, false));
    const shells = keep(new oc.TopExp_Explorer(solid.wrapped, t.TopAbs_SHELL));
    if (!checker.IsValid() || !shells.More()) fail('GEOMETRY_INVALID', 'Expected a valid closed solid.', details);
    for (; shells.More(); shells.Next()) {
      const shell = keep(shells.Current());
      if (!shell.Closed() && !oc.BRep_Tool.IsClosed(shell)) fail('GEOMETRY_INVALID', 'Solid contains an open shell.', details);
    }
  });
}

function copySolid(shape, cad, oc, sourceIndex) {
  const details = {sourceIndex};
  return scope((keep, take) => {
    if (!cad.isShape3D(shape) || shape.isNull) fail('GEOMETRY_INVALID', 'Source must be a closed solid.', details);
    const solids = shape.solids.map(keep);
    const t = oc.TopAbs_ShapeEnum;
    const loose = [t.TopAbs_SHELL, t.TopAbs_FACE, t.TopAbs_WIRE, t.TopAbs_EDGE, t.TopAbs_VERTEX]
      .some(type => keep(new oc.TopExp_Explorer(shape.wrapped, type, t.TopAbs_SOLID)).More());
    if (solids.length !== 1 || loose) fail('GEOMETRY_INVALID', 'Source must contain exactly one solid.', details);
    const transform = keep(new oc.gp_Trsf());
    const copy = keep(new oc.BRepBuilderAPI_Transform(solids[0].wrapped, transform, true, false));
    if (!copy.IsDone()) fail('GEOMETRY_INVALID', 'Solid copy failed.', details);
    const solid = keep(cad.cast(keep(copy.Shape())));
    closedSolid(solid, oc, details);
    return take(solid);
  });
}

function volume(shape, oc) {
  return scope(keep => {
    const props = keep(new oc.GProp_GProps());
    const error = oc.BRepGProp.VolumePropertiesGK(shape.wrapped, props, 1e-9, true, true, false, false, false);
    const mm3 = props.Mass();
    if (!Number.isFinite(error) || error < 0 || !Number.isFinite(mm3) || mm3 <= 0) {
      fail('GEOMETRY_INVALID', 'Closed solid has an invalid signed volume.', {volumeMm3: mm3});
    }
    return mm3;
  });
}

function closeVolume(expected, actual, p, details) {
  const toleranceMm3 = p.volumeAbsToleranceMm3 + Math.abs(expected) * p.volumeRelativeTolerance;
  if (!Number.isFinite(actual) || Math.abs(expected - actual) > toleranceMm3) {
    fail('MATERIAL_MISMATCH', 'Boolean cells do not conserve input volume.', {expectedMm3: expected, actualMm3: actual, toleranceMm3, ...details});
  }
}

// Require one rectangular UV loop. Exact line pcurves must cover all four sides.
function isRectangle(face, uv, oc) {
  return scope(keep => {
    const t = oc.TopAbs_ShapeEnum;
    const oriented = keep(face.wrapped.Oriented(oc.TopAbs_Orientation.TopAbs_FORWARD));
    const raw = keep(oc.TopoDS.Face(oriented));
    const wires = keep(new oc.TopExp_Explorer(raw, t.TopAbs_WIRE));
    if (!wires.More()) return false;
    const wire = keep(wires.Current());
    wires.Next();
    if (wires.More()) return false;
    const edges = keep(new oc.TopExp_Explorer(wire, t.TopAbs_EDGE));
    const {UMin: u0, UMax: u1, VMin: v0, VMax: v1} = uv;
    const corners = [[u0,v0],[u1,v0],[u1,v1],[u0,v1]];
    const find = point => corners.findIndex(([u,v]) =>
      Math.abs(point.X()-u) <= 1e-9 * Math.max(1,u1-u0) &&
      Math.abs(point.Y()-v) <= 1e-9 * Math.max(1,v1-v0));
    const sides = new Set();
    let count = 0;
    for (; edges.More(); edges.Next()) {
      if (++count > 4) return false;
      const shape = keep(edges.Current());
      const edge = keep(oc.TopoDS.Edge(shape));
      const curve = keep(new oc.BRepAdaptor_Curve2d(edge, raw));
      if (curve.GetType() !== oc.GeomAbs_CurveType.GeomAbs_Line) return false;
      const a = find(keep(curve.Value(curve.FirstParameter())));
      const b = find(keep(curve.Value(curve.LastParameter())));
      if (a < 0 || b < 0 || ![1,3].includes(Math.abs(a-b))) return false;
      sides.add(Math.min(a,b) + ',' + Math.max(a,b));
    }
    return count === 4 && sides.size === 4;
  });
}

function splitSweep(solid, cad, oc, p, stock) {
  return scope((keep, take) => {
    const faces = solid.faces.map(keep);
    if (faces.length !== 3 || faces.filter(face => face.geomType === 'PLANE').length !== 2) return null;
    const face = faces.find(face => face.geomType === 'BSPLINE_SURFACE' || face.geomType === 'BSPLINE');
    if (!face) return null;
    const adaptor = keep(new oc.BRepAdaptor_Surface(face.wrapped, true));
    const spline = keep(adaptor.BSpline());
    const spans = p.sweepSpansPerPatch;
    if (!spline.IsUPeriodic() || spline.IsVPeriodic() || spline.NbVKnots()-1 <= spans) return null;

    const uv = oc.BRepTools.UVBounds(face.wrapped);
    const {UMin, UMax, VMin, VMax} = uv;
    const uFirst = spline.UKnot(spline.FirstUKnotIndex());
    const uLast = spline.UKnot(spline.LastUKnotIndex());
    if (Math.abs(UMin-uFirst) > 1e-9 || Math.abs(UMax-uLast) > 1e-9 || !isRectangle(face, uv, oc)) return null;

    const inset=p.trimAirFraction*(VMax-VMin),low=VMin+inset,high=VMax-inset;
    const knots = [low];
    const interior = [];
    for (let i = 2; i < spline.NbVKnots(); i++) {
      const knot = spline.VKnot(i);
      if (knot > low+1e-9 && knot < high-1e-9) interior.push(knot);
    }
    if (!inset && interior.length < spans) return null;
    for (let i = spans-1; i < interior.length; i += spans) knots.push(interior[i]);
    knots.push(high);
    if (knots.length-1 > MAX_SWEEP_PATCHES) fail('GEOMETRY_CAPACITY', 'Sweep has too many spline patches.');

    const sewing = keep(new oc.BRepBuilderAPI_Sewing(1e-6, true, true, true, false));
    let airClearanceMm;
    if(inset){
      // A round sweep can fold where the lead-in bends tighter than the tool.
      // Keep the exact cutting surface. Prove both discarded ends, old caps
      // and replacement cross-sections are clear of the unmodified stock.
      const clearance=part=>{
        const gap=cad.measureDistanceBetween(stock,part);
        if(!Number.isFinite(gap)||gap<=1e-4)fail('GEOMETRY_INVALID','扫掠端部接近或进入主体，禁止截短。',{gap});
        airClearanceMm=Math.min(airClearanceMm??Infinity,gap);
      };
      for(const cap of faces)if(cap!==face)clearance(cap);
      for(const [start,end,v] of [[VMin,low,low],[high,VMax,high]]){
        const patch=keep(spline.Copy());
        patch.CheckAndSegment(uFirst,uLast,start,end,1e-9,1e-9);
        const wall=keep(new oc.BRepBuilderAPI_MakeFace(patch,UMin,UMax,start,end,1e-7));
        clearance(keep(cad.cast(keep(wall.Face()))));
        const edgeMaker=keep(new oc.BRepBuilderAPI_MakeEdge(keep(spline.VIso(v))));
        const edge=keep(cad.cast(keep(edgeMaker.Edge())));
        const cap=keep(cad.makeFace(keep(cad.assembleWire([edge]))));
        clearance(cap);
        sewing.Add(cap.wrapped);
      }
    }else for (const cap of faces) if (cap !== face) sewing.Add(cap.wrapped);
    for (let i = 1; i < knots.length; i++) {
      const patch = keep(spline.Copy());
      // OCCT preserves the periodic direction and restricts the existing V spline.
      patch.CheckAndSegment(uFirst, uLast, knots[i-1], knots[i], 1e-9, 1e-9);
      const maker = keep(new oc.BRepBuilderAPI_MakeFace(patch, UMin, UMax, knots[i-1], knots[i], 1e-7));
      if (!maker.IsDone()) fail('GEOMETRY_INVALID', 'Failed to split the original sweep surface.');
      sewing.Add(keep(maker.Face()));
    }
    sewing.Perform(keep(new oc.Message_ProgressRange()));
    const raw = keep(sewing.SewedShape());
    if (raw.ShapeType() !== oc.TopAbs_ShapeEnum.TopAbs_SHELL || sewing.NbFreeEdges() || sewing.NbMultipleEdges()) {
      fail('GEOMETRY_INVALID', 'Split sweep did not sew to one closed shell.');
    }
    const shell = keep(oc.TopoDS.Shell(raw));
    const maker = keep(new oc.BRepBuilderAPI_MakeSolid(shell));
    const candidate = keep(cad.cast(keep(maker.Solid())));
    if (!oc.BRepLib.OrientClosedSolid(candidate.wrapped)) fail('GEOMETRY_INVALID', 'Unable to orient the split sweep.');
    closedSolid(candidate, oc, {});
    return {shape: take(candidate), patches: knots.length-1,airClearanceMm};
  });
}

function box(shape, oc) {
  return scope(keep => {
    const bbox = keep(new oc.Bnd_Box());
    oc.BRepBndLib.AddOptimal(shape.wrapped, bbox, false, true);
    if (bbox.IsVoid() || bbox.IsOpen()) fail('GEOMETRY_INVALID', 'Source has invalid bounds.');
    const values = [bbox.GetXMin(),bbox.GetYMin(),bbox.GetZMin(),bbox.GetXMax(),bbox.GetYMax(),bbox.GetZMax()];
    if (bbox.IsVoid() || !values.every(Number.isFinite)) fail('GEOMETRY_INVALID', 'Source has invalid bounds.');
    return values;
  });
}

function overlaps(a, b) {
  return [0,1,2].every(i => a[i] <= b[i+3] && b[i] <= a[i+3]);
}

function connectedGroups(tools) {
  const remaining = new Set(tools);
  const result = [];
  while (remaining.size) {
    const group = [remaining.values().next().value];
    remaining.delete(group[0]);
    for (const member of group) {
      for (const tool of remaining) {
        if (overlaps(member.box, tool.box)) {
          remaining.delete(tool);
          group.push(tool);
        }
      }
    }
    result.push(group.sort((a,b) => a.tool-b.tool));
  }
  return result;
}

function membership(builder, source, cells, oc, details) {
  return scope(keep => {
    const list = keep(builder.Modified(source.wrapped));
    const copy = keep(new oc.NCollection_List_TopoDS_Shape(list));
    const indices = new Set();
    const original = cells.findIndex(cell => cell.wrapped.IsSame(source.wrapped));
    if (original >= 0) indices.add(original);
    while (!copy.IsEmpty()) {
      const part = keep(copy.First());
      const i = cells.findIndex(cell => cell.wrapped.IsSame(part));
      if (i < 0) fail('GEOMETRY_INVALID', 'General Fuse solid history is incomplete.', details);
      indices.add(i);
      copy.RemoveFirst();
    }
    if (!indices.size) fail('GEOMETRY_INVALID', 'No independent solid cells for an input.', details);
    return indices;
  });
}

function solveGroup(stock, before, tools, p, cad, oc, report, emit) {
  return scope((keep, take) => {
    const {group, toolNumbers} = report;
    const args = keep(new oc.NCollection_List_TopoDS_Shape());
    args.Append(stock.wrapped);
    for (const tool of tools) args.Append(tool.shape.wrapped);
    const range = keep(new oc.Message_ProgressRange());
    const builder = keep(new oc.BRepAlgoAPI_BuilderAlgo());
    builder.SetArguments(args);
    builder.SetNonDestructive(true);
    builder.SetRunParallel(false);
    builder.SetToFillHistory(true);
    const started = now();
    try {
      emit('group-boolean', {group, toolNumbers});
      const booleanStarted = now();
      builder.Build(range);
      report.booleanMs = now() - booleanStarted;
      if (!builder.IsDone() || builder.HasErrors()) fail('GEOMETRY_INVALID', 'Group Boolean failed.', {group, toolNumbers});

      emit('group-material', {group, toolNumbers, booleanMs: report.booleanMs});
      const validationStarted = now();
      const partition = keep(cad.cast(keep(builder.Shape())));
      const cells = partition.solids.map(keep);
      if (!cells.length || cells.length > MAX_CELLS) fail('GEOMETRY_CAPACITY', 'Group exceeds the solid cell limit.', {group, cellCount: cells.length});
      const stockCells = membership(builder, stock, cells, oc, {group});
      const values = new Map();
      for (const i of stockCells) {
        closedSolid(cells[i], oc, {group, toolNumbers, cell: i+1});
        values.set(i, volume(cells[i], oc));
      }
      report.cellCount = cells.length;
      const sum = indices => [...indices].reduce((total, index) => total+values.get(index), 0);
      closeVolume(before, sum(stockCells), p, {group, sourceIndex: 0});
      const remaining = new Set(stockCells);
      for (const tool of tools) {
        const detail = {group, tool: tool.tool};
        const hits = membership(builder, tool.shape, cells, oc, detail);

        const common = [...hits].filter(i => stockCells.has(i));
        const effective = common.filter(i => remaining.delete(i));
        tool.commonVolumeMm3 = sum(common);
        tool.removedVolumeMm3 = sum(effective);
        if (tool.commonVolumeMm3 > tool.preparedVolumeMm3) {
          closeVolume(tool.preparedVolumeMm3, tool.commonVolumeMm3, p, detail);
        }
        if (tool.removedVolumeMm3 <= p.minRemovedMm3) {
          fail('NO_MATERIAL_REMOVED', `第 ${tool.tool} 把刀具（第 ${group} 组）未达到新增去料量。`, {
            ...detail, commonVolumeMm3: tool.commonVolumeMm3, removedVolumeMm3: tool.removedVolumeMm3,
          });
        }
      }
      if (remaining.size !== 1) fail('GEOMETRY_INVALID', 'Group must leave exactly one closed solid.', {group, solidCount: remaining.size});
      const kept = remaining.values().next().value;
      report.beforeVolumeMm3 = before;
      report.afterVolumeMm3 = values.get(kept);
      report.commonVolumeMm3 = [...stockCells].filter(i => i !== kept).reduce((sum, i) => sum+values.get(i), 0);
      report.removedVolumeMm3 = before - values.get(kept);
      closeVolume(report.commonVolumeMm3, report.removedVolumeMm3, p, {group});
      if (report.removedVolumeMm3 <= 0) fail('MATERIAL_MISMATCH', 'Group did not reduce the measured stock volume.', {group, toolNumbers});
      report.volumeBalanceErrorMm3 = Math.abs(report.commonVolumeMm3-report.removedVolumeMm3);
      report.validationMs = now() - validationStarted;
      report.elapsedMs = now() - started;
      return take(cells[kept]);
    } finally {
      builder.Clear();
    }
  });
}


export function build(sources, p, cad, oc, progress) {
  const cfg = settings(p);
  if (!Array.isArray(sources) || sources.length < 2 || sources.length > MAX_TOOLS+1) {
    fail('PARAM_SCHEMA_INVALID', 'Expected one stock and 1 to 32 tools.');
  }
  if (progress !== undefined && typeof progress !== 'function') fail('PARAM_SCHEMA_INVALID', 'progress must be a callback.');
  const started = now();
  const emit = (phase, detail) => progress?.(phase, {...detail, elapsedMs: now()-started});
  const owned = new Set();
  const hold = shape => (owned.add(shape), shape);
  const release = shape => { owned.delete(shape); shape.delete(); };
  const tools = [], groups = [];
  let active = {};
  try {
    emit('stock', {});
    let stock = hold(copySolid(sources[0], cad, oc, 0));
    const stockBox = box(stock, oc), startVolume = volume(stock, oc), stockPreparationMs = now()-started;
    let before = startVolume;
    for (let i = 1; i < sources.length; i++) {
      active = {tool: i};
      emit('tool-prepare', active);
      const time = now();
      const input = hold(copySolid(sources[i], cad, oc, i));
      const bounds = box(input, oc);
      if (!overlaps(stockBox, bounds)) fail('NO_MATERIAL_REMOVED', `第 ${i} 把刀具的包围盒与主体分离。`, {
        tool: i, commonVolumeMm3: 0, removedVolumeMm3: 0,
      });
      const originalVolumeMm3 = volume(input, oc);
      const split = splitSweep(input, cad, oc, cfg,stock);
      const shape = split ? hold(split.shape) : input;
      const preparedVolumeMm3 = split ? volume(shape, oc) : originalVolumeMm3;
      if(split?.airClearanceMm){
        if(preparedVolumeMm3>=originalVolumeMm3)fail('MATERIAL_MISMATCH','截短后刀具体积不应增大。',{tool:i});
      }else closeVolume(originalVolumeMm3, preparedVolumeMm3, cfg, {tool: i, stage: 'sweep-split'});
      tools.push({tool: i, shape, box: bounds, originalVolumeMm3, preparedVolumeMm3, ...(split?.airClearanceMm?{airClearanceMm:split.airClearanceMm,trimAirFraction:cfg.trimAirFraction}:{}), sweepPatches: split?.patches ?? 0, preparationMs: now()-time});
      if (split) release(input);
    }
    for (const members of connectedGroups(tools)) {
      const report = {group: groups.length+1, toolNumbers: members.map(x => x.tool)};
      active = {group: report.group, toolNumbers: report.toolNumbers};
      report.strategy = 'general-fuse';
      const next = hold(solveGroup(stock, before, members, cfg, cad, oc, report, emit));
      groups.push(report);
      before = report.afterVolumeMm3;
      release(stock);
      stock = next;
      emit('group-verified', {...report, toolNumbers: [...report.toolNumbers]});
    }
    const detailReport = {
      strategy: 'grouped-general-fuse', volumeMethod: 'OCCT BRepGProp VolumePropertiesGK; analytic BREP cells',
      solidCount: 1, closed: true, beforeVolumeMm3: startVolume, afterVolumeMm3: before,
      removedVolumeMm3: startVolume-before,
      commonVolumeMm3: groups.reduce((sum, group) => sum+group.commonVolumeMm3, 0),
      booleanMs: groups.reduce((sum, group) => sum+group.booleanMs, 0),
      elapsedMs: now()-started, stockPreparationMs, groups,
      tools: tools.map(({shape, box, ...tool}) => tool),
    };
    stock.detailReport = detailReport;
    emit('complete', {toolCount: tools.length, groupCount: groups.length, removedVolumeMm3: detailReport.removedVolumeMm3});
    owned.delete(stock);
    return stock;
  } catch (error) {
    if (error instanceof Error && error.code) throw error;
    fail('GEOMETRY_INVALID', error instanceof Error ? error.message : 'OCCT rejected the grouped cut.', active);
  } finally {
    for (const shape of owned) shape.delete();
  }
}
