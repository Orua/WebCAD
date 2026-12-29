import { contractHash } from '../../contracts/operation-schema.js';
import { worldPoint } from '../../work-frame.js';
import { logoFaceSignature } from '../../logo-face-signature.js';
import { topologyDetails } from '../rounding/topology.js';
import { readBridgeCurve } from './bridge-curve.js';
import { blendContext } from '../face-origins.js';

const dispose = value => { try { value?.delete?.(); } catch {} };
const quantize = value => Math.round(value * 1e5) / 1e5;
const tuple = value => { try { return value.toTuple(); } finally { dispose(value); } };
const subtract = (a, b) => a.map((value, i) => value - b[i]);
const point = value => Array.isArray(value) && value.length === 3 && value.every(Number.isFinite);

const dot = (a, b) => a.reduce((sum, value, i) => sum + value * b[i], 0);
const cross = (a, b) => a.map((_, i) => a[(i + 1) % 3] * b[(i + 2) % 3] - a[(i + 2) % 3] * b[(i + 1) % 3]);
const unit = direction => {
  const length = Math.hypot(...direction);
  return Number.isFinite(length) && length > 0 ? direction.map(value => value / length) : null;
};

function directionRole(direction) {
  const normalized = unit(direction);
  if (!normalized) return null;
  const axis = normalized.findIndex(value => Math.abs(value) >= 1 - 1e-12);
  if (axis >= 0) {
    const vector = [0, 0, 0];
    vector[axis] = 1;
    return { axis, key: String(axis), vector, side: normalized[axis] < 0 ? 'min' : 'max' };
  }
  const sign = normalized.find(value => Math.abs(value) > 1e-9) < 0 ? -1 : 1;
  const vector = normalized.map(value => value * sign);
  const key = vector.map(value => Math.round(value * 1e9) / 1e9).join(',');
  return { axis: null, key, vector, side: sign < 0 ? 'min' : 'max' };
}

function optimalBounds(nativeShape, oc) {
  let box, lower, upper;
  try {
    box = new oc.Bnd_Box();
    oc.BRepBndLib.AddOptimal(nativeShape, box, false, false);
    lower = box.CornerMin();
    upper = box.CornerMax();
    return [[lower.X(), lower.Y(), lower.Z()], [upper.X(), upper.Y(), upper.Z()]];
  } finally { [upper, lower, box].forEach(dispose); }
}

function directionalBoundsReader(shape, cad) {
  const oc = cad.getOC(), world = optimalBounds(shape.wrapped, oc), known = new Map();
  return direction => {
    if (direction.axis !== null) return world.map(point => point[direction.axis]);
    if (known.has(direction.key)) return known.get(direction.key);
    const z = direction.vector, seed = Math.abs(z[0]) < 0.9 ? [1, 0, 0] : [0, 1, 0];
    const x = unit(cross(seed, z)), y = cross(z, x);
    let transform, builder, transformed;
    try {
      transform = new oc.gp_Trsf();
      transform.SetValues(...x, 0, ...y, 0, ...z, 0);
      builder = new oc.BRepBuilderAPI_Transform(shape.wrapped, transform, false, false);
      transformed = builder.Shape();
      const range = optimalBounds(transformed, oc).map(point => point[2]);
      known.set(direction.key, range);
      return range;
    } finally { [transformed, builder, transform].forEach(dispose); }
  };
}

