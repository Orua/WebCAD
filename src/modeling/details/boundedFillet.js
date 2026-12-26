import { junctionFillet } from './junction-fillet.js';
import { rollingSegment } from './spatial-rolling.js';
import { softFillet } from './soft-ends.js';
import { autoFillet, segmentedFillet } from './segmented-fillet.js';

const MIN_RADIUS = 0.01;
const MAX_RADIUS = 100;
const MAX_SELECTION = 16;
const MAX_EDGES = 2048;
const MAX_FACES = 512;
const EPS = 1e-6;

const edgeIdList = {
  type: 'array', minItems: 1, maxItems: MAX_SELECTION, uniqueItems: true,
  items: { type: 'integer', minimum: 0, maximum: MAX_EDGES - 1 },
};

export const schema = {
  type: 'object',
  additionalProperties: false,
  required: ['edgeIds', 'radius'],
  not: {
    anyOf: [
      {required:['segments'],properties:{edgeIds:{minItems:2}}},
      {required:['autoRange'],properties:{edgeIds:{minItems:2}}},
      {required:['autoRange','segments']},
      {required:['radiusStations'],not:{required:['segments']}},
      {required:['radiusStations'],properties:{segments:{minItems:2}}},
      {required:['radiusStations','endMode']},{required:['radiusStations','radiusMode']},
      {required:['junction'],properties:{edgeIds:{maxItems:2}}},
      {required:['junction','segments']},
      {required:['radiusMode'],not:{required:['segments']}},
      {required:['radiusMode','endMode']},
      {required:['endMode'],not:{required:['segments','transitionFraction']}},
      {required:['endMode'],properties:{segments:{minItems:2}}},
      {required:['transitionFraction'],not:{required:['endMode']}},
    ],
    description: '分段只选一条边，自动和手动区间互斥。渐消或光顺收尾须指定一段和单端过渡比例。交汇需至少三条整边，滚动球需指定区间。',
  },
  properties: {
    edgeIds: edgeIdList,
    endMode:{type:'string',enum:['taper','smooth'],description:'Explicit variable-radius ends on one interior span. Omit for planar stops.'},
    radiusStations:{type:'array',minItems:3,maxItems:12,items:{type:'array',minItems:2,maxItems:2,items:{type:'number',minimum:0,maximum:100}},
      description:'Ordered [fraction, radius in mm] on one straight span. Start at [0,0], end at [1,0]. Maximum must equal radius. Planar supports only.'},
    transitionFraction:{type:'number',exclusiveMinimum:0,exclusiveMaximum:.5,description:'Share of span length at each end. The middle retains radius.'},
    junction:{type:'boolean',enum:[true],description:'Select all three or more sharp edges meeting at one vertex, with one fixed radius. No segments.'},
    radiusMode:{type:'string',enum:['rolling'],description:'Require the rolling sphere envelope and verify principal curvature on each specified span. Incompatible with variable ends.'},
    autoRange: {type:'boolean',enum:[true],description:'Find interior ranges on one edge, reserve the ends, and verify the entire candidate at the requested radius. Omit segments.'},
    segments: {
      type: 'array', minItems: 1, maxItems: 4,
      description: 'One sharp edge only. Strictly disjoint, ordered intervals in its original normalized curve parameter, 0 < from < to < 1. Ends default to planar stops. Omit for whole straight edges.',
      items: { type: 'object', additionalProperties: false, required: ['from','to'], properties: {
        from: {type:'number',exclusiveMinimum:0,exclusiveMaximum:1}, to: {type:'number',exclusiveMinimum:0,exclusiveMaximum:1},
      } },
    },
    protectedFaceIds: {type:'array',minItems:1,maxItems:64,uniqueItems:true,items:{type:'integer',minimum:0,maximum:MAX_FACES-1}},
    radius: { type: 'number', minimum: MIN_RADIUS, maximum: MAX_RADIUS },
  },
};

const dispose = object => object?.delete();
const dot = (a, b) => a.reduce((sum, value, index) => sum + value * b[index], 0);
const add = (a, b) => a.map((value, index) => value + b[index]);
const sub = (a, b) => a.map((value, index) => value - b[index]);
const scale = (a, factor) => a.map(value => value * factor);
const norm = a => Math.hypot(...a);
const unit = a => scale(a, 1 / norm(a));
const cross = (a, b) => [
  a[1] * b[2] - a[2] * b[1],
  a[2] * b[0] - a[0] * b[2],
  a[0] * b[1] - a[1] * b[0],
];

