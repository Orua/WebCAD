import {Quaternion, Vector3} from 'three';

const radians = Math.PI / 180;
const minimumLength = 1e-7;
const numberPattern = /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?$/i;
const identityFrame = {origin: [0, 0, 0], quaternion: [0, 0, 0, 1]};

function readNumber(value, label) {
  const text = String(value ?? '').trim();
  if (!text) return undefined;
  if (!numberPattern.test(text) || !Number.isFinite(Number(text))) {
    throw new Error(`${label}须为有限数字`);
  }
  return Number(text);
}

function frameTransform(frame) {
  const rotation = new Quaternion(...frame.quaternion).normalize();
  const inverse = rotation.clone().invert();
  const origin = new Vector3(...frame.origin);
  return {
    toWorld: ([x, y]) => new Vector3(x, y, 0).applyQuaternion(rotation).add(origin).toArray(),
    toLocal: (world) => new Vector3(...world).sub(origin).applyQuaternion(inverse).toArray(),
  };
}

export function lineMetrics(start, end, frame = identityFrame) {
  const [dx, dy] = end.map((value, index) => value - start[index]);
  const {toWorld} = frameTransform(frame);
  const worldEndMm = toWorld(end);
  const worldStartMm = toWorld(start);
  return {
    lengthMm: Math.hypot(dx, dy),
    angleDeg: Math.atan2(dy, dx) / radians,
    worldStartMm,worldEndMm,
    worldDeltaMm: worldEndMm.map((value, index) => value - worldStartMm[index]),
  };
}

export function resolveLine({
  start, pointer, previousAngleDeg, restrict = false, frame = identityFrame, mode = 'polar', values = [],
}) {
  if (![start, pointer].every(point => point?.length === 2 && point.every(Number.isFinite))) {
    throw new Error('请在轮廓平面上指定有效位置');
  }
  const raw = lineMetrics(start, pointer);
  let end;
  if (mode === 'polar' || mode === 'relative') {
    const length = readNumber(values[0], '长度') ?? raw.lengthMm;
    const angle = readNumber(values[1], '角度');
    if (!(length >= minimumLength)) throw new Error('长度太小，请指定其他终点');
    if (mode === 'relative' && !Number.isFinite(previousAngleDeg)) throw new Error('请先绘制一条基准线');
    const direction = angle === undefined
      ? (restrict ? Math.round(raw.angleDeg / 90) * 90 : raw.angleDeg)
      : (mode === 'relative' ? previousAngleDeg : 0) + angle;
    const delta = (direction % 360) * radians;
    end = [start[0] + length * Math.cos(delta), start[1] + length * Math.sin(delta)];
  } else if (mode === 'local' || mode === 'localDelta') {
    const relative = mode === 'localDelta';
    end = pointer.map((value, index) => {
      const base = relative ? start[index] : 0;
      return base + (readNumber(values[index], 'XY'[index]) ?? (value - base));
    });
  } else if (mode === 'world' || mode === 'worldDelta') {
    const {toWorld, toLocal} = frameTransform(frame);
    const baseWorld = toWorld(start);
    const pointWorld = toWorld(pointer);
    const first = mode === 'worldDelta' ? baseWorld : [0, 0, 0];
    const explicit = ['X', 'Y', 'Z'].map((axis, index) => readNumber(values[index], axis));
    const world = pointWorld.map((value, index) => explicit[index] === undefined ? value : first[index] + explicit[index]);
    const local = toLocal(world);
    if (Math.abs(local[2]) > 1e-6) throw new Error('输入坐标不在当前轮廓平面上');
    end = local.slice(0, 2);
  } else {
    throw new Error('无效的坐标输入方式');
  }
  const metrics = lineMetrics(start, end, frame);
  if (![...end, metrics.lengthMm, ...metrics.worldEndMm].every(Number.isFinite) || metrics.lengthMm < minimumLength) {
    throw new Error('终点无效或与起点重合');
  }
  return {startMm: [...start], endMm: end, ...metrics};
}
