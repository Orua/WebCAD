import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import * as cad from 'replicad';
import init from 'replicad-opencascadejs';
import { buildCurveSweep } from '../src/curve-sweep.js';
import { ownNativeBoolean } from '../src/modeling/io/native-boolean-lifetime.js';
import { preciseVolume } from '../src/modeling/precise-volume.js';

const oc = await init({ wasmBinary: fs.readFileSync(new URL('../node_modules/replicad-opencascadejs/dist/replicad_single.wasm', import.meta.url)) });
cad.setOC(oc);

const strip = { section: 'roundedRectangle', sectionWidth: 4, sectionDepth: 2, sectionCornerRadius: 0.5 };
const stripArea = 8 - (4 - Math.PI) * 0.5 ** 2;
const planeNormal = [0, -0.6, 0.8];
const xyQuarter = { ...strip, pathType: 'arc', points: [[20, 0, 0], [20 * Math.SQRT1_2, 20 * Math.SQRT1_2, 0], [0, 20, 0]] };
const tiltedQuarter = { ...strip, pathType: 'arc', planeNormal, points: [[20, 0, 0], [14.142135623730951, 11.313708498984761, 8.485281374238571], [0, 16, 12]] };
const tiltVector = ([x, y, z]) => [x, 0.8 * y - 0.6 * z, 0.6 * y + 0.8 * z];
const add = (a, b) => a.map((value, index) => value + b[index]);
const scale = (vector, factor) => vector.map(value => value * factor);
const cross = ([x, y, z], [a, b, c]) => [y * c - z * b, z * a - x * c, x * b - y * a];
const quarterAngles = [0, Math.PI / 4, Math.PI / 2];

const bandEllipse = {section:'ellipse',sectionWidth:3.2,sectionDepth:1.1};
function rotatePath(angle) {
  const r = angle*Math.PI/180, sin = Math.sin(r), cos = Math.cos(r);
  return ([x,y,z=0]) => [x, y*cos-z*sin, y*sin+z*cos];
}

test('arc bends compare their radius with the in-plane half section, including at collapse', () => useGeometry(hold => {
  const tilt = rotatePath(40);
  const arc = radius => ({...bandEllipse,pathType:'arc',planeNormal:tilt([0,0,1]),
    points:[0,65,130].map(deg=>tilt([radius*Math.cos(deg*Math.PI/180),radius*Math.sin(deg*Math.PI/180)]))});
  for (const radius of [1.4,1.6]) assert.throws(()=>buildCurveSweep(arc(radius),cad),/内弯半径不足/);
  const ok = hold(buildCurveSweep(arc(1.61),cad));
  near(closedSolidVolume(ok),Math.PI*1.6*.55*1.61*130*Math.PI/180,.00001,'small safe bend');
  // The strip's width is out of plane. A 4 mm wide strip is still safe
  // here, but changing only its radial depth to 3 mm is not.
  const band = {...arc(1.4),...strip};
  const good = hold(buildCurveSweep(band,cad));
  near(closedSolidVolume(good),stripArea*1.4*130*Math.PI/180,.001,'strip radial depth');
  assert.throws(()=>buildCurveSweep({...band,sectionDepth:3},cad),/内弯半径不足/);
  const segments = [{type:'line',points:[[1.4,-4],[1.4,0]].map(tilt)},{type:'arc',points:arc(1.4).points}];
  assert.throws(()=>buildCurveSweep({...bandEllipse,pathType:'segments',segments,planeNormal:band.planeNormal},cad),/内弯半径不足/);
}));

test('a local spline fold is checked on the actual fit, including intervals between input points', () => useGeometry(hold => {
  const tilt = rotatePath(68);
  const points = [[0,0],[.32,.02],[3.7,1.1],[7.9,.25],[12,-.22],[17,1.55],[19,3],[25,2.24],[30,1.1],[36,2.1]]
    .map(p=>add(tilt(p),[16,-30,25]));
  const params = {...bandEllipse,pathType:'spline',points,planeNormal:tilt([0,0,1]),tolerance:.001};
  assert.throws(()=>buildCurveSweep(params,cad),/内弯半径不足/);
  for (const changes of [{sectionWidth:.4},{tolerance:.5}]) {
    const safe = hold(buildCurveSweep({...params,...changes},cad));
    assert.ok(closedSolidVolume(safe)>0);
  }
}));

