import { validateSubdCage } from './subd-catmark.js';

const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const point = value => Array.isArray(value) && value.length === 3 && value.every(Number.isFinite);
const difference = (a, b) => a.map((value, i) => value - b[i]);

function protectIds(ids, vertexCount, brushIndex) {
  if (ids === undefined) return [];
  if (!Array.isArray(ids) || ids.length > 256 || ids.some((id, i) => !Number.isInteger(id) ||
      id < 0 || id >= vertexCount || ids.indexOf(id) !== i)) {
    throw Object.assign(new Error(`笔刷 ${brushIndex} 的 protectVertexIds 须为本控制笼中互不重复的顶点序号`), { code: 'PARAM_SCHEMA_INVALID' });
  }
  return ids;
}

export function assertSubdBrushProtection(params) {
  const count = params?.cage?.vertices?.length;
  if (!Number.isInteger(count) || !Array.isArray(params.brushes)) return params;
  for (const [i, brush] of params.brushes.entries()) protectIds(brush?.protectVertexIds, count, i);
  return params;
}

function mirrorBrush(center, delta, normal, mirror) {
  const axis = ['x', 'y', 'z'].indexOf(mirror?.axis), offset = mirror?.offsetMm ?? 0;
  if (axis < 0 || !Number.isFinite(offset)) throw new Error('镜像笔刷须指定有效的坐标轴和镜像平面偏移。');
  const reflection = [...center];
  reflection[axis] = 2 * offset - center[axis];
  if (!point(reflection)) throw new Error('镜像中心须为有限坐标。');
  const flip = vector => vector?.map((value, i) => i === axis ? -value : value);
  return { center: reflection, delta: flip(delta), normal: flip(normal) };
}

function brushSettings(brush) {
  const { centerMm, radiusMm, strength, deltaMm, planeNormal, mode = 'push', falloff = 'smooth', mirror, protectCreaseVertices } = brush;
  if (!['push', 'smooth', 'inflate', 'move', 'flatten', 'pinch'].includes(mode) ||
      !['smooth', 'linear'].includes(falloff) || !point(centerMm) || !Number.isFinite(radiusMm) || radiusMm <= 0) {
    throw new Error('笔刷需要有效中心、半径和模式');
  }
  if (mode === 'move') {
    if (strength !== undefined || !point(deltaMm)) throw new Error('拖拽笔刷须提供三维 deltaMm，不能同时指定 strength');
  } else if (deltaMm !== undefined || !Number.isFinite(strength)) {
    throw new Error('笔刷须提供 strength，不能指定 deltaMm');
  }
  if (['smooth', 'flatten', 'pinch'].includes(mode) && (strength < 0 || strength > 1)) throw new Error('平滑、压平和收缩强度须在 0–1 之间');
  if (protectCreaseVertices !== undefined && typeof protectCreaseVertices !== 'boolean') throw new Error('锐边保护须为布尔值。');

  let normal;
  if (mode === 'flatten') {
    if (!point(planeNormal) || !planeNormal.some(component => component !== 0)) throw new Error('压平笔刷须指定非零平面法向。');
    const scale = Math.max(...planeNormal.map(Math.abs));
    const vector = planeNormal.map(value => value / scale), length = Math.hypot(...vector);
    normal = vector.map(value => value / length);
  } else if (planeNormal !== undefined) throw new Error('planeNormal 用于压平笔刷。');

  const sources = [{ center: centerMm, delta: deltaMm, normal }];
  if (mirror !== undefined) sources.push(mirrorBrush(centerMm, deltaMm, normal, mirror));
  return { mode, strength, radiusMm, falloff, sources, protectCreaseVertices };
}

function normalSums(cage) {
  const normals = cage.vertices.map(() => [0, 0, 0]);
  for (const face of cage.faces) {
    const [a, b, c] = face.map(id => cage.vertices[id]);
    const normal = cross(difference(b, a), difference(c, a));
    for (const id of face) normals[id] = normals[id].map((value, i) => value + normal[i]);
  }
  return normals;
}

function neighborMean(cage, id) {
  const neighbors = [...new Set([...cage.vertexEdges[id]].flatMap(edge => edge.split(':').map(Number)).filter(i => i !== id))];
  return [0, 1, 2].map(axis => neighbors.reduce((sum, neighbor) => sum + cage.vertices[neighbor][axis], 0) / neighbors.length);
}

