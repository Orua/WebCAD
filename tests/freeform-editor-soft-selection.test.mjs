import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import init from 'replicad-opencascadejs';
import { CadKernel } from '../src/cad-kernel.js';
import { SUBD_EXAMPLE } from '../src/subd-contract.js';
import { prepareSoftCageMove, softCageWeights } from '../src/modeling/freeform-editor/soft-selection.js';

test('soft selection gives selected points full weight and nearby unpinned points bounded falloff', () => {
  const points = [[0, 0, 0], [1, 0, 0], [2, 0, 0], [3, 0, 0], [4, 0, 0]];
  const options = { radiusMm: 4, strength: 0.5, protectVertexIds: [2] };
  assert.deepEqual(softCageWeights(points, [0, 2], { ...options, falloff: 'linear' }), [1, 0.375, 0, 0.125, 0]);
  assert.deepEqual(softCageWeights(points, [0, 2], { ...options, falloff: 'smooth' }), [1, 0.421875, 0, 0.078125, 0]);
  assert.deepEqual(softCageWeights(points, [2], options), [0, 0, 0, 0, 0]);
  assert.throws(() => softCageWeights(points, [0], { ...options, radiusMm: 0 }), /半径/);
});

test('normal drag recomputes from the original gesture positions and protects pinned control points', () => {
  const cage = structuredClone(SUBD_EXAMPLE.cage);
  const selection = prepareSoftCageMove(cage, [6], { radiusMm: 25, strength: 0.8, alongNormals: true, protectVertexIds: [5] });
  assert.ok(selection.primaryDirection.every(n => Math.abs(n - 1 / Math.sqrt(3)) < 1e-12));
  const half = selection.move({ distanceMm: 0.5 });
  const full = selection.move({ distanceMm: 1 });
  assert.deepEqual(full, selection.move({ distanceMm: 1 }));
  assert.deepEqual(cage, SUBD_EXAMPLE.cage);
  assert.deepEqual(full[5], cage.vertices[5]);
  assert.deepEqual(full[0], cage.vertices[0]);
  assert.ok(full[2][2] < cage.vertices[2][2], 'neighbor follows its own outward normal');
  assert.ok(Math.abs(2 * (half[6][2] - cage.vertices[6][2]) - (full[6][2] - cage.vertices[6][2])) < 1e-12);
});

test('normal soft selection remains a single precise SubD body through the real kernel', async () => {
  const params = structuredClone(SUBD_EXAMPLE);
  const prepared = prepareSoftCageMove(params.cage, [6], { radiusMm: 25, strength: 0.75, alongNormals: true, protectVertexIds: [5] });
  const vertices = prepared.move({ distanceMm: 0.65 });
  const oc = await init({ wasmBinary: fs.readFileSync(new URL('../node_modules/replicad-opencascadejs/dist/replicad_single.wasm', import.meta.url)) });
  const kernel = new CadKernel(oc);
  try {
    const features = [{ id: 'subd', op: 'subdBody', params, refs: [] }];
    const baseline = (await kernel.rebuild({ version: 2, features, imports: {} })).bodies[0];
    features[0].params = { ...params, cage: { ...params.cage, vertices } };
    const body = (await kernel.rebuild({ version: 2, features, imports: {} })).bodies[0];
    assert.equal(body.solidCount, 1);
    assert.equal(body.subdApproximation.representation, 'sewn-occt-bspline-faces');
    assert.ok(body.volume > baseline.volume);
    assert.ok(body.subdApproximation.volumeRelativeError < 0.02);
    console.log(JSON.stringify({
      affectedIds: prepared.weights.flatMap((weight, id) => weight > 0 ? [id] : []),
      solidCount: body.solidCount,
      volumeBeforeMm3: baseline.volume,
      volumeAfterMm3: body.volume,
      referenceError: body.subdApproximation.volumeRelativeError,
    }));
  } finally {
    kernel.dispose();
  }
});