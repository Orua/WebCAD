import {inspectRuledSections} from '../modeling/freeform/ruled-sections.js';
import {refineHoleRims} from './hole-rim.js';
import {workbenchCheckpoint} from './program-checkpoint.js';
import {canonicalJson} from '../contracts/operation-schema.js';
import {releaseNativeBoolean} from '../modeling/io/native-boolean-lifetime.js';
import {preciseVolume} from '../modeling/precise-volume.js';
import {topologyDetails} from '../modeling/rounding/topology.js';
import {measureGeneratedSurfaceRadius} from '../modeling/rounding/section-metrics.js';
import {buildSurfaceFill} from '../modeling/manufacturing/surface-fill.js';
import {surfaceTrim} from '../surface-repair.js';
import {buildBSplineSolid} from './bspline-solid.js';
import {checkWorkbenchProgram} from './model-program.js';
import {buildSplineFace, buildSphericalPatch, replaceFaceRegion} from './local-region.js';
import {buildFilletLaw} from './fillet-law.js';
import {buildFlatBackClip} from './flat-back-clip.js';
import {repairCurveParameters} from './repair-pcurve.js';
import {matchPeriodicBoundary} from './periodic-boundary.js';
import {replaceCutWindow} from './surface-window.js';

const dispose = value => { try { value?.delete?.(); } catch {} };
const fail = (message, code = 'GEOMETRY_INVALID') => { throw Object.assign(new Error(message), {code}); };

function solidVolume(shape, cad, label = '工作台实体', code = 'GEOMETRY_INVALID') {
  if (shape.isNull) fail(`${label}为空。`, code);
  const analyzer = new (cad.getOC().BRepCheck_Analyzer)(shape.wrapped, true, false, false);
  let solids = [];
  try {
    if (!analyzer.IsValid()) fail(`${label}未通过拓扑有效性检查。`, code);
    solids = shape.solids;
    if (solids.length !== 1) fail(`${label}须为单个封闭实体。`, code);
    const volume = preciseVolume(shape, cad.getOC());
    if (!Number.isFinite(volume) || volume <= 1e-9) fail(`${label}须有正体积。`, code);
    return volume;
  } finally { [analyzer, ...solids].forEach(dispose); }
}

function runBoolean(cad, ctor, [stock, tool], read) {
  const oc = cad.getOC();
  let builder, args, tools, progress;
  try {
    builder = new ctor();
    args = new oc.NCollection_List_TopoDS_Shape();
    tools = new oc.NCollection_List_TopoDS_Shape();
    progress = new oc.Message_ProgressRange();
    args.Append(stock.wrapped);
    tools.Append(tool.wrapped);
    builder.SetArguments(args);
    builder.SetTools(tools);
    builder.SetNonDestructive(true);
    builder.Build(progress);
    if (!builder.IsDone() || builder.HasErrors()) fail('工作台布尔运算未完成。');
    return read(builder);
  } finally {
    try { releaseNativeBoolean(builder); }
    finally { [progress, tools, args].forEach(dispose); }
  }
}

function visitHistory(raw, oc, visit) {
  let items;
  try {
    items = new oc.NCollection_List_TopoDS_Shape(raw);
    while (items.Extent()) {
      const item = items.First();
      try { visit(item); } finally { dispose(item); }
      items.RemoveFirst();
    }
  } finally { [items, raw].forEach(dispose); }
}

