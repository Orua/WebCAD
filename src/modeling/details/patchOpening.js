import {polygonPatch} from './multi-patch.js';
import {fairBridge} from './fair-bridge.js';
import {spatialBridge} from './spatial-bridge.js';
import {panelBridge} from './panel-bridge.js';
import {smoothBridge,verifyBridge} from './smooth-bridge.js';
import {signedVolume} from '../precise-volume.js';
const number = (minimum, maximum) => ({ type: 'number', minimum, maximum });
const integer = (minimum, maximum) => ({ type: 'integer', minimum, maximum });
const vector = (length) => ({
  type: 'array', minItems: length, maxItems: length, items: number(-10000, 10000),
});
const object = (properties) => ({
  type: 'object', additionalProperties: false, properties, required: Object.keys(properties),
});
const common = {
  baseZ: number(-10000, 10000),
  preserveMm: { type: 'array', minItems: 0, maxItems: 24, items: vector(3) },
};
const rimSchema = object({
  mode: { const: 'rim' }, ...common, topFace: integer(0, 2), wallFace: integer(0, 2),
  centerXY: vector(2), startU: number(0.1, 0.85),
  patches: {
    type: 'array', minItems: 1, maxItems: 3, items: object({
      fromV: number(0.001, 0.999), toV: number(0.001, 0.999),
      outwardMm: number(0.001, 8), liftMm: number(0.001, 5),
    }),
  },
});
const bridgeSchema = object({
  mode: { const: 'bridge' }, ...common,
  edges: { type: 'array', minItems: 2, maxItems: 2, items: integer(0, 23) },
  reverseSecond: { type: 'boolean' },
  minGapMm: number(0.005, 10), maxGapMm: number(0.01, 20),
});
const bridgeOptions={
  fairing:{type:'string',enum:['audit','optimize'],description:'Audit the bridge or jointly adjust interior poles within an explicit maxDriftMm.'},
  maxDriftMm:number(0,10000),
  pairing:{type:'string',enum:['adaptive'],description:'Match two rails monotonically and solve panels independently. Requires G1 or G2.'},
  matches:{type:'array',minItems:1,maxItems:7,items:{type:'array',minItems:2,maxItems:2,items:number(0,1)},
    description:'Optional interior anchor pairs [first, second] on oriented rails for adaptive matching.'},
  continuity:{type:'string',enum:['G0','G1','G2'],description:'G1 matches tangent planes. G2 also matches normal curvature. Default G0 retains the original ruled bridge.'},
  divisions:{type:'array',minItems:1,maxItems:7,items:number(.01,.99),description:'Interior stations along the matched boundary parameters. Omit for automatic segmentation.'}
};
Object.assign(bridgeSchema.properties,bridgeOptions);
bridgeSchema.not={
  anyOf:[
    {required:['divisions'],properties:{continuity:{const:'G0'}}},
    {required:['pairing'],properties:{continuity:{const:'G0'}}},
    {required:['matches'],not:{required:['pairing']}},
    {required:['fairing'],properties:{continuity:{const:'G0'}}},
    {required:['fairing'],properties:{fairing:{const:'optimize'}},not:{required:['maxDriftMm']}},
    {required:['maxDriftMm'],not:{required:['fairing'],properties:{fairing:{const:'optimize'}}}},
  ],
  description:'分界、配对和光顺要求 G1 或 G2。指定对应点需要自适应配对，优化需要给出最大漂移。'
};
const polygonSchema=object({
  mode:{const:'polygon'},
  boundary:{type:'array',minItems:3,maxItems:8,items:object({sourceIndex:integer(0,7),edgeId:integer(0,2047)})},
});
polygonSchema.properties.centerMm=vector(3);
polygonSchema.properties.fairing=bridgeOptions.fairing;
polygonSchema.properties.maxDriftMm=bridgeOptions.maxDriftMm;
polygonSchema.properties.layout={type:'string',enum:['single','collar','network','setback'],description:'Trim one continuous surface or use a perimeter collar. Omit for a partitioned shell.'};
polygonSchema.properties.boundary.items.properties.supportFaceId=integer(0,2047);
polygonSchema.properties.continuity={type:'string',enum:['G1','G2']};
polygonSchema.properties.bandFraction=number(.05,.95);
polygonSchema.properties.setbackMm={type:'number',exclusiveMinimum:.0001,maximum:10000,description:'Explicit trim length at each end of each original edge, in mm. Requires setback layout and centerMm.'};
const needsBand={required:['layout'],properties:{layout:{enum:['collar','network','setback']}}};
polygonSchema.not={anyOf:[
  {required:['fairing'],not:{required:['layout'],properties:{layout:{const:'network'}}}},
  {required:['fairing'],properties:{fairing:{const:'optimize'}},not:{required:['maxDriftMm']}},
  {required:['maxDriftMm'],not:{required:['fairing'],properties:{fairing:{const:'optimize'}}}},
  {required:['layout'],properties:{layout:{const:'setback'}},not:{required:['setbackMm','centerMm']}},
  {required:['setbackMm'],not:{required:['layout'],properties:{layout:{const:'setback'}}}},
  {...needsBand,not:{required:['continuity','bandFraction']}},
  {required:['continuity'],not:needsBand},{required:['bandFraction'],not:needsBand},
],description:'过渡带须指定连续性和带宽。角点退让须明确长度和中心，联合光顺优化须给最大漂移。'};
const spatialSchema=object({
  mode:{const:'spatial'},edges:bridgeSchema.properties.edges,reverseSecond:{type:'boolean'},
  minGapMm:number(.00001,10000),maxGapMm:number(.00001,10000),
  continuity:{type:'string',enum:['G1','G2']},output:{type:'string',enum:['shell','patch']},
  preserveMm:common.preserveMm,
});
spatialSchema.properties.divisions={...bridgeOptions.divisions,minItems:0,
  description:'Interior stations. Omit for automatic. An empty list requests one open panel.'};