function close(a, b, range) {
  return Math.abs(a - b) <= Math.max(2e-6, (range[1] - range[0]) * 1e-9);
}
function cylinderAxisEvidence(face, cad) {
  const oc = cad.getOC();
  let adaptor, cylinder, axis, origin, direction;
  try {
    adaptor = new oc.BRepAdaptor_Surface(face.wrapped, false);
    cylinder = adaptor.Cylinder();
    axis = cylinder.Axis();
    origin = axis.Location();
    direction = axis.Direction();
    const vector = directionRole([direction.X(), direction.Y(), direction.Z()]).vector;
    const point = [origin.X(), origin.Y(), origin.Z()];
    const axial = dot(point, vector);
    const offset = point.map((value, i) => quantize(value - axial * vector[i]));
    return {vector:vector.map(quantize),offset,radius:cylinder.Radius()};
  } finally { [direction, origin, axis, cylinder, adaptor].forEach(dispose); }
}
function faceEvidence(face, id, directionalBounds, cad, stableRodRoles) {
  const center = tuple(face.center);
  const type = face.geomType;
  const normal = type === 'PLANE' ? tuple(face.normalAt()) : null;
  const direction = normal ? directionRole(normal) : null;
  const range = direction ? directionalBounds(direction) : null;
  const extreme = range && close(dot(center, direction.vector), range[direction.side === 'min' ? 0 : 1], range) ? direction : null;
  const wires = face.wires;
  try {
    const cylinder = type === 'CYLINDRE' ? cylinderAxisEvidence(face,cad) : null;
    const role = extreme ? `plane:${extreme.key}:${extreme.side}` : cylinder ?
      JSON.stringify(['cylinder-axis',cylinder.vector,cylinder.offset,face.orientation,wires.length]) : null;
    const mainAxis = cylinder?.vector.findIndex(value => Math.abs(value) >= 1 - 1e-12);
    let rodRole;
    if (stableRodRoles && mainAxis >= 0) {
      const position = [], sector = [];
      for (let axis=0;axis<3;++axis) if (axis!==mainAxis) {
        const [min,max] = directionalBounds({axis});
        const side = value => Math.abs(value) <= 2e-5 ? 0 : Math.sign(value);
        position.push(side(cylinder.offset[axis]-(min+max)/2));
        sector.push(side(center[axis]-cylinder.offset[axis]));
      }
      rodRole = JSON.stringify(['rod-cylinder',mainAxis,position,sector,face.orientation,wires.length]);
    }
    const signature = logoFaceSignature(face, cad);
    return {
      id, type, center, normal, extreme, role, rodRole, signature, wireCount: wires.length, orientation: face.orientation,
      ...(stableRodRoles && cylinder ? {rodRadius:cylinder.radius} : {}),
      exact: contractHash({ geometry: signature, orientation: face.orientation, normal: normal?.map(quantize) ?? null }),
    };
  } finally { wires.forEach(dispose); }
}

function projectedSheetRoles(edges, nativeEdges, face, world, oc) {
  if (edges.length !== 4 || face.wireCount !== 1 || edges.some(edge=>edge.adjacentFaceIds.length!==1)) return edges;
  const bounds=edges.map(edge=>optimalBounds(nativeEdges[edge.id].wrapped,oc));
  for (const [a,b] of [[0,1],[0,2],[1,2]]) {
    if ([a,b].some(axis=>world[1][axis]-world[0][axis]<=4e-6)) continue;
    const roles=bounds.map(([min,max])=>{
      const matches=[];
      for (const [axis,along] of [[a,b],[b,a]]) {
        const range=world.map(p=>p[axis]), span=world.map(p=>p[along]);
        if (!close(min[along],span[0],span)||!close(max[along],span[1],span)) continue;
        for (const [i,value] of range.entries()) if (close(min[axis],value,range)&&close(max[axis],value,range)) matches.push(`${axis}:${i}`);
      }
      return matches.length===1?matches[0]:null;
    });
    if (roles.every(Boolean)&&new Set(roles).size===4)
      return edges.map((edge,i)=>({...edge,projectedSheetRole:`sheet-extreme:${a}:${b}:${roles[i]}`}));
  }
  return edges;
}

function circleEvidence(edge, cad) {
  const oc = cad.getOC();
  let adaptor, circle, location, axis, direction;
  try {
    adaptor = new oc.BRepAdaptor_Curve(edge.wrapped);
    circle = adaptor.Circle();
    location = circle.Location();
    axis = circle.Axis();
    direction = axis.Direction();
    return { center: [location.X(), location.Y(), location.Z()], radius: circle.Radius(),
      normal: [direction.X(), direction.Y(), direction.Z()] };
  } finally { [direction, axis, location, circle, adaptor].forEach(dispose); }
}

