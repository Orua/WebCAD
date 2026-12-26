import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import init from 'replicad-opencascadejs';
import * as cad from 'replicad';
import { buildSubdBRep } from '../src/subd-brep.js';
import { SUBD_EXAMPLE } from '../src/subd-contract.js';
import { CadKernel } from '../src/cad-kernel.js';
import { measureExact, reopenStep, surfaceEvidence } from './freeform-exchange.mjs';
import { diagnoseSurface } from '../src/surface-repair.js';

const oc = await init({ wasmBinary: fs.readFileSync(new URL('../node_modules/replicad-opencascadejs/dist/replicad_single.wasm', import.meta.url)) });
cad.setOC(oc);

function fiveValent() {
  const vertices = [[.3,0,6],[0,0,-6]], faces = [];
  const id = i => 2 + i % 10;
  for (let i = 0; i < 10; i++) {
    vertices.push([6*Math.cos(i*Math.PI/5),5*Math.sin(i*Math.PI/5),i%2 ? -1 : 1]);
    if (!(i % 2)) faces.push([0,id(i),id(i+1),id(i+2)], [1,id(i+3),id(i+2),id(i+1)]);
  }
  return { vertices, faces };
}

function verify(cage) {
  const start = performance.now(), rss = process.memoryUsage().rss;
  const solid = buildSubdBRep({ cage, conversionMode:'adaptive', fittingTolerance:.004 }, cad);
  const buildMs = performance.now()-start, rssDelta = process.memoryUsage().rss-rss;
  const check = new oc.BRepCheck_Analyzer(solid.wrapped, true, false, false);
  try {
    const report = solid.subdApproximation, d = report.finalSurfaceDeviation;
    const c = report.conversion, a = c.adaptive;
    const topology = diagnoseSurface(solid, cad);
    console.log(JSON.stringify({ buildMs, rssDelta, topology, ...report }));
    assert.ok(check.IsValid());
    assert.equal(topology.solids, 1);
    assert.equal(topology.faces, cage.faces.length);
    assert.equal(topology.freeEdges + topology.multipleEdges, 0);
    assert.ok(report.volumeRelativeError < .02);
    assert.equal(a.status, 'accepted');
    assert.equal(c.fallbackReason, null);
    assert.equal(a.initialGrid, 9);
    assert.ok(a.maxGrid > 9 && a.maxGrid <= 17);
    assert.ok(a.refinedPatchCount > 0 && a.addedStations > 0);
    assert.ok(a.addedStations < (17**2 - 9**2) * cage.faces.length);
    assert.equal(d.fitGridOverlap, 0);
    assert.equal(d.sampleCount, cage.faces.length * 64);
    assert.equal(d.sampleCount, a.before.sampleCount);
    assert.equal(d.failedSamples + a.before.failedSamples, 0);
    assert.ok(d.maxDeviation <= .004 && d.maxDeviation < a.before.maxDeviation);
    assert.ok(d.rmsDeviation < a.before.rmsDeviation);
    assert.equal(d.maxDeviation, a.after.maxDeviation);
    assert.ok(c.tangentPlanes.maxAfterDeg < 1e-8);
    assert.ok(a.after.maxNormalDeg <= a.before.maxNormalDeg);
    assert.ok(c.seams.maxGapMm < 1e-9);
    assert.equal(c.intersectionScreen.singleCharts.status, 'screened');
    assert.equal(c.intersectionScreen.singleCharts.checkedCharts, topology.faces);
    assert.equal(c.intersectionScreen.globalSelfIntersectionCertified, false);
    const contacts = c.seams.sewnTopology.incidentContacts;
    assert.equal(contacts.edgePairs, topology.edges);
    assert.equal(contacts.vertexPairs, cage.faces.length === 10 ? 10 : 0);
  } finally { check.delete(); solid.delete(); }
}

