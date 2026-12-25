import { cross, dot, scope, sub, tuple, unit } from '../../modeling/freeform/exact-input.js';
import { ownNativeBoolean } from '../../modeling/io/native-boolean-lifetime.js';
import { isWasmMemoryError } from '../../modeling/io/display-budget.js';

// The screen has its own small work budget. It never increases the cage
// subdivision level, and only the active recursion path holds OCCT copies.
const maxDepth = 6, maxRegions = 256, maxSections = 32;
const tolerance = 1e-7;

export function chartPoles(surface) {
  const u = surface.NbUPoles(), v = surface.NbVPoles();
  if (u > 17 || v > 17) throw new Error('SubD chart exceeds the inspection pole budget');
  return Array.from({ length:u }, (_,i) => Array.from({ length:v }, (_,j) => {
    const point = surface.Pole(i+1,j+1);
    try { return tuple(point); } finally { point.delete(); }
  }));
}

function direction(vectors) {
  const sum = [0,0,0];
  for (const v of vectors) for (let k = 0; k < 3; k++) sum[k] += v[k];
  const axis = unit(sum);
  return { axis, alignment:axis ? Math.min(...vectors.map(v => dot(v,axis))) : -1 };
}

// For a nonrational spline each partial derivative is a convex combination
// of positively scaled control differences. If every U,V pair has strictly
// positive oriented area in one projection, the two mean partials along any
// UV segment are independent. Its endpoints cannot coincide in space.
function projectedDirections(net) {
  const du = [], dv = [];
  for (let i = 0; i < net.length; i++) for (let j = 0; j < net[i].length; j++) {
    if (i) du.push(unit(sub(net[i][j],net[i-1][j])));
    if (j) dv.push(unit(sub(net[i][j],net[i][j-1])));
  }
  if (du.includes(null) || dv.includes(null)) return { split:du.includes(null) ? 0 : 1 };
  const u = direction(du), v = direction(dv);
  const split = u.alignment <= v.alignment ? 0 : 1;
  const normal = u.axis && v.axis && unit(cross(u.axis,v.axis));
  if (!normal) return { split };
  for (const a of du) {
    const tangent = cross(normal,a);
    if (dv.some(b => !(dot(tangent,b) > 1e-8))) return { split };
  }
  return { separated:true };
}

function range(surface) {
  const { U1,U2,V1,V2 } = surface.Bounds(0,0,0,0);
  return [U1,U2,V1,V2];
}

function clip(surface, axis, first, last, oc, hold) {
  const box = range(surface), k = 2*axis, span = box[k+1] - box[k];
  box[k+1] = box[k] + last*span;
  box[k] += first*span;
  const piece = hold(new oc.Geom_BSplineSurface(surface));
  piece.Segment(...box, 1e-10, 1e-10);
  return piece;
}

function separatedBoxes(a,b) {
  const aa = chartPoles(a).flat(), bb = chartPoles(b).flat();
  return [0,1,2].some(k => {
    const x = aa.map(p => p[k]), y = bb.map(p => p[k]);
    return Math.max(...x) + tolerance < Math.min(...y) || Math.max(...y) + tolerance < Math.min(...x);
  });
}

function checkSeparatedBands(a,b,cad,stats) {
  if (separatedBoxes(a,b)) { stats.disjointBounds++; return; }
  if (stats.sectionChecks >= maxSections) throw new Error('SubD single-chart section budget exhausted');
  stats.sectionChecks++;
  const oc = cad.getOC(), {hold,close} = scope();
  try {
    const face = surface => {
      const maker = hold(new oc.BRepBuilderAPI_MakeFace(surface, tolerance));
      if (!maker.IsDone()) throw new Error('Cannot bound a SubD inspection region');
      return hold(maker.Face());
    };
    const op = ownNativeBoolean(new oc.BRepAlgoAPI_Section(face(a),face(b),false), hold);
    op.SetNonDestructive(true);
    op.Build();
    if (!op.IsDone() || op.HasErrors()) throw new Error('SubD single-chart section inconclusive');
    const shape = hold(op.Shape());
    for (const kind of ['edge','vertex']) for (const raw of cad.iterTopo(shape,kind)) {
      hold(raw);
      let point;
      if (kind === 'edge') {
        const curve = hold(new oc.BRepAdaptor_Curve(raw));
        point = hold(curve.Value((curve.FirstParameter()+curve.LastParameter())/2));
      } else point = hold(oc.BRep_Tool.Pnt(raw));
      stats.contact = { kind, pointMm:tuple(point), parameterBoxes:[range(a),range(b)] };
      throw new Error('SubD self-intersection between disjoint regions of one patch');
    }
  } finally { close(); }
}

function inspectRegion(surface,cad,depth,stats) {
  if (stats.regions >= maxRegions) throw new Error('SubD single-chart inspection region budget exhausted');
  stats.regions++;
  const { separated,split } = projectedDirections(chartPoles(surface));
  if (separated) { stats.separatedRegions++; return; }
  if (depth === maxDepth) throw new Error('SubD single-chart inspection unresolved at depth limit');
  const oc = cad.getOC(), {hold,close} = scope();
  try {
    // The two children overlap. A pair not contained in either child must
    // lie in the two disjoint outer bands, which are checked separately.
    const part = (first,last) => clip(surface,split,first,last,oc,hold);
    checkSeparatedBands(part(0,.375),part(.625,1),cad,stats);
    inspectRegion(part(0,.625),cad,depth+1,stats);
    inspectRegion(part(.375,1),cad,depth+1,stats);
  } finally { close(); }
}

export function screenSingleCharts(faces,cad) {
  const start = performance.now(), oc = cad.getOC();
  const stats = { status:'screened', checkedCharts:0, regions:0, separatedRegions:0, disjointBounds:0, sectionChecks:0 };
  for (const face of faces) {
    const {hold,close} = scope();
    try {
      const adaptor = hold(new oc.BRepAdaptor_Surface(face.wrapped, false));
      if (adaptor.GetType() !== oc.GeomAbs_SurfaceType.GeomAbs_BSplineSurface) throw new Error('Expected a SubD B-spline chart');
      const surface = hold(adaptor.BSpline());
      if (surface.IsURational() || surface.IsVRational() || surface.IsUPeriodic() || surface.IsVPeriodic()) {
        throw new Error('Unsupported rational or periodic SubD inspection chart');
      }
      inspectRegion(surface,cad,0,stats);
      stats.checkedCharts++;
    } catch (error) {
      if (isWasmMemoryError(error) || error instanceof RangeError || error?.code) throw error;
      const singleCharts = { ...stats, status:stats.contact ? 'intersection' : 'inconclusive',
        patchIndex:stats.checkedCharts, elapsedMs:performance.now()-start };
      throw Object.assign(new Error(`SubD patch ${singleCharts.patchIndex}: ${error?.message ?? error}`), {singleCharts});
    } finally { close(); }
  }
  return { ...stats, elapsedMs:performance.now()-start };
}