function fail(code, message, details = {}) {
  throw Object.assign(new Error(message), { code, details });
}

function tuple(vector) {
  try {
    return vector.toTuple();
  } finally {
    dispose(vector);
  }
}

function volumeOf(shape, oc) {
  const props = new oc.GProp_GProps();
  try {
    const error = oc.BRepGProp.VolumePropertiesGK(shape.wrapped, props, 1e-9, true, true, false, false, false);
    if (!Number.isFinite(error) || error < 0) fail('VOLUME_NOT_VERIFIED', 'Adaptive volume integration failed');
    return props.Mass();
  } finally {
    dispose(props);
  }
}

function validSolid(shape, cad, oc, label) {
  if (!(shape instanceof cad.Solid)) {
    fail('SOLID_REQUIRED', label + ' must be a single solid');
  }
  const check = new oc.BRepCheck_Analyzer(shape.wrapped, true, false, false);
  let shellCount = 0;
  try {
    for (const shell of cad.iterTopo(shape.wrapped, 'shell')) {
      try {
        if (!oc.BRep_Tool.IsClosed(shell)) {
          fail('OPEN_SHELL', label + ' contains an open shell');
        }
        shellCount++;
      } finally {
        dispose(shell);
      }
    }
    const volume = volumeOf(shape, oc);
    if (!shellCount || !check.IsValid() || !Number.isFinite(volume) || volume <= 0) {
      fail('INVALID_SOLID', label + ' is not a valid positive-volume solid');
    }
    return volume;
  } finally {
    dispose(check);
  }
}

function booleanOp(Operator, source, tools, oc, inspect) {
  const operation = new Operator();
  const args = new oc.NCollection_List_TopoDS_Shape();
  const cutters = new oc.NCollection_List_TopoDS_Shape();
  try {
    dispose(args.Append(source.wrapped));
    for (const tool of tools) dispose(cutters.Append(tool.wrapped));
    operation.SetArguments(args);
    operation.SetTools(cutters);
    operation.SetNonDestructive(true);
    operation.SetToFillHistory(Boolean(inspect));
    operation.Build();
    if (!operation.IsDone() || operation.HasErrors?.()) {
      fail('BOOLEAN_FAILED', 'OpenCascade did not complete the local operation');
    }
    if (inspect) inspect(operation);
    return operation.Shape();
  } finally {
    [operation, args, cutters].forEach(dispose);
  }
}

function castOwned(raw, cad) {
  try {
    return cad.cast(raw);
  } finally {
    dispose(raw);
  }
}

function directSolid(shape, cad, oc) {
  if (shape instanceof cad.Solid) return shape;
  if (!(shape instanceof cad.Compound) || shape.wrapped.NbChildren() !== 1) return null;
  const types = oc.TopAbs_ShapeEnum;
  const finder = new oc.TopExp_Explorer(shape.wrapped, types.TopAbs_SOLID, types.TopAbs_SHAPE);
  try {
    return finder.More() && finder.Depth() === 1 ? castOwned(finder.Current(), cad) : null;
  } finally {
    dispose(finder);
  }
}

function onlySolid(raw, cad, oc) {
  if (raw.IsNull()) {
    dispose(raw);
    fail('EMPTY_CUT', 'The operation returned an empty shape');
  }
  const shape = castOwned(raw, cad);
  const solid = directSolid(shape, cad, oc);
  if (shape !== solid) dispose(shape);
  if (solid) return solid;
  fail('NOT_SINGLE_SOLID', 'The operation must produce exactly one solid');
}

function extrusion(face, vector, oc, cad) {
  const direction = new oc.gp_Vec(...vector);
  let prism;
  try {
    prism = new oc.BRepPrimAPI_MakePrism(face.wrapped, direction, true, true);
    return onlySolid(prism.Shape(), cad, oc);
  } finally {
    [prism, direction].forEach(dispose);
  }
}

function supportIds(edge, faces) {
  const adjacent = [];
  faces.forEach((face, index) => {
    const boundary = face.edges;
    try {
      if (boundary.some(candidate => candidate.isSame(edge))) adjacent.push(index);
    } finally {
      boundary.forEach(dispose);
    }
  });
  return adjacent;
}