function edgeRole({ edgeType, supports, start, end, circle, length, directionalBounds }) {
  if (supports.length !== 2) return null;
  if (edgeType === 'LINE') {
    const direction = directionRole(subtract(end, start));
    if (!direction || supports.some(face => !face.extreme) || supports[0].extreme.key === supports[1].extreme.key) return null;
    const range = directionalBounds(direction);
    const endpoints = [dot(start, direction.vector), dot(end, direction.vector)].sort((a, b) => a - b);
    if (!close(endpoints[0], range[0], range) || !close(endpoints[1], range[1], range)) return null;
    return `full-line:${direction.key}:${supports.map(face => face.role).sort().join('|')}`;
  }

  const plane = supports.find(face => face.extreme), bore = supports.find(face => face.type === 'CYLINDRE');
  if (!circle || !plane || !bore || directionRole(circle.normal)?.key !== plane.extreme.key ||
      Math.abs(length - 2 * Math.PI * circle.radius) > 1e-5) return null;
  const direction = plane.extreme, along = dot(circle.center, direction.vector);
  const transverse = direction.axis === null ? circle.center.map((value, i) => value - along * direction.vector[i]) :
    circle.center.filter((_, i) => i !== direction.axis);
  return `bore-rim:${plane.role}:${transverse.map(quantize).join(',')}`;
}
function sheetBoundaryRole(edgeType, supports, start, end, directionalBounds) {
  if (edgeType !== 'LINE' || supports.length !== 1 || !supports[0].extreme) return null;
  const support = supports[0], along = directionRole(subtract(end, start));
  if (!along) return null;
  const lateral = directionRole(cross(support.normal, along.vector));
  if (!lateral) return null;
  const span = directionalBounds(along), crossSpan = directionalBounds(lateral);
  const endpoints = [dot(start, along.vector), dot(end, along.vector)].sort((a, b) => a - b);
  if (!close(endpoints[0], span[0], span) || !close(endpoints[1], span[1], span)) return null;
  const coordinate = dot(start, lateral.vector);
  const sides = crossSpan.flatMap((value, index) => close(coordinate, value, crossSpan) ? [index === 0 ? 'min' : 'max'] : []);
  if (sides.length !== 1 || !close(dot(end, lateral.vector), coordinate, crossSpan)) return null;
  return JSON.stringify(['sheet-boundary', support.role, along.key, lateral.key, sides[0]]);
}

function finishingEdgeRole(edgeType, supports, start, end, circle, length, directionalBounds) {
  if (supports.length !== 2) return null;
  if (edgeType === 'LINE' && supports.every(face => face.extreme)) {
    const direction = directionRole(subtract(end, start));
    if (!direction || supports[0].extreme.key === supports[1].extreme.key) return null;
    const range = directionalBounds(direction);
    const [a,b] = [start,end].map(p => dot(p,direction.vector)).sort((x,y)=>x-y);
    const low = close(a,range[0],range), high = close(b,range[1],range);
    // A corner cut shortened just one end of the planes' intersection.
    if (low !== high) return JSON.stringify(['partial-line', direction.key, low ? 'min' : 'max',
      supports.map(face => face.role).sort()]);
  }
  const step = supports.find(face => face.normal && !face.extreme && face.wireCount === 2);
  const wall = supports.find(face => face.type === 'CYLINDRE' && face.wireCount === 1);
  if (!step || !wall || !circle || Math.abs(length - 2*Math.PI*circle.radius) > 1e-5 ||
      Math.abs(dot(step.normal,circle.normal)) < 1-1e-10 ||
      dot(subtract(circle.center,wall.center),step.normal) <= 1e-6) return null;
  // The outward step and the cylindrical wall below it identify the rim.
  return JSON.stringify(['shoulder-rim',step.normal.map(quantize),wall.role]);
}

function edgeEvidence(edge, { edgeId: id, adjacentFaceIds }, faces, directionalBounds, cad, bridgeCurves, extendedSelection, finishing, legacyBox) {
  const edgeType = edge.geomType;
  const supports = adjacentFaceIds.map(index => faces[index]);
  const start = tuple(edge.startPoint), end = tuple(edge.endPoint);
  const length = cad.measureLength(edge);
  if (!Number.isFinite(length) || length <= 1e-8) return { id, type: edgeType, role: null, exact: null, supportKinds: [] };
  const circle = edgeType === 'CIRCLE' ? circleEvidence(edge, cad) : null;
  const supportKinds = supports.map(face => face.normal ? `plane:${face.normal.map(quantize).join(',')}` : face.type).sort();
  const geom = circle ? {
    center: circle.center.map(quantize), radius: quantize(circle.radius),
    normal: (circle.normal.find(n => Math.abs(n) > 1e-9) < 0 ? circle.normal.map(n => -n) : circle.normal).map(quantize),
    ...(Math.abs(length - 2 * Math.PI * circle.radius) <= 1e-5 ? {} :
      {trim: [start, tuple(edge.pointAt(0.5)), end].map(item => JSON.stringify(item.map(quantize))).sort()}),
  } : { samples: [start, tuple(edge.pointAt(0.2)), tuple(edge.pointAt(0.5)), tuple(edge.pointAt(0.8)), end]
    .map(item => JSON.stringify(item.map(quantize))).sort() };
  const role = edgeRole({ edgeType, supports, start, end, circle, length, directionalBounds }) ??
    (finishing ? finishingEdgeRole(edgeType,supports,start,end,circle,length,directionalBounds) : null);
  let extent;
  if (extendedSelection) {
    const closed = Math.hypot(...subtract(end, start)) <= 2e-6;
    extent = {closed, parameterChord:unit(subtract(closed ? tuple(edge.pointAt(0.25)) : end, start))};
  }
  return { id, type: edgeType, role, supportKinds, adjacentFaceIds,
    bridgeRole: faces.length === 1 ? sheetBoundaryRole(edgeType, supports, start, end, directionalBounds) : null,
    parameterDirection: edgeType === 'LINE' ? unit(subtract(end, start)) : null,
    ...extent,
    exact: contractHash({ edgeType, length: quantize(length), geom, supportKinds }),
    ...(legacyBox&&edgeType==='LINE'?{priorSpline:contractHash({edgeType:'BSPLINE_CURVE',
      length:quantize(length),geom,supportKinds:['BSPLINE_SURFACE','BSPLINE_SURFACE']})}:{}),
    ...(bridgeCurves ? { bridgeCurve: readBridgeCurve(edge, cad),
      ...(edgeType === 'LINE' ? {lineEndpoints: [start, end]} : {}) } : {}) };
}

