import { rotateVector, validateFrame, worldPoint } from '../../work-frame.js';
import { validFeatureReferenceRecord } from './contract.js';
import { resolveTopologySelection } from './geometry.js';

const planeToleranceMm = 1e-4;
const noiseMm = 1e-10;
const finiteVector = (value, size) => Array.isArray(value) && value.length === size && Array.from(value).every(Number.isFinite);
const coordinates = value => finiteVector(value, 3);
const same = (a, b) => a.every((value, i) => value === b[i]);
const dot = (a, b) => a.reduce((sum, value, i) => sum + value * b[i], 0);
const minus = (a, b) => a.map((value, i) => value - b[i]);
const normalClose = (a, b) => Math.hypot(...minus(a, b)) <= 1e-7;

function frameOf(feature) {
  const frame = feature.placement?.frameSnapshot;
  if (!frame) return null;
  if (!coordinates(frame.origin) || !finiteVector(frame.quaternion, 4)) return undefined;
  try { return validateFrame(frame); }
  catch { return undefined; }
}

function sameFrame(before, now) {
  if (!before || !now) return before === now;
  if (!coordinates(before.origin) || !finiteVector(before.quaternion, 4)) return false;
  return same(before.origin, now.origin) &&
    (same(before.quaternion, now.quaternion) || same(before.quaternion, now.quaternion.map(value => -value)));
}

function pointInWorld(frame, point) {
  return frame ? worldPoint(frame, point) : [...point];
}

function faceBinding(feature, record) {
  const sourceFeatureId = feature.refs?.length === 1 ? feature.refs[0] : null;
  const followHole = feature.op === 'faceHole' && feature.params?.followFace === true;
  if (!(followHole || isSingleFaceLogo(feature)) || !sourceFeatureId ||
      !validFeatureReferenceRecord(feature.params, record, sourceFeatureId)) return null;
  const [binding] = record.bindings;
  const [anchor] = binding.selection.anchors;
  if (binding.path.length !== 1 || binding.path[0] !== 'faceId' ||
      typeof anchor.role !== 'string' ||
      !(anchor.role.startsWith('plane:')||followHole&&anchor.role.startsWith('pattern:'))) return null;
  return { sourceFeatureId, selection: binding.selection, anchor };
}

function supportedPlane(geometry, id, role) {
  if (!Array.isArray(geometry?.faces)) return null;
  const matches = geometry.faces.filter(face => face.role === role);
  if (matches.length !== 1) return null;
  const [face] = matches;
  if (face.id !== id || face.type !== 'PLANE' || !face.extreme || !coordinates(face.center) || !coordinates(face.normal)) return null;
  if (role.startsWith('pattern:') && geometry.faces.some(f=>f!==face&&
      f.extreme?.key===face.extreme.key&&f.extreme.side===face.extreme.side)) return null;
  const length = Math.hypot(...face.normal);
  if (!Number.isFinite(length) || length < 1e-12) return null;
  return { ...face, direction: face.normal.map(value => value / length) };
}

function frameMatchesNormal(frame, normal) {
  return !frame || dot(rotateVector(frame.quaternion, [0, 0, 1]), normal) >= 1 - 1e-6;
}

function boundCoordinate(feature, axis) {
  return Object.keys(feature.expressions ?? {}).some(path =>
    path === 'point' || path === `point.${axis}` || path.startsWith(`point.${axis}.`));
}

/** Register an original face/point witness against the original, unedited source geometry. */
export function capturePlanePointSupport(feature, geometry, record) {
  const binding = faceBinding(feature, record);
  const frame = frameOf(feature), point = feature.params?.point;
  if (!binding || frame === undefined || !coordinates(point) || !geometry) return null;
  const plane = supportedPlane(geometry, binding.anchor.id, binding.anchor.role);
  if (!plane || plane.exact !== binding.anchor.exact || !frameMatchesNormal(frame, plane.direction)) return null;
  const guard=plane.role.startsWith('pattern:')?plane.selectionGuard:geometry.topologyGuard;
  if (!guard||guard!==binding.selection.topologyGuard) return null;
  if (Math.abs(dot(minus(pointInWorld(frame, point), plane.center), plane.direction)) > planeToleranceMm) return null;
  return { version: 1, role: plane.role, normal: plane.direction, planePoint: [...plane.center], point: [...point], frame };
}

/** Resolve a candidate only. The caller installs the new point and its witness together after a successful rebuild. */
function followPlanePoint(feature, resolvedParams, geometry, support) {
  const record = feature.topologyReferences;
  const binding = faceBinding(feature, record), frame = frameOf(feature), point = resolvedParams?.point;
  if (!binding || support?.version !== 1 || support.role !== binding.anchor.role ||
      frame === undefined || !sameFrame(support.frame, frame) ||
      !coordinates(point) || !coordinates(feature.params?.point) || !same(point, feature.params.point) ||
      !coordinates(support.point) || !coordinates(support.normal) || !coordinates(support.planePoint)) return null;
  if (point.some((value, axis) => value !== support.point[axis] && !boundCoordinate(feature, axis))) return null;

  const plane = supportedPlane(geometry, resolvedParams.faceId, support.role);
  if (!plane || !normalClose(plane.direction, support.normal) || !frameMatchesNormal(frame, plane.direction)) return null;
  try {
    const resolved = resolveTopologySelection(geometry, binding.selection, { sourceFeatureId: binding.sourceFeatureId });
    if (resolved.ids[0] !== plane.id) return null;
  } catch { return null; }

  const oldPoint = pointInWorld(frame, support.point), currentPoint = pointInWorld(frame, point);
  if ([oldPoint, currentPoint].some(p => Math.abs(dot(minus(p, support.planePoint), support.normal)) > planeToleranceMm)) return null;
  const planeMovement = dot(minus(plane.center, support.planePoint), plane.direction);
  if (!Number.isFinite(planeMovement) || Math.abs(planeMovement) <= noiseMm) return null;
  const displacement = dot(minus(plane.center, currentPoint), plane.direction);
  if (!Number.isFinite(displacement) || Math.abs(displacement) <= noiseMm) return null;
  const worldDelta = plane.direction.map(value => value * displacement);
  const localDelta = frame ? rotateVector(frame.quaternion.slice(0, 3).map(value => -value).concat(frame.quaternion[3]), worldDelta) : worldDelta;
  if (localDelta.some((value, axis) => Math.abs(value) > noiseMm && boundCoordinate(feature, axis))) return null;
  const moved = point.map((value, i) => Math.abs(localDelta[i]) <= noiseMm ? value : value + localDelta[i]);
  if (!coordinates(moved) ||
      Math.abs(dot(minus(pointInWorld(frame, moved), plane.center), plane.direction)) > planeToleranceMm) return null;
  return moved;
}

export function isSingleFaceLogo(feature) {
  const p=feature.params;
  return feature.op==='curvedLogo' || (feature.op==='logo' && p?.placementVersion===2 &&
    p.schemaVersion===2 && p.projectionMode==='singleFace');
}

export function captureHolePointSupport(feature, geometry, record) {
  return feature.op==='faceHole' ? capturePlanePointSupport(feature,geometry,record) : null;
}

export function followHolePoint(feature, resolvedParams, geometry) {
  if(feature.op!=='faceHole'||resolvedParams?.followFace!==true)return null;
  return followPlanePoint(feature,resolvedParams,geometry,feature.topologyReferences?.holePointSupport);
}

export function followLogoPoint(feature, resolvedParams, geometry) {
  if(!isSingleFaceLogo(feature))return null;
  return followPlanePoint(feature,resolvedParams,geometry,feature.topologyReferences?.logoPointSupport);
}