test('adaptive local interpolation near two five-valent stars', () => verify(fiveValent()));
test('adaptive local interpolation near three-valent corners', () => verify(SUBD_EXAMPLE.cage));

test('a five-station cage is refined before applying the final volume gate',()=>{
  const {cage}=SUBD_EXAMPLE;
  const solid=buildSubdBRep({cage,conversionMode:'adaptive',sampleDepth:3,fitGrid:5,fittingTolerance:.05},cad);
  try {
    const {conversion:{adaptive},volumeRelativeError,finalSurfaceDeviation}=solid.subdApproximation;
    assert.equal(adaptive.status,'accepted');
    assert.equal(adaptive.initialGrid,5);
    assert.ok(adaptive.refinedPatchCount>0 && adaptive.maxGrid<=17);
    assert.ok(adaptive.before.volumeRelativeError>=.02);
    assert.equal(adaptive.after.volumeRelativeError,volumeRelativeError);
    assert.ok(volumeRelativeError<.02 && finalSurfaceDeviation.maxDeviation<=.05);
  } finally {solid.delete();}
});

test('an opened refinement shell retains the verified original surface without a tolerance change', () => {
  const tolerances = [], runtime = Object.create(oc);
  runtime.BRepBuilderAPI_Sewing = function(...args) {
    const sewing = new oc.BRepBuilderAPI_Sewing(...args);
    tolerances.push(args[0]);
    if (tolerances.length === 2) {
      const add = sewing.Add.bind(sewing);
      let count = 0;
      sewing.Add = face => { if (++count < 6) add(face); };
    }
    return sewing;
  };
  // The original error is inside the tolerance but above its refinement trigger.
  const solid = buildSubdBRep({ cage:SUBD_EXAMPLE.cage, conversionMode:'adaptive', fittingTolerance:.006 },
    { ...cad, getOC: () => runtime });
  try {
    const { conversion, finalSurfaceDeviation: d } = solid.subdApproximation;
    assert.equal(conversion.adaptive.status, 'fallback');
    assert.match(conversion.fallbackReason, /自由边/);
    assert.equal(conversion.fallbackPatchCount, 6);
    assert.equal(conversion.adaptive.before.maxDeviation, d.maxDeviation);
    assert.ok(d.maxDeviation <= .006 && d.maxDeviation > .003);
    assert.deepEqual(tolerances, [.02,.02]);
    const result = diagnoseSurface(solid, cad);
    assert.equal(result.solids, 1);
    assert.equal(result.freeEdges + result.multipleEdges, 0);
  } finally { solid.delete(); }
});

test('incomplete projections cannot be accepted by a fallback or hide fatal kernel failures', () => {
  const runtime = Object.create(oc), params = { cage:SUBD_EXAMPLE.cage, conversionMode:'adaptive' };
  runtime.BRepExtrema_DistShapeShape = function() { throw new Error('Projection unavailable'); };
  const adapter = { ...cad, getOC: () => runtime };
  assert.throws(() => buildSubdBRep(params, adapter), error => {
    assert.equal(error.code, 'GEOMETRY_INVALID');
    assert.equal(error.report.conversion.adaptive.status, 'fallback');
    assert.equal(error.report.conversion.adaptive.before.failedSamples, 384);
    assert.equal(error.report.finalSurfaceDeviation.failedSamples, 384);
    assert.equal(error.report.finalSurfaceDeviation.maxDeviation, null);
    return true;
  });
  const fatal = new WebAssembly.RuntimeError('memory access out of bounds');
  runtime.BRepExtrema_DistShapeShape = function() { throw fatal; };
  assert.throws(() => buildSubdBRep(params, adapter), error => error === fatal);
});