// A drilled plane inside a Boolean result need not be an extreme of the solid.
// Require the same oriented plane and unchanged topology guard. The hole
// operation still checks its world point against the current trimmed face.
export function withDrillPlaneRoles(geometry) {
  return { ...geometry, faces: geometry.faces.map(face => {
    if (face.role || !face.normal) return face;
    const role = JSON.stringify(['drill-plane', face.normal.map(quantize),
      quantize(dot(face.normal, face.center)), face.wireCount]);
    return { ...face, role };
  }) };
}

function rectangularBridgeRoles(edges, face) {
  if (edges.length !== 4 || face.wireCount !== 1 ||
      edges.some(edge => !edge.lineEndpoints || edge.adjacentFaceIds.length !== 1)) return edges;
  const vertices = edges.flatMap(edge => edge.lineEndpoints);
  const same = (a, b) => Math.hypot(...subtract(a, b)) <= 2e-6;
  if (vertices.some(vertex => vertices.filter(other => same(vertex, other)).length !== 2)) return edges;
  const roles = edges.map(edge => {
    const [start, end] = edge.lineEndpoints;
    const other = edges.find(item => item !== edge && item.lineEndpoints.some(point => same(point, start)));
    const lateral = directionRole(other.parameterDirection), along = directionRole(edge.parameterDirection);
    if (Math.abs(dot(lateral.vector, along.vector)) > 1e-9) return null;
    const plane = cross(along.vector, lateral.vector);
    if (vertices.some(vertex => Math.abs(dot(subtract(vertex, start), plane)) > 2e-6)) return null;
    const across = vertices.map(vertex => dot(vertex, lateral.vector));
    const range = [Math.min(...across), Math.max(...across)], level = dot(start, lateral.vector);
    const side = close(level, range[0], range) ? 'min' : 'max';
    if (range[1] - range[0] <= 4e-6 || !close(dot(end, lateral.vector), level, range)) return null;
    return JSON.stringify(['rectangular-bridge', face.orientation, along.key, lateral.key, side]);
  });
  if (roles.some(role => !role) || new Set(roles).size !== 4) return edges;
  return edges.map((edge, i) => ({ ...edge, bridgeRole: roles[i], rectangularBoundary: true }));
}