export const schema = {
  type: 'object', additionalProperties: false,
  properties: { ...rimSchema.properties, ...bridgeSchema.properties,
    ...polygonSchema.properties,continuity:bridgeOptions.continuity,mode: { enum: ['rim','bridge','spatial','polygon'] }, output:spatialSchema.properties.output,
    minGapMm:spatialSchema.properties.minGapMm,maxGapMm:spatialSchema.properties.maxGapMm,
    divisions:spatialSchema.properties.divisions },
  oneOf: [rimSchema,bridgeSchema,spatialSchema,polygonSchema],
};

const TOL = 1e-6;
const preserveTol = 1e-5;
const maxPoles = 256;
const fail = (code, message) => { throw Object.assign(new Error(message), { code }); };
const need = (condition, code, message) => { if (!condition) fail(code, message); };
const lin = (a, b, t) => a + (b - a) * t;
const norm = (a, b) => Math.hypot(...a.map((x, i) => x - b[i]));
const tuple = (p) => [p.X(), p.Y(), p.Z()];
const dispose = (value) => value?.delete?.();
function readPoint(point) {
  try { return tuple(point); } finally { dispose(point); }
}

function validate(value, rules, path = 'p') {
  const bad = () => fail('E_PARAMS', 'Invalid value at ' + path);
  if ('const' in rules && value !== rules.const) bad();
  switch (rules.type) {
    case 'object':
      if (!value || ![Object.prototype, null].includes(Object.getPrototypeOf(value))) bad();
      if (Object.keys(value).some(key => !Object.hasOwn(rules.properties, key))) bad();
      if(rules.required.some(key=>!Object.hasOwn(value,key)))bad();
      for(const key of Object.keys(value))validate(value[key],rules.properties[key],path+'.'+key);
      break;
    case 'string':
      if(typeof value!=='string'||(rules.enum&&!rules.enum.includes(value)))bad();
      break;
    case 'number':
    case 'integer':
      if (!Number.isFinite(value) || value < rules.minimum || value > rules.maximum ||
          (rules.type === 'integer' && !Number.isInteger(value))) bad();
      break;
    case 'boolean':
      if (typeof value !== 'boolean') bad();
      break;
    case 'array':
      if (!Array.isArray(value) || value.length < rules.minItems || value.length > rules.maxItems) bad();
      for (let i = 0; i < value.length; i++) validate(value[i], rules.items, path + '[' + i + ']');
      break;
  }
}

