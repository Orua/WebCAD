import { transformCageVertices } from './cage.js';
import {
  extrudeCageFace, insertCageEdgeRing, setCageCreaseWeight, slideCageEdgeRing, subdivideCageFace, symmetrizeCage,
  validateEditableCage, weldCageVertices,
} from './cage-topology.js';

export function applyCageTopology(cage, action, amount, axis, offsetMm, selection, protectVertexIds) {
  const { edges, faceIds, vertexIds } = selection;
  if (['insert', 'slide'].includes(action.id) && edges.length !== 1) throw new Error('请选择一条控制边。');
  if (['subdivide', 'extrude'].includes(action.id) && faceIds.length !== 1) throw new Error('请选择一个控制面。');
  if (action.id === 'insert') return insertCageEdgeRing(cage, edges[0], amount);
  if (action.id === 'slide') return { cage: slideCageEdgeRing(cage, edges[0], amount, protectVertexIds) };
  if (action.id === 'subdivide') return { cage: subdivideCageFace(cage, faceIds[0], amount) };
  if (action.id === 'extrude') return { cage: extrudeCageFace(cage, faceIds[0], amount) };
  if (action.id === 'crease') return { cage: setCageCreaseWeight(cage, edges, amount) };
  if (action.id === 'symmetry') return { cage: symmetrizeCage(cage, { axis, toleranceMm: amount, offsetMm, protectVertexIds }) };
  if (action.id === 'weld') {
    if (vertexIds.length !== 2) throw new Error('请选择两个将要焊接的控制点。');
    return weldCageVertices(cage, [vertexIds], { toleranceMm: amount, protectVertexIds });
  }
  if (action.id !== 'boundary') throw new Error('未知控制笼拓扑操作。');

  const creases = new Set((cage.creases ?? []).filter(row => row.sharpness > 0).map(row => [...row.edge].sort((a, b) => a - b).join(':')));
  if (!edges.length || edges.some(edge => !creases.has([...edge].sort((a, b) => a - b).join(':')))) {
    throw new Error('请选择已有正锐边权重的控制边。');
  }
  const deltaMm = ['x', 'y', 'z'].map(component => component === axis ? amount : 0);
  const vertices = transformCageVertices(cage.vertices, edges.flat(), { kind: 'move', deltaMm }, protectVertexIds);
  const candidate = { ...cage, vertices };
  validateEditableCage(candidate);
  return { cage: candidate };
}