/** Read current OpenCascade topology in the same face/edge index convention as kernel operations. */
export function inspectReferenceGeometry(shape, cad, { bridgeCurves = false, extendedSelection = false, stableSheetRoles = false, stableRodRoles = false, finishing = false, resizedStock = false } = {}) {
  const nativeFaces = shape.faces, nativeEdges = shape.edges;
  try {
    // Viewport recovery and persistent history share the same inspection cap.
    if (nativeFaces.length > 512 || nativeEdges.length > 2048) throw staleTopology('unsupported', {
      faceCount: nativeFaces.length, edgeCount: nativeEdges.length,
    });
    const bounds = optimalBounds(shape.wrapped, cad.getOC());
    const directionalBounds = directionalBoundsReader(shape, cad, bounds);
    const faces = nativeFaces.map((face, id) => faceEvidence(face, id, directionalBounds, cad, stableRodRoles));
    const legacyBox=resizedStock&&faces.length===6&&nativeEdges.length===12&&
      faces.every(f=>f.type==='PLANE'&&f.extreme&&f.wireCount===1)&&new Set(faces.map(f=>f.role)).size===6;
    let edges = topologyDetails(shape, { connectivityOnly: true })
      .map(entry => edgeEvidence(nativeEdges[entry.edgeId], entry, faces, directionalBounds, cad, bridgeCurves, extendedSelection, finishing,legacyBox));
    if (bridgeCurves && faces.length === 1 && faces[0].type !== 'PLANE') {
      edges = rectangularBridgeRoles(edges, faces[0]);
    }
    if (stableSheetRoles && faces.length===1) edges=projectedSheetRoles(edges,nativeEdges,faces[0],bounds,cad.getOC());
    const topologyGuard = contractHash({
      faces: faces.map(face => JSON.stringify([face.type, face.extreme ? face.role : null, face.wireCount])).sort(),
      edges: edges.map(edge => JSON.stringify([edge.type, edge.role, edge.supportKinds])).sort(),
    });
    // Older GTransform boxes stored identical line samples as spline edges.
    // Require the old six-face guard and all five world-space samples. Never
    // fall back to an edge number when migrating a saved treatment.
    const priorGuard=legacyBox&&edges.every(e=>e.priorSpline&&e.role)?contractHash({
      faces:faces.map(()=>JSON.stringify(['BSPLINE_SURFACE',null,1])),
      edges:edges.map(()=>JSON.stringify(['BSPLINE_CURVE',null,['BSPLINE_SURFACE','BSPLINE_SURFACE']])),
    }):null;
    return { faces, edges, topologyGuard, ...(priorGuard?{priorGuard}:{}), ...(bridgeCurves ? { bounds } : {}) };
  } finally { [...nativeFaces, ...nativeEdges].forEach(dispose); }
}

// Rectangular revolutions have two coaxial cylinders and two annular
// ends. Classify each rim by *both* supports. When a half turn grows,
// the radial planes stop being extrema and must not invalidate the ends.
export function revolutionRoles(geometry,shape,cad){
  const {faces,edges}=geometry;
  const walls=faces.filter(f=>f.type==='CYLINDRE');
  if(walls.length!==2||![4,6].includes(faces.length)||edges.filter(e=>e.type==='CIRCLE').length!==4||
     faces.some(f=>f.type!=='CYLINDRE'&&!f.normal))return geometry;
  const native=shape.faces;
  try{
    const sides=walls.map(f=>({...cylinderAxisEvidence(native[f.id],cad),id:f.id})).sort((a,b)=>a.radius-b.radius);
    const [inner,outer]=sides;
    if(outer.radius-inner.radius<1e-6||inner.vector.some((x,i)=>x!==outer.vector[i]||inner.offset[i]!==outer.offset[i]))return geometry;
    const caps=faces.filter(f=>f.extreme&&Math.abs(dot(f.normal,inner.vector))>1-1e-9);
    if(caps.length!==2||caps[0].role===caps[1].role||caps.some(f=>f.wireCount!==(faces.length===4?2:1)))return geometry;
    const mapped=edges.map(e=>{
      if(e.type!=='CIRCLE')return e;
      const cap=caps.find(f=>e.adjacentFaceIds.includes(f.id)),wall=sides.findIndex(f=>e.adjacentFaceIds.includes(f.id));
      if(!cap||wall<0)return e;
      const role=JSON.stringify(['turned-rim',cap.role,wall]);
      return {...e,role,selectionGuard:contractHash([role,inner.vector,inner.offset])};
    });
    const roles=mapped.filter(e=>e.type==='CIRCLE').map(e=>e.role);
    if(roles.some(r=>!r?.startsWith('["turned-rim",'))||new Set(roles).size!==4)return geometry;
    const topologyGuard=contractHash(['annular-section',inner.vector,inner.offset,faces.length,edges.length,roles.sort()]);
    return {...geometry,edges:mapped,topologyGuard,faces:faces.map(f=>caps.includes(f)?
      {...f,selectionGuard:contractHash(['annular-end',inner.vector,inner.offset,f.role])}:f)};
  }finally{native.forEach(dispose);}
}