function makeTools(cad, oc, own) {
  function array(Type, values) {
    const data = own(new Type(1, values.length));
    values.forEach((value, i) => data.SetValue(i + 1, value));
    return data;
  }
  function face(surface, bounds) {
    const maker = own(bounds
      ? new oc.BRepBuilderAPI_MakeFace(surface, ...bounds, TOL / 10)
      : new oc.BRepBuilderAPI_MakeFace(surface, TOL / 10));
    need(maker.IsDone(), 'E_FACE', 'Unable to build a bounded surface face');
    return own(maker.Face());
  }
  function edge(curve) {
    const maker = own(new oc.BRepBuilderAPI_MakeEdge(curve));
    need(maker.IsDone(), 'E_EDGE', 'Unable to build a bounded curve edge');
    return own(new cad.Edge(maker.Edge()));
  }
  function wire(edges) {
    const list = own(new oc.NCollection_List_TopoDS_Shape());
    for (const edge of edges) list.Append(edge.wrapped);
    const maker = own(new oc.BRepBuilderAPI_MakeWire());
    maker.Add(list);
    need(maker.IsDone() && maker.Error() === oc.BRepBuilderAPI_WireError.BRepBuilderAPI_WireDone,
      'E_ENDS', 'Projected edges are disconnected');
    return own(new cad.Wire(maker.Wire()));
  }
  function sew(faces) {
    const sewing = own(new oc.BRepBuilderAPI_Sewing(TOL, true, false, true, false));
    for (const f of faces) sewing.Add(f);
    sewing.Perform();
    need(sewing.NbMultipleEdges() === 0, 'E_SEW', 'Sewing found a nonmanifold edge');
    return sewing;
  }
  function surfaceOf(face, requireSpline = false) {
    const adaptor = own(new oc.BRepAdaptor_Surface(face, true));
    const [u0, u1, v0, v1] = [
      adaptor.FirstUParameter(), adaptor.LastUParameter(), adaptor.FirstVParameter(), adaptor.LastVParameter(),
    ];
    need([u0, u1, v0, v1].every(Number.isFinite) && u1 > u0 && v1 > v0, 'E_FACE', 'Unbounded support');
    const spline = adaptor.GetType() === oc.GeomAbs_SurfaceType.GeomAbs_BSplineSurface;
    if (requireSpline) need(spline, 'E_SOURCE', 'Rim support must be B-spline');
    const geometry = spline ? own(adaptor.BSpline()) : null;
    if (spline) {
      need(geometry.NbUPoles() * geometry.NbVPoles() <= 8192 &&
        Math.max(geometry.UDegree(), geometry.VDegree()) <= 8, 'E_CAPACITY', 'Surface spline exceeds capacity');
    }
    return { adaptor, geometry, bounds: [u0, u1, v0, v1] };
  }
  function curveSpline(raw, first, last) {
    const bounded = own(new oc.Geom_TrimmedCurve(raw, first, last, true, false));
    const curve = own(oc.GeomConvert.CurveToBSplineCurve(bounded, oc.Convert_ParameterisationType.Convert_QuasiAngular));
    if (curve.IsPeriodic()) curve.SetNotPeriodic();
    curve.Segment(curve.FirstParameter(), curve.LastParameter(), 1e-12);
    need(curve.NbPoles() <= maxPoles && curve.Degree() <= 8, 'E_CAPACITY', 'Boundary spline exceeds capacity');
    return curve;
  }
  function fromEdge(rawEdge) {
    const adaptor = own(new oc.BRepAdaptor_Curve(rawEdge));
    if (adaptor.GetType() === oc.GeomAbs_CurveType.GeomAbs_BSplineCurve) {
      const spline = own(adaptor.BSpline());
      return curveSpline(spline, adaptor.FirstParameter(), adaptor.LastParameter());
    }
    const data = oc.BRep_Tool.Curve(rawEdge);
    try { return curveSpline(data.returnValue, data.First, data.Last); }
    finally { data[Symbol.dispose](); }
  }
  function copyCurve(curve) { return own(new oc.Geom_BSplineCurve(curve)); }
  function normalized(curve) {
    const first = curve.FirstParameter(), last = curve.LastParameter();
    curve.SetKnots(array(oc.NCollection_Array1_double,
      Array.from({ length: curve.NbKnots() }, (_, i) => (curve.Knot(i + 1) - first) / (last - first))));
    return curve;
  }
  function pointAt(curve, t) {
    return readPoint(curve.Value(lin(curve.FirstParameter(), curve.LastParameter(), t)));
  }
  function ruled(first, second) {
    const a = normalized(copyCurve(first)), b = normalized(copyCurve(second));
    const degree = Math.max(a.Degree(), b.Degree());
    a.IncreaseDegree(degree);
    b.IncreaseDegree(degree);
    const refine = (target, model) => {
      for (let i = 2; i < model.NbKnots(); i++) target.InsertKnot(model.Knot(i), model.Multiplicity(i), 1e-12, false);
    };
    refine(a, b);
    refine(b, a);
    const n = a.NbPoles();
    need(n === b.NbPoles() && n <= maxPoles && a.NbKnots() === b.NbKnots(),
      'E_CAPACITY', 'Bridge spline knot refinement exceeds capacity or cannot align');
    const knots = [], mult = [];
    for (let i = 1; i <= a.NbKnots(); i++) {
      need(Math.abs(a.Knot(i) - b.Knot(i)) <= 1e-12 && a.Multiplicity(i) === b.Multiplicity(i),
        'E_CURVE', 'Boundary parameterizations could not be aligned');
      knots.push(a.Knot(i));
      mult.push(a.Multiplicity(i));
    }
    const poles = own(new oc.NCollection_Array2_gp_Pnt(1, 2, 1, n));
    const weights = own(new oc.NCollection_Array2_double(1, 2, 1, n));
    for (let i = 1; i <= n; i++) {
      for (const [row, curve] of [[1, a], [2, b]]) {
        const pole = curve.Pole(i);
        try { poles.SetValue(row, i, pole); } finally { pole.delete(); }
        weights.SetValue(row, i, curve.Weight(i));
      }
    }
    return own(new oc.Geom_BSplineSurface(poles, weights,
      array(oc.NCollection_Array1_double, [0, 1]), array(oc.NCollection_Array1_double, knots),
      array(oc.NCollection_Array1_int, [2, 2]), array(oc.NCollection_Array1_int, mult),
      1, degree, false, false));
  }
  return { face, edge, wire, sew, surfaceOf, curveSpline, fromEdge, copyCurve, pointAt, ruled };
}