test('swept spans cannot intersect away from the shared seam, even on a single returning arc', async () => {
  const {CadKernel} = await import('../src/cad-kernel.js');
  const kernel = new CadKernel(oc);
  const sweep = params => kernel.rebuild({version:4,documentId:'check-spans',imports:{},features:[
    {id:'s',op:'curveSweep',refs:[],params},
  ]},{headless:true});
  const tilt = rotatePath(55);
  const returning = end => ({...bandEllipse, pathType:'segments',planeNormal:tilt([0,0,1]),segments:[
    {type:'line',points:[[13,-13],[13,0]].map(tilt)},
    {type:'arc',points:[0,end/2,end].map(deg=>{
      const a=deg*Math.PI/180;
      return tilt([13*Math.cos(a),13*Math.sin(a)]);
    })},
  ]});
  const rotate = rotatePath(47);
  const points = [[-10,-6],[10,6],[-10,6],[10,-6]].map(rotate);
  const crossing = {...bandEllipse,pathType:'segments',planeNormal:rotate([0,0,1]),transitionMode:'right',
    segments:points.slice(1).map((p,i)=>({type:'line',points:[points[i],p]}))};
  try {
    await sweep(returning(242));
    const source = kernel.activeShape('s'), saved = source.serialize();
    near(closedSolidVolume(source), Math.PI*1.6*.55*13*(1+242*Math.PI/180), .001, 'major arc material');
    for (const candidate of [returning(345),crossing]) {
      await assert.rejects(sweep(candidate), /接缝外自交/);
      assert.equal(kernel.activeShape('s'), source);
      assert.equal(source.serialize(), saved);
    }
  } finally { kernel.dispose(); }
});

function useGeometry(run) {
  const owned = [];
  const hold = value => { owned.push(value); return value; };
  try { return run(hold); }
  finally { owned.reverse().forEach(value => value.delete()); }
}

function near(actual, expected, tolerance, label) {
  assert.ok(Math.abs(actual - expected) <= tolerance, `${label}: ${actual}, expected ${expected} ± ${tolerance}`);
}

function closedSolidVolume(shape) {
  return useGeometry(hold => {
    assert.equal(shape.solids.map(hold).length, 1);
    const checker = hold(new oc.BRepCheck_Analyzer(shape.wrapped, true, false, false));
    assert.equal(checker.IsValid(), true);
    const shells = Array.from(cad.iterTopo(shape.wrapped, 'shell'), hold);
    assert.ok(shells.length > 0 && shells.every(shell => oc.BRep_Tool.IsClosed(shell)));
    return preciseVolume(shape, oc);
  });
}

function transformShape(shape, transform, hold) {
  const builder = hold(new oc.BRepBuilderAPI_Transform(shape.wrapped, transform.wrapped, false, false));
  return hold(cad.cast(builder.Shape()));
}

function tiltShape(shape, hold) {
  const tilt = hold(new cad.Transformation()).rotate(Math.atan2(0.6, 0.8) * 180 / Math.PI, [0, 0, 0], [1, 0, 0]);
  return transformShape(shape, tilt, hold);
}

