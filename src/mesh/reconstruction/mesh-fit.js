import {add, cross, distance, dot, scale, sub, unit} from '../../modeling/freeform/exact-input.js';
import {fitCircularLoop, loopCorners} from './curves.js';
import {circularSectionsSolid, extrudeLoops, loftSections} from './parametric-solid.js';
import {findPlanarPatches, orderedLoops} from './topology.js';

const topologyTolerance = 0.0002;
const centroid = points => scale(points.reduce((sum, p) => add(sum, p), [0, 0, 0]), 1 / points.length);
const flatten = (point, origin, normal) => sub(point, scale(normal, dot(sub(point, origin), normal)));

function loopArea(loop, points, direction) {
  const origin = points[loop[0]];
  return Math.abs(loop.reduce((sum, id, i) => sum +
    dot(cross(sub(points[loop.at(i - 1)], origin), sub(points[id], origin)), direction), 0));
}

function tryExtrusion({points}, component, patches, tolerance, cad) {
  for (const base of patches) for (const top of patches) {
    if (dot(base.normal, top.normal) > -0.99999 || base.loops.length !== top.loops.length) continue;
    const direction = scale(base.normal, -1), height = dot(sub(top.origin, base.origin), direction);
    if (height <= topologyTolerance) continue;
    const offset = scale(direction, height), topLoops = top.loops.map(loop => loop.map(id => points[id]));
    const baseLoops = base.loops.toSorted((a, b) => loopArea(b, points, direction) - loopArea(a, points, direction));
    if (!baseLoops.every(loop => topLoops.some(candidate => loop.length === candidate.length &&
        loop.every(id => candidate.some(p => distance(p, add(points[id], offset)) <= topologyTolerance))))) continue;
    if ([...component.vertices].some(id => {
      const position = dot(sub(points[id], base.origin), direction);
      return Math.min(Math.abs(position), Math.abs(position - height)) > topologyTolerance;
    })) continue;
    const loops = baseLoops.map(loop => loop.map(id => flatten(points[id], base.origin, direction)));
    return {shape: extrudeLoops(loops, direction, height, tolerance, cad),
      construction: {method: 'extrusion', loops, direction, heightMm: height}};
  }
  return null;
}

function sideGraph(topology, component, base, end) {
  const neighbours = new Map(), edges = new Map();
  for (const face of component.faces) {
    if (base.faces.has(face) || end.faces.has(face)) continue;
    for (const key of topology.triangles[face].edges) if (!edges.has(key)) {
      const [a, b] = topology.edges.get(key).ids;
      edges.set(key, [a, b]);
      if (!neighbours.has(a)) neighbours.set(a, new Set());
      if (!neighbours.has(b)) neighbours.set(b, new Set());
      neighbours.get(a).add(b);
      neighbours.get(b).add(a);
    }
  }
  return {neighbours, edges};
}

function correspondingRing(previous, current, neighbours, points) {
  let result, best = Infinity;
  for (const ordered of [current, current.toReversed()]) {
    for (let offset = 0; offset < ordered.length; offset++) {
      if (!neighbours.get(previous[0]).has(ordered[offset])) continue;
      const shifted = [...ordered.slice(offset), ...ordered.slice(0, offset)];
      if (previous.some((id, i) => !neighbours.get(id).has(shifted[i]))) continue;
      const cost = previous.reduce((sum, id, i) => sum + distance(points[id], points[shifted[i]]) ** 2, 0);
      if (cost < best) {
        best = cost;
        result = shifted;
      }
    }
  }
  return result;
}

function traceRings(topology, component, base, end) {
  const {points} = topology, {neighbours, edges} = sideGraph(topology, component, base, end);
  const first = base.loops[0], last = end.loops[0], levels = new Map(first.map(id => [id, 0]));
  const queue = first.slice();
  for (let cursor = 0; cursor < queue.length; cursor++) {
    const id = queue[cursor];
    for (const next of neighbours.get(id) || []) if (!levels.has(next)) {
      levels.set(next, levels.get(id) + 1);
      queue.push(next);
    }
  }
  if (queue.length !== neighbours.size || last.length !== first.length || first.length < 8 || first.length > 160) return null;
  const finalLevel = levels.get(last[0]);
  if (!(finalLevel >= 1 && finalLevel < 512) ||
      !last.every(id => levels.get(id) === finalLevel) || queue.length !== (finalLevel + 1) * first.length) return null;
  const withinLevel = Array.from({length: finalLevel + 1}, () => []);
  for (const pair of edges.values()) {
    const firstLevel = levels.get(pair[0]), secondLevel = levels.get(pair[1]);
    if (firstLevel !== secondLevel) continue;
    if (firstLevel > finalLevel) return null;
    withinLevel[firstLevel].push(pair);
  }
  const rings = [first];
  for (const pairs of withinLevel.slice(1)) {
    const loops = orderedLoops(pairs, points);
    if (loops?.length !== 1 || loops[0].length !== first.length) return null;
    const candidate = correspondingRing(rings.at(-1), loops[0], neighbours, points);
    if (!candidate) return null;
    rings.push(candidate);
  }
  return rings.map(ring => ring.map(id => points[id]));
}

function oppositeEnd(topology, component, start) {
  const {points, triangles, edges} = topology;
  const offset = [...component.vertices].reduce((min, id) => Math.min(min, dot(sub(points[id], start.origin), start.normal)), Infinity);
  if (offset >= -topologyTolerance) return null;
  const faces = new Set(component.faces.filter(index => triangles[index].ids.every(id =>
    Math.abs(dot(sub(points[id], start.origin), start.normal) - offset) <= topologyTolerance)));
  const boundary = [...faces].flatMap(index => triangles[index].edges.filter(key =>
    edges.get(key).uses.filter(use => faces.has(use.triangle)).length === 1));
  const loops = orderedLoops(boundary.map(key => edges.get(key).ids), points);
  const origin = add(start.origin, scale(start.normal, offset));
  return loops?.length === 1 ? {faces, loops, normal: scale(start.normal, -1), origin} : null;
}