// Swapping two cutters can put an identical edge on the wrong bore. Require
// the current Boolean wall's producer and the actual cutter surface to agree.
// The directed opening distinguishes the two ends of a through cut.
export function cutRimRoles(geometry,shape,cad,source,inputs,history){
  // A placement creates a separate tool instance but keeps its cylinder
  // ancestry. Include both, so replacing the seed at unchanged coordinates
  // cannot transfer a previously selected rim.
  const paths=new Map();
  for(const id of source.refs.slice(1)){
    let f=history?.get(id);
    const chain=[],seen=new Set();
    while(f&&['transform','copy','mirror'].includes(f.op)&&f.refs?.length===1&&!seen.has(f)){
      seen.add(f);
      chain.push([f.op,f.refs[0]]);
      f=history.get(f.refs[0]);
    }
    if(f?.op==='cylinder')paths.set(id,chain);
  }
  const tools=[...paths.keys()];
  if(!tools.length)return geometry;
  const origins=blendContext(shape).provenance.faceOrigins;
  const owned=[],hold=item=>{owned.push(item);return item;};
  try{
    const native=shape.edges.map(hold);
    const walls=tools.flatMap(id=>{
      const solid=inputs.get(id);
      if(!solid?.wrapped)return [];
      const sides=solid.faces.map(hold).filter(f=>f.geomType==='CYLINDRE');
      return sides.length===1?[{id,side:sides[0],axis:cylinderAxisEvidence(sides[0],cad)}]:[];
    });
    const edges=geometry.edges.map(e=>{
      if(e.type!=='CIRCLE'||e.adjacentFaceIds?.length!==2)return e;
      const supports=e.adjacentFaceIds.map(i=>geometry.faces[i]);
      const plane=supports.find(f=>f.normal),wall=supports.find(f=>f.type==='CYLINDRE');
      if(!plane||!wall)return e;
      const edge=native[e.id],circle=circleEvidence(edge,cad);
      if(Math.abs(cad.measureLength(edge)-2*Math.PI*circle.radius)>1e-5||
        Math.abs(dot(plane.normal,circle.normal))<1-1e-10)return e;
      const origin=origins?.[wall.id];
      const owners=(origin?.featureIds??[origin?.featureId]).filter(id=>tools.includes(id));
      const candidates=walls.filter(({axis})=>Math.abs(axis.radius-circle.radius)<1e-7&&
        Math.abs(dot(circle.normal,unit(axis.vector)))>1-1e-9);
      const points=candidates.length?[0,.25,.5].map(t=>hold(cad.makeVertex(tuple(edge.pointAt(t))))):[];
      const matches=candidates.filter(({side})=>points.every(v=>cad.measureDistanceBetween(side,v)<1e-7));
      if(!owners.length&&!matches.length)return e;
      if(owners.length!==1||matches.length!==1||owners[0]!==matches[0].id||
        origin.role!=='side'||wall.wireCount!==1)return {...e,role:null,exact:null};
      // Include the producer even in the exact signature. A legacy position
      // alone cannot establish which cutter occupied a coincident opening.
      const chain=paths.get(owners[0]);
      const role=JSON.stringify(['cut-rim',source.refs[0],owners[0],plane.normal.map(quantize),wall.orientation,
        ...(chain.length?[contractHash(chain)]:[])]);
      return {...e,role,exact:contractHash([e.exact,role]),selectionGuard:contractHash([role,e.supportKinds])};
    });
    return {...geometry,edges};
  }finally{owned.forEach(dispose);}
}

