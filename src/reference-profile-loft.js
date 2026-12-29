import { prepareReferenceProfile, checkShape } from './reference-profile-wires.js';
import { releaseNativeBoolean } from './modeling/io/native-boolean-lifetime.js';
import { hasNonSeamSections } from './modeling/sweep-intersections.js';

const dispose = value => { try { value?.delete?.(); } catch {} };
const dot = (a, b) => a.reduce((sum, value, i) => sum + value * b[i], 0);
const coordinates = vector => { try { return vector.toTuple(); } finally { dispose(vector); } };
const analyticWalls = new Set(['PLANE', 'CYLINDRE', 'CONE']);

function hasOrderedParallelSections(profiles) {
  if (profiles.some(({ face }) => face.geomType !== 'PLANE')) return false;
  const axis = coordinates(profiles[0].face.normalAt());
  if (profiles.some(({ face }) => Math.abs(dot(axis, coordinates(face.normalAt()))) < 1 - 1e-10)) return false;
  const stations = profiles.map(({ face }) => dot(coordinates(face.center), axis));
  const steps = stations.slice(1).map((value, i) => value - stations[i]);
  return steps.every(step => step >= -1e-7) || steps.every(step => step <= 1e-7);
}

function commonArea(left, right, oc) {
  let builder, args, tools, common, props;
  try {
    builder = new oc.BRepAlgoAPI_Common();
    args = new oc.NCollection_List_TopoDS_Shape();
    tools = new oc.NCollection_List_TopoDS_Shape();
    args.Append(left.wrapped); tools.Append(right.wrapped);
    builder.SetArguments(args); builder.SetTools(tools);
    builder.SetNonDestructive(true);
    builder.Build();
    if (!builder.IsDone() || builder.HasErrors()) return 0;
    common = builder.Shape();
    if (common.IsNull()) return 0;
    props = new oc.GProp_GProps();
    oc.BRepGProp.SurfaceProperties(common, props, 1e-8, false);
    return props.Mass();
  } finally {
    try { releaseNativeBoolean(builder); } finally { [props, common, tools, args].forEach(dispose); }
  }
}

function checkReturnWalls(shape, cad) {
  const faces = shape.faces, oc = cad.getOC();
  try {
    const walls = faces.flatMap(face => {
      const type = face.geomType;
      if (!analyticWalls.has(type)) return [];
      const box = face.boundingBox;
      try { return [{ face, type, bounds: box.bounds }]; } finally { dispose(box); }
    });
    for (let i = 0; i < walls.length; i++) for (let j = i + 1; j < walls.length; j++) {
      const a = walls[i], b = walls[j];
      if (a.type !== b.type ||
          a.bounds[0].some((v, k) => Math.max(v, b.bounds[0][k]) > Math.min(a.bounds[1][k], b.bounds[1][k]))) continue;
      // A shared edge has zero area. The return itself may form a valid inner wall.
      if (commonArea(a.face, b.face, oc) > 1e-8)
        throw Object.assign(new Error('直纹放样折返造成边界面重叠，请调整截面顺序或尺寸。'), { code: 'GEOMETRY_INVALID' });
    }
  } finally { faces.forEach(dispose); }
}

export function buildReferenceLoft(shapes, params = {}, cad) {
  if (!Array.isArray(shapes) || shapes.length < 2 || shapes.length > 12)
    throw new Error('参考放样需要 2–12 个有序截面');
  if (params?.ruled !== undefined && typeof params.ruled !== 'boolean') throw new Error('ruled 必须为布尔值');
  const ruled = params?.ruled ?? false, checkFold = ruled && shapes.length >= 3;
  const profiles = [], copies = []; let result, solids;
  try {
    for (const shape of shapes) {
      // OCCT adds pcurves to section edges even if the candidate is later rejected.
      const source = checkFold && typeof shape?.serialize === 'function' ? cad.deserializeShape(shape.serialize()) : shape;
      if (source !== shape) copies.push(source);
      profiles.push(prepareReferenceProfile(source, cad));
    }
    result = cad.loft(profiles.map(p => p.wire), { ruled });
    checkShape(result, cad, '放样结果');
    solids = result.solids;
    if (solids.length !== 1 || !(cad.measureVolume(result) > 1e-10)) throw new Error('放样必须生成一个有效正体积实体');
    // Only ordered parallel sections rule out a return by their plane order.
    // With tilted profiles, validate the actual trimmed boundaries as well.
    if (checkFold && !hasOrderedParallelSections(profiles)) {
      checkReturnWalls(result, cad);
      if (hasNonSeamSections(result, cad, '直纹放样折返'))
        throw Object.assign(new Error('直纹放样折返产生接缝外自交，请调整截面顺序、位置或尺寸。'), { code: 'GEOMETRY_INVALID' });
    }
    const complete = result; result = null; return complete;
  } finally {
    solids?.forEach(dispose); dispose(result);
    profiles.reverse().forEach(p => p.release()); copies.forEach(dispose);
  }
}
