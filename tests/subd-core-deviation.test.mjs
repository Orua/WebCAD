import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import init from 'replicad-opencascadejs';
import * as cad from 'replicad';
import { buildSubdBRep } from '../src/subd-brep.js';
import { SUBD_EXAMPLE } from '../src/subd-contract.js';
import { makeCatmullClarkSampler } from '../src/subd-catmark.js';
import { diagnoseSurface } from '../src/surface-repair.js';
import { measureFinalDeviation } from '../src/geometry/freeform-core/final-deviation.js';

const oc = await init({ wasmBinary: fs.readFileSync(new URL('../node_modules/replicad-opencascadejs/dist/replicad_single.wasm', import.meta.url)) });
cad.setOC(oc);

test('default sewn SubD measures off-grid limit witnesses on the corresponding final faces', () => {
  const start = performance.now(), initial = process.memoryUsage();
  const solid = buildSubdBRep({ cage: SUBD_EXAMPLE.cage }, cad);
  const buildMs = performance.now() - start, rssDelta = process.memoryUsage().rss - initial.rss;
  const check = new oc.BRepCheck_Analyzer(solid.wrapped, true, false, false);
  const bounds = solid.boundingBox;
  try {
    const report = solid.subdApproximation, d = report.finalSurfaceDeviation;
    const topology = diagnoseSurface(solid, cad);
    console.log(JSON.stringify({ buildMs, rssDelta, bounds: bounds.bounds, topology, ...report }));
    assert.equal(check.IsValid(), true);
    assert.equal(topology.solids, 1);
    assert.equal(topology.freeEdges + topology.multipleEdges, 0);
    assert.equal(report.fitGrid, 9);
    assert.equal(d.fitGridOverlap, 0);
    assert.equal(d.sampleCount, 6 * 16);
    assert.equal(d.failedSamples, 0);
    assert.ok(0 < d.meanDeviation && d.meanDeviation <= d.rmsDeviation && d.rmsDeviation <= d.maxDeviation);
    assert.notEqual(d.maxDeviation, report.maxLimitSampleError);
    const w = d.worstPoint;
    assert.ok(Math.abs(Math.hypot(...w.reference.map((x,i) => x - w.nearest[i])) - d.maxDeviation) < 1e-8);
    assert.deepEqual(JSON.parse(JSON.stringify(d)), d);
    assert.ok(report.volumeRelativeError < 0.02);
  } finally { bounds.delete(); check.delete(); solid.delete(); }
});

test('unmatched support never silently measures a different face or reports zero deviation', () => {
  const solid = cad.makeBox([0, 0, 0], [1, 1, 1]);
  const other = cad.makeBox([0, 0, 0], [1, 1, 1]), faces = other.faces;
  try {
    const d = measureFinalDeviation(cad, solid, faces, makeCatmullClarkSampler(SUBD_EXAMPLE.cage, 3), 9);
    assert.equal(d.sampleCount, 0);
    assert.equal(d.failedSamples, 96);
    assert.equal(d.failures.unmatchedPatch, 96);
    assert.equal(d.maxDeviation, null);
    assert.equal(d.rmsDeviation, null);
  } finally { faces.forEach(f => f.delete()); other.delete(); solid.delete(); }
});

test('fatal WASM failures propagate instead of producing a partial measurement report', () => {
  const solid = cad.makeBox([0, 0, 0], [1, 1, 1]), patches = solid.faces;
  const failure = new WebAssembly.RuntimeError('memory access out of bounds');
  const sampler = { levels: 3, limitVertex() { throw failure; } };
  try {
    assert.throws(() => measureFinalDeviation(cad, solid, patches, sampler, 9), error => error === failure);
  } finally { patches.forEach(f => f.delete()); solid.delete(); }
});