function roundSeam(cad, stock, edges, radiusMm, stockVolume) {
  const oc = cad.getOC();
  let fillet, progress, result, faces = [];
  try {
    if (!edges.length || edges.length > 64) fail('新交线数量须在 1–64 之间。', 'SELECTOR_EMPTY');
    fillet = new oc.BRepFilletAPI_MakeFillet(stock.wrapped, oc.ChFi3d_FilletShape.ChFi3d_Rational);
    fillet.SetParams(.005, 1e-6, 1e-6, 4e-6, 1e-6, 1e-4);
    for (const edge of edges) if (!fillet.Contour(edge.wrapped)) fillet.Add(radiusMm, edge.wrapped);
    for (const edge of edges) if (!fillet.Contour(edge.wrapped)) fail('内核未登记一条新的交线。', 'BLEND_BUILD_FAILED');
    for (let contour = 1; contour <= fillet.NbContours(); contour++) {
      for (let i = 1; i <= fillet.NbEdges(contour); i++) {
        const propagated = fillet.Edge(contour, i);
        try {
          if (!edges.some(edge => edge.wrapped.IsSame(propagated))) fail('倒圆将传播到融合接缝以外。', 'SCOPE_EXPANSION_REQUIRED');
        } finally { dispose(propagated); }
      }
    }
    progress = new oc.Message_ProgressRange();
    fillet.Build(progress);
    if (!fillet.IsDone()) fail('内核未完成指定半径的接缝圆角。', 'BLEND_BUILD_FAILED');
    result = cad.cast(fillet.Shape());
    const volumeChangeMm3 = solidVolume(result, cad, '融合接缝圆角结果', 'BLEND_BUILD_FAILED') - stockVolume;
    if (Math.abs(volumeChangeMm3) <= 1e-8) fail('接缝倒圆没有改变材料体积。', 'BLEND_BUILD_FAILED');
    faces = result.faces;
    const generated = new Set();
    for (const edge of edges) {
      let found = false;
      visitHistory(fillet.Generated(edge.wrapped), oc, item => {
        const index = faces.findIndex(face => face.wrapped.IsSame(item));
        if (index >= 0) { generated.add(index); found = true; }
      });
      if (!found) fail('一条融合交线缺少可识别的过渡面。', 'BLEND_BUILD_FAILED');
    }
    const stations = [.02, .125, .25, .375, .5, .625, .75, .875, .98];
    const contacts = topologyDetails(result, {strictNativeNormals: true, normalStations: stations})
      .filter(row => row.adjacentFaceIds.length === 2 && row.adjacentFaceIds.some(index => generated.has(index)));
    if (!contacts.length || contacts.some(row => row.normalMeasurementErrors.length || !Number.isFinite(row.normalAngleDeg) || row.normalAngleDeg > .1)) {
      fail('实际过渡面没有通过两侧接缝的 G1 抽样检查。', 'BLEND_BUILD_FAILED');
    }
    const radiusSamples = [...generated].map(index => {
      try { return measureGeneratedSurfaceRadius(faces[index], radiusMm, cad); }
      catch { return null; }
    });
    const report = {
      requestedRadiusMm: radiusMm, newSeamCount: edges.length, generatedFaceCount: generated.size,
      contactEdgeCount: contacts.length, contactStationCount: stations.length,
      maxContactAngleDeg: Math.max(...contacts.map(row => row.normalAngleDeg)),
      radiusSamples, volumeChangeMm3,
    };
    const shape = result;
    result = null;
    return {shape, report};
  } finally { [result, progress, fillet, ...faces].forEach(dispose); }
}

function join(cad, inputs, radiusMm) {
  const oc = cad.getOC();
  const volumes = inputs.map(shape => solidVolume(shape, cad));
  return runBoolean(cad, oc.BRepAlgoAPI_Fuse, inputs, builder => {
    let fused = cad.cast(builder.Shape()), edges = [];
    try {
      const joinedVolume = solidVolume(fused, cad);
      const upper = volumes[0] + volumes[1];
      const epsilon = 1e-7 + upper * 1e-8;
      if (joinedVolume < Math.max(...volumes) - epsilon || joinedVolume > upper + epsilon) {
        fail(`融合结果体积 ${joinedVolume} mm³ 超出允许范围 ${Math.max(...volumes)}–${upper} mm³。`);
      }
      const overlapMm3 = Math.max(0, upper - joinedVolume);
      if (radiusMm === undefined) {
        const shape = fused;
        fused = null;
        return {shape, report: {overlapMm3}};
      }
      // Select from the current boolean history before any same-domain simplification.
      edges = fused.edges;
      const section = new Set();
      visitHistory(builder.SectionEdges(), oc, item => {
        const edge = edges.find(candidate => candidate.wrapped.IsSame(item));
        if (!edge) fail('布尔交线未出现在当前融合实体中。', 'SELECTOR_EMPTY');
        section.add(edge);
      });
      const rounded = roundSeam(cad, fused, [...section], radiusMm, joinedVolume);
      return {...rounded, report: {...rounded.report, overlapMm3}};
    } finally { [fused, ...edges].forEach(dispose); }
  });
}

function clearance(cad, inputs, limit = 1e-9) {
  const oc = cad.getOC();
  inputs.forEach(shape => solidVolume(shape, cad));
  return runBoolean(cad, oc.BRepAlgoAPI_Common, inputs, builder => {
    const common = cad.cast(builder.Shape());
    let solids = [];
    try {
      if (common.isNull) fail('孔规求交没有产生可核验结果。');
      solids = common.solids;
      const overlapMm3 = solids.reduce((sum, solid) => sum + preciseVolume(solid, oc), 0);
      if (!Number.isFinite(overlapMm3) || overlapMm3 > limit) {
        fail(`孔规或保护体与结果有材料干涉（${overlapMm3} mm³）。`, 'WORKBENCH_CLEARANCE_FAILED');
      }
      return {shape: inputs[0].clone(), report: {overlapMm3, maxOverlapMm3: limit}};
    } finally { [...solids, common].forEach(dispose); }
  });
}

