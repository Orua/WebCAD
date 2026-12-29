import {buildReferenceExtrude} from '../../reference-profile-extrude.js';
import { validMaterialSolid, validateMaterialChange } from './material-validation.js';

const dispose = value => { try { value?.delete?.(); } catch {} };
const fail = message => { throw Object.assign(new Error(message), { code: 'PROFILE_EXTRUDE_INVALID' }); };
const dot = (a, b) => a.reduce((sum, v, i) => sum + v * b[i], 0);

// A point on an infinite plane may be far outside the model. Subtracting
// the profile center first loses local detail, and the large products in
// n·point may also cancel. Sum both dot products in exact binary64 units
// (2^-1074 per input); the common scale cancels in the ratio.
function planeTravel(point, origin, normal, direction) {
  const view = new DataView(new ArrayBuffer(8));
  function units(x) {
    if (!Number.isFinite(x)) fail('平面求交需要有限坐标与方向');
    view.setFloat64(0, x);
    const bits = view.getBigUint64(0), exponent = (bits >> 52n) & 2047n;
    const leading = 1n << 52n, fraction = bits & (leading - 1n);
    const value = exponent ? (leading + fraction) << (exponent - 1n) : fraction;
    return x < 0 ? -value : value;
  }
  let offset = 0n, slope = 0n;
  for (let i = 0; i < 3; i++) {
    const n = units(normal[i]);
    offset += n * (units(point[i]) - units(origin[i]));
    slope += n * units(direction[i]);
  }
  if (!slope) fail('拉伸方向与目标平面平行，无法到达');
  // Keep 80 fractional bits before rounding to Number, including at the
  // minimum supported travel of 1e-7 mm. Range checks remain at the caller.
  return Number((offset << 80n) / slope) / 2 ** 80;
}

function projectionFrame(origin, direction, oc, hold) {
  const point = hold(new oc.gp_Pnt(...origin));
  const axis = hold(new oc.gp_Dir(...direction));
  const frame = hold(new oc.gp_Ax3(point, axis));
  const transform = hold(new oc.gp_Trsf());
  transform.SetTransformation(frame);
  return transform;
}

// Project the actual BRep, not the corners of its world bounding box.
// Include face interiors, since a support point may lie off all edges.
function throughDepth(target, origin, direction, cad) {
  const oc = cad.getOC(), [hold, release] = cad.localGC();
  try {
    const transform = projectionFrame(origin, direction, oc, hold);
    const moved = hold(new oc.BRepBuilderAPI_Transform(target.wrapped, transform, false, false));
    const box = hold(new oc.Bnd_Box());
    oc.BRepBndLib.AddOptimal(hold(moved.Shape()), box, false, false);
    const near = hold(box.CornerMin()).Z(), far = hold(box.CornerMax()).Z();
    if (!Number.isFinite(near) || !Number.isFinite(far) || near < -1e-5 || far <= 1e-8)
      fail('轮廓平面须位于目标实体外侧或边界，方向须指向目标；不能从实体内部只切一半却称贯穿');
    return far + Math.max(0.05, (far-near) * 0.01);
  } finally { release(); }
}

// In the target frame the remaining travel is -Z / (n·d). Its extrema
// occur on the trimming wires, including along curved edges between vertices.
function obliqueDepth(faces, plane, cosine, cad) {
  const oc = cad.getOC(), [hold, release] = cad.localGC();
  try {
    const transform = projectionFrame(plane.origin.toTuple(), plane.zDir.toTuple(), oc, hold);
    const box = hold(new oc.Bnd_Box());
    for (const face of faces) {
      const wires = face.wires;
      try {
        for (const wire of wires) {
          const move = hold(new oc.BRepBuilderAPI_Transform(wire.wrapped, transform, false, false));
          oc.BRepBndLib.AddOptimal(hold(move.Shape()), box, false, false);
        }
      } finally { wires.forEach(dispose); }
    }
    const near = -hold(box.CornerMax()).Z() / cosine;
    const far = -hold(box.CornerMin()).Z() / cosine;
    if (!(near > 1e-7 && far >= near && far <= 1e6))
      fail('斜面与余量使轮廓局部行程无效，所有位置须大于 1e-7 且不超过 1000000 mm');
    // Keep the temporary prism cap clear of the cutting plane even at grazing angles.
    return far + 0.01 / cosine;
  } finally { release(); }
}

function extrudeRegion(face, direction, distance, plane, cad) {
  const prism = buildReferenceExtrude(face, {direction, distance}, cad);
  if (!plane) return prism;
  let clipped;
  try {
    clipped = prism.cutPlane(plane, 0, 'negative');
    if (!clipped) fail('斜面裁切未得到有效实体');
    validMaterialSolid(clipped, cad, '斜面裁切结果');
    return clipped;
  } catch (error) { dispose(clipped); throw error; }
  finally { dispose(prism); }
}

export function buildProfileExtrude(shapes, params, cad, savedPlaneNormal=null) {
  const isolated=[];
  try {
    if(!Array.isArray(shapes)||shapes.some(shape=>typeof shape?.serialize!=='function'))fail('来源必须是明确精确几何引用');
    for(const shape of shapes)isolated.push(cad.deserializeShape(shape.serialize()));
    return buildIsolatedProfileExtrude(isolated,params,cad,savedPlaneNormal);
  }finally{isolated.forEach(dispose);}
}

