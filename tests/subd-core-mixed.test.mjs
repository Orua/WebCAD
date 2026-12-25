import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import init from 'replicad-opencascadejs';
import * as cad from 'replicad';
import { screenPatchIntersections } from '../src/geometry/freeform-core/intersections.js';
import { makePatchFace } from '../src/geometry/freeform-core/regular.js';
import { buildSubdBRep } from '../src/subd-brep.js';
import { SUBD_EXAMPLE } from '../src/subd-contract.js';
import { diagnoseSurface } from '../src/surface-repair.js';
import { makeCatmullClarkSampler } from '../src/subd-catmark.js';

const oc = await init({ wasmBinary: fs.readFileSync(new URL('../node_modules/replicad-opencascadejs/dist/replicad_single.wasm', import.meta.url)) });
cad.setOC(oc);

function warpedBox() {
  const vertices = [], faces = [], ids = new Map();
  const { cage } = SUBD_EXAMPLE;
  for (const face of cage.faces) {
    const [a,b,,d] = face.map(i => cage.vertices[i]);
    const at = (i,j) => {
      const xyz = a.map((x,k) => (3*x + i*(b[k]-x) + j*(d[k]-x)) * .3);
      const key = xyz.join(',');
      if (!ids.has(key)) {
        ids.set(key, vertices.length);
        const [x,y,z] = xyz;
        vertices.push([x,y,z + .012*x*y]);
      }
      return ids.get(key);
    };
    for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) faces.push([at(i,j),at(i+1,j),at(i+1,j+1),at(i,j+1)]);
  }
  return { vertices, faces };
}

test('warped mixed cage retains exact patches, measures every seam and closes one solid', () => {
  const cage = warpedBox();
  const solid = buildSubdBRep({ cage, sampleDepth: 4, fitGrid: 10, conversionMode: 'exactRegular' }, cad);
  const check = new oc.BRepCheck_Analyzer(solid.wrapped, true, false, false);
  try {
    const topology = diagnoseSurface(solid, cad);
    const { conversion: c, finalSurfaceDeviation: d } = solid.subdApproximation;
    console.log(JSON.stringify({ topology, ...solid.subdApproximation }));
    assert.ok(check.IsValid());
    assert.equal(topology.solids, 1);
    assert.equal(topology.freeEdges + topology.multipleEdges, 0);
    assert.equal(topology.faces, 54);
    assert.equal(c.fallbackReason, null);
    assert.equal(c.exactPatchCount, 30);
    assert.equal(c.fittedPatchCount, 24);
    assert.equal(c.fallbackPatchCount, 0);
    assert.equal(c.interpolationGrid, 9);
    assert.equal(c.seams.seamCount, 108);
    assert.equal(c.seams.mixedSeamCount, 48);
    assert.equal(c.seams.sampleCount, 108 * 17);
    assert.ok(c.seams.maxGapMm < 1e-10);
    assert.ok(c.seams.maxMixedNormalDeg < 1);
    assert.equal(d.fitGridOverlap, 0);
    assert.equal(d.failedSamples, 0);
    assert.ok(d.maxDeviation < .02);
  } finally { check.delete(); solid.delete(); }
});

test('17x17 interpolation at depth 3 uses exact independent cell centers inside the existing budget', () => {
  const cage = SUBD_EXAMPLE.cage;
  const solid = buildSubdBRep({ cage, sampleDepth: 3, fitGrid: 17, conversionMode: 'exactRegular' }, cad);
  try {
    const { conversion, finalSurfaceDeviation: d } = solid.subdApproximation;
    assert.equal(conversion.interpolationGrid, 17);
    assert.equal(d.fitGridOverlap, 0);
    assert.equal(d.sampleCount, 96);
    assert.equal(d.failedSamples, 0);
    const { patchIndex, u, v, reference } = d.worstPoint;
    const point = makeCatmullClarkSampler(cage, 4).limitVertex(patchIndex, u, v);
    assert.ok(Math.hypot(...point.map((x,i) => x - reference[i])) < 1e-11);
  } finally { solid.delete(); }
});

test('a failed OCCT sewing candidate reverts to the original cage at unchanged tolerances', () => {
  const params = SUBD_EXAMPLE, tolerances = [];
  function Sewing(...args) {
    const sewing = new oc.BRepBuilderAPI_Sewing(...args);
    tolerances.push(args[0]);
    // Inject an open shell only in the candidate. OCCT performs both sewings.
    if (tolerances.length === 1) {
      const add = sewing.Add.bind(sewing);
      let added = 0;
      sewing.Add = face => { if (++added < params.cage.faces.length) add(face); };
    }
    return sewing;
  }
  const testOC = Object.create(oc);
  testOC.BRepBuilderAPI_Sewing = Sewing;
  const original = buildSubdBRep(params, cad);
  const result = buildSubdBRep({ ...params, conversionMode: 'exactRegular' }, { ...cad, getOC: () => testOC });
  try {
    const { conversion, ...rest } = result.subdApproximation;
    assert.deepEqual(tolerances, [params.sewingTolerance, params.sewingTolerance]);
    assert.match(conversion.fallbackReason, /自由边/);
    assert.equal(conversion.fallbackPatchCount, 6);
    assert.deepEqual(rest, original.subdApproximation);
  } finally { original.delete(); result.delete(); }
});

test('nonincident crossing surfaces are rejected by a real OCCT section', () => {
  const cage = { faces: [[0,1,2,3], [4,5,6,7]] };
  const plane = xyz => ({ uKnots: [0,0,1,1], vKnots: [0,0,1,1], uDegree: 1, vDegree: 1,
    poles: [-1,1].map(u => [-1,1].map(v => xyz(u,v))) });
  const patches = [plane((u,v) => [u,v,0]), plane((u,v) => [0,u,v])];
  const faces = patches.map(patch => makePatchFace(cad, patch, 1e-7));
  try {
    assert.throws(() => screenPatchIntersections(cage, patches, faces, cad), /self-intersection between nonincident patches 0,1/);
  } finally { faces.forEach(face => face.delete()); }
});
