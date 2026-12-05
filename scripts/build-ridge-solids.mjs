import fs from 'node:fs';
import init from 'replicad-opencascadejs';
import * as cad from 'replicad';
import {sewFaces} from '../src/surface-repair.js';

const dispose = v => { try { v?.delete?.(); } catch {} };

function makeSurface(oc, {poles, uKnotUnique, uMult, vKnotUnique, vMult, uDegree, vDegree}) {
  const nu = poles.length, nv = poles[0].length;
  const arr = new oc.NCollection_Array2_gp_Pnt(1, nu, 1, nv);
  const handles = [];
  for (let i = 0; i < nu; i++) for (let j = 0; j < nv; j++) {
    const [x,y,z] = poles[i][j];
    const p = new oc.gp_Pnt(x,y,z); handles.push(p);
    arr.SetValue(i+1, j+1, p);
  }
  const mk = (Type, values) => { const a = new Type(1, values.length); handles.push(a); values.forEach((v,i)=>a.SetValue(i+1,v)); return a; };
  const surf = new oc.Geom_BSplineSurface(arr, mk(oc.NCollection_Array1_double,uKnotUnique), mk(oc.NCollection_Array1_double,vKnotUnique), mk(oc.NCollection_Array1_int,uMult), mk(oc.NCollection_Array1_int,vMult), uDegree, vDegree, false, false);
  handles.forEach(dispose);
  return surf;
}

function faceFrom(oc, surf, tol=1e-7) {
  const maker = new oc.BRepBuilderAPI_MakeFace(surf, tol);
  if (!maker.IsDone()) throw new Error('MakeFace failed');
  const face = maker.Face();
  const wrapped = cad.cast(face);
  dispose(maker);
  return wrapped;
}

function bottomFromBoundary(oc, wallSurf, topSurf) {
  const baseline = wallSurf.UIso(0);
  const toe = topSurf.UIso(1);
  const e1m = new oc.BRepBuilderAPI_MakeEdge(baseline);
  const e2m = new oc.BRepBuilderAPI_MakeEdge(toe);
  if (!e1m.IsDone() || !e2m.IsDone()) throw new Error('bottom edges failed');
  const e1 = e1m.Edge(), e2 = e2m.Edge();
  // Try assembleWire via replicad edges
  const edge1 = cad.cast(e1), edge2 = cad.cast(e2);
  let wire;
  try {
    wire = cad.assembleWire([edge1, edge2]);
  } catch (err) {
    // reverse second edge
    const rev = edge2.wrapped.Reversed();
    const edge2r = cad.cast(rev);
    wire = cad.assembleWire([edge1, edge2r]);
    dispose(edge2r);
  }
  let face;
  try {
    face = cad.makeFace(wire);
  } catch (err) {
    const fixMaker = new oc.BRepBuilderAPI_MakeFace(wire.wrapped, true);
    if (!fixMaker.IsDone()) throw new Error('bottom face failed: '+err.message);
    let raw = fixMaker.Face();
    const fix = new oc.ShapeFix_Face(raw);
    fix.Perform();
    raw = fix.Face();
    face = cad.cast(raw);
    dispose(fix); dispose(fixMaker);
  }
  dispose(e1m); dispose(e2m); dispose(baseline); dispose(toe); dispose(edge1); dispose(edge2); dispose(wire);
  const checker = new oc.BRepCheck_Analyzer(face.wrapped, true);
  const ok = checker.IsValid(); dispose(checker);
  if (!ok) {
    const fix = new oc.ShapeFix_Face(face.wrapped);
    fix.Perform();
    const fixed = cad.cast(fix.Face());
    dispose(fix); dispose(face); face = fixed;
  }
  return face;
}

function mirrorAndShift(shape) {
  const box = shape.boundingBox;
  let min,max;
  try { [min,max] = box.bounds; } finally { dispose(box); }
  const midX = min[0]+max[0];
  let mirrored = shape.mirror('YZ');
  mirrored = mirrored.translate([midX,0,0]);
  return mirrored;
}

const oc = await init({wasmBinary: fs.readFileSync(new URL('../node_modules/replicad-opencascadejs/dist/replicad_single.wasm', import.meta.url))});
cad.setOC(oc);
const nets = JSON.parse(fs.readFileSync('/workspace/webcad-js-workbench/ref/ridge-4-nets.json','utf8'));
const expected = {1:2332.750526,2:2141.192467,3:2088.631966,4:2084.033502};
const report = {};

for (const [id, petal] of Object.entries(nets)) {
  const owned = [];
  try {
    const topSurf = makeSurface(oc, petal.top); owned.push(topSurf);
    const wallSurf = makeSurface(oc, petal.wall); owned.push(wallSurf);
    const top = faceFrom(oc, topSurf); owned.push(top);
    const wall = faceFrom(oc, wallSurf); owned.push(wall);
    const bottom = bottomFromBoundary(oc, wallSurf, topSurf); owned.push(bottom);
    let solid = sewFaces({faces:[top, wall, bottom], tolerance:1e-6, makeSolid:true}, cad); owned.push(solid);
    if (petal.meta.mirror) { solid = mirrorAndShift(solid); owned.push(solid); }
    const {rotationDeg=0,xMm=0,yMm=0,zMm=0} = petal.placement;
    if (rotationDeg) { solid = solid.rotate(rotationDeg,[0,0,0],[0,0,1]); owned.push(solid); }
    if (xMm||yMm||zMm) { solid = solid.translate([xMm,yMm,zMm]); owned.push(solid); }
    const vol = Math.abs(cad.measureVolume(solid));
    const box = solid.boundingBox; let bounds;
    try { const [mn,mx]=box.bounds; bounds={min:mn,max:mx}; } finally { dispose(box); }
    const height = bounds.max[2]-bounds.min[2];
    const rel = Math.abs(vol-expected[id])/expected[id]*100;
    report[id]={volume:vol,expected:expected[id],relErrorPct:rel,height,bounds};
    console.log(`P${id.padStart(2,'0')} vol=${vol.toFixed(6)} expected=${expected[id]} err=${rel.toFixed(4)}% h=${height.toFixed(4)}`);
  } catch (e) {
    console.error(`P${id} FAILED`, e.message, e.stack?.split('\n').slice(0,3).join(' | '));
    report[id]={error:e.message};
  } finally {
    for (const s of owned) dispose(s);
  }
}
fs.writeFileSync('/workspace/webcad-js-workbench/ref/ridge-4-solid-report.json', JSON.stringify(report,null,2));
console.log('done');
