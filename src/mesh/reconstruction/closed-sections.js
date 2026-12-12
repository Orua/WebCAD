import {add, distance, dot, scale, scope, sub, tuple, unit} from '../../modeling/freeform/exact-input.js';
import {makeSurface} from '../../workbench/bspline-solid.js';
import {sewFaces} from '../../surface-repair.js';
import {fitCircularLoop, loopCorners} from './curves.js';
import {checkSolid} from './parametric-solid.js';
import {orderedLoops} from './topology.js';

// A surface of revolution ending at one axial vertex has no second end
// loop. Require complete circular stations, an actual base and a pole fan.
export function fitPolarCap(graph, part, patches, tolerance, cad) {
  const {points, triangles, edges} = graph;
  if (part.faces.length !== 2 * part.vertices.size - 4) return null;
  const epsilon = Math.min(.0002, tolerance / 4);
  for (const base of patches) {
    const [rim] = base.loops;
    if (base.loops.length !== 1 || rim.length < 12 || rim.length > 160) continue;
    const circle = fitCircularLoop(rim.map(id => points[id]), epsilon);
    if (!circle) continue;
    const axis = scale(base.normal, -1), origin = circle.center;
    const radial = unit(sub(points[rim[0]], origin));
    const sorted = [...part.vertices].map(id => ({id, z: dot(sub(points[id], origin), axis)}))
      .sort((a, b) => a.z - b.z);
    const layers = [], level = new Map();
    for (const {id, z} of sorted) {
      if (!layers.length || z - layers.at(-1).z > epsilon) layers.push({z, ids: [], pairs: []});
      level.set(id, layers.length - 1);
      layers.at(-1).ids.push(id);
    }
    const end = layers.at(-1);
    if (layers.length < 5 || layers.length > 128 || Math.abs(layers[0].z) > epsilon ||
        end.ids.length !== 1 || distance(points[end.ids[0]], add(origin, scale(axis, end.z))) > epsilon ||
        layers.slice(1,-1).some(row => row.ids.length !== rim.length)) continue;
    const side = new Set();
    let fan = 0, valid = true;
    for (const face of part.faces) {
      if (base.faces.has(face)) continue;
      const t = triangles[face], levels = t.ids.map(id => level.get(id));
      if (Math.max(...levels) - Math.min(...levels) !== 1) { valid = false; break; }
      if (t.ids.includes(end.ids[0])) fan++;
      for (const key of t.edges) if (!side.has(key)) {
        side.add(key);
        const [a,b] = edges.get(key).ids;
        if (level.get(a) === level.get(b)) layers[level.get(a)].pairs.push([a,b]);
      }
    }
    if (!valid || fan !== rim.length) continue;
    const profile = [];
    for (const {z, pairs} of layers.slice(0,-1)) {
      const loops = orderedLoops(pairs, points);
      const row = loops?.length === 1 && loops[0].length === rim.length &&
        fitCircularLoop(loops[0].map(id => points[id]), epsilon);
      const center = add(origin, scale(axis, z));
      if (!row || distance(row.center, center) > epsilon || Math.abs(dot(row.normal, axis)) < .99999) break;
      profile.push(add(center, scale(radial, row.radius)));
    }
    if (profile.length !== layers.length - 1) continue;
    profile.push(add(origin, scale(axis, end.z)));
    const {hold, close} = scope(), oc = cad.getOC();
    try {
      const data = hold(new oc.NCollection_Array1_gp_Pnt(1, profile.length));
      profile.forEach((p,i) => data.SetValue(i+1, hold(new oc.gp_Pnt(...p))));
      const curve = hold(new oc.GeomAPI_Interpolate(hold(new oc.NCollection_HArray1_gp_Pnt(data)), false, 1e-7));
      // End perpendicular to the axis so the pole has a single tangent plane.
      // The interpolator uses chord length parameters. Explicit unit endpoint
      // speeds avoid OCCT scaling the tangent into a loop near a flat pole.
      const initial = unit(sub(profile[1],profile[0]));
      curve.Load(hold(new oc.gp_Vec(...initial)), hold(new oc.gp_Vec(...scale(radial, -1))), false);
      curve.Perform();
      if (!curve.IsDone()) throw new Error('轴向截面插值失败');
      const meridian = hold(curve.Curve());
      // Each spline span lies in its control hull. Monotone axial poles and
      // positive radii prevent the profile turning back or crossing its axis.
      let height = -Infinity;
      for (let i=1; i<=meridian.NbPoles(); i++) {
        const delta = sub(tuple(hold(meridian.Pole(i))),origin);
        const h = dot(delta,axis), radius = dot(delta,radial);
        if (h < height - 1e-7 || (i < meridian.NbPoles() && !(radius > 1e-7)))
          throw new Error('旋转截面在靠近顶点处折返或越过轴线');
        height = h;
      }
      const maker = hold(new oc.BRepBuilderAPI_MakeEdge(meridian));
      const wire = hold(cad.assembleWire([hold(cad.makeLine(origin, profile[0])),
        hold(cad.cast(maker.Edge())), hold(cad.makeLine(profile.at(-1), origin))]));
      const solid = hold(cad.revolution(hold(cad.makeFace(wire)), origin, axis, 360));
      return {shape: checkSolid(solid, cad).clone(),
        construction: {method: 'polar-revolution', axis, origin, profile, sourceStationCount: layers.length}};
    } finally { close(); }
  }
  return null;
}

