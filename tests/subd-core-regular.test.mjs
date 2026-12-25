import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import init from 'replicad-opencascadejs';
import * as cad from 'replicad';
import { buildSubdBRep } from '../src/subd-brep.js';
import { SUBD_EXAMPLE } from '../src/subd-contract.js';
import { makeCatmullClarkSampler, validateSubdCage } from '../src/subd-catmark.js';
import { regularPatch, regularControlIndices } from '../src/geometry/freeform-core/regular.js';
import { makeSurface } from '../src/workbench/bspline-solid.js';
import { diagnoseSurface } from '../src/surface-repair.js';

const oc = await init({ wasmBinary: fs.readFileSync(new URL('../node_modules/replicad-opencascadejs/dist/replicad_single.wasm', import.meta.url)) });
cad.setOC(oc);

function torus() {
  const vertices = [], faces = [];
  const id = (i, j) => (i % 6) * 6 + j % 6;
  for (let i = 0; i < 6; i++) for (let j = 0; j < 6; j++) {
    const u = i * Math.PI / 3, v = j * Math.PI / 3, r = 12 + 4 * Math.cos(v);
    vertices.push([r * Math.cos(u), r * Math.sin(u), 3 * Math.sin(v)]);
    faces.push([id(i,j), id(i+1,j), id(i+1,j+1), id(i,j+1)]);
  }
  return { vertices, faces };
}
const close = (a, b, tolerance = 1e-11) => assert.ok(Math.hypot(...a.map((x, i) => x - b[i])) < tolerance, `${a} vs ${b}`);
function at(surface, u, v) {
  const p = surface.Value(u, v);
  try { return [p.X(), p.Y(), p.Z()]; } finally { p.delete(); }
}

test('regular net follows U,V even around the wrap and excludes an incident fractional crease', () => {
  const t = torus();
  assert.deepEqual(regularControlIndices(validateSubdCage(t), 0), [
    [35, 30, 31, 32], [5, 0, 1, 2], [11, 6, 7, 8], [17, 12, 13, 14]
  ]);
  const creased = validateSubdCage({ ...t, creases: [{ edge: [0, 5], sharpness: .25 }] });
  assert.equal(regularPatch(creased, 0), null);
  assert.ok(regularPatch(creased, 14));
  assert.equal(regularPatch(validateSubdCage(SUBD_EXAMPLE.cage), 0), null);
});

test('bicubic OCCT poles, orientation, affine transforms and reversed shared boundaries', () => {
  const input = torus(), cage = validateSubdCage(input);
  const sampler = makeCatmullClarkSampler(cage, 3);
  const affine = ([x,y,z]) => [3 + .25 * y, 2 + .25 * x, .25 * z - 1];
  const mirrored = validateSubdCage({
    vertices: input.vertices.map(affine), faces: input.faces.map(([a,b,c,d]) => [a,d,c,b])
  });
  const patch = regularPatch(cage, 0);
  const surface = makeSurface(cad, patch), next = makeSurface(cad, regularPatch(cage, 6));
  const transformed = makeSurface(cad, regularPatch(mirrored, 0));
  const p = new oc.gp_Pnt(), du = new oc.gp_Vec(), dv = new oc.gp_Vec();
  try {
    assert.equal(surface.UDegree(), 3);
    assert.equal(surface.VDegree(), 3);
    for (const u of [0, .0625, .375, 1]) for (const v of [0, .25, .8125, 1]) {
      const xyz = sampler.limitVertex(0, u, v);
      close(at(surface, u, v), xyz);
      close(at(transformed, v, u), affine(xyz));
      close(at(surface, 1, v), at(next, 0, v));
    }
    surface.D1(0, 0, p, du, dv);
    assert.ok(du.Y() > 0 && dv.Z() > 0 && du.Y() * dv.Z() - du.Z() * dv.Y() > 0);
    for (let i = 0; i < 4; i++) close(patch.poles[3][i], regularPatch(cage, 6).poles[0][i]);
  } finally { [p,du,dv,surface,next,transformed].forEach(x => x.delete()); }
});

test('closed four-valent torus uses only exact patches and independently measures every sewn face', () => {
  const start = performance.now();
  const solid = buildSubdBRep({ cage: torus(), sampleDepth: 4, conversionMode: 'exactRegular' }, cad);
  const buildMs = performance.now() - start;
  const check = new oc.BRepCheck_Analyzer(solid.wrapped, true, false, false);
  const bounds = solid.boundingBox;
  try {
    const report = solid.subdApproximation, d = report.finalSurfaceDeviation;
    const topology = diagnoseSurface(solid, cad);
    console.log(JSON.stringify({ buildMs, bounds: bounds.bounds, topology, ...report }));
    const { seams, intersectionScreen, ...conversion } = report.conversion;
    assert.equal(intersectionScreen.normalSamples, 36 * 81);
    assert.equal(intersectionScreen.nonIncidentPairs, 486);
    assert.equal(intersectionScreen.globalSelfIntersectionCertified, false);
    assert.equal(seams.seamCount, 72);
    assert.equal(seams.mixedSeamCount, 0);
    assert.equal(seams.sampleCount, 1224);
    assert.equal(seams.maxMixedNormalDeg, null);
    assert.ok(seams.maxGapMm < 1e-10 && seams.maxNormalDeg < 1e-8);
    assert.deepEqual(conversion, { version: 1, mode: 'exactRegular', regularPatchCount: 36,
      exactPatchCount: 36, fittedPatchCount: 0, fallbackPatchCount: 0, fallbackReason: null });
    assert.ok(check.IsValid());
    assert.equal(topology.solids, 1);
    assert.equal(topology.faces, 36);
    assert.equal(topology.edges, 72);
    assert.equal(topology.freeEdges + topology.multipleEdges, 0);
    assert.equal(d.sampleCount, 576);
    assert.equal(d.failedSamples, 0);
    assert.ok(d.maxDeviation < 1e-8);
    assert.ok(report.volumeRelativeError < .02);
  } finally { bounds.delete(); check.delete(); solid.delete(); }
});