export function placeWorkbenchShape(shape, placement = {}) {
  const report=shape.workbenchReport;
  const {rotationDeg, xMm = 0, yMm = 0, zMm = 0} = placement;
  if (rotationDeg) shape = shape.rotate(rotationDeg, [0, 0, 0], [0, 0, 1]);
  if (xMm || yMm || zMm) shape = shape.translate([xMm, yMm, zMm]);
  if(report)shape.workbenchReport=report;
  return shape;
}

// Restrict reprocessing to locally generated blanks. Imported faces and
// user-selected topology on other feature trees must remain untouched.
function cylinderChain(nodes,index){
  let node=nodes[index];
  while(node?.op==='cut'&&nodes[node.inputs[1]]?.op==='cylinder')node=nodes[node.inputs[0]];
  return node?.op==='splineSolid';
}

function centeredRadialTool(stock,tool){
  if(stock.op!=='splineSolid'||tool.op!=='splineSolid')return false;
  const a=stock.params,b=tool.params;
  if(a.wall?.kind!=='radial-v1'||b.wall?.kind!=='radial-v1'||a.mirror||b.mirror)return false;
  const [x,y,z]=a.top.center,[tx,ty,tz]=b.top.center;
  return x===tx&&y===ty&&b.wall.baseZ<a.wall.baseZ&&tz>z&&
    b.top.rings.every(row=>row.every(p=>p[2]===tz));
}