function specification(edge, edgeId, faces, radius) {
  if (edge.geomType !== 'LINE') {
    fail('UNSUPPORTED_EDGE', 'Only straight sharp edges are supported', { edgeId });
  }
  const faceIds = supportIds(edge, faces);
  if (faceIds.length !== 2 || faceIds.some(id => faces[id].geomType !== 'PLANE')) {
    fail('UNSUPPORTED_SUPPORTS', 'The edge requires two planar support faces', { edgeId, faceIds });
  }
  const start = tuple(edge.startPoint);
  const end = tuple(edge.endPoint);
  const length = norm(sub(end, start));
  if (!Number.isFinite(length) || length < 20 * EPS) {
    fail('SHORT_EDGE', 'The selected edge is too short', { edgeId });
  }
  const axis = unit(sub(end, start));
  const middle = scale(add(start, end), 0.5);
  const [n1, n2] = faceIds.map(id => unit(tuple(faces[id].normalAt(middle))));
  const b1 = sub(n2, scale(n1, dot(n1, n2)));
  const b2 = sub(n1, scale(n2, dot(n1, n2)));
  if (norm(b1) < 0.15 || Math.max(Math.abs(dot(axis, n1)), Math.abs(dot(axis, n2))) > EPS) {
    fail('UNSUPPORTED_ANGLE', 'Support planes cannot define a stable tangent profile', { edgeId });
  }
  const d1 = scale(unit(b1), -1);
  const d2 = scale(unit(b2), -1);
  // Inward tangency directions define the section and the two oblique trim projections.
  const bisector = unit(add(d1, d2));
  const theta = Math.acos(Math.max(-1, Math.min(1, dot(d1, d2))));
  const reach = radius / Math.tan(theta / 2);
  const centerOffset = scale(bisector, radius / Math.sin(theta / 2));
  const sectionArea = (reach * radius - radius * radius * (Math.PI - theta) / 2);
  return {
    edgeId, faceIds, start, end, middle, axis, length, projectionDirs: [d2, d1], radius, reach,
    center: add(start, centerOffset),
    tangentStarts: [add(start, scale(d1, reach)), add(start, scale(d2, reach))],
    arcMid: add(start, sub(centerOffset, scale(bisector, radius))),
    nominalVolume: sectionArea * length,
  };
}

function distanceBetween(a, b, oc) {
  const extrema = new oc.BRepExtrema_DistShapeShape();
  try {
    extrema.LoadS1(a.wrapped);
    extrema.LoadS2(b.wrapped);
    if (!extrema.Perform() || !extrema.IsDone()) fail('CLEARANCE_UNKNOWN', 'Could not measure hole clearance');
    return extrema.Value();
  } finally {
    dispose(extrema);
  }
}

function makeTool(spec, faces, cad, oc) {
  const { start, axis, length, tangentStarts: [a, b], arcMid, faceIds, projectionDirs, reach } = spec;
  const objects = [];
  const keep = object => { objects.push(object); return object; };
  try {
    const wire = keep(cad.assembleWire([
      keep(cad.makeLine(start, a)),
      keep(cad.makeThreePointArc(a, arcMid, b)),
      keep(cad.makeLine(b, start)),
    ]));
    const section = keep(cad.makeFace(wire));
    const blank = keep(extrusion(section, scale(axis, length), oc, cad));
    let cutter = blank;
    faceIds.forEach((faceId, index) => {
      const face = faces[faceId];
      const outer = castOwned(oc.BRepTools.OuterWire(face.wrapped), cad);
      const wires = face.wires;
      try {
        const clearance = Math.max(20 * EPS, spec.radius * 0.05);
        if (wires.some(wire => !wire.isSame(outer) && distanceBetween(blank, wire, oc) <= clearance)) {
          fail('NEAR_HOLE', 'The cutter lacks clearance from a hole boundary', { edgeId: spec.edgeId, faceId, clearanceMm: clearance });
        }
      } finally {
        dispose(outer);
        wires.forEach(dispose);
      }
      // Sweep the complete trimmed face, including its inner and outer wires.
      const mask = keep(extrusion(face, scale(projectionDirs[index], reach * 2 + 100 * EPS), oc, cad));
      cutter = keep(onlySolid(booleanOp(oc.BRepAlgoAPI_Common, cutter, [mask], oc), cad, oc));
    });
    const volume = volumeOf(cutter, oc);
    if (!Number.isFinite(volume) || volume < 0.5 * spec.nominalVolume ||
        volume > spec.nominalVolume * 1.0001 + 1e-7) {
      fail('INSUFFICIENT_SUPPORT', 'The trimmed profile has insufficient support', { edgeId: spec.edgeId, volume, nominalVolume: spec.nominalVolume, reach, start, length });
    }
    objects.pop();
    return { cutter, volume };
  } finally {
    objects.reverse().forEach(dispose);
  }
}

