import {cross, dot, norm, sub, unit} from '../../modeling/freeform/exact-input.js';
import {RECONSTRUCTION_TRIANGLE_LIMIT} from './limits.js';
export {RECONSTRUCTION_TRIANGLE_LIMIT};
const compare = (a, b) => a[0] - b[0] || a[1] - b[1] || a[2] - b[2];
// Welded point IDs are dense and cannot exceed the number of input corners.
// Integer pairing keeps all keys exact and avoids three strings per triangle.
const vertexStride = 3 * RECONSTRUCTION_TRIANGLE_LIMIT;
export const edgeKey = (a, b) => Math.min(a, b) * vertexStride + Math.max(a, b);

export function analyseTopology(mesh) {
  if (mesh.indices.length / 3 > RECONSTRUCTION_TRIANGLE_LIMIT)
    throw Object.assign(new Error(`网格重建最多分析 ${RECONSTRUCTION_TRIANGLE_LIMIT} 个三角面，当前 ${mesh.indices.length / 3} 个。`), {code: 'RECONSTRUCTION_CAPACITY'});
  const points = [], welded = new Map(), vertexIds = new Int32Array(mesh.positions.length / 3).fill(-1);
  function vertexId(id) {
    if (vertexIds[id] >= 0) return vertexIds[id];
    const i = id * 3, p = [mesh.positions[i], mesh.positions[i + 1], mesh.positions[i + 2]], key = p.join(',');
    if (!welded.has(key)) {
      welded.set(key, points.length);
      points.push(p);
    }
    return vertexIds[id] = welded.get(key);
  }
  const triangles = [], edges = new Map(), firstFace = new Map(), coincidentGroups = [], degenerateFaces = [];
  for (let i = 0; i < mesh.indices.length; i += 3) {
    const sourceFace = i / 3;
    const ids = [vertexId(mesh.indices[i]), vertexId(mesh.indices[i + 1]), vertexId(mesh.indices[i + 2])];
    const [a, b, c] = ids.map(id => points[id]);
    const product = cross(sub(b, a), sub(c, a)), normal = unit(product);
    if (!normal) {
      degenerateFaces.push(sourceFace);
      continue;
    }
    const triangle = triangles.length, keys = ids.map((id, j) => edgeKey(id, ids[(j + 1) % 3]));
    triangles.push({ids, normal, area: norm(product) / 2, sourceFace, edges: keys});
    const faceKey = ids.toSorted((a, b) => a - b).join('/');
    const previous = firstFace.get(faceKey);
    if (previous === undefined) firstFace.set(faceKey, triangle);
    else if (Array.isArray(previous)) previous.push(triangle);
    else {
      const group = [previous, triangle];
      firstFace.set(faceKey, group);
      coincidentGroups.push(group);
    }
    for (const [j, key] of keys.entries()) {
      const a = ids[j], b = ids[(j + 1) % 3];
      if (!edges.has(key)) edges.set(key, {ids: [Math.min(a, b), Math.max(a, b)], uses: []});
      edges.get(key).uses.push({triangle, direction: a < b ? 1 : -1});
    }
  }
  const adjacent = Array.from({length: triangles.length}, () => []);
  const regular = uses => uses.length === 2 && uses[0].direction !== uses[1].direction;
  for (const {uses} of edges.values()) if (regular(uses)) {
    adjacent[uses[0].triangle].push(uses[1].triangle);
    adjacent[uses[1].triangle].push(uses[0].triangle);
  }
  const components = [], visited = new Uint8Array(triangles.length);
  for (let first = 0; first < triangles.length; first++) {
    if (visited[first]) continue;
    const faces = [first], vertices = new Set(), boundary = new Set();
    visited[first] = 1;
    for (let cursor = 0; cursor < faces.length; cursor++) {
      const face = faces[cursor], triangle = triangles[face];
      triangle.ids.forEach(id => vertices.add(id));
      for (const key of triangle.edges) if (!regular(edges.get(key).uses)) boundary.add(key);
      for (const neighbour of adjacent[face]) if (!visited[neighbour]) {
        visited[neighbour] = 1;
        faces.push(neighbour);
      }
    }
    const min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity];
    for (const id of vertices) for (let i = 0; i < 3; i++) {
      min[i] = Math.min(min[i], points[id][i]);
      max[i] = Math.max(max[i], points[id][i]);
    }
    components.push({faces, vertices, boundary: [...boundary], bounds: {min, max}});
  }
  components.sort((a, b) => compare(a.bounds.min, b.bounds.min) ||
    compare(a.bounds.max, b.bounds.max) || b.faces.length - a.faces.length);
  return {points, triangles, edges, adjacent, components, degenerateFaces, coincidentGroups};
}