function brushDisplacement({ mode, strength }, source, weight, position, id, cage, normals) {
  if (mode === 'move') return source.delta.map(value => value * weight);
  if (mode === 'pinch') return difference(source.center, position).map(value => value * weight * strength);
  if (mode === 'flatten') {
    const along = difference(position, source.center).reduce((sum, value, i) => sum + value * source.normal[i], 0);
    return source.normal.map(value => -value * along * weight * strength);
  }
  if (mode === 'smooth') return difference(neighborMean(cage, id), position).map(value => value * weight * strength);

  const normal = normals[id], length = Math.hypot(...normal);
  if (length < 1e-12) throw new Error('笔刷位置法向无法确定');
  return normal.map(value => value / length * strength * weight);
}

function brushHits({ sources, radiusMm, falloff }, position) {
  const weighted = sources.map(source => {
    const t = Math.max(0, 1 - Math.hypot(...difference(position, source.center)) / radiusMm);
    return { source, weight: falloff === 'smooth' ? t * t * (3 - 2 * t) : t };
  });
  const peak = Math.max(...weighted.map(hit => hit.weight));
  if (!peak) return [];
  return weighted.filter(hit => hit.weight > 0 && Math.abs(hit.weight - peak) <= Number.EPSILON * 4);
}

export function applySubdBrushes(input, brushes = []) {
  if (!Array.isArray(brushes) || brushes.length > 64) throw new Error('细分体笔刷最多64笔');
  let cage = { vertices: input.vertices.map(point => [...point]), faces: input.faces.map(face => [...face]),
    creases: structuredClone(input.creases || []) };
  let current = validateSubdCage(cage);
  const brushReport = [];
  for (const [brushIndex, brush] of brushes.entries()) {
    const settings = brushSettings(brush);
    const { mode, sources, protectCreaseVertices } = settings;
    const protectedSet = new Set(protectIds(brush.protectVertexIds, cage.vertices.length, brushIndex));
    if (protectCreaseVertices) {
      for (const key of current.sharpness.keys()) key.split(':').map(Number).forEach(id => protectedSet.add(id));
    }
    let affectedControlPoints = 0, protectedInRange = 0, maxDisplacementMm = 0;
    const normals = mode === 'push' || mode === 'inflate' ? normalSums(current) : null;
    const vertices = current.vertices.map((position, id) => {
      const hits = brushHits(settings, position);
      if (!hits.length) return [...position];
      if (protectedSet.has(id)) {
        protectedInRange++;
        return [...position];
      }
      affectedControlPoints++;
      // At equal influence the two reflected displacements are averaged, including on the mirror plane.
      const displacements = hits.map(({ source, weight }) => brushDisplacement(settings, source, weight, position, id, current, normals));
      const moved = position.map((value, i) => value + displacements.reduce((sum, delta) => sum + delta[i], 0) / displacements.length);
      maxDisplacementMm = Math.max(maxDisplacementMm, Math.hypot(...difference(moved, position)));
      return moved;
    });
    cage = { ...cage, vertices };
    current = validateSubdCage(cage);
    const warning = !affectedControlPoints ? { warning: {
      code: protectedInRange ? 'SUBD_BRUSH_PROTECTED_ONLY' : 'SUBD_BRUSH_NO_HIT',
      message: protectedInRange ?
        `笔刷 ${brushIndex} 范围内的控制点全部被 ${protectCreaseVertices ? '控制点或锐边保护' : 'protectVertexIds'} 固定，控制笼未移动；钉住控制点不会锁定拟合曲面。` :
        `笔刷 ${brushIndex} 未覆盖任何控制笼顶点；请调整中心、半径或控制笼密度。`,
    } } : {};
    brushReport.push({
      brushIndex, mode, affectedControlPoints, maxDisplacementMm,
      ...(protectedSet.size ? { protectVertexIds: [...protectedSet], protectedInRange } : {}),
      ...(sources.length === 2 ? { mirroredCenterMm: [...sources[1].center] } : {}),
      ...warning,
    });
  }
  return { ...cage, brushReport };
}