test('sufficient resolution skips refinement and the original subdivision budget still applies', async () => {
  const { refineCatmullClark } = await import('../src/subd-catmark.js');
  const params = { cage:SUBD_EXAMPLE.cage, conversionMode:'adaptive' };
  const solid = buildSubdBRep(params, cad);
  try {
    const a = solid.subdApproximation.conversion.adaptive;
    assert.equal(a.status, 'within-tolerance');
    assert.equal(a.addedStations, 0);
    assert.equal(a.after, null);
  } finally { solid.delete(); }
  assert.throws(() => buildSubdBRep({ ...params, cage:refineCatmullClark(params.cage,1), sampleDepth:6 }, cad),
    { code:'SIZE_LIMIT' });
});

test('adaptive mode rejects nonfinite OCCT area in both passes with the original reason', () => {
  const adapter = { ...cad, measureArea: () => Number.NaN };
  const params = { cage:SUBD_EXAMPLE.cage, conversionMode:'adaptive' };
  assert.throws(() => buildSubdBRep(params, adapter), error => {
    assert.equal(error.code, 'GEOMETRY_INVALID');
    assert.equal(error.report.conversion.adaptive.status, 'fallback');
    assert.match(error.report.conversion.fallbackReason, /invalid SubD mass properties/);
    assert.match(error.message, /fallback failed/);
    return true;
  });
});

test('the accepted adaptive solid survives independent STEP import with its measured seam quality', async () => {
  const kernel = new CadKernel(oc);
  const recipe = { version:2, imports:{}, features:[{ id:'stars', op:'subdBody', refs:[],
    params:{ cage:fiveValent(), conversionMode:'adaptive', fittingTolerance:.004 } }] };
  try {
    const start = performance.now(), initial = await kernel.rebuild(recipe);
    const buildMs = performance.now() - start, body = initial.bodies[0];
    const { adaptive, intersectionScreen } = body.subdApproximation.conversion;
    assert.equal(intersectionScreen.singleCharts.checkedCharts, 10);
    assert.equal(adaptive.status, 'accepted');
    const replayStart = performance.now(), replay = await kernel.rebuild(structuredClone(recipe));
    const repeatMs = performance.now() - replayStart;
    assert.equal(replay.perFeatureMs[0].reused, true);
    assert.equal(replay.bodies[0].positions, body.positions);
    const shape = kernel.activeShape('stars');
    const before = measureExact(kernel, shape);
    before.seams = surfaceEvidence(shape, before.edgeCount);
    const exportStart = performance.now(), bytes = (await kernel.export('step')).data;
    const writeMs = performance.now() - exportStart, readStart = performance.now();
    const after = await reopenStep(bytes, { inspectSeams:true });
    const readMs = performance.now() - readStart;
    const boundsDeltaMm = Math.max(...['min','max'].flatMap(side =>
      before.bounds[side].map((value, i) => Math.abs(value - after.bounds[side][i]))));
    const volumeDelta = Math.abs(after.volume / before.volume - 1), areaDelta = Math.abs(after.area / before.area - 1);
    console.log(JSON.stringify({ before, after, volumeDelta, areaDelta, boundsDeltaMm, buildMs, repeatMs, writeMs, readMs,
      bytes:bytes.length, adaptive }));
    for (const model of [before,after]) {
      assert.ok(model.valid && model.closed);
      assert.equal(model.solidCount, 1);
      assert.equal(model.shellCount, 1);
      assert.equal(model.faceCount, 10);
      assert.equal(model.edgeCount, 20);
      assert.ok(model.surfaces.every(t => /BSPLINE/.test(t)));
      assert.equal(model.seams.missing, 0);
      assert.equal(model.seams.valid, model.edgeCount * 11);
      assert.ok(model.seams.gap < 1e-6);
    }
    assert.deepEqual(after.surfaces, before.surfaces);
    assert.ok(volumeDelta < 1e-5 && areaDelta < 1e-5 && boundsDeltaMm < .01);
    assert.ok(Math.abs(after.seams.angle - before.seams.angle) < 1e-4);
    assert.ok(Math.abs(after.seams.curvature - before.seams.curvature) < 1e-5);
  } finally { kernel.dispose(); }
});