function measureSection(shape, { point, tangent, radial }) {
  return useGeometry(hold => {
    const origin = hold(new oc.gp_Pnt(...point));
    const normal = hold(new oc.gp_Dir(...tangent));
    const plane = hold(new oc.gp_Pln(origin, normal));
    const section = ownNativeBoolean(new oc.BRepAlgoAPI_Section(), hold);
    section.Init1(shape.wrapped);
    section.Init2(plane);
    section.SetNonDestructive(true);
    section.Build(hold(new oc.Message_ProgressRange()));
    assert.ok(section.IsDone() && !section.HasErrors(), 'OCCT section failed');

    const world = hold(cad.cast(section.Shape()));
    const toLocal = hold(new cad.Transformation()).coordSystemChange('reference', { origin: point, xDir: radial, zDir: tangent });
    const local = transformShape(world, toLocal, hold);
    const edges = local.edges.map(hold);
    assert.ok(edges.length > 0, 'section must contain curve edges');
    const wire = hold(cad.assembleWire(edges));
    assert.equal(oc.BRep_Tool.IsClosed(wire.wrapped), true);
    const face = hold(cad.makeFace(wire));
    const areaProperties = hold(new oc.GProp_GProps());
    // A section of a swept spline can have highly non-uniform trim parameterization.
    const areaError = oc.BRepGProp.SurfaceProperties(face.wrapped, areaProperties, 1e-9, false);
    assert.ok(Number.isFinite(areaError) && areaError >= 0 && areaError < 1e-5, `section area integration error: ${areaError}`);
    const cornerRadii = edges.filter(edge => edge.geomType === 'CIRCLE').map(edge => {
      const adaptor = hold(new oc.BRepAdaptor_Curve(edge.wrapped));
      return hold(adaptor.Circle()).Radius();
    });

    const bounds = hold(new oc.Bnd_Box());
    oc.BRepBndLib.AddOptimal(local.wrapped, bounds, false, false);
    const lower = hold(bounds.CornerMin());
    const upper = hold(bounds.CornerMax());
    return { radialMm: upper.X() - lower.X(), normalMm: upper.Y() - lower.Y(),
      centerOffsetMm: [(upper.X() + lower.X()) / 2, (upper.Y() + lower.Y()) / 2], areaMm2: areaProperties.Mass(), cornerRadii };
  });
}

function quarterStation(angle, rotate = tiltVector) {
  const radial = [Math.cos(angle), Math.sin(angle), 0];
  return { point: rotate(scale(radial, 20)), tangent: rotate([-Math.sin(angle), Math.cos(angle), 0]), radial: rotate(radial) };
}

function assertSection(section, radialMm, normalMm, areaMm2) {
  near(section.radialMm, radialMm, 0.01, 'radial dimension (mm)');
  near(section.normalMm, normalMm, 0.01, 'path-normal dimension (mm)');
  near(section.areaMm2, areaMm2, 0.01, 'section area (mm²)');
  section.centerOffsetMm.forEach(value => near(value, 0, 0.01, 'section center offset (mm)'));
}

test('tilted quarter arc preserves all three rounded strip sections and analytic volume', t => useGeometry(hold => {
  const shape = hold(buildCurveSweep(tiltedQuarter, cad));
  const control = tiltShape(hold(buildCurveSweep(xyQuarter, cad)), hold);
  const volumeMm3 = closedSolidVolume(shape);
  near(volumeMm3, stripArea * 10 * Math.PI, 0.01, 'quarter arc volume (mm³)');
  near(volumeMm3, closedSolidVolume(control), 0.01, 'rotated control volume (mm³)');

  const sections = quarterAngles.map(angle => {
    const station = quarterStation(angle);
    const actual = measureSection(shape, station);
    const comparison = measureSection(control, station);
    assertSection(actual, 2, 4, stripArea);
    assertSection(comparison, 2, 4, stripArea);
    near(actual.radialMm, comparison.radialMm, 0.01, 'control radial dimension (mm)');
    near(actual.normalMm, comparison.normalMm, 0.01, 'control path-normal dimension (mm)');
    near(actual.areaMm2, comparison.areaMm2, 0.01, 'control section area (mm²)');
    assert.equal(actual.cornerRadii.length, 4);
    actual.cornerRadii.forEach(radius => near(radius, 0.5, 1e-5, 'corner radius (mm)'));
    return { actual, comparison };
  });
  t.diagnostic(JSON.stringify({ volumeMm3, sections }));
}));

test('vertical starting tangent and a translated plane preserve the strip section', t => useGeometry(hold => {
  const offset = [6, -9, 5];
  const rotate = ([x, y, z]) => [x, -z, y];
  const place = point => add(rotate(point), offset);
  const shape = hold(buildCurveSweep({ ...xyQuarter, points: xyQuarter.points.map(place), planeNormal: [0, -3, 0] }, cad));
  const volumeMm3 = closedSolidVolume(shape);
  near(volumeMm3, stripArea * 10 * Math.PI, 0.01, 'vertical start volume (mm³)');
  const sections = quarterAngles.map(angle => {
    const station = quarterStation(angle, rotate);
    const section = measureSection(shape, { ...station, point: add(station.point, offset) });
    assertSection(section, 2, 4, stripArea);
    return section;
  });
  t.diagnostic(JSON.stringify({ volumeMm3, startTangent: [0, 0, 1], sections }));
}));