// Sample the orientation of the XY projection. This rejects a reversed or singular
// sampled Jacobian. The cap and the complete solid also receive native B-rep checks.
function projectionCheck(surface, bounds, stations, baseZ, oc, own) {
  const [u0, u1, v0, v1] = bounds;
  const point = own(new oc.gp_Pnt()), du = own(new oc.gp_Vec()), dv = own(new oc.gp_Vec());
  let sign = 0, minZ = Infinity, minCos = Infinity;
  for (let i = 0; i < 12; i++) for (let j = 0; j < stations; j++) {
    surface.D1(lin(u0, u1, (i + 0.5) / 12), lin(v0, v1, (j + 0.5) / stations), point, du, dv);
    const jac = du.X() * dv.Y() - du.Y() * dv.X();
    const cosine = jac / (du.Magnitude() * dv.Magnitude());
    if (!sign) sign = Math.sign(cosine);
    need(sign * cosine > 1e-6, 'E_FOLD', 'Found a reversed or singular XY surface projection');
    minCos = Math.min(minCos, Math.abs(cosine));
    minZ = Math.min(minZ, point.Z());
  }
  need(minZ > baseZ + 0.001, 'E_BASE', 'Roof is too close to or below the base');
  return { minProjectionCosine: minCos, minSampledHeightMm: minZ - baseZ };
}

function poleDomain(surface, axis, count) {
  const knots = [];
  for (let i = 1; i <= surface['Nb' + axis + 'Knots'](); i++) {
    for (let j = 0; j < surface[axis + 'Multiplicity'](i); j++) knots.push(surface[axis + 'Knot'](i));
  }
  const degree = surface[axis + 'Degree']();
  need(knots.length === count + degree + 1, 'E_SOURCE', 'Expected an open spline knot sequence');
  return Array.from({ length: count }, (_, i) => ({
    first: knots[i], last: knots[i + degree + 1],
    center: knots.slice(i + 1, i + degree + 1).reduce((sum, knot) => sum + knot, 0) / degree,
  }));
}

function rim(sources, p, cad, oc, own, g) {
  const source = sources[0];
  need(source instanceof cad.Solid, 'E_SOURCE', 'Rim mode requires one original solid');
  const sourceCheck = own(new oc.BRepCheck_Analyzer(source.wrapped, true, false, false));
  need(sourceCheck.IsValid(), 'E_SOURCE', 'Original solid is invalid');
  const sourceFaces = source.faces.map(own);
  need(sourceFaces.length === 3 && p.topFace !== p.wallFace, 'E_SOURCE', 'Expected three distinct roof, skirt and floor faces');
  const roof = g.surfaceOf(sourceFaces[p.topFace].wrapped, true);
  const wall = g.surfaceOf(sourceFaces[p.wallFace].wrapped, true);
  const floor = g.surfaceOf(sourceFaces.find((_, i) => i !== p.topFace && i !== p.wallFace).wrapped);
  need(floor.adaptor.GetType() === oc.GeomAbs_SurfaceType.GeomAbs_Plane &&
    wall.geometry.UDegree() === 1 && roof.geometry.IsVClosed(), 'E_SOURCE', 'Expected closed-V roof, U-linear skirt, XY floor');
  const [u0, u1, v0, v1] = roof.bounds;
  const [wu0, wu1, wv0, wv1] = wall.bounds;
  const point = own(new oc.gp_Pnt());
  const at = (surf, u, v) => { surf.D0(u, v, point); return tuple(point); };
  const floorPlane = own(floor.adaptor.Plane());
  const floorAxis = own(floorPlane.Axis()), floorDirection = own(floorAxis.Direction());
  need(Math.abs(Math.abs(floorDirection.Z()) - 1) < 1e-10 &&
    Math.abs(own(floorPlane.Location()).Z() - p.baseZ) <= TOL,
    'E_BASE', 'The requested base Z differs from the original XY floor');
  const reverseWall = norm(at(wall.adaptor, wu0, wv0), at(roof.adaptor, u1, v0)) <= preserveTol;
  for (let i = 0; i <= 256; i++) {
    const v = i / 256;
    const a = at(roof.adaptor, u1, lin(v0, v1, v));
    const upper = at(wall.adaptor, reverseWall ? wu0 : wu1, lin(wv0, wv1, v));
    const lower = at(wall.adaptor, reverseWall ? wu1 : wu0, lin(wv0, wv1, v));
    need(norm(a, upper) <= preserveTol && norm([a[0], a[1], p.baseZ], lower) <= preserveTol,
      'E_SOURCE', 'Original skirt does not match the original roof and its vertical projection');
  }
  const sorted = [...p.patches].sort((a, b) => a.fromV - b.fromV);
  for (const [i, patch] of sorted.entries()) {
    need(patch.toV - patch.fromV >= 0.01 && patch.toV - patch.fromV <= 0.25 &&
      (i === 0 || sorted[i - 1].toV < patch.fromV), 'E_PARAMS', 'Rim intervals must be disjoint and 0.01–0.25 of V');
  }
  const modified = own(new oc.Geom_BSplineSurface(roof.geometry));
  if (modified.IsVPeriodic()) modified.SetVNotPeriodic();
  modified.Segment(u0, u1, v0, v1, 1e-12, 1e-12);
  const uu = poleDomain(modified, 'U', modified.NbUPoles());
  const vv = poleDomain(modified, 'V', modified.NbVPoles());
  const startU = lin(u0, u1, p.startU);
  const stats = [];
  for (const patch of sorted) {
    const va = lin(v0, v1, patch.fromV), vb = lin(v0, v1, patch.toV), vm = (va + vb) / 2;
    const before = at(roof.adaptor, u1, vm);
    const dx = before[0] - p.centerXY[0], dy = before[1] - p.centerXY[1];
    const radial = Math.hypot(dx, dy);
    need(radial > 0.01, 'E_PARAMS', 'Rim center is too close to the target edge');
    const delta = [patch.outwardMm * dx / radial, patch.outwardMm * dy / radial, patch.liftMm];
    const edits = [];
    for (const [j, v] of vv.entries()) {
      if (v.first < va || v.last > vb) continue;
      const angular = (1 - ((v.center - vm) / ((vb - va) / 2)) ** 2) ** 3;
      for (const [i, u] of uu.entries()) {
        if (u.first < startU) continue;
        const f = (u.center - startU) / (u1 - startU);
        const weight = angular * f * f * (3 - 2 * f);
        edits.push({ i: i + 1, j: j + 1, weight, pole: readPoint(modified.Pole(i + 1, j + 1)) });
      }
    }
    const apply = (multiplier) => {
      for (const edit of edits) {
        point.SetCoord(...edit.pole.map((x, k) => x + delta[k] * edit.weight * multiplier));
        modified.SetPole(edit.i, edit.j, point);
      }
    };
    apply(1);
    const moved = at(modified, u1, vm)[2] - before[2];
    need(moved >= patch.liftMm / 3, 'E_INTERVAL', 'Rim interval has insufficient internal spline support');
    apply(patch.liftMm / moved);
    const after = at(modified, u1, vm);
    stats.push({ fromV: patch.fromV, toV: patch.toV, editedPoles: edits.length,
      beforeMm: before, afterMm: after, liftMm: after[2] - before[2],
      outwardMm: Math.hypot(after[0] - before[0], after[1] - before[1]) });
  }
  const quality = projectionCheck(modified, roof.bounds, 384, p.baseZ, oc, own);
  let protectedDriftMm = 0;
  for (let i = 0; i <= 12; i++) for (let j = 0; j <= 192; j++) {
    const u = i / 12, v = j / 192;
    if (u > p.startU && sorted.some(patch => v > patch.fromV && v < patch.toV)) continue;
    protectedDriftMm = Math.max(protectedDriftMm,
      norm(at(roof.adaptor, lin(u0, u1, u), lin(v0, v1, v)), at(modified, lin(u0, u1, u), lin(v0, v1, v))));
  }
  need(protectedDriftMm <= preserveTol, 'E_PROTECT', 'Roof outside the local repair moved');
  const rimCurve = g.curveSpline(own(modified.UIso(u1)), v0, v1);
  const originalRoof = g.face(roof.geometry, [u0, startU, v0, v1]);
  const outerRoof = g.face(modified, [startU, u1, v0, v1]);
  return { faces: [originalRoof, outerRoof], boundary: [rimCurve],
    report: { patches: stats, protectedDriftMm, ...quality, sourceVolumeMm3: signedVolume(source,oc) } };
}

