import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import init from 'replicad-opencascadejs';
import * as cad from 'replicad';
import { buildSubdBRep } from '../src/subd-brep.js';
import { SUBD_EXAMPLE } from '../src/subd-contract.js';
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
  } finally { check.delete(); solid.delete(); }
}

test('adaptive local interpolation near two five-valent stars', () => verify(fiveValent()));
test('adaptive local interpolation near three-valent corners', () => verify(SUBD_EXAMPLE.cage));