test('reversed, non-unit plane normal gives the same dimensions and volume', t => useGeometry(hold => {
  const shape = hold(buildCurveSweep({ ...tiltedQuarter, planeNormal: [0, 1.2e308, -1.6e308] }, cad));
  const volumeMm3 = closedSolidVolume(shape);
  near(volumeMm3, stripArea * 10 * Math.PI, 0.01, 'reversed normal volume (mm³)');
  const section = measureSection(shape, quarterStation(Math.PI / 4));
  assertSection(section, 2, 4, stripArea);
  t.diagnostic(JSON.stringify({ volumeMm3, section }));
}));

test('tangent line and tilted arc sweep keep the strip profile on both segments', t => useGeometry(hold => {
  const shape = hold(buildCurveSweep({ ...strip, pathType: 'segments', planeNormal, segments: [
    { type: 'line', points: [[20, -9.6, -7.2], [20, 0, 0]] },
    { type: 'arc', points: tiltedQuarter.points },
  ] }, cad));
  const volumeMm3 = closedSolidVolume(shape);
  near(volumeMm3, stripArea * (12 + 10 * Math.PI), 0.01, 'mixed segment volume (mm³)');
  const line = measureSection(shape, { point: [20, -4.8, -3.6], tangent: [0, 0.8, 0.6], radial: [1, 0, 0] });
  const arc = measureSection(shape, quarterStation(Math.PI / 4));
  assertSection(line, 2, 4, stripArea);
  assertSection(arc, 2, 4, stripArea);
  t.diagnostic(JSON.stringify({ volumeMm3, line, arc }));
}));

test('tilted B-spline strip agrees with the fitted horizontal control after a rigid rotation', t => useGeometry(hold => {
  const horizontal = { ...strip, pathType: 'spline', points: [[0, 0, 0], [8, 0, 0], [17, 4, 0], [28, 11, 0]], tolerance: 0.005 };
  const shape = hold(buildCurveSweep({ ...horizontal, points: horizontal.points.map(tiltVector), planeNormal }, cad));
  const control = tiltShape(hold(buildCurveSweep(horizontal, cad)), hold);
  const centerline = hold(cad.makeBSplineApproximation(horizontal.points, { tolerance: horizontal.tolerance }));
  const lengthMm = hold(cad.measureShapeLinearProperties(centerline)).length;
  const volumeMm3 = closedSolidVolume(shape);
  const controlVolumeMm3 = closedSolidVolume(control);
  near(volumeMm3, stripArea * lengthMm, 0.01, 'spline volume (mm³)');
  near(volumeMm3, controlVolumeMm3, 0.01, 'rotated spline control volume (mm³)');
  const sections = [0, 0.5, 1].map(parameter => {
    const point = tiltVector(hold(centerline.pointAt(parameter)).toTuple());
    const tangent = tiltVector(hold(centerline.tangentAt(parameter)).toTuple());
    const station = { point, tangent, radial: cross(tangent, planeNormal) };
    const actual = measureSection(shape, station);
    const comparison = measureSection(control, station);
    assertSection(actual, 2, 4, stripArea);
    assertSection(comparison, 2, 4, stripArea);
    near(actual.radialMm, comparison.radialMm, 0.01, 'control radial dimension (mm)');
    near(actual.normalMm, comparison.normalMm, 0.01, 'control path-normal dimension (mm)');
    near(actual.areaMm2, comparison.areaMm2, 0.01, 'control section area (mm²)');
    return { parameter, actual, comparison };
  });
  t.diagnostic(JSON.stringify({ lengthMm, volumeMm3, controlVolumeMm3, sections }));
}));