function buildIsolatedProfileExtrude(shapes, params, cad, savedPlaneNormal) {
  if (!Array.isArray(shapes) || shapes.length !== (params?.operation === 'newBody' ? 1 : 2)) fail('轮廓加工引用须为来源轮廓，及可选的明确目标实体');
  if (!['newBody', 'join', 'cut', 'intersect'].includes(params.operation)) fail('不支持的轮廓加工模式');
  if (!['distance', 'throughSelected', 'toPlane'].includes(params.extent) || params.extent === 'throughSelected' && params.operation === 'newBody') fail('不支持的拉伸终止方式；贯穿只适用于已选目标');
  if (![1, -1].includes(params.direction)) fail('请选择沿轮廓法向正向或反向');
  if (params.extent === 'distance' && (typeof params.distanceMm !== 'number' || !Number.isFinite(params.distanceMm) || params.distanceMm <= 0 || params.distanceMm > 1e6)) fail('拉伸距离须为有效正毫米数');
  const [profile, target] = shapes, faces = profile.faces;
  let normal, center, tool, result, endPlane;
  const profileTools = [];
  try {
    if (!faces.length || faces.length > 16 || faces.some(face => face.geomType !== 'PLANE')) fail('请选择 1–16 个共面的闭合轮廓区域');
    if (faces.length > 1 && params.operation === 'newBody') fail('多个分离区域请分别新建实体；可在一次切除中使用多个区域');
    normal = faces[0].normalAt(); center = faces[0].center;
    const nativeNormal=normal.toTuple();
    if(savedPlaneNormal&&Math.abs(dot(nativeNormal,savedPlaneNormal))<1-1e-8)fail('来源面与保存的轮廓任务平面不一致');
    const vector = (savedPlaneNormal||nativeNormal).map(v => v * params.direction), origin = center.toTuple();
    for (let i = 1; i < faces.length; i++) {
      const otherNormal = faces[i].normalAt(), otherCenter = faces[i].center;
      try {
        const alignment = Math.abs(dot(otherNormal.toTuple(), normal.toTuple()));
        const planeOffset = Math.abs(dot(otherCenter.toTuple().map((v,j) => v-origin[j]), normal.toTuple()));
        if (alignment < 1-1e-8 || planeOffset > 1e-6) fail('多个轮廓区域必须处于同一几何平面');
      } finally { dispose(otherNormal); dispose(otherCenter); }
    }
    let distance = params.distanceMm;
    if (params.extent === 'toPlane') {
      const at=params.planePoint, planeNormal=params.planeNormal,allowance=params.allowanceMm??0;
      if(!Array.isArray(at)||at.length!==3||at.some(value=>!Number.isFinite(value))||!Array.isArray(planeNormal)||planeNormal.length!==3||planeNormal.some(value=>!Number.isFinite(value))||!Number.isFinite(allowance)||Math.abs(allowance)>1e4)fail('到平面须提供固定世界坐标的平面点、法向和有限余量');
      const norm = Math.hypot(...planeNormal);
      if (!Number.isFinite(norm) || norm < 1e-8) fail('目标平面法向须为有效非零向量');
      const denominator = dot(vector, planeNormal), cosine = Math.abs(denominator) / norm;
      if (!Number.isFinite(cosine) || cosine < 1e-6) fail('拉伸方向与目标平面平行或近似平行，无法到达');
      const outward = planeNormal.map(v => Math.sign(denominator) * v / norm);
      distance = planeTravel(at, origin, planeNormal, vector) + allowance;
      if (!Number.isFinite(distance) || distance <= 1e-7 || distance > 1e6) fail('目标平面与余量使拉伸方向无法到达有效正距离');
      if (Math.hypot(...outward.map((v,i) => v-vector[i])) > 1e-12) {
        // Anchor near the profile, even if the supplied world point is far away.
        endPlane = new cad.Plane(origin.map((v,i) => v + distance * vector[i]), null, outward);
        distance = obliqueDepth(faces, endPlane, cosine, cad);
      }
    }
    if (params.extent === 'throughSelected') distance = throughDepth(target, origin, vector, cad);
    for (const face of faces) profileTools.push(extrudeRegion(face, vector, distance, endPlane, cad));
    tool = profileTools.length === 1 ? profileTools.pop() : cad.makeCompound(profileTools);
    if (params.operation === 'newBody') { validMaterialSolid(tool,cad,'拉伸结果'); result = tool; tool = null; return result; }
    const targetSolids = target.solids;
    try { if (targetSolids.length !== 1) fail('加工目标必须是单一精确实体'); }
    finally { targetSolids.forEach(dispose); }
    const before = validMaterialSolid(target,cad,'加工目标'), toolVolume = Math.abs(cad.measureVolume(tool));
    result = params.operation === 'join' ? target.fuse(tool) : params.operation === 'cut' ? target.cut(tool) : target.intersect(tool);
    const after = validMaterialSolid(result,cad,'加工结果');
    validateMaterialChange(params.operation,before,toolVolume,after);
    const solids = result.solids;
    try { if (solids.length !== 1) fail('加工结果不是单一实体；请调整位置或分开处理'); }
    finally { solids.forEach(dispose); }
    return result;
  } catch (error) { dispose(result); throw Object.assign(error,{code:'PROFILE_EXTRUDE_INVALID'}); }
  finally { faces.forEach(dispose); profileTools.forEach(dispose); [normal, center, tool, endPlane].forEach(dispose); }
}
