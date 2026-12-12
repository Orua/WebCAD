import {add, cross, distance, dot, scale, sub, unit} from '../../modeling/freeform/exact-input.js';
import {fitEllipsoid} from './ellipsoid-fit.js';
import {fitCircularLoop, loopCorners} from './curves.js';
import {circularSectionsSolid, extrudeLoops, loftSections, sweepProfile} from './parametric-solid.js';
import {findPlanarPatches, orderedLoops} from './topology.js';
import {fitPolarCap, fitPeriodicTube} from './closed-sections.js';

import {buildStripSkin} from './strip-skin.js';
import {buildThinMeshLoft} from './bounded-section-skin.js';
import {turnDegrees} from '../../modeling/sweep-continuity.js';

const topologyTolerance = 0.0002;
const centroid = points => scale(points.reduce((sum, p) => add(sum, p), [0, 0, 0]), 1 / points.length);
const flatten = (point, origin, normal) => sub(point, scale(normal, dot(sub(point, origin), normal)));

function loopArea(loop, points, direction) {
  const origin = points[loop[0]];
  return Math.abs(loop.reduce((sum, id, i) => sum +
    dot(cross(sub(points[loop.at(i - 1)], origin), sub(points[id], origin)), direction), 0));
}

function circleResolution(circles) {
  return {measuredSections: circles.length,
    maxVertexResidualMm: Math.max(...circles.map(row => row.maxVertexResidualMm)),
    maxAngularStepDeg: Math.max(...circles.map(row => row.maxAngularStepDeg)),
    maxNominalChordSagMm: Math.max(...circles.map(row => row.nominalChordSagMm))};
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
    const circles = loops.map(points => fitCircularLoop(points, tolerance)).filter(Boolean);
    return {shape: extrudeLoops(loops, direction, height, tolerance, cad),
      construction: {method: 'extrusion', loops, direction, heightMm: height,
        ...(circles.length ? {circleResolution: circleResolution(circles)} : {})}};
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
  const first = base.loops[0], last = end.loops[0];
  // Reject impossible pairs before allocating the two adjacency maps. Each
  // closed band has exactly two triangles per pair of section samples.
  const bandCount = (component.faces.length - base.faces.size - end.faces.size) / (2 * first.length);
  if (!Number.isInteger(bandCount) || bandCount < 1 || bandCount >= 512) return null;
  const {points} = topology, {neighbours, edges} = sideGraph(topology, component, base, end);
  const levels = new Map(first.map(id => [id, 0]));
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
  if (finalLevel !== bandCount ||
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

// Follow creases by geometry when equal-arclength sampling moves a corner
// to another vertex index as a closed profile tapers.
function matchMovingCorners(sections, sharp) {
  const expected = sharp[0].length;
  if (expected < 3 || expected > 8 || sharp.some(indices => indices.length < expected || indices.length > expected + 1)) return null;
  let previous;
  return sections.map((points, i) => {
    const strongest = sharp[i].toSorted((a, b) => {
      const bend = index => turnDegrees(sub(points[index], points.at(index - 1)), sub(points[(index + 1) % points.length], points[index]));
      return bend(b) - bend(a);
    }).slice(0, expected).sort((a, b) => a - b);
    const score = indices => previous.reduce((sum, point, j) => sum + distance(point, points[indices[j]]) ** 2, 0);
    const candidates = previous ? strongest.map((_, shift) => [...strongest.slice(shift), ...strongest.slice(0, shift)]) : [strongest];
    const ordered = previous ? candidates.reduce((best, candidate) => score(candidate) < score(best) ? candidate : best) : strongest;
    previous = ordered.map(index => points[index]);
    const first = ordered[0];
    return {points: [...points.slice(first), ...points.slice(0, first)], corners: ordered.map(index => (index - first + points.length) % points.length)};
  });
}

function fitLoft(topology, component, rings, isParallel, tolerance, cad, surfaceGoal) {
  if (!rings || rings.length > 48) return null;
  const sections = rings.map(planarRing);
  if (sections.some(ring => !ring)) return null;
  const sharp = sections.map(ring => loopCorners(ring, 30));
  const corners = sections[0].map((_, index) => index).filter(index => sharp.every(indices => indices.includes(index)));
  if (corners.length > 12) return null;
  const strip = (surfaceGoal !== 'fair' || isParallel) && buildStripSkin(topology, component, rings, sections, sharp, tolerance, cad);
  if (strip) return strip;
  if (isParallel && sharp.some(indices => indices.length !== corners.length)) {
    const aligned = matchMovingCorners(sections, sharp);
    if (aligned) {
      const alignedSections = aligned.map(row => row.points), cornerIndices = aligned.map(row => row.corners);
      const thin = buildThinMeshLoft(topology, component, alignedSections, cornerIndices, cad);
      if (thin) return thin;
      return {shape: loftSections(alignedSections, cornerIndices, Math.min(tolerance, 0.001), cad),
        construction: {method: 'parallel-loft-moving-creases', sections: alignedSections, corners: cornerIndices}};
    }
  }
  if (corners.length < 2 && sharp.some(indices => indices.length > 0)) {
    // A pair of rails can fade into a small round end. Only accept this
    // when the same two rails persist on every interior station.
    if (surfaceGoal !== 'fair' || !isParallel || sections.length < 4) return null;
    const rails = sharp[1];
    if (rails.length !== 2 || sharp.some((indices, i) =>
      !(indices.length === 0 && (i === 0 || i === sharp.length - 1)) &&
      (indices.length !== 2 || indices.some((id,k) => id !== rails[k])))) return null;
  }
  return {shape: loftSections(sections, corners, Math.min(tolerance, 0.001), cad),
    construction: {method: isParallel ? 'parallel-loft' : 'oriented-loft', sections, corners}};
}

function tryOrderedSections(topology, component, patches, tolerance, cad, surfaceGoal) {
  // Two disks connected by an annular strip must have Euler characteristic 2.
  if (component.faces.length !== 2 * component.vertices.size - 4) return null;
  // A small end cap can rank below hundreds of individual side triangles.
  // Apply the search budget to plausible profiles, not to raw patch area.
  const caps = patches.filter(patch => patch.loops.length === 1 && patch.loops[0].length >= 8 &&
    patch.loops[0].length <= 160).slice(0, 48);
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
          construction: {method: 'circular-sections', stations, circleResolution: circleResolution(circles)}};
      }
      const loft = fitLoft(topology, component, rings, Math.abs(dot(start.normal, end.normal)) >= 0.999, tolerance, cad, surfaceGoal);
      if (loft) return loft;
    }
    const parallel = fitLoft(topology, component, traceParallelRings(topology, component, start), true, tolerance, cad, surfaceGoal);
    if (parallel) return parallel;
  }
  return null;
}