test('legacy XY, explicit XY and tilted ellipses keep the radial width for both major-axis choices', t => useGeometry(hold => {
  const measurements = [];
  for (const [width, depth] of [[4, 2], [2, 4]]) {
    const params = { pathType: 'arc', points: xyQuarter.points, section: 'ellipse', sectionWidth: width, sectionDepth: depth };
    const area = Math.PI * width * depth / 4;
    const xyStation = quarterStation(Math.PI / 4, vector => vector);
    const cases = [
      { label: 'legacyXY', input: params, station: xyStation },
      { label: 'explicitXY', input: { ...params, planeNormal: [0, 0, 1] }, station: xyStation },
      { label: 'tilted', input: { ...params, points: tiltedQuarter.points, planeNormal }, station: quarterStation(Math.PI / 4) },
    ];
    for (const { label, input, station } of cases) {
      const shape = hold(buildCurveSweep(input, cad));
      const volumeMm3 = closedSolidVolume(shape);
      near(volumeMm3, area * 10 * Math.PI, 0.01, `${label} ellipse volume (mm³)`);
      const section = measureSection(shape, station);
      assertSection(section, width, depth, area);
      measurements.push({ label, volumeMm3, section });
    }
  }
  t.diagnostic(JSON.stringify(measurements));
}));

const xyRing = [
  { type: 'arc', points: [[10, 0, 0], [0, 10, 0], [-10, 0, 0]] },
  { type: 'arc', points: [[-10, 0, 0], [0, -10, 0], [10, 0, 0]] },
];

test('chamfered square supports a tilted closed loop and the legacy XY ring', t => useGeometry(hold => {
  const section = { section: 'chamferedSquare', sectionSize: 2, sectionChamfer: 0.5 };
  const area = 4 - 2 * 0.5 ** 2;
  const arc = hold(buildCurveSweep({ ...section, pathType: 'arc', points: tiltedQuarter.points, planeNormal }, cad));
  const arcSection = measureSection(arc, quarterStation(Math.PI / 4));
  assertSection(arcSection, 2, 2, area);
  const arcVolumeMm3 = closedSolidVolume(arc);
  near(arcVolumeMm3, area * 10 * Math.PI, 0.01, 'chamfered square arc volume (mm³)');

  const ringParams = { ...section, pathType: 'segments', closed: true, segments: xyRing };
  const horizontal = hold(buildCurveSweep(ringParams, cad));
  const tiltedSegments = xyRing.map(segment => ({ ...segment, points: segment.points.map(tiltVector) }));
  const tilted = hold(buildCurveSweep({ ...ringParams, segments: tiltedSegments, planeNormal }, cad));
  const xyVolumeMm3 = closedSolidVolume(horizontal);
  const tiltedVolumeMm3 = closedSolidVolume(tilted);
  near(xyVolumeMm3, area * 20 * Math.PI, 0.01, 'legacy ring volume (mm³)');
  near(tiltedVolumeMm3, xyVolumeMm3, 0.01, 'tilted ring volume (mm³)');
  t.diagnostic(JSON.stringify({ arcVolumeMm3, arcSection, xyVolumeMm3, tiltedVolumeMm3 }));
}));

test('legacy round sweep still accepts a non-XY arc and retains its circular section', t => useGeometry(hold => {
  const radius = 0.75;
  const area = Math.PI * radius ** 2;
  const shape = hold(buildCurveSweep({ pathType: 'arc', points: tiltedQuarter.points, radius }, cad));
  const volumeMm3 = closedSolidVolume(shape);
  near(volumeMm3, area * 10 * Math.PI, 0.01, 'legacy round volume (mm³)');
  const section = measureSection(shape, quarterStation(Math.PI / 4));
  assertSection(section, 2 * radius, 2 * radius, area);
  t.diagnostic(JSON.stringify({ volumeMm3, section }));
}));