// Profile circles are split into arcs. Preserve the selected half using
// its radial midpoint and bore axis, independent of the hole diameter.
export function extrudedRimRoles(geometry,shape,cad,sketch){
  const native=shape.edges;
  try{
    // Only associate a named circle when a single, direct XY sketch owns
    // the hole loop and agrees with the actual rim. A second hole may
    // move into the former centre without inheriting the machining.
    const placement=sketch?.placement,frame=placement?.frameSnapshot;
    const p=sketch?.op==='sketchProfile'&&(!placement||(frame&&point(placement.sourcePoint)))?sketch.params:null;
    const ids=new Set();
    if(p?.regions?.length===1)for(const loop of p.loops??[]){
      if(p.regions[0].holeLoopIds?.includes(loop.id)&&loop.edges?.length===1)
        ids.add(loop.edges[0].entityId);
    }
    const holes=(p?.entities??[]).filter(e=>e.type==='circle'&&ids.has(e.id)&&e.id).map(e=>{
      const local=[...e.centerMm,0];
      const center=frame?worldPoint(frame,subtract(local,placement.sourcePoint)):local;
      return {id:e.id,diameterMm:e.diameterMm,center};
    });
    return {...geometry,edges:geometry.edges.map(e=>{
      if(e.type!=='CIRCLE'||e.role||e.adjacentFaceIds?.length!==2)return e;
      const adjacent=e.adjacentFaceIds.map(id=>geometry.faces[id]);
      const end=adjacent.find(f=>f.extreme&&f.wireCount>1),wall=adjacent.find(f=>f.type==='CYLINDRE');
      if(!end||!wall?.role)return e;
      const edge=native[e.id],circle=circleEvidence(edge,cad);
      if(Math.abs(dot(circle.normal,end.normal))<1-1e-9||
         Math.abs(cad.measureLength(edge)/circle.radius-Math.PI)>1e-6)return e;
      const radial=unit(subtract(tuple(edge.pointAt(.5)),circle.center));
      if(!radial)return e;
      const matches=end.extreme.axis===2?holes.filter(h=>
        Math.abs(h.diameterMm-2*circle.radius)<1e-6&&
        Math.hypot(h.center[0]-circle.center[0],h.center[1]-circle.center[1])<1e-6):[];
      const role=matches.length===1?
        JSON.stringify(['sketch-bore',sketch.id,matches[0].id,end.role,radial.map(quantize)]):
        JSON.stringify(['profile-half-rim',end.role,wall.role,radial.map(quantize)]);
      return {...e,role,selectionGuard:contractHash(['profile-bore',role])};
    })};
  }finally{native.forEach(dispose);}
}

// All four drafted walls change their normals together. Require exactly
// the six signed sides and twelve distinct adjacencies of a tapered box.
export function draftedStockRoles(geometry,source){
  const {faces,edges}=geometry;
  if(source.params.faceIds?.length!==4||faces.length!==6||edges.length!==12||
    faces.some(f=>!f.normal||f.wireCount!==1||!f.extreme))return geometry;
  const sides=faces.map(f=>{
    const i=f.normal.findIndex(x=>Math.abs(x)>Math.SQRT1_2);
    return i<0?null:Math.sign(f.normal[i])*(i+1);
  });
  if(sides.includes(null)||new Set(sides).size!==6)return geometry;
  const roles=edges.map(e=>{
    if(e.type!=='LINE'||e.adjacentFaceIds?.length!==2)return null;
    const pair=e.adjacentFaceIds.map(i=>sides[i]).sort((a,b)=>a-b);
    if(Math.abs(pair[0])===Math.abs(pair[1]))return null;
    return JSON.stringify(['draft-edge',pair]);
  });
  if(roles.includes(null)||new Set(roles).size!==12)return geometry;
  const topologyGuard=contractHash(['draft-stock',source.op,source.refs[0],source.params.pullDirection,[...roles].sort()]);
  return {...geometry,topologyGuard,edges:edges.map((e,i)=>({...e,role:roles[i]}))};
}

// A constraint can tilt a side wall, or a union can change the opposite
// surface, without changing the selected end of a four-sided extrusion.
// Require a unique outer plane with a single four-line loop and four distinct
// perpendicular planar neighbours. Splits, inner loops and steps disqualify it.
export function withEndPlaneGuards(geometry) {
  const {faces, edges} = geometry;
  const borders = faces.map(()=>[]);
  for (const edge of edges) for (const id of edge.adjacentFaceIds ?? []) borders[id].push(edge);
  return {...geometry, faces:faces.map(face => {
    const boundary = borders[face.id];
    if (!face.extreme || face.wireCount !== 1 || boundary.length !== 4 ||
        boundary.some(edge => edge.type !== 'LINE' || edge.adjacentFaceIds.length !== 2)) return face;
    const sides = boundary.map(edge => faces[edge.adjacentFaceIds.find(id => id !== face.id)]);
    if (new Set(sides).size !== 4 || sides.some(side => !side?.normal || Math.abs(dot(side.normal,face.normal)) > 1e-8)) return face;
    return {...face, selectionGuard:contractHash(['quadrilateral-end',face.role,face.orientation])};
  })};
}

export function staleTopology(reason, details = {}) {
  const descriptions = {
    ambiguous: '选中的几何对应多个当前面或边，请重新选择。',
    missing: '选中的面或边已失效，请重新选择。',
    unsupported: '缺少可靠的几何对应关系，请重新选择。',
    source: '引用的源特征已经改变，请重新选择。',
  };
  return Object.assign(new Error(descriptions[reason]), {
    code: 'STALE_REFERENCE', recoveryAction: 'RESELECT_TOPOLOGY', details: { reason, ...details },
  });
}