function planarBoundary(curve, z, oc, own, g) {
  const flat = g.copyCurve(curve);
  const point = own(new oc.gp_Pnt());
  for (let i = 1; i <= flat.NbPoles(); i++) {
    const [x, y] = readPoint(flat.Pole(i));
    point.SetCoord(x, y, z);
    flat.SetPole(i, point);
  }
  return flat;
}

function projectedSourceArea(face, baseZ, cad, oc, own, g) {
  const outer = own(oc.BRepTools.OuterWire(face.wrapped));
  const wires = Array.from(cad.iterTopo(face.wrapped, 'wire'), wire => own(new cad.Wire(wire)));
  let area = 0;
  for (const wire of wires) {
    const edges = wire.edges.map(own).map(edge => {
      const curve = g.fromEdge(edge.wrapped);
      return g.edge(planarBoundary(curve, baseZ, oc, own, g));
    });
    const projected = g.wire(edges);
    need(projected.wrapped.Closed() && projected.edges.map(own).length === edges.length,
      'E_FOLD', 'Source trim does not have a complete projected boundary');
    const cap = own(new oc.BRepBuilderAPI_MakeFace(projected.wrapped, true));
    need(cap.IsDone(), 'E_FOLD', 'Source trim does not project to a plane loop');
    const capFace = own(new cad.Face(cap.Face()));
    const check = own(new oc.BRepCheck_Analyzer(capFace.wrapped, true, false, false));
    need(check.IsValid(), 'E_FOLD', 'Source has a self-intersecting projected trim');
    area += cad.measureArea(capFace) * (wire.wrapped.IsSame(outer) ? 1 : -1);
  }
  need(Number.isFinite(area) && area > 1e-6, 'E_FOLD', 'Source projected area is not positive');
  return area;
}