function tryPlanarFrame(topology, component, patches, tolerance, cad) {
  const {points, triangles, edges} = topology;
  const rails = patches.filter(patch => patch.loops.length === 2 && patch.loops[0].length === patch.loops[1].length && patch.loops[0].length >= 12);
  for (const [i, top] of rails.entries()) for (const bottom of rails.slice(i + 1)) {
    if (dot(top.normal, bottom.normal) > -0.99999 || top.loops[0].length !== bottom.loops[0].length) continue;
    const height = dot(sub(top.origin, bottom.origin), top.normal);
    if (height < topologyTolerance) continue;
    const [outer, inner] = top.loops.toSorted((a, b) => loopArea(b, points, top.normal) - loopArea(a, points, top.normal));
    const neighbours = new Map(outer.map(id => [id, new Set()]));
    const innerIds = new Set(inner);
    for (const face of top.faces) for (const key of triangles[face].edges) {
      const [a, b] = edges.get(key).ids;
      if (neighbours.has(a) && innerIds.has(b)) neighbours.get(a).add(b);
      if (neighbours.has(b) && innerIds.has(a)) neighbours.get(b).add(a);
    }
    const ordered = correspondingRing(outer, inner, neighbours, points);
    if (!ordered) continue;
    const frames = outer.map((id, j) => {
      const middle = scale(add(points[id], points[ordered[j]]), .5);
      const center = sub(middle, scale(top.normal, height * .5));
      const x = unit(sub(points[id], points[ordered[j]]));
      return {center, x, tangent: x && unit(cross(top.normal, x)), profile: []};
    });
    if (frames.some(frame => !frame.tangent)) continue;
    for (const id of component.vertices) {
      const point = points[id];
      let best, minimum = Infinity;
      for (const frame of frames) {
        const offset = sub(point, frame.center);
        if (Math.abs(dot(offset, frame.tangent)) > topologyTolerance) continue;
        const radial = dot(offset, frame.x), ax = Math.abs(radial);
        if (ax < minimum) {
          best = {frame, local: [radial, dot(offset, top.normal)]};
          minimum = ax;
        }
      }
      if (best) best.frame.profile.push(best.local);
    }
    const profiles = frames.map(frame => frame.profile.sort((a, b) => Math.atan2(a[1], a[0]) - Math.atan2(b[1], b[0])));
    const count = profiles[0].length;
    if (count < 12 || count > 96 || profiles.some(profile => profile.length !== count)) continue;
    if (profiles.some(profile => profile.some((point, j) => Math.hypot(point[0] - profiles[0][j][0], point[1] - profiles[0][j][1]) > tolerance))) continue;
    const profile = profiles[0], centerline = frames.map(frame => frame.center);
    return {shape: sweepProfile(profile, centerline, {closed: true, tolerance: Math.min(tolerance, .001), normalHint: top.normal}, cad),
      construction: {method: 'closed-planar-frame', centerline, profile, up: top.normal}};
  }
  return null;
}

export function fitMeshComponent(topology, component, tolerance, cad, surfaceGoal) {
  if (component.boundary.length) return {issue: 'OPEN_OR_CONTACT_BOUNDARY'};
  const genus = 1 - (component.vertices.size - component.faces.length / 2) / 2;
  const planes = findPlanarPatches(topology, component, topologyTolerance);
  const patches = planes.slice(0, 48);
  try {
    return tryExtrusion(topology, component, patches, tolerance, cad)
      || tryOrderedSections(topology, component, planes, tolerance, cad, surfaceGoal)
      || tryPlanarFrame(topology, component, patches, tolerance, cad)
      || fitEllipsoid(topology, component, tolerance, cad)
      || fitPolarCap(topology, component, patches, tolerance, cad)
      || fitPeriodicTube(topology, component, correspondingRing, cad)
      || (genus > 1 ? {issue:'MULTI_HANDLE_SHELL', detail:'多孔或分支共用一个闭壳，无法直接恢复各自截面。请使用保留分件的网格，或先按部位提取截线。'} :
        {issue: 'SECTION_FAMILY_UNRESOLVED'});
  } catch (error) {
    if (error instanceof WebAssembly.RuntimeError) throw error;
    return {issue: 'RECONSTRUCTION_GEOMETRY_FAILED', detail: error.message || String(error)};
  }
}