function parts(geometry, kind) {
  if (kind === 'face') return geometry.faces;
  if (kind === 'edge') return geometry.edges;
  throw staleTopology('unsupported', { kind });
}

export function captureTopologySelection(geometry, { sourceFeatureId, kind, ids, point: hitPoint }) {
  if (typeof sourceFeatureId !== 'string' || !sourceFeatureId || !Array.isArray(ids) || !ids.length ||
      ids.some(id => !Number.isInteger(id) || id < 0) || new Set(ids).size !== ids.length ||
      (hitPoint !== undefined && !point(hitPoint))) throw staleTopology('unsupported', { kind });
  const rows = parts(geometry, kind);
  const anchors = ids.map(id => {
    const item = rows.find(row => row.id === id);
    if (!item) throw staleTopology('missing', { kind, id });
    if (!item.exact) throw staleTopology('unsupported', { kind, id });
    const exactMatches = rows.filter(row => row.exact === item.exact).length;
    if (exactMatches !== 1) throw staleTopology('ambiguous', { kind, id });
    const role = item.role && rows.filter(row => row.role === item.role).length === 1 ? item.role : null;
    return { id, exact: item.exact, role };
  });
  const localGuard = anchors.length === 1 && anchors[0].role ? rows.find(row => row.id === ids[0]).selectionGuard : null;
  return { version: 1, sourceFeatureId, kind, anchors, topologyGuard: localGuard ?? geometry.topologyGuard,
    ...(hitPoint !== undefined ? { point: [...hitPoint] } : {}) };
}

export function resolveTopologySelection(geometry, snapshot, { sourceFeatureId }) {
  if (snapshot?.version !== 1 || !Array.isArray(snapshot.anchors) || !snapshot.anchors.length ||
      (snapshot.point !== undefined && !point(snapshot.point))) throw staleTopology('unsupported');
  if (snapshot.sourceFeatureId !== sourceFeatureId) throw staleTopology('source', { sourceFeatureId });
  const rows = parts(geometry, snapshot.kind), used = new Set();
  const bindings = snapshot.anchors.map(anchor => {
    if (!Number.isInteger(anchor?.id) || typeof anchor.exact !== 'string' || !anchor.exact) throw staleTopology('unsupported');
    const details = { kind: snapshot.kind, id: anchor.id, sourceFeatureId };
    let method = 'exact';
    // A quarter turn can put a different material edge on exactly the old
    // line. Enforce corner identity when both versions proved a rigid box.
    const member=typeof anchor.role==='string'&&
      (anchor.role.startsWith('pattern:')||anchor.role.startsWith('["turned-rim",')||
       anchor.role.startsWith('["sketch-bore",'));
    let matches = rows.filter(row => row.exact === anchor.exact && (!member||row.role===anchor.role) &&
      (!row.materialEdge || typeof anchor.role!=='string'||!anchor.role.startsWith('["rigid-box",') || row.role===anchor.role));
    if(!matches.length&&snapshot.kind==='edge'&&geometry.priorGuard&&snapshot.topologyGuard===geometry.priorGuard)
      matches=rows.filter(row=>row.priorSpline===anchor.exact);
    if (!matches.length && anchor.role) {
      const roleMatches = rows.filter(row => row.role === anchor.role);
      if (roleMatches.length > 1) throw staleTopology('ambiguous', { ...details, candidateIds: roleMatches.map(row => row.id) });
      if (snapshot.topologyGuard === geometry.topologyGuard ||
          (snapshot.anchors.length === 1 && roleMatches[0]?.selectionGuard && snapshot.topologyGuard === roleMatches[0].selectionGuard)) {
        method = 'unique-role';
        matches = roleMatches;
      }
    }
    if (!matches.length) throw staleTopology('missing', details);
    if (matches.length > 1 || used.has(matches[0].id)) throw staleTopology('ambiguous', { ...details, candidateIds: matches.map(row => row.id) });
    const [candidate] = matches;
    used.add(candidate.id);
    return { oldId: anchor.id, id: candidate.id, method };
  });
  return { kind: snapshot.kind, sourceFeatureId, ids: bindings.map(row => row.id), bindings,
    ...(snapshot.point ? { originalPoint: [...snapshot.point] } : {}) };
}
