import {add, cross, dot, sub, unit} from '../../modeling/freeform/exact-input.js';
import {analyseTopology, orderedLoops} from './topology.js';

// A non-manifold contact is separated only with triangles already present in
// the source. Every recovered boundary use must have an opposite source use.
const planeTolerance = 0.00005;
const keyFor = (a, b) => a < b ? a + '/' + b : b + '/' + a;
function capCoordinates(loop, graph, faces) {
  const points = loop.map(id => graph.points[id]), origin = points[0];
  const area = points.reduce((sum, point, i) =>
    add(sum, cross(sub(points.at(i - 1), origin), sub(point, origin))), [0, 0, 0]);
  let normal = unit(area);
  const direction = unit(sub(points[1], origin));
  if (!normal || !direction || points.some(point => Math.abs(dot(sub(point, origin), normal)) > planeTolerance)) return null;
  const [a, b] = loop;
  const uses = graph.edges.get(keyFor(a, b)).uses;
  const use = uses.find(use => faces.has(use.triangle));
  if (!use) return null;
  if (use.direction === (a < b ? 1 : -1)) normal = normal.map(v => -v);
  const vertical = cross(normal, direction);
  const project = point => {
    const dv = sub(point, origin);
    return [dot(dv, direction), dot(dv, vertical)];
  };
  return {origin, normal, polygon: points.map(project), project};
}

function insidePolygon([x, y], polygon) {
  let contains = false;
  for (let i = 0; i < polygon.length; i++) {
    const [ax, ay] = polygon.at(i - 1), [bx, by] = polygon[i];
    const dx = bx - ax, dy = by - ay, length = Math.hypot(dx, dy);
    const along = ((x - ax) * dx + (y - ay) * dy) / length;
    if (along >= -planeTolerance && along <= length + planeTolerance &&
        Math.abs((x - ax) * dy - (y - ay) * dx) <= planeTolerance * length) return true;
    if ((ay > y) !== (by > y) && x < (bx - ax) * (y - ay) / (by - ay) + ax) contains = !contains;
  }
  return contains;
}

function sourceCap(loop, graph, faces, claimed) {
  const frame = capCoordinates(loop, graph, faces);
  if (!frame) return null;
  const {origin, normal, polygon, project} = frame;
  const candidate = [];
  for (const [index, tri] of graph.triangles.entries()) {
    if (faces.has(index) || claimed.has(index) || dot(normal, tri.normal) < 0.9999) continue;
    const points = tri.ids.map(id => graph.points[id]);
    if (points.every(p => Math.abs(dot(sub(p, origin), normal)) <= planeTolerance && insidePolygon(project(p), polygon)))
      candidate.push(index);
  }
  if (!candidate.length) return null;
  const boundary = new Set(loop.map((a, i) => keyFor(a, loop[(i + 1) % loop.length])));
  const capUses = new Map();
  for (const index of candidate)
    for (const key of graph.triangles[index].edges) capUses.set(key, 1 + (capUses.get(key) || 0));
  if ([...boundary].some(key => capUses.get(key) !== 1) ||
      [...capUses].some(([key, count]) => count !== (boundary.has(key) ? 1 : 2))) return null;
  return candidate;
}

function isolate(graph, faces) {
  const positions = new Float64Array(faces.length * 9), indices = new Uint32Array(faces.length * 3);
  for (const [i, face] of faces.entries()) for (const [j, vertex] of graph.triangles[face].ids.entries()) {
    positions.set(graph.points[vertex], i * 9 + j * 3);
    indices[i * 3 + j] = i * 3 + j;
  }
  const isolated = analyseTopology({positions, indices});
  isolated.triangles.forEach(triangle => { triangle.sourceFace = graph.triangles[faces[triangle.sourceFace]].sourceFace; });
  return isolated;
}

export function separateContactShells(graph) {
  const claimed = new Set();
  const recovered = new Map();
  const candidates = graph.components.map((component, index) => ({component, index}))
    .filter(({component}) => component.boundary.length)
    .sort((a, b) => b.component.faces.length - a.component.faces.length);
  const unavailableCaps = new Set(graph.components.filter(component => !component.boundary.length).flatMap(component => component.faces));
  const save = (index, full, capTriangleCount) => {
    if (new Set(full).size !== full.length) return false;
    const isolated = isolate(graph, full);
    if (isolated.degenerateFaces.length || isolated.coincidentGroups.length ||
        isolated.components.length !== 1 || isolated.components[0].boundary.length) return false;
    full.forEach(face => { claimed.add(face); unavailableCaps.add(face); });
    recovered.set(index, {graph: isolated, component: isolated.components[0], capTriangleCount,
      sourceFaces: full.map(face => graph.triangles[face].sourceFace)});
    return true;
  };
  // Contact edges can be used four times globally, twice by each already
  // closed shell. Reserve those source triangles before searching for caps.
  for (const {component, index} of candidates) {
    const faces = new Set(component.faces);
    const locallyClosed = component.boundary.every(key => {
      const {uses} = graph.edges.get(key);
      const local = uses.filter(use => faces.has(use.triangle));
      return local.length === 2 && local[0].direction !== local[1].direction;
    });
    if (locallyClosed) save(index, component.faces, 0);
  }
  for (const {component, index} of candidates.filter(({component}) => component.faces.length >= 12).slice(0, 64)) {
    if (component.faces.some(face => claimed.has(face))) continue;
    const faces = new Set(component.faces);
    const edges = component.boundary.filter(key => graph.edges.get(key).uses.filter(use => faces.has(use.triangle)).length === 1);
    if (edges.length > 512 || edges.some(key => graph.edges.get(key).uses.length < 3)) continue;
    const loops = orderedLoops(edges.map(key => graph.edges.get(key).ids), graph.points);
    if (!loops || loops.length > 8) continue;
    const caps = loops.map(loop => sourceCap(loop, graph, faces, unavailableCaps));
    if (caps.some(cap => !cap)) continue;
    const full = [...component.faces, ...caps.flat()];
    save(index, full, full.length - component.faces.length);
  }
  return {recovered, claimed};
}