function terminalPlaneIds(specs, faces) {
  return faces.flatMap((face, faceId) => {
    if (face.geomType !== 'PLANE') return [];
    const normal = unit(tuple(face.normalAt()));
    const eligible = specs.filter(spec => norm(cross(normal, spec.axis)) <= EPS);
    if (!eligible.length) return [];
    const boundaries = face.edges;
    try {
      const vertices = boundaries.flatMap(edge => [tuple(edge.startPoint), tuple(edge.endPoint)]);
      return eligible.some(spec => [spec.start, spec.end].some(end =>
        vertices.some(vertex => norm(sub(vertex, end)) <= 20 * EPS))) ? [faceId] : [];
    } finally {
      boundaries.forEach(dispose);
    }
  });
}

function areaOf(face, oc) {
  const props = new oc.GProp_GProps();
  try {
    oc.BRepGProp.SurfaceProperties(face.wrapped, props, 1e-9, false);
    return props.Mass();
  } finally {
    dispose(props);
  }
}

function faceHistory(operation, faces, cad, oc) {
  return faces.map((face, faceId) => {
    const beforeArea = areaOf(face, oc);
    const changed = operation.Modified(face.wrapped);
    try {
      if (!changed.Size() && !operation.IsDeleted(face.wrapped)) {
        return { faceId, geometry: face.geomType, beforeArea, afterArea: beforeArea, lineage: 'unchanged' };
      }
      let afterArea = 0;
      while (changed.Size()) {
        const part = castOwned(changed.First(), cad);
        try {
          if (part instanceof cad.Face) afterArea += areaOf(part, oc);
        } finally {
          dispose(part);
        }
        changed.RemoveFirst();
      }
      return { faceId, geometry: face.geomType, beforeArea, afterArea, lineage: 'modified' };
    } finally {
      dispose(changed);
    }
  });
}

function retainedEdges(operation, edges) {
  return edges.flatMap((edge, edgeId) => {
    if (operation.IsDeleted(edge.wrapped)) return [];
    const modified = operation.Modified(edge.wrapped);
    try {
      return modified.Size() ? [] : [edgeId];
    } finally {
      dispose(modified);
    }
  });
}

function tangentCoverage(boundaries, spec, tangentStart) {
  const intervals = boundaries.flatMap(edge => {
    if (edge.geomType !== 'LINE') return [];
    const offsets = [tuple(edge.startPoint), tuple(edge.endPoint)].map(point => sub(point, tangentStart));
    if (offsets.some(offset => norm(cross(offset, spec.axis)) > 10 * EPS)) return [];
    const stations = offsets.map(offset => dot(offset, spec.axis));
    return [[Math.min(...stations), Math.max(...stations)]];
  });
  return [0.25, 0.5, 0.75].every(fraction => intervals.some(([lo, hi]) =>
    fraction * spec.length >= lo - 20 * EPS && fraction * spec.length <= hi + 20 * EPS));
}

function verifyRadius(result, specs, oc) {
  const faces = result.faces;
  try {
    const cylinders = faces.flatMap((face, resultFaceId) => {
      if (face.geomType !== 'CYLINDRE') return [];
      const surface = new oc.BRepAdaptor_Surface(face.wrapped, true);
      const cylinder = surface.Cylinder();
      const axis = cylinder.Axis();
      const direction = axis.Direction();
      const location = axis.Location();
      try {
        return [{
          resultFaceId, radius: cylinder.Radius(),
          direction: [direction.X(), direction.Y(), direction.Z()],
          center: [location.X(), location.Y(), location.Z()],
        }];
      } finally {
        [location, direction, axis, cylinder, surface].forEach(dispose);
      }
    });
    return specs.map(spec => {
      const matches = cylinders.filter(cylinder =>
        Math.abs(cylinder.radius - spec.radius) <= EPS &&
        norm(cross(cylinder.direction, spec.axis)) <= EPS &&
        norm(cross(sub(cylinder.center, spec.center), spec.axis)) <= 10 * EPS);
      const covered = matches.flatMap(match => {
        const boundaries = faces[match.resultFaceId].edges;
        try {
          const positions = boundaries.flatMap(edge => [edge.startPoint, edge.endPoint].map(point =>
            dot(sub(tuple(point), spec.start), spec.axis)));
          if (!positions.length || !spec.tangentStarts.every(start => tangentCoverage(boundaries, spec, start))) {
            return [];
          }
          const range = [Math.min(...positions), Math.max(...positions)];
          return range[0] >= -20 * EPS && range[1] <= spec.length + 20 * EPS ? [{ ...match, range }] : [];
        } finally {
          boundaries.forEach(dispose);
        }
      });
      const accepted = covered.find(match => match.range[0] <= 0.25 * spec.length &&
        match.range[1] >= 0.75 * spec.length);
      if (!accepted) fail('RADIUS_NOT_VERIFIED', 'The selected edge has no verified local tangent cylinder', { edgeId: spec.edgeId });
      return accepted;
    });
  } finally {
    faces.forEach(dispose);
  }
}

