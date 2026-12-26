import {sewFaces} from '../surface-repair.js';
import {flatBackSolid} from './flat-back.js';
const dispose = v => { try { v?.delete?.(); } catch {} };

export function uniqueKnots(flat) {
  const knots = [], multiplicities = [];
  for (const k of flat) {
    if (knots.length && Math.abs(knots.at(-1) - k) < 1e-15) multiplicities[multiplicities.length - 1] += 1;
    else { knots.push(Number(k)); multiplicities.push(1); }
  }
  return {knots, multiplicities};
}

export function makeSurface(cad, net) {
  const oc = cad.getOC();
  const poles = net.poles, nu = poles.length, nv = poles[0].length;
  const u = net.uKnotUnique ? {knots: net.uKnotUnique, multiplicities: net.uMult} : uniqueKnots(net.uKnots);
  const v = net.vKnotUnique ? {knots: net.vKnotUnique, multiplicities: net.vMult} : uniqueKnots(net.vKnots);
  const arr = new oc.NCollection_Array2_gp_Pnt(1, nu, 1, nv);
  const handles = [arr];
  try {
    for (let i = 0; i < nu; i++) for (let j = 0; j < nv; j++) {
      const [x, y, z] = poles[i][j];
      const point = new oc.gp_Pnt(x, y, z);
      handles.push(point);
      arr.SetValue(i + 1, j + 1, point);
    }
    const mk = (Type, values) => {
      const vector = new Type(1, values.length);
      handles.push(vector);
      values.forEach((value, i) => vector.SetValue(i + 1, value));
      return vector;
    };
    return new oc.Geom_BSplineSurface(
      arr,
      mk(oc.NCollection_Array1_double, u.knots),
      mk(oc.NCollection_Array1_double, v.knots),
      mk(oc.NCollection_Array1_int, u.multiplicities),
      mk(oc.NCollection_Array1_int, v.multiplicities),
      net.uDegree, net.vDegree, false, false
    );
  } finally {
    handles.reverse().forEach(dispose);
  }
}

function faceFromSurface(cad, surf, tol = 1e-7) {
  const oc = cad.getOC();
  const maker = new oc.BRepBuilderAPI_MakeFace(surf, tol);
  if (!maker.IsDone()) throw new Error('BSpline face construction failed');
  const face = cad.cast(maker.Face());
  dispose(maker);
  return face;
}

function bottomFromIsos(cad, wallSurf, topSurf) {
  const oc = cad.getOC();
  const baseline = wallSurf.UIso(0), toe = topSurf.UIso(1);
  const e1m = new oc.BRepBuilderAPI_MakeEdge(baseline);
  const e2m = new oc.BRepBuilderAPI_MakeEdge(toe);
  if (!e1m.IsDone() || !e2m.IsDone()) throw new Error('Bottom boundary edges failed');
  const edge1 = cad.cast(e1m.Edge()), edge2 = cad.cast(e2m.Edge());
  let wire, face;
  try {
    try { wire = cad.assembleWire([edge1, edge2]); }
    catch {
      const rev = cad.cast(edge2.wrapped.Reversed());
      wire = cad.assembleWire([edge1, rev]);
      dispose(rev);
    }
    try { face = cad.makeFace(wire); }
    catch (err) {
      const fixMaker = new oc.BRepBuilderAPI_MakeFace(wire.wrapped, true);
      if (!fixMaker.IsDone()) throw new Error('Bottom face failed: ' + err.message);
      let raw = fixMaker.Face();
      const fix = new oc.ShapeFix_Face(raw);
      fix.Perform();
      face = cad.cast(fix.Face());
      dispose(fix); dispose(fixMaker);
    }
  } finally {
    dispose(e1m); dispose(e2m); dispose(baseline); dispose(toe); dispose(edge1); dispose(edge2); dispose(wire);
  }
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

function mirrorYZTranslate(shape) {
  const box = shape.boundingBox;
  let min, max;
  try { [min, max] = box.bounds; } finally { dispose(box); }
  return shape.mirror('YZ').translate([min[0] + max[0], 0, 0]);
}

export function buildBSplineSolid(cad, {top, wall, mirror = false}) {
  if (['flat-back-v1','radial-v1','bridge-v1','rim-v1'].includes(wall?.kind)) {
    const input=wall.kind==='rim-v1'?{center:top.center,rings:top.rings,attachments:top.attachments,part:top.part}:
      wall.kind==='radial-v1'?{center:top.center,rings:top.rings}:
      wall.kind==='bridge-v1'?{grids:top.grids,joins:top.joins,capCenter:top.capCenter,capReliefs:top.capReliefs}:{points:top.points};
    const solid=flatBackSolid(cad,{...input,baseZ:wall.baseZ},makeSurface,faceFromSurface);
    if(!mirror)return solid;
    const report=solid.workbenchReport;
    const mirrored=mirrorYZTranslate(solid);
    if(report)mirrored.workbenchReport=report;
    return mirrored;
  }
  const topSurf = makeSurface(cad, top);
  const wallSurf = makeSurface(cad, wall);
  try {
    const topFace = faceFromSurface(cad, topSurf);
    const wallFace = faceFromSurface(cad, wallSurf);
    const bottom = bottomFromIsos(cad, wallSurf, topSurf);
    let solid = sewFaces({faces: [topFace, wallFace, bottom], tolerance: 1e-6, makeSolid: true}, cad);
    if (mirror) solid = mirrorYZTranslate(solid);
    return solid;
  } finally {
    dispose(topSurf); dispose(wallSurf);
  }
}

export function placeSolid(shape, {rotationDeg = 0, xMm = 0, yMm = 0, zMm = 0} = {}) {
  let current = shape;
  if (rotationDeg) current = current.rotate(rotationDeg, [0, 0, 0], [0, 0, 1]);
  if (xMm || yMm || zMm) current = current.translate([xMm, yMm, zMm]);
  return current;
}