function traceParallelRings(topology, component, cap) {
  const {points, triangles, edges} = topology;
  const projected = [...component.vertices].map(id => ({id, offset: dot(sub(points[id], cap.origin), cap.normal)}))
    .sort((a, b) => b.offset - a.offset);
  const levels = new Map(), layers = [];
  for (const sample of projected) {
    if (!layers.length || layers.at(-1).offset - sample.offset > topologyTolerance)
      layers.push({offset: sample.offset, vertices: [], pairs: []});
    layers.at(-1).vertices.push(sample.id);
    levels.set(sample.id, layers.length - 1);
  }
  if (layers.length < 2 || layers.length > 48 ||
      layers.some(layer => layer.vertices.length !== cap.loops[0].length)) return null;
  const neighbours = new Map([...component.vertices].map(id => [id, new Set()]));
  const seen = new Set();
  for (const index of component.faces) {
    const tri = triangles[index], triLevels = tri.ids.map(id => levels.get(id));
    if (triLevels.every(level => level === triLevels[0])) continue;
    if (Math.max(...triLevels) - Math.min(...triLevels) !== 1) return null;
    for (const key of tri.edges) if (!seen.has(key)) {
      seen.add(key);
      const [a, b] = edges.get(key).ids, first = levels.get(a), second = levels.get(b);
      if (first === second) layers[first].pairs.push([a, b]);
      else {
        neighbours.get(a).add(b);
        neighbours.get(b).add(a);
      }
    }
  }
  const rings = [cap.loops[0]];
  if (rings[0].some(id => levels.get(id) !== 0)) return null;
  for (const layer of layers.slice(1)) {
    const loops = orderedLoops(layer.pairs, points);
    if (loops?.length !== 1 || loops[0].length !== rings[0].length) return null;
    const ring = correspondingRing(rings.at(-1), loops[0], neighbours, points);
    if (!ring) return null;
    rings.push(ring);
  }
  return rings.map(ring => ring.map(id => points[id]));
}

function planarRing(ring) {
  const middle = centroid(ring);
  const area = ring.reduce((sum, point, i) =>
    add(sum, cross(sub(ring.at(i - 1), middle), sub(point, middle))), [0, 0, 0]);
  const normal = unit(area);
  if (!normal || ring.some(p => Math.abs(dot(sub(p, middle), normal)) > topologyTolerance)) return null;
  return ring.map(p => flatten(p, middle, normal));
}

function fitLoft(rings, isParallel, tolerance, cad) {
  if (!rings || rings.length > 48) return null;
  const sections = rings.map(planarRing);
  if (sections.some(ring => !ring)) return null;
  const sharp = sections.map(ring => loopCorners(ring, 30));
  const corners = sections[0].map((_, index) => index).filter(index => sharp.every(indices => indices.includes(index)));
  if (corners.length > 12 || (corners.length < 2 && sharp.some(indices => indices.length > 0))) return null;
  return {shape: loftSections(sections, corners, Math.min(tolerance, 0.001), cad),
    construction: {method: isParallel ? 'parallel-loft' : 'oriented-loft', sections, corners}};
}

function tryOrderedSections(topology, component, patches, tolerance, cad) {
  const caps = patches.filter(patch => patch.loops.length === 1 && patch.loops[0].length >= 8);
  for (const [i, start] of caps.entries()) {
    for (const end of [oppositeEnd(topology, component, start), ...caps.slice(i + 1)]) {
      if (!end || start.loops[0].length !== end.loops[0].length) continue;
      const rings = traceRings(topology, component, start, end);
      if (!rings) continue;
      const circles = rings.map(ring => fitCircularLoop(ring, Math.min(tolerance, 0.025)));
      if (circles.every(Boolean)) {
        const stations = circles.map((circle, i) => {
          const travel = sub(circles[Math.min(i + 1, circles.length - 1)].center, circles[Math.max(i - 1, 0)].center);
          return {...circle, normal: dot(circle.normal, travel) < 0 ? scale(circle.normal, -1) : circle.normal};
        });
        if (stations.some((station, i) => i && dot(station.normal, stations[i - 1].normal) <= 0.5)) continue;
        const stride = Math.ceil(stations.length / 192);
        return {shape: circularSectionsSolid(stations.filter((_, i) => i % stride === 0 || i === stations.length - 1), cad),
          construction: {method: 'circular-sections', stations}};
      }
      const loft = fitLoft(rings, Math.abs(dot(start.normal, end.normal)) >= 0.999, tolerance, cad);
      if (loft) return loft;
    }
    const parallel = fitLoft(traceParallelRings(topology, component, start), true, tolerance, cad);
    if (parallel) return parallel;
  }
  return null;
}

export function fitMeshComponent(topology, component, tolerance, cad) {
  if (component.boundary.length) return {issue: 'OPEN_OR_CONTACT_BOUNDARY'};
  const patches = findPlanarPatches(topology, component, topologyTolerance).slice(0, 48);
  try {
    return tryExtrusion(topology, component, patches, tolerance, cad)
      || tryOrderedSections(topology, component, patches, tolerance, cad)
      || {issue: 'SECTION_FAMILY_UNRESOLVED'};
  } catch (error) {
    return {issue: 'RECONSTRUCTION_GEOMETRY_FAILED', detail: error.message || String(error)};
  }
}
