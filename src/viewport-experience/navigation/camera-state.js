import {Quaternion, Vector3} from 'three';

const disabledSection = {enabled: false, axis: 'Z', position: 0};
const projection = viewport => viewport.camera.isOrthographicCamera ? 'orthographic' : 'perspective';

export function readCameraState(viewport) {
  const {camera} = viewport;
  camera.updateMatrixWorld();
  return {
    ...viewport.cameraPose(),
    orientation: camera.quaternion.toArray(),
    projection: projection(viewport),
    ...(camera.isPerspectiveCamera ? {perspectiveFovDeg: camera.getEffectiveFOV()} : {}),
    section: {...(viewport.sectionState || disabledSection)},
    aspect: camera.aspect,
  };
}

function numbers(values, size) {
  return Array.isArray(values) && values.length === size && values.every(Number.isFinite);
}

export function validateCameraState(state) {
  if (!state || !numbers(state.position, 3) || !numbers(state.target, 3)
    || !numbers(state.up, 3) || !numbers(state.orientation, 4)
    || !['orthographic', 'perspective'].includes(state.projection)
    || !Number.isFinite(state.aspect) || state.aspect <= 0
    || !['X', 'Y', 'Z'].includes(state.section?.axis) || !Number.isFinite(state.section.position)
    || typeof state.section.enabled !== 'boolean') throw new Error('无效的观察机位');

  const separation = new Vector3(...state.position).sub(new Vector3(...state.target));
  const up = new Vector3(...state.up);
  const orientation = new Quaternion(...state.orientation);
  if (separation.lengthSq() < 1e-16 || up.lengthSq() < 1e-16
    || Math.abs(orientation.lengthSq() - 1) > 1e-5
    || !Number.isFinite(state.orthographicHeightMm ?? 0)
    || (state.projection === 'orthographic' && !(state.orthographicHeightMm > 0))
    || (state.projection === 'perspective' && !(state.perspectiveFovDeg > 0 && state.perspectiveFovDeg < 180))) {
    throw new Error('无效的观察方向或投影参数');
  }
  return state;
}

export function cameraDifferences(a, b, {epsilon = 1e-7} = {}) {
  const differences = [];
  const scalar = (x, y, tolerance = epsilon) => Math.abs(x - y) <= tolerance;
  for (const key of ['position', 'target', 'up']) {
    if (!a[key].every((value, index) => scalar(value, b[key][index]))) differences.push(key);
  }
  const orientationDot = Math.abs(a.orientation.reduce((sum, value, i) => sum + value * b.orientation[i], 0));
  if (!scalar(orientationDot, 1, 1e-10)) differences.push('orientation');
  if (a.projection !== b.projection) differences.push('projection');
  if (a.projection === 'orthographic' && b.projection === a.projection && !scalar(a.orthographicHeightMm, b.orthographicHeightMm)) {
    differences.push('orthographicHeightMm');
  }
  if (a.projection === 'perspective' && b.projection === a.projection && !scalar(a.perspectiveFovDeg, b.perspectiveFovDeg)) {
    differences.push('perspectiveFovDeg');
  }
  if (a.section.enabled !== b.section.enabled || a.section.axis !== b.section.axis
    || !scalar(a.section.position, b.section.position)) differences.push('section');
  if (!scalar(a.aspect, b.aspect, 1e-9)) differences.push('aspect');
  return differences;
}

export function applyCameraState(viewport, state) {
  validateCameraState(state);
  viewport.setProjection(state.projection, {fit: false, orthographicHeightMm: state.orthographicHeightMm});
  const {camera} = viewport;
  if (camera.isPerspectiveCamera && Math.abs(camera.getEffectiveFOV() - state.perspectiveFovDeg) > 1e-10) {
    camera.fov = state.perspectiveFovDeg;
    camera.zoom = 1;
    camera.updateProjectionMatrix();
  }
  const section = viewport.sectionState || disabledSection;
  if (section.axis !== state.section.axis || section.enabled !== state.section.enabled
    || section.position !== state.section.position) viewport.setSection(state.section);
  viewport.setCamera(state);
  viewport.viewCube?.update();
  return readCameraState(viewport);
}

export function interpolateCamera(a, b, weight) {
  const orientation = new Quaternion(...a.orientation).slerp(new Quaternion(...b.orientation), weight);
  const target = new Vector3(...a.target).lerp(new Vector3(...b.target), weight);
  const distance = state => new Vector3(...state.position).distanceTo(new Vector3(...state.target));
  const radius = distance(a) * (1 - weight) + distance(b) * weight;
  const position = new Vector3(0, 0, radius).applyQuaternion(orientation).add(target);
  const up = new Vector3(0, 1, 0).applyQuaternion(orientation);
  return {
    ...b, position: position.toArray(), target: target.toArray(), up: up.toArray(),
    orientation: orientation.toArray(),
    ...(b.projection === 'orthographic' && {
      orthographicHeightMm: (a.orthographicHeightMm ?? b.orthographicHeightMm) * (1 - weight)
        + b.orthographicHeightMm * weight,
    }),
  };
}
