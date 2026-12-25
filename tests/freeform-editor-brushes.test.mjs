import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import init from 'replicad-opencascadejs';
import { CadKernel } from '../src/cad-kernel.js';
import { SUBD_EXAMPLE } from '../src/subd-contract.js';
import { applySubdBrushes } from '../src/subd-brushes.js';

test('mirror replays in one pass and reflects directions about an offset plane', () => {
  const input = structuredClone(SUBD_EXAMPLE.cage);
  input.vertices = input.vertices.map(([x, y, z]) => [x + 2, y, z]);
  const brushes = [{ mode: 'move', centerMm: [12, -10, 10], radiusMm: 5, deltaMm: [1, 2, 3], mirror: { axis: 'x', offsetMm: 2 } }];
  const result = applySubdBrushes(input, brushes);
  assert.deepEqual(result.vertices[4], [-9, -8, 13]);
  assert.deepEqual(result.vertices[5], [13, -8, 13]);
  assert.deepEqual(result.brushReport[0].mirroredCenterMm, [-8, -10, 10]);
  assert.equal(result.brushReport[0].affectedControlPoints, 2);
  assert.deepEqual(result, applySubdBrushes(input, brushes));
  assert.deepEqual(input.vertices[5], [12, -10, 10]);

  const seamCage = structuredClone(input);
  seamCage.vertices[4][0] = 2;
  const seam = applySubdBrushes(seamCage, [{ ...brushes[0], centerMm: [3, -10, 10], radiusMm: 4 }]);
  assert.equal(seam.vertices[4][0], 2, 'equal reflected influences leave a vertex on the symmetry plane');
  assert.ok(seam.vertices[4][1] > seamCage.vertices[4][1], 'equal influences retain the tangential component');
});

test('flatten removes the normal offset while pinch contracts toward its radial center', () => {
  const cage = structuredClone(SUBD_EXAMPLE.cage);
  cage.creases = [{ edge: [4, 5], sharpness: 0.8 }];
  const flatten = { mode: 'flatten', centerMm: [0, 0, 9], radiusMm: 16, planeNormal: [0, 0, 4], strength: 0.5,
    protectCreaseVertices: true, protectVertexIds: [6] };
  const flat = applySubdBrushes(cage, [flatten]);
  assert.deepEqual(flat.vertices.slice(4, 7), cage.vertices.slice(4, 7));
  assert.deepEqual(flat.vertices[7].slice(0, 2), [-10, 10]);
  assert.ok(flat.vertices[7][2] < 10 && flat.vertices[7][2] > 9);
  assert.equal(flat.brushReport[0].protectedInRange, 3);
  const pinched = applySubdBrushes(cage, [{ mode: 'pinch', centerMm: [0, 0, 10], radiusMm: 16, strength: 0.5 }]);
  assert.ok(Math.abs(pinched.vertices[7][0]) < 10 && Math.abs(pinched.vertices[7][1]) < 10);
  assert.equal(pinched.vertices[7][2], 10);
  assert.throws(() => applySubdBrushes(cage, [{ ...flatten, planeNormal: [0, 0, 0] }]), /非零平面法向/);
});

test('mirrored flatten/pinch displacement preserves a valid precise BRep', async () => {
  const params = structuredClone(SUBD_EXAMPLE);
  const brushes = [
    { mode: 'flatten', centerMm: [10, -10, 9.85], radiusMm: 5, planeNormal: [0, 0, 1], strength: 0.4, mirror: { axis: 'x' } },
    { mode: 'pinch', centerMm: [9.8, -10, 10], radiusMm: 5, strength: 0.35, mirror: { axis: 'x' } },
  ];
  const result = applySubdBrushes(params.cage, brushes);
  const oc = await init({ wasmBinary: fs.readFileSync(new URL('../node_modules/replicad-opencascadejs/dist/replicad_single.wasm', import.meta.url)) });
  const kernel = new CadKernel(oc);
  try {
    // Incorporate the displaced cage into a normal SubD feature. Public brush fields are registered by the integration branch.
    const features = [{ id: 'subd', op: 'subdBody', params: { ...params, cage: {
      vertices: result.vertices, faces: result.faces, creases: result.creases,
    } }, refs: [] }];
    const body = (await kernel.rebuild({ version: 2, features, imports: {} })).bodies[0];
    assert.equal(body.solidCount, 1);
    assert.ok(body.subdApproximation.volumeRelativeError < 0.02);
    assert.equal(body.subdApproximation.representation, 'sewn-occt-bspline-faces');
    assert.ok(Math.abs(body.bounds.max[0] + body.bounds.min[0]) < 1e-3);
    console.log(JSON.stringify({ solidCount: body.solidCount, bounds: body.bounds, volumeMm3: body.volume, brushReport: result.brushReport }));
  } finally {
    kernel.dispose();
  }
});