function bridge(sources, p, cad, oc, own, g) {
  need(p.maxGapMm > p.minGapMm, 'E_PARAMS', 'maxGapMm must exceed minGapMm');
  const roofFaces = [], curves = [],selected=[];
  const order=p.continuity??'G0';
  need(!p.fairing||order!=='G0','E_PARAMS','光顺检查仅用于 G1 或 G2。');
  need((p.fairing==='optimize')===Object.hasOwn(p,'maxDriftMm'),'E_PARAMS','请仅在优化时指定最大漂移量。');
  need(!p.matches||p.pairing==='adaptive','E_PARAMS','指定对应点需要自适应配对。');
  need(!p.pairing||order!=='G0','E_PARAMS','独立补片要求 G1 或 G2。');
  need(!p.divisions||order!=='G0','E_PARAMS','分界参数用于 G1 或 G2 补口。');
  let expectedOutsideEdges = 0;
  let projectedAreaMm2 = 0;
  for (const [i, source] of sources.entries()) {
    need(source instanceof cad.Face, 'E_SOURCE', 'Bridge mode requires two independent single Face objects');
    const edges = source.edges.map(own);
    need(edges.length <= 24, 'E_CAPACITY', 'Source trim exceeds 24 edges');
    need(edges[p.edges[i]], 'E_EDGE', 'Selected boundary edge does not exist');
    const check = own(new oc.BRepCheck_Analyzer(source.wrapped, true, false, false));
    need(check.IsValid(), 'E_SOURCE', 'Bridge source face is invalid');
    for (const edge of edges) {
      need(!oc.BRep_Tool.Degenerated(edge.wrapped) && !oc.BRep_Tool.IsClosed(edge.wrapped, source.wrapped),
        'E_EDGE', 'Bridge input faces must have regular boundaries without parametric seam edges');
    }
    const sourceSurface = g.surfaceOf(source.wrapped);
    need(sourceSurface.geometry || sourceSurface.adaptor.GetType() === oc.GeomAbs_SurfaceType.GeomAbs_Plane,
      'E_SOURCE', 'Bridge source face support must be B-spline or plane');
    projectionCheck(sourceSurface.adaptor, sourceSurface.bounds, 48, p.baseZ, oc, own);
    projectedAreaMm2 += projectedSourceArea(source, p.baseZ, cad, oc, own, g);
    selected.push(edges[p.edges[i]]);
    curves.push(g.fromEdge(edges[p.edges[i]].wrapped));
    const copy = own(new oc.BRepBuilderAPI_Transform(source.wrapped, own(new oc.gp_Trsf()), true, false));
    need(copy.IsDone(), 'E_SOURCE', 'Unable to make an independent source face copy');
    roofFaces.push(own(oc.TopoDS.Face(own(copy.Shape()))));
    expectedOutsideEdges += edges.length - 1;
  }
  if (p.reverseSecond) curves[1].Reverse();
  const isLoop = curves.map(curve => norm(g.pointAt(curve, 0), g.pointAt(curve, 1)) <= TOL);
  need(isLoop[0] === isLoop[1], 'E_ENDS', 'Both selected boundaries must be open or both must be closed');
  expectedOutsideEdges += isLoop[0] ? 0 : 2;
  const patch = g.ruled(...curves);
  let plan,roofSewing;
  let minGapMm=Infinity,maxGapMm=0;
  if(p.pairing==='adaptive'){
    plan=panelBridge(patch,sources,selected,p,isLoop[0],oc,own,g);
    ({minGapMm,maxGapMm}=plan);
  }else{
    for(let i=0;i<=192;i++){
      const points=curves.map(curve=>g.pointAt(curve,i/192));
      const gap=norm(points[0].slice(0,2),points[1].slice(0,2));
      minGapMm=Math.min(minGapMm,gap);maxGapMm=Math.max(maxGapMm,gap);
    }
    need(minGapMm>=p.minGapMm&&maxGapMm<=p.maxGapMm,'E_GAP','Matched boundary projection crosses the allowed gap limits');
    if(order!=='G0')plan=smoothBridge(patch,sources,selected,p,isLoop[0],oc,own);
  }
  // Fair the actual panel network, with a single drift budget. Keep the
  // reference rails and all shared second-order boundary data fixed.
  let panels=plan?.panels, fairing;
  if(p.fairing){
    panels??=plan.bounds.slice(1).map((stop,i)=>{
      const panel=own(new oc.Geom_BSplineSurface(patch));
      panel.Segment(0,1,plan.bounds[i],stop,1e-12,1e-12);
      return panel;
    });
    fairing=fairBridge(panels,{mode:p.fairing,maxDriftMm:p.maxDriftMm??0,continuity:order},oc,own);
  }
  const quality={minProjectionCosine:Infinity,minSampledHeightMm:Infinity};
  let bridgeProjectedAreaMm2=0;
  for(const panel of panels??[patch]){
    const check=projectionCheck(panel,[panel.UKnot(1),panel.UKnot(panel.NbUKnots()),
      panel.VKnot(1),panel.VKnot(panel.NbVKnots())],192,p.baseZ,oc,own);
    for(const key of Object.keys(quality))quality[key]=Math.min(quality[key],check[key]);
    const flat=own(new oc.Geom_BSplineSurface(panel)),point=own(new oc.gp_Pnt());
    for(let i=1;i<=flat.NbUPoles();i++)for(let j=1;j<=flat.NbVPoles();j++){
      const [x,y]=readPoint(flat.Pole(i,j));
      point.SetCoord(x,y,p.baseZ);flat.SetPole(i,j,point);
    }
    const raw=g.face(flat);
    const projected=own(cad.cast(own(raw.Oriented(oc.TopAbs_Orientation.TopAbs_FORWARD))));
    const area=cad.measureArea(projected);
    need(Number.isFinite(area)&&area>1e-6,'E_FOLD','补片投影面积无效。');
    bridgeProjectedAreaMm2+=area;
  }
  projectedAreaMm2+=bridgeProjectedAreaMm2;
  if(!plan)roofFaces.push(g.face(patch));
  else{
    const passes=[];
    for(let i=1;i<plan.bounds.length;i++){
      const section=panels?.[i-1]??own(new oc.Geom_BSplineSurface(patch));
      if(!panels)section.Segment(0,1,plan.bounds[i-1],plan.bounds[i],1e-12,1e-12);
      roofFaces.push(g.face(section));
      // Carry forward the actual trimmed faces from the previous pass. In
      // particular the two unjoined rail tails must still be present until
      // the last panel has been attached.
      roofSewing=g.sew(roofFaces);
      const openEdges=roofSewing.NbFreeEdges();
      const last=i===plan.bounds.length-1;
      const expected=expectedOutsideEdges+(last?0:isLoop[0]?4:2);
      need(!roofSewing.NbDeletedFaces()&&openEdges===expected,'E_SEW',
        '第 '+i+' 段拼接后边界数异常，预计 '+expected+'，实际 '+openEdges+'。');
      for(const [j,f] of roofFaces.entries()){
        if(roofSewing.IsModified(f))roofFaces[j]=own(roofSewing.Modified(f));
      }
      passes.push({from:plan.bounds[i-1],to:plan.bounds[i],openEdges});
    }
    plan.passes=passes;
  }
  roofSewing??=g.sew(roofFaces);
  const free = roofSewing.NbFreeEdges();
  need(free === expectedOutsideEdges && free > 0, 'E_SEW', 'Bridge did not join exactly the two selected seams');
  const sewnRoof = own(roofSewing.SewedShape());
  need(sewnRoof.ShapeType() === oc.TopAbs_ShapeEnum.TopAbs_SHELL,
    'E_SEW', 'Cross-face repair did not result in a connected roof shell');
  const boundary = Array.from({ length: free }, (_, i) => g.fromEdge(own(roofSewing.FreeEdge(i + 1))));
  return { faces: roofFaces, boundary,
    report: { boundaryMode: isLoop[0] ? 'closed' : 'open', minGapMm, maxGapMm, projectedAreaMm2,
      bridgeProjectedAreaMm2, retainedSourceFaces: 2, bridgeFaces: roofFaces.length-2, continuity:order,
      ...(plan?{divisions:plan.sections,passes:plan.passes}:{}),
      ...(fairing?{fairing}:{}),
      ...(plan?.panels?{pairing:'adaptive',spans:plan.spans,fitErrorMm:plan.fitErrorMm,
        correspondence:plan.correspondence}:{}),...quality } };
}

