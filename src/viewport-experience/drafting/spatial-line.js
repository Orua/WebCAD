import {Matrix4, Plane, Quaternion, Vector3} from 'three';

const radians = Math.PI / 180;
const numeric = /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?$/i;
const minLength = 1e-6;
const validPoint = point => Array.isArray(point) && point.length === 3 && point.every(Number.isFinite);
const vector = point => new Vector3(...point);

function number(value) {
  const token = String(value ?? '').trim();
  if (!token) return undefined;
  if (!numeric.test(token) || !Number.isFinite(Number(token))) throw new Error('请输入有效数字');
  return Number(token);
}

export function spatialFrame(frame) {
  if (!validPoint(frame?.origin) || frame?.quaternion?.length !== 4 || !frame.quaternion.every(Number.isFinite)
    || Math.abs(Math.hypot(...frame.quaternion) - 1) > 1e-5) throw new Error('工作平面无效');
  const origin = vector(frame.origin);
  const rotation = new Quaternion(...frame.quaternion).normalize();
  const inverse = rotation.clone().invert();
  return {
    origin,
    normal: new Vector3(0, 0, 1).applyQuaternion(rotation),
    world: local => vector(local).applyQuaternion(rotation).add(origin).toArray(),
    local: world => vector(world).sub(origin).applyQuaternion(inverse).toArray(),
  };
}

export function resolveSpatialPointer(ray, basis, start, viewDirection) {
  const origin = start ? vector(start) : basis.origin;
  const plane = new Plane();
  const hit = normal => ray.intersectPlane(plane.setFromNormalAndCoplanarPoint(normal, origin), new Vector3());
  const onWorkPlane = !viewDirection || Math.abs(viewDirection.dot(basis.normal)) >= .035;
  const workPoint = onWorkPlane ? hit(basis.normal) : null;
  if (workPoint) return {point: workPoint.toArray(), plane: 'work'};
  const viewPoint = viewDirection && hit(viewDirection);
  return viewPoint ? {point: viewPoint.toArray(), plane: 'view'} : null;
}

export function spatialLineMetrics(start, end, frame) {
  const worldDelta = end.map((value, index) => value - start[index]);
  const basis = spatialFrame(frame);
  const a = basis.local(start);
  const b = basis.local(end);
  const localDelta = b.map((value, index) => value - a[index]);
  const planar = Math.hypot(localDelta[0], localDelta[1]);
  return {
    worldDelta, localDelta, lengthMm: Math.hypot(...worldDelta),
    azimuthDeg: Math.atan2(localDelta[1], localDelta[0]) / radians,
    elevationDeg: Math.atan2(localDelta[2], planar) / radians,
  };
}

export function resolveSpatialPoint({values, mode, frame, start, pointer, previous}) {
  const explicit = values.map(number);
  const typed = explicit.some(value => value !== undefined);
  if (!typed) {
    if (!validPoint(pointer)) throw new Error('请在视口点选或输入完整坐标');
    return [...pointer];
  }
  const basis = spatialFrame(frame);
  if (mode === 'direction' || mode === 'relative') {
    if (!start) throw new Error('请先指定起点');
    const base = validPoint(pointer) ? spatialLineMetrics(start, pointer, frame) : null;
    const [length = base?.lengthMm, bearing, tilt] = explicit;
    if (!(length >= minLength)) throw new Error('长度须大于零');
    const relative = mode === 'relative';
    if (relative && !previous) throw new Error('请先提交一段作为相对角度的基准');
    const azimuth = bearing === undefined ? base?.azimuthDeg : (relative ? previous.azimuthDeg : 0) + bearing;
    const elevation = tilt === undefined ? base?.elevationDeg : (relative ? previous.elevationDeg : 0) + tilt;
    if (!Number.isFinite(azimuth) || !Number.isFinite(elevation) || Math.abs(elevation) > 90) {
      throw new Error('请指定方向和仰角，仰角范围为 −90° 到 90°');
    }
    const a = azimuth * radians;
    const e = elevation * radians;
    const local = basis.local(start);
    return basis.world([
      local[0] + length * Math.cos(e) * Math.cos(a),
      local[1] + length * Math.cos(e) * Math.sin(a),
      local[2] + length * Math.sin(e),
    ]);
  }
  const local = mode === 'local' || mode === 'localDelta';
  const delta = mode === 'worldDelta' || mode === 'localDelta';
  if (delta && !start) throw new Error('请先指定起点');
  const fallback = validPoint(pointer) ? (local ? basis.local(pointer) : pointer) : [];
  const origin = delta ? (local ? basis.local(start) : start) : [0, 0, 0];
  const result = explicit.map((value, index) => value === undefined ? fallback[index] : origin[index] + value);
  if (!validPoint(result)) throw new Error('请输入完整的 X、Y、Z 坐标');
  return local ? basis.world(result) : result;
}

export function spatialLineSpec(start, end, referenceFrame, entityId) {
  if (!validPoint(start) || !validPoint(end)) throw new Error('起点与终点须为有限世界坐标');
  const basis = spatialFrame(referenceFrame);
  const x = vector(end).sub(vector(start));
  const length = x.length();
  if (!(length >= minLength && length <= 1e6)) throw new Error('线段长度超出允许范围');
  x.normalize();
  const seed = Math.abs(x.dot(basis.normal)) < .99 ? basis.normal : new Vector3(0, 0, 1);
  if (Math.abs(x.dot(seed)) >= .99) seed.set(0, 1, 0);
  const y = new Vector3().crossVectors(seed, x).normalize();
  const z = new Vector3().crossVectors(x, y);
  const quaternion = new Quaternion().setFromRotationMatrix(new Matrix4().makeBasis(x, y, z)).toArray();
  return {
    op: 'sketchProfile', refs: [], name: '空间直线',
    params: {
      output: 'wire', profileVersion: 1,
      entities: [{id: entityId, type: 'line', startMm: [0, 0], endMm: [length, 0]}],
      chains: [{id: 'space-line', edges: [{entityId, reversed: false}]}], loops: [], regions: [],
    },
    placement: {
      version: 1, frame: {kind: 'snapshot', origin: [...start], quaternion},
      sourceAnchor: {kind: 'model-origin'},
    },
  };
}

export async function confirmSpatialSnap(api, context, candidate, current) {
  if (!candidate) return null;
  const field = {midpoint: 'lengthMidpoint', center: 'center'}[candidate.type];
  const fields = field ? [field] : ['startPoint', 'endPoint'];
  let cursor;
  do {
    const report = await api.queryGeometry({context, bodyId: candidate.bodyId, kind: 'edge', fields,
      limit: 100, ...(cursor ? {cursor} : {})});
    if (!current() || report.status !== 'read' || report.context?.documentInstanceId !== context.documentInstanceId
      || report.context?.revision !== context.expectedRevision) throw new Error('吸附候选已变化，请重新点选');
    const edge = report.items.find(item => item.topologyId === candidate.edgeId);
    if (edge) {
      const point = fields.map(key => edge[key]).find(point => validPoint(point)
        && vector(point).distanceTo(vector(candidate.world)) < 1e-6);
      if (point) return [...point];
      break;
    }
    cursor = report.nextCursor;
  } while (cursor);
  throw new Error('显示候选与精确边不一致，请重新点选或输入坐标');
}