test('feature placement rotates and translates the locally built tilted sweep once', async t => {
  const [{ CadKernel }, { createReferenceSystem, resolvePlacement }] = await Promise.all([
    import('../src/cad-kernel.js'), import('../src/work-frame.js'),
  ]);
  const params = structuredClone(tiltedQuarter);
  const origin = [13, -7, 11];
  const referenceSystem = createReferenceSystem();
  const placement = resolvePlacement({ version: 1, sourceAnchor: { kind: 'model-origin' },
    frame: { kind: 'snapshot', origin, quaternion: [0, 0, Math.SQRT1_2, Math.SQRT1_2] } }, referenceSystem, 'curveSweep', params);
  const feature = { id: 'strip', op: 'curveSweep', params, placement, refs: [] };
  const kernel = new CadKernel(oc);
  try {
    const result = await kernel.rebuild({ version: 4, documentId: 'tilted-sweep-placement', features: [feature], imports: {}, referenceSystem }, { headless: true });
    assert.equal(result.bodies.length, 1);
    const shape = kernel.activeShape('strip');
    const volumeMm3 = closedSolidVolume(shape);
    near(volumeMm3, stripArea * 10 * Math.PI, 0.01, 'placed volume (mm³)');
    const turn = ([x, y, z]) => [-y, x, z];
    const expected = quarterStation(Math.PI / 4);
    const point = add(turn(expected.point), origin);
    const section = measureSection(shape, { point, tangent: turn(expected.tangent), radial: turn(expected.radial) });
    assertSection(section, 2, 4, stripArea);
    assert.deepEqual(params, tiltedQuarter);
    t.diagnostic(JSON.stringify({ point, volumeMm3, section }));
  } finally { kernel.dispose(); }
});

test('explicit path plane normal is nonzero, finite, and only applies to supported sweeps', () => {
  assert.throws(() => buildCurveSweep({ ...tiltedQuarter, planeNormal: [0, 0, 0] }, cad), /planeNormal.*零向量/);
  for (const invalid of [null, [0, 1], [0, 1, 2, 3], [0, NaN, 1], [0, 1, Infinity], Array(3)]) {
    assert.throws(() => buildCurveSweep({ ...tiltedQuarter, planeNormal: invalid }, cad), /planeNormal.*三个有限/);
  }
  for (const input of [
    { pathType: 'arc', points: tiltedQuarter.points, radius: 1 },
    { ...strip, pathType: 'spine' },
    { ...strip, pathType: 'sections' },
  ]) {
    assert.throws(() => buildCurveSweep({ ...input, planeNormal }, cad), /planeNormal.*仅适用于/);
  }
  assert.throws(() => buildCurveSweep({ ...tiltedQuarter, planeNormal: undefined }, cad), /同一 XY 平面/);
});

test('coplanarity checks use the normalized normal and identify the offending path point', () => {
  const points = tiltedQuarter.points.map((point, index) => index === 1 ? add(point, scale(planeNormal, 2e-6)) : point);
  const scaledNormal = scale(planeNormal, 0.01);
  for (const pathType of ['arc', 'spline']) {
    assert.throws(() => buildCurveSweep({ ...tiltedQuarter, pathType, points, planeNormal: scaledNormal }, cad), /第 2 个路径点偏离 planeNormal/);
  }
  assert.throws(() => buildCurveSweep({ ...strip, pathType: 'segments', planeNormal, segments: [
    { type: 'line', points: [[20, -9.6, -7.2], [20, 0, 0]] },
    { type: 'arc', points },
  ] }, cad), /第 2 段第 2 点偏离 planeNormal/);
  assert.throws(() => buildCurveSweep({ ...strip, pathType: 'segments', planeNormal, transitionMode: 'right', segments: [
    { type: 'line', points: [[0, 0, 0], [8, 0, 0]] },
    { type: 'line', points: [[8, 0, 0], [8, 4, 3]] },
    { type: 'line', points: [[8, 4, 3], [16, 4, 3.01]] },
  ] }, cad), /第 3 段第 2 点偏离 planeNormal/);
});

test('explicit plane keeps closed-path and transformed sharp-corner restrictions', () => {
  const openSegments = [
    { type: 'line', points: [[0, 0, 0], [20, 0, 0]] },
    { type: 'line', points: [[20, 0, 0], [20, 8, 6]] },
  ];
  const params = { ...strip, pathType: 'segments', planeNormal };
  assert.throws(() => buildCurveSweep({ ...tiltedQuarter, closed: true }, cad), /closed:true 只用于分段路径/);
  assert.throws(() => buildCurveSweep({ ...params, segments: openSegments, closed: true }, cad), /闭合路径首尾端点不连续/);
  assert.throws(() => buildCurveSweep({ ...params, planeNormal: [0, 0, 1], segments: xyRing }, cad), /必须开放/);
  assert.throws(() => buildCurveSweep({ ...params, segments: openSegments, transitionMode: 'transformed' }, cad), /切向不连续/);
});