function closeToBase(data, p, cad, oc, own, g) {
  const faces = [...data.faces], baseEdges = [], point = own(new oc.gp_Pnt());
  let wallHorizontalDriftMm = 0;
  for (const top of data.boundary) {
    const bottom = g.copyCurve(top);
    for (let i = 1; i <= bottom.NbPoles(); i++) {
      const [x, y, z] = readPoint(top.Pole(i));
      need(z > p.baseZ + 0.001, 'E_BASE', 'Skirt boundary control point is too close to or below the base');
      point.SetCoord(x, y, p.baseZ);
      bottom.SetPole(i, point);
    }
    const wall = g.ruled(bottom, top);
    for (let j = 0; j <= 64; j++) {
      const a = readPoint(wall.Value(0, j / 64));
      const b = readPoint(wall.Value(1, j / 64));
      wallHorizontalDriftMm = Math.max(wallHorizontalDriftMm, Math.hypot(a[0] - b[0], a[1] - b[1]));
    }
    faces.push(g.face(wall));
    baseEdges.push(g.edge(bottom));
  }
  need(wallHorizontalDriftMm <= TOL, 'E_WALL', 'Skirt is not a vertical projection');
  const wire = g.wire(baseEdges);
  const baseEdgeCount = wire.edges.map(own).length;
  need(wire.wrapped.Closed() && baseEdgeCount === baseEdges.length, 'E_ENDS', 'Projected perimeter is not one complete closed wire');
  const cap = own(new oc.BRepBuilderAPI_MakeFace(wire.wrapped, true));
  need(cap.IsDone(), 'E_BASE', 'Cannot make a flat base from projected perimeter');
  const capRaw = own(cap.Face());
  if (p.mode === 'bridge') {
    const planarCap = own(cad.cast(own(capRaw.Oriented(oc.TopAbs_Orientation.TopAbs_FORWARD))));
    const capArea = cad.measureArea(planarCap);
    need(Math.abs(capArea - data.report.projectedAreaMm2) <= Math.max(2e-5, capArea * 1e-6),
      'E_FOLD', 'Projected roof patches overlap or leave a gap relative to the base');
    data.report.baseAreaMm2 = capArea;
  }
  faces.push(capRaw);
  const sewing = g.sew(faces);
  need(sewing.NbFreeEdges() === 0, 'E_SEW', 'Closed shell still has ' + sewing.NbFreeEdges() + ' free edges');
  need(sewing.NbDeletedFaces() === 0, 'E_SEW', 'Sewing discarded a face');
  const shell = own(sewing.SewedShape());
  need(shell.ShapeType() === oc.TopAbs_ShapeEnum.TopAbs_SHELL && oc.BRep_Tool.IsClosed(shell), 'E_SHELL', 'Sewing did not return a single topologically closed shell (type ' + shell.ShapeType() + ', flag ' + shell.Closed() + ', deleted ' + sewing.NbDeletedFaces() + ')');
  const resultShell = own(new cad.Shell(oc.TopoDS.Shell(shell)));
  const maker = own(new oc.BRepBuilderAPI_MakeSolid(resultShell.wrapped));
  need(maker.IsDone(), 'E_SHELL', 'Cannot form a solid from the closed shell');
  const result = own(new cad.Solid(maker.Solid()));
  need(oc.BRepLib.OrientClosedSolid(result.wrapped), 'E_SHELL', 'Cannot orient the closed solid');
  const analyzer = own(new oc.BRepCheck_Analyzer(result.wrapped, true, false, false));
  need(analyzer.IsValid(), 'E_INVALID', 'OCCT BRepCheck rejected the final solid');
  const volumeMm3 = signedVolume(result,oc);
  need(Number.isFinite(volumeMm3) && volumeMm3 > 1e-8, 'E_INVALID', 'Solid volume is not finite and positive');
  if (p.mode === 'rim') {
    need(volumeMm3 > data.report.sourceVolumeMm3 + 1e-5, 'E_INVALID', 'Outward fill did not add material');
  }
  const query = own(new cad.DistanceQuery(resultShell));
  let maxWitnessDriftMm = 0;
  for (const witness of p.preserveMm) {
    const vertex = own(cad.makeVertex(witness));
    const drift = query.distanceTo(vertex);
    need(Number.isFinite(drift) && drift <= preserveTol, 'E_PROTECT', 'Protected witness is not on the resulting boundary');
    maxWitnessDriftMm = Math.max(maxWitnessDriftMm, drift);
  }
  if(data.report.divisions) data.report.continuityCheck=verifyBridge(result,data.faces,sewing,oc,own,p.continuity,data.report.boundaryMode==='closed');
  result.detailReport = {
    mode: p.mode, ...data.report, volumeMm3, maxWitnessDriftMm, freeEdges: 0,
    multipleEdges: 0, solidCount: 1, closed: true, valid: true, wallCount: data.boundary.length,
    wallHorizontalDriftMm, sewingToleranceMm: TOL,
  };
  return result;
}