export function build(sources, p, cad, oc) {
  if (!Array.isArray(sources) || sources.length !== 1) fail('SOURCE_COUNT', 'Provide exactly one source solid');
  if (!p || Object.getPrototypeOf(p) !== Object.prototype ||
      Object.keys(p).some(k=>!['edgeIds','radius','protectedFaceIds','segments','autoRange','endMode','transitionFraction','radiusMode','junction','radiusStations'].includes(k)) || !Object.hasOwn(p, 'edgeIds') || !Object.hasOwn(p, 'radius') ||
      !Number.isFinite(p.radius) || p.radius < MIN_RADIUS || p.radius > MAX_RADIUS ||
      !Array.isArray(p.edgeIds) || !p.edgeIds.length || p.edgeIds.length > MAX_SELECTION ||
      !Array.from(p.edgeIds).every(id => Number.isInteger(id) && id >= 0 && id < MAX_EDGES) ||
      new Set(p.edgeIds).size !== p.edgeIds.length) {
    fail('PARAM_SCHEMA_INVALID', 'Supply unique zero-based edgeIds and a finite radius from 0.01 to 100 mm');
  }
  const [input] = sources;
  const source = directSolid(input, cad, oc);
  if (!source) fail('SOLID_REQUIRED', 'Provide a single replicad Solid');
  const edges = [];
  const faces = [];
  const tools = [];
  let result;
  try {
    edges.push(...source.edges);
    faces.push(...source.faces);
    if (edges.length > MAX_EDGES || faces.length > MAX_FACES) {
      fail('SOURCE_CAPACITY', 'Source topology exceeds the supported capacity');
    }
    if (p.edgeIds.some(id => id >= edges.length)) fail('EDGE_NOT_FOUND', 'Edge ID does not exist in the current source');
    const locked=p.protectedFaceIds??[];
    if(!Array.isArray(locked)||locked.length>64||new Set(locked).size!==locked.length||
      !locked.every(i=>Number.isInteger(i)&&i>=0&&i<faces.length))
      fail('STALE_REFERENCE','保护面编号与当前实体不匹配。');
    if(Object.hasOwn(p,'radiusStations')){
      if(['autoRange','junction','radiusMode','endMode','transitionFraction'].some(k=>Object.hasOwn(p,k)))
        fail('PARAM_SCHEMA_INVALID','多站半径需单独使用。');
      return softFillet(source,{...p,endMode:'profile'},cad,oc);
    }
    if(Object.hasOwn(p,'junction')){
      if(['autoRange','endMode','transitionFraction','radiusMode','segments'].some(k=>Object.hasOwn(p,k)))
        fail('PARAM_SCHEMA_INVALID','交汇圆角要求完整边和同一个半径。');
      return junctionFillet(source,p,cad,oc);
    }
    if(Object.hasOwn(p,'radiusMode')){
      if(p.radiusMode!=='rolling'||['autoRange','endMode','transitionFraction'].some(k=>Object.hasOwn(p,k)))
        fail('PARAM_SCHEMA_INVALID','滚动球需要手动区间和固定半径。');
      return rollingSegment(source,p,cad,oc);
    }
    if (Object.hasOwn(p,'endMode')||Object.hasOwn(p,'transitionFraction')) {
      if(Object.hasOwn(p,'autoRange'))fail('PARAM_SCHEMA_INVALID','收尾需要一段明确指定的区间。');
      return softFillet(source,p,cad,oc);
    }
    if (Object.hasOwn(p,'autoRange')) {
      if(p.autoRange!==true)fail('PARAM_SCHEMA_INVALID','启用自动选段请传 true，手动时省略。');
      return autoFillet(source,p,cad,oc);
    }
    if (Object.hasOwn(p, 'segments')) return segmentedFillet(source, p, cad, oc);
    const sourceVolume = validSolid(source, cad, oc, 'Source');
    const specs = p.edgeIds.map(id => specification(edges[id], id, faces, p.radius));
    for (const [index, spec] of specs.entries()) {
      for (const other of specs.slice(0, index)) {
        if ([spec.start, spec.end].some(a => [other.start, other.end].some(b => norm(sub(a, b)) <= 20 * EPS))) {
          fail('ADJACENT_TARGETS', 'Selected edges share an endpoint and require a vertex blend', { edgeIds: [spec.edgeId, other.edgeId] });
        }
      }
      tools.push(makeTool(spec, faces, cad, oc));
    }
    let history, retainedSourceEdgeIds;
    result = onlySolid(booleanOp(oc.BRepAlgoAPI_Cut, source, tools.map(tool => tool.cutter), oc, operation => {
      history = faceHistory(operation, faces, cad, oc);
      retainedSourceEdgeIds = retainedEdges(operation, edges);
    }), cad, oc);
    const resultVolume = validSolid(result, cad, oc, 'Result');
    const removedVolume = sourceVolume - resultVolume;
    const plannedVolume = tools.reduce((sum, tool) => sum + tool.volume, 0);
    if (!(removedVolume > 0) || Math.abs(removedVolume - plannedVolume) > Math.max(2e-6, plannedVolume * 1e-4)) {
      fail('MATERIAL_MISMATCH', 'The local cutters overlap or extend outside solid material', { removedVolume, plannedVolume, sourceVolume, resultVolume, history });
    }
    const permittedTerminalFaceIds = terminalPlaneIds(specs, faces);
    const affected = new Set([...specs.flatMap(spec => spec.faceIds), ...permittedTerminalFaceIds]);
    const changed = history.filter(item => Math.abs(item.beforeArea - item.afterArea) > Math.max(1e-7, item.beforeArea * 1e-7));
    const protectedChanges=history.filter(item=>locked.includes(item.faceId)&&item.lineage!=='unchanged');
    if(protectedChanges.length)fail('PROTECTED_FACE_CHANGED','倒圆将改变指定保护面的边界。',{faces:protectedChanges});
    const escaped = changed.filter(item => !affected.has(item.faceId));
    if (escaped.length) fail('BLEND_BUILD_FAILED', '当前圆角半径会使加工超出所选边的支承范围。请检查半径与局部壁厚。',{
      radiusMm:p.radius,faces:escaped
    });
    if (p.edgeIds.some(id => retainedSourceEdgeIds.includes(id))) {
      fail('TARGET_EDGE_RETAINED', 'A selected sharp edge remains unchanged');
    }
    const cylinders = verifyRadius(result, specs, oc);
    result.detailReport = {
      strategy: 'trimmed-exact-circular-prism',
      sourceEdgeIds: [...p.edgeIds], lockedFaceIds:[...locked],
      expandedEdgeIds: [],
      endTreatment: 'fixed-axial-interval-and-support-face-trims',
      retainedSourceEdgeIds,
      radiusMm: p.radius,
      sourceVolumeMm3: sourceVolume,
      resultVolumeMm3: resultVolume,
      removedVolumeMm3: removedVolume,
      plannedVolumeMm3: plannedVolume,
      affectedFaces: changed,
      permittedTerminalFaceIds,
      protectedFaces: history.filter(item => !affected.has(item.faceId)),
      edges: specs.map((spec, index) => ({
        edgeId: spec.edgeId, supportFaceIds: spec.faceIds, start: spec.start, end: spec.end,
        tangentOffsetMm: spec.reach, radiusMm: cylinders[index].radius,
        tangentStarts: spec.tangentStarts, tangentCheckFractions: [0.25, 0.5, 0.75],
        resultFaceId: cylinders[index].resultFaceId, cylinderAxis: spec.axis,
        axialRangeMm: cylinders[index].range,
        verifiedCutterVolumeMm3: tools[index].volume,
      })),
    };
    const output = result;
    result = null;
    return output;
  } finally {
    dispose(result);
    tools.forEach(tool => dispose(tool.cutter));
    edges.forEach(dispose);
    faces.forEach(dispose);
    if (source !== input) dispose(source);
  }
}