// At integer knots a uniform periodic cubic evaluates to (a+4b+c)/6.
// The iteration contracts by 1/2. Solving both directions avoids shrinking
// the tube radius and keeps the parameter cuts on the very same C2 surface.
function periodicControls(row) {
  let poles = row;
  for (let pass = 0; pass < 40; pass++) {
    poles = row.map((point,i) => add(point, scale(sub(scale(point,2),
      add(poles.at(i-1),poles[(i+1)%row.length])),.25)));
  }
  return poles;
}

const transpose = rows => rows[0].map((_, i) => rows.map(row => row[i]));
const extend = row => [row.at(-1), ...row, row[0], row[1]];
const knots = n => Array.from({length:n+7}, (_, i) => i-3);
const intervals = n => [[0, Math.floor(n/2)], [Math.floor(n/2), n]];

function periodicSolid(rows, cad) {
  const nu = rows[0].length, nv = rows.length;
  const poles = extend(transpose(rows.map(periodicControls)).map(row => extend(periodicControls(row))));
  const {hold,close} = scope(), oc = cad.getOC();
  try {
    const surface = hold(makeSurface(cad, {poles, uDegree:3, vDegree:3, uKnots:knots(nu), vKnots:knots(nv)}));
    let maxStationMoveMm = 0;
    rows.forEach((row,v) => row.forEach((p,u) => {
      const point = surface.Value(u,v);
      try { maxStationMoveMm = Math.max(maxStationMoveMm, distance(tuple(point),p)); }
      finally { point.delete(); }
    }));
    if (!(maxStationMoveMm < 1e-6)) throw new Error('闭合曲面截面插值偏差超限');
    const faces = [];
    for (const [a,b] of intervals(nu)) for (const [c,d] of intervals(nv)) {
      const panel = hold(surface.Copy());
      panel.Segment(a,b,c,d,1e-12,1e-12);
      const face = hold(new oc.BRepBuilderAPI_MakeFace(panel,1e-7));
      if (!face.IsDone()) throw new Error('周期曲面分片失败');
      faces.push(hold(cad.cast(face.Face())));
    }
    return {shape: sewFaces({faces,tolerance:1e-6,makeSolid:true},cad),
      construction: {method:'periodic-section-skin', sourceStationCount:nv, pointsPerStation:nu,
        maxStationMoveMm, commonSurfaceContinuity:'C2 periodic in both directions'}};
  } finally { close(); }
}

// Recognize a closed tube only when the shorter edges define all of its
// cross-sections and the longer edges form one unambiguous cyclic strip.
export function fitPeriodicTube(graph, part, correspondingRing, cad) {
  const size = part.vertices.size;
  if (part.faces.length !== 2*size || size < 96 || size > 8192) return null;
  const {points, edges, triangles} = graph;
  const keys = new Set(part.faces.flatMap(i => triangles[i].edges));
  const links = [...keys].map(key => {
    const [a,b] = edges.get(key).ids;
    return {pair:[a,b], length:distance(points[a],points[b])};
  }).sort((a,b) => a.length-b.length);
  if (links.length !== size*3 || links[size].length < 1.15*links[size-1].length) return null;
  const loops = orderedLoops(links.slice(0,size).map(item => item.pair), points);
  if (!loops || loops.length < 12 || loops.length > 256 || loops[0].length < 8 || loops[0].length > 96 ||
      loops.some(ids => ids.length !== loops[0].length || loopCorners(ids.map(i => points[i]),50).length)) return null;
  const station = new Map(), neighbours = new Map(), adjacent = loops.map(() => new Set());
  loops.forEach((loop,i) => loop.forEach(id => {station.set(id,i); neighbours.set(id,new Set());}));
  for (const {pair:[a,b]} of links.slice(size)) {
    const i = station.get(a), j = station.get(b);
    if (i === j) return null;
    adjacent[i].add(j); adjacent[j].add(i);
    neighbours.get(a).add(b); neighbours.get(b).add(a);
  }
  if (adjacent.some(s => s.size !== 2)) return null;
  const path = [loops[0]], seen = new Set([0]);
  let current = 0;
  while (seen.size < loops.length) {
    const next = [...adjacent[current]].find(i => !seen.has(i));
    if (next === undefined) return null;
    const ring = correspondingRing(path.at(-1), loops[next], neighbours, points);
    if (!ring) return null;
    path.push(ring); seen.add(next); current = next;
  }
  const last = correspondingRing(path.at(-1), path[0], neighbours, points);
  if (!last || last.some((id,i) => id !== path[0][i])) return null;
  const rows = path.map(row => row.map(id => points[id]));
  if (transpose(rows).some(row => loopCorners(row,50).length)) return null;
  return periodicSolid(rows, cad);
}