export function build(sources, p, cad, oc) {
  const rules={rim:rimSchema,bridge:bridgeSchema,spatial:spatialSchema,polygon:polygonSchema};
  need(typeof p?.mode==='string'&&Object.hasOwn(rules,p.mode),'E_PARAMS','请选择可用的补口方式。');
  validate(p,rules[p.mode]);
  need(Array.isArray(sources) && (p.mode==='polygon'?sources.length>=1&&sources.length<=8:sources.length===(p.mode==='rim'?1:2)) &&
    [...sources].every(value => value?.wrapped), 'E_SOURCE', 'Wrong number or type of source shapes');
  need(oc && cad?.getOC() === oc, 'E_RUNTIME', 'Expected the initialized replicad OpenCascade runtime');
  if(p.mode==='polygon'){
    need((!p.fairing||p.layout==='network')&&((p.fairing==='optimize')===Object.hasOwn(p,'maxDriftMm')),
      'E_PARAMS','局部光顺需要联合建面，优化时须指定最大漂移。');
    const useBand=needsBand.properties.layout.enum.includes(p.layout);
    need((p.layout==='setback')===Object.hasOwn(p,'setbackMm'),'E_PARAMS','角点退让需要明确的退让长度。');
    need(useBand?p.continuity&&p.bandFraction:!p.continuity&&!p.bandFraction&&p.boundary.every(b=>b.supportFaceId===undefined),
      'E_PARAMS','请核对多边过渡带、支承面与连续性设置。');
    const indices=new Set(p.boundary.map(item=>item.sourceIndex));
    need(indices.size===sources.length&&sources.every((_,i)=>indices.has(i)),'E_SOURCE','每个来源必须与边界对应。');
    return polygonPatch(sources,p,cad,oc);
  }
  if(p.mode==='spatial')return spatialBridge(sources,p,cad,oc);
  const owned = [];
  const own = (value) => { owned.push(value); return value; };
  let result;
  try {
    const geometry = makeTools(cad, oc, own);
    const data = p.mode === 'rim' ? rim(sources, p, cad, oc, own, geometry)
      : bridge(sources.map(source => {
          // STEP readers may wrap a single independent face in a shell.
          if (!(source instanceof cad.Shell) || source.wrapped.NbChildren() !== 1) return source;
          const faces = source.faces.map(own);
          return faces.length === 1 ? faces[0] : source;
        }), p, cad, oc, own, geometry);
    result = closeToBase(data, p, cad, oc, own, geometry);
    return result;
  } catch (error) {
    if (error?.code) throw error;
    fail('E_OCCT', error instanceof Error ? error.message : 'OCCT exception ' + String(error));
  } finally {
    for (let i = owned.length - 1; i >= 0; i--) if (owned[i] !== result) dispose(owned[i]);
  }
}
