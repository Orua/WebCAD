import { validateSubdCage } from '../../subd-catmark.js';
import { applySubdBrushes } from '../../subd-brushes.js';

const point = value => Array.isArray(value) && value.length === 3 && value.every(Number.isFinite);
const range = (id, size) => Number.isInteger(id) && id >= 0 && id < size;
const edgeKey = ([a, b]) => a < b ? `${a}:${b}` : `${b}:${a}`;

export function cageSelectionElements(cage) {
  const { edgeFaces } = validateSubdCage(cage);
  return {
    vertex: cage.vertices.map((_, id) => [id]),
    edge: [...edgeFaces.keys()].map(key => key.split(':').map(Number)),
    face: cage.faces.map(face => [...face]),
  };
}

export function selectedCageVertices(elements, selection = {}) {
  const ids = new Set();
  for (const id of selection.vertexIds ?? []) {
    if (!range(id, elements.vertex.length)) throw new RangeError('控制笼顶点序号无效。');
    ids.add(id);
  }
  const edges = new Set(elements.edge.map(edgeKey));
  for (const edge of selection.edges ?? []) {
    if (!Array.isArray(edge) || edge.length !== 2 || !edge.every(id => range(id, elements.vertex.length)) ||
        !edges.has(edgeKey(edge))) throw new RangeError('控制笼边无效。');
    edge.forEach(id => ids.add(id));
  }
  for (const id of selection.faceIds ?? []) {
    if (!range(id, elements.face.length)) throw new RangeError('控制笼面序号无效。');
    elements.face[id].forEach(vertex => ids.add(vertex));
  }
  return [...ids].sort((a, b) => a - b);
}

export function cagePointCenter(vertices, ids) {
  if (!ids.length) return null;
  return [0, 1, 2].map(axis => ids.reduce((sum, id) => sum + vertices[id][axis] / ids.length, 0));
}

export function unitDirection(direction) {
  if (!point(direction)) throw new TypeError('方向须为三个有限数值。');
  const scale = Math.max(...direction.map(Math.abs));
  if (scale === 0) throw new RangeError('方向长度必须大于 0。');
  const normalized = direction.map(value => value / scale);
  const length = Math.hypot(...normalized);
  return normalized.map(value => value / length);
}

function cageTransform(transform, center) {
  if (transform.kind === 'move') {
    let delta = transform.deltaMm;
    if (transform.direction !== undefined) {
      if (!Number.isFinite(transform.distanceMm)) throw new TypeError('移动距离须为有限数值。');
      delta = unitDirection(transform.direction).map(value => value * transform.distanceMm);
    }
    if (!point(delta)) throw new TypeError('位移须为三个有限的毫米值。');
    return p => p.map((value, axis) => value + delta[axis]);
  }

  const pivot = transform.pivotMm ?? center;
  if (!point(pivot)) throw new TypeError('变换中心须为三个有限的毫米值。');
  if (transform.kind === 'scale') {
    const factors = Array.isArray(transform.factors) ? transform.factors : Array(3).fill(transform.factors);
    if (!point(factors) || factors.some(value => value <= 0)) throw new RangeError('缩放倍数须大于 0。');
    return p => p.map((value, axis) => pivot[axis] + (value - pivot[axis]) * factors[axis]);
  }
  if (transform.kind !== 'rotate') throw new RangeError('未知控制笼变换。');

  const axis = unitDirection(transform.axis);
  if (!Number.isFinite(transform.angleDeg)) throw new TypeError('旋转角度须为有限数值。');
  const radians = (transform.angleDeg % 360) * (Math.PI / 180);
  const cos = Math.cos(radians), sin = Math.sin(radians);
  return p => {
    const offset = p.map((value, i) => value - pivot[i]);
    const parallel = offset.reduce((sum, value, i) => sum + value * axis[i], 0);
    const cross = axis.map((_, i) => axis[(i + 1) % 3] * offset[(i + 2) % 3] - axis[(i + 2) % 3] * offset[(i + 1) % 3]);
    return offset.map((value, i) => pivot[i] + value * cos + cross[i] * sin + axis[i] * parallel * (1 - cos));
  };
}

/** Changes a coordinate draft only. Topology and the feature's brush history stay in place. */
export function transformCageVertices(vertices, ids, transform, pinIds = []) {
  const selected = new Set(ids), pins = new Set(pinIds);
  if ([...selected, ...pins].some(id => !range(id, vertices.length))) throw new RangeError('控制笼顶点序号无效。');
  const movable = [...selected].filter(id => !pins.has(id));
  if (!movable.length) return vertices.map(p => [...p]);
  const apply = cageTransform(transform, cagePointCenter(vertices, movable));
  const next = vertices.map((p, id) => selected.has(id) && !pins.has(id) ? apply(p) : [...p]);
  if (!next.every(point)) throw new RangeError('变换后存在非有限控制点坐标。');
  return next;
}

export function createCageDraft(params) {
  const cage = structuredClone(params.cage);
  return {
    cage,
    elements: cageSelectionElements(cage),
    brushes: structuredClone(params.brushes ?? []),
  };
}

export function cageBrushPreview(cage, brushes) {
  if (!brushes.length) return cage;
  const { vertices, faces, creases } = applySubdBrushes(cage, brushes);
  return { vertices, faces, creases };
}

export function cageFeaturePatch(cage, vertices) {
  const candidate = { ...structuredClone(cage), vertices: structuredClone(vertices) };
  validateSubdCage(candidate);
  return { cage: candidate };
}