export function topologySummary(topology) {
  const edges = [...topology.edges.values()];
  const boundary = edges.filter(edge => edge.uses.length === 1);
  const nonManifold = edges.filter(edge => edge.uses.length > 2);
  const winding = edges.filter(edge => edge.uses.length === 2 && edge.uses[0].direction === edge.uses[1].direction);
  const locate = edges => edges.slice(0, 128).map(edge => edge.ids.map(id => topology.points[id]));
  return {units: 'mm', componentCount: topology.components.length, degenerateFaces: topology.degenerateFaces.length,
    coincidentFaceGroups: topology.coincidentGroups.length, boundaryEdges: boundary.length, nonManifoldEdges: nonManifold.length,
    windingConflicts: winding.length, issueSegments: {boundary: locate(boundary), nonManifold: locate(nonManifold), winding: locate(winding)},
    components: topology.components.map((component, index) => ({index, bounds: component.bounds,
      triangleCount: component.faces.length, closed: !component.boundary.length})),
    overlappingInteriors: 'not-checked'};
}

export function orderedLoops(pairs, points) {
  const adjacency = new Map();
  for (const [a, b] of pairs) {
    if (!adjacency.has(a)) adjacency.set(a, []);
    if (!adjacency.has(b)) adjacency.set(b, []);
    adjacency.get(a).push(b);
    adjacency.get(b).push(a);
  }
  if (!adjacency.size || [...adjacency.values()].some(neighbours => neighbours.length !== 2)) return null;
  const remaining = new Set([...adjacency.keys()].sort((a, b) => compare(points[a], points[b]))), loops = [];
  while (remaining.size) {
    const [first] = remaining;
    const loop = [first];
    remaining.delete(first);
    let previous = first, current = adjacency.get(first).toSorted((a, b) => compare(points[a], points[b]))[0];
    while (current !== first) {
      if (!remaining.delete(current)) return null;
      loop.push(current);
      const next = adjacency.get(current).find(node => node !== previous);
      previous = current;
      current = next;
    }
    if (loop.length < 3) return null;
    loops.push(loop);
  }
  return loops;
}

export function findPlanarPatches(graph, component, tolerance) {
  const {triangles, adjacent, points, edges} = graph;
  const remaining = new Set(component.faces), patches = [];
  for (const first of component.faces) {
    if (!remaining.has(first)) continue;
    const seed = triangles[first];
    const origin = points[seed.ids[0]], patch = [first];
    remaining.delete(first);
    let area = 0;
    for (let cursor = 0; cursor < patch.length; cursor++) {
      const face = patch[cursor];
      area += triangles[face].area;
      for (const other of adjacent[face]) {
        if (!remaining.has(other)) continue;
        const candidate = triangles[other];
        if (dot(candidate.normal, seed.normal) < 0.9998 ||
            !candidate.ids.every(id => Math.abs(dot(sub(points[id], origin), seed.normal)) <= tolerance)) continue;
        remaining.delete(other);
        patch.push(other);
      }
    }
    // Single triangles cannot supply an ordered section. Only the largest
    // 48 patches are considered as extrusion caps or planar frame faces.
    if (patch.length === 1) {
      patches.push({faces:new Set(patch), loops:[seed.ids], normal:seed.normal, area, origin});
      continue;
    }
    const faces = new Set(patch);
    const perimeter = patch.flatMap(i => triangles[i].edges.filter(key => edges.get(key).uses.filter(use => faces.has(use.triangle)).length === 1));
    const loops = orderedLoops(perimeter.map(key => edges.get(key).ids), points);
    if (loops) patches.push({faces, loops, normal: seed.normal, area, origin});
  }
  return patches.sort((a, b) => b.area - a.area);
}