export async function buildWorkbenchProgram(cad, program, refs, sources, execute, context) {
  const programRefs = checkWorkbenchProgram(program);
  if (canonicalJson(refs) !== canonicalJson(programRefs)) fail('工作台配方来源与历史引用不一致。', 'HISTORY_INVALID');
  const bound = new Map(refs.map((id, i) => [id, sources[i]]));
  const checkpoint=workbenchCheckpoint(program.nodes,refs,context);
  const saved=checkpoint?.read();
  const built = [];
  const checks = saved?.checks??[];
  const reusedSteps=saved?checkpoint.cut+1:0;
  try {
    if(saved){
      built.length=checkpoint.cut;
      built.push(cad.deserializeShape(saved.brep));
    }
    for(let index=reusedSteps;index<program.nodes.length;index++){
      const {op,params,inputs}=program.nodes[index];
      const shapes = inputs.map(i => built[i]);
      let shape, report;
      try {
        switch (op) {
          case 'input': shape = bound.get(params.bodyId).clone(); break;
          case 'place': shape = placeWorkbenchShape(shapes[0].clone(), params); break;
          case 'splineSolid': shape = buildBSplineSolid(cad, params); report=shape.workbenchReport?.checks[0]; break;
          case 'ellipse': {
            const {center, normal, xDirection, majorRadius, minorRadius} = params;
            const n = Math.hypot(...normal), x = Math.hypot(...xDirection);
            if (minorRadius > majorRadius || n < 1e-12 || x < 1e-12 ||
                Math.abs(normal.reduce((sum, value, i) => sum + value * xDirection[i], 0)) > 1e-8 * n * x) {
              fail('椭圆主半轴须不小于副半轴，法向与主轴方向须非零且垂直。', 'PARAM_SCHEMA_INVALID');
            }
            shape = cad.makeEllipse(majorRadius, minorRadius, center, normal, xDirection);
            break;
          }
          case 'cylinder': {
            const {center, direction, radius, height} = params;
            if (Math.hypot(...direction) < 1e-12) fail('圆柱轴方向须非零。', 'PARAM_SCHEMA_INVALID');
            shape = cad.makeCylinder(radius, height, center, direction);
            break;
          }
          case 'surfaceFill': {
            if (shapes.some(edge => !(edge instanceof cad.Edge))) fail('填面需传入 1–12 条独立精确边。');
            const {thicknessMm, ...constraints} = params;
            shape = buildSurfaceFill(shapes, {...constraints,
              boundary: {kind: 'edges', edges: shapes.map((_, refIndex) => ({refIndex, edgeId: 0, kind: 'G0'}))},
              output: thicknessMm === undefined ? {kind: 'surface'} : {kind: 'thickened', thicknessMm},
            }, cad);
            break;
          }
          case 'surfaceTrim': {
            if (!(shapes[0] instanceof cad.Face)) fail('修剪须传入一张独立精确面及一个实体刀具。');
            shape = surfaceTrim({face: shapes[0], tool: shapes[1], mode: params.mode}, cad);
            break;
          }
          case 'cut': {
            shape=await execute(op,params,shapes);
            const [stock,tool]=inputs.map(i=>program.nodes[i]);
            if(centeredRadialTool(stock,tool)){
              const before=solidVolume(shapes[0],cad);
              let removedVolumeMm3=before-solidVolume(shape,cad);
              const epsilon=1e-7+before*1e-8;
              let seamShift=0;
              if(removedVolumeMm3<=epsilon){
                // Coincident parameter seams can yield a valid but uncut
                // body. Re-index the exact periodic control rings, not XYZ.
                const {top,wall}=tool.params;
                seamShift=Math.floor(top.rings[0].length/4);
                const rings=top.rings.map(row=>row.slice(seamShift).concat(row.slice(0,seamShift)));
                const alternate=buildBSplineSolid(cad,{wall,top:{...top,rings}});
                try{
                  dispose(shape);shape=null;
                  shape=await execute(op,params,[shapes[0],alternate]);
                  removedVolumeMm3=before-solidVolume(shape,cad);
                  if(removedVolumeMm3<=epsilon)fail('内窗切除没有产生可核实的材料变化。');
                }finally{dispose(alternate);}
              }
              report={removedVolumeMm3,seamShift};
            }
            if(cylinderChain(program.nodes,inputs[0])&&tool.op==='cylinder'){
              const fixed=refineHoleRims(cad,shape);
              report=fixed?.report;
              if(fixed?.shape){
                dispose(shape);
                shape=fixed.shape;
              }
            }
            break;
          }
          case 'union': ({shape, report} = join(cad, shapes, params.seamRadiusMm)); break;
          case 'checkClearance': ({shape, report} = clearance(cad, shapes, params.maxOverlapMm3)); break;
          case 'splineFace': {
            shape=buildSplineFace(cad,params);
            if(params.checkSectionsZMm){
              const audit=inspectRuledSections(shape,params.checkSectionsZMm,cad.getOC());
              if(audit.crossingCount||!audit.complete){
                const bad=audit.sections.find(s=>s.crossings.length)??audit.sections.find(s=>s.status!=='none-sampled');
                throw Object.assign(new Error(audit.crossingCount?'直纹面截线自交，已停止后续建模。':'指定高度未能完成截线检查。'),{
                  code:'WORKBENCH_PATCH_INVALID',details:{crossingCount:audit.crossingCount,
                    complete:audit.complete,firstIssue:bad,heights:audit.sections.map(s=>({zMm:s.zMm,status:s.status}))}
                });
              }
              report={sectionAudit:audit};
            }
            break;
          }
          case 'sphericalPatch': shape = buildSphericalPatch(cad, params); break;
          case 'replaceFaceRegion': ({shape, report} = replaceFaceRegion(cad, shapes, params)); break;
          case 'filletLaw': ({shape, report} = buildFilletLaw(cad, shapes[0], params)); break;
          case 'repairTrimParameters': ({shape, report} = repairCurveParameters(cad, shapes[0], params)); break;
          case 'matchPeriodicBoundary': ({shape, report} = matchPeriodicBoundary(cad, shapes[0], params)); break;
          case 'clipFlatBack': ({shape, report} = buildFlatBackClip(cad, shapes[0], params)); break;
          case 'replaceCutWindow': ({shape, report} = replaceCutWindow(cad, shapes, params)); break;
          default: shape = await execute(op, params, shapes);
        }
        if (!shape || shape.isNull) fail('操作生成空几何。');
        if (report) checks.push({node: index, op, ...report});
        if(index===checkpoint?.cut)checkpoint.stage(shape,checks);
        built.push(shape);
      } catch (error) {
        dispose(shape);
        if (error instanceof WebAssembly.RuntimeError) throw error;
        throw Object.assign(new Error(`建模步骤 ${index + 1}（${op}）：${error?.message || error}`, {cause:error}), {
          code: error?.code || 'GEOMETRY_INVALID', stage: 'build', path: `params.program.nodes.${index}`, details: error?.details,
        });
      }
    }
    const output = built.at(-1);
    solidVolume(output, cad);
    checkpoint?.commit();
    output.workbenchReport = {version: 1, stepCount: built.length, inputIds: [...refs], checks,
      ...(checkpoint?{reusedSteps}:{})};
    built.pop();
    return output;
  } finally { built.reverse().forEach(dispose); }
}
