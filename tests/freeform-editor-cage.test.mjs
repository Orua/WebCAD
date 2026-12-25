import assert from 'node:assert/strict';
import test from 'node:test';
import fs from 'node:fs';
import init from 'replicad-opencascadejs';
import { SUBD_EXAMPLE } from '../src/subd-contract.js';
import {
  cageBrushPreview,
  cageFeaturePatch,
  createCageDraft,
  selectedCageVertices,
  transformCageVertices,
} from '../src/modeling/freeform-editor/cage.js';
import { CadKernel } from '../src/cad-kernel.js';

test('cage edge and face selection resolve to existing vertex indices', () => {
  const { elements } = createCageDraft(SUBD_EXAMPLE);
  assert.equal(elements.edge.length, 12);
  assert.deepEqual(selectedCageVertices(elements, { vertexIds: [7], edges: [[4, 0]], faceIds: [0] }), [0, 1, 2, 3, 4, 7]);
  assert.throws(() => selectedCageVertices(elements, { edges: [[0, 6]] }), /边无效/);
  assert.throws(() => selectedCageVertices(elements, { faceIds: [6] }), /面序号无效/);
});

test('direction, axis rotation and local scale use an immutable original cage and respect pins', () => {
  const { cage } = createCageDraft(SUBD_EXAMPLE);
  const moved = transformCageVertices(cage.vertices, [0, 1], { kind: 'move', direction: [3, 4, 0], distanceMm: 5 }, [1]);
  assert.deepEqual(moved[0], [-7, -6, -10]);
  assert.deepEqual(moved.slice(1), cage.vertices.slice(1));
  const scaled = transformCageVertices(cage.vertices, [0, 1], { kind: 'scale', factors: [2, 1, 1] });
  assert.deepEqual(scaled.slice(0, 2), [[-20, -10, -10], [20, -10, -10]]);
  const rotated = transformCageVertices(cage.vertices, [0, 1], { kind: 'rotate', axis: [0, 0, 1], angleDeg: 90 });
  assert.ok(Math.abs(rotated[0][0]) < 1e-12);
  assert.deepEqual(rotated[0].slice(1), [-20, -10]);
  assert.deepEqual(cage, SUBD_EXAMPLE.cage);
  assert.throws(() => transformCageVertices(cage.vertices, [0], { kind: 'move', direction: [0, 0, 0], distanceMm: 5 }), /方向长度/);
});

test('edited cage rebuilds through the real kernel and retains brush replay and topology', async () => {
  const brushes = [{ mode: 'move', centerMm: [-10, -10, 10], radiusMm: 5, deltaMm: [0, 0, 0.2] }];
  const params = { ...structuredClone(SUBD_EXAMPLE), brushes };
  const { cage } = createCageDraft(params);
  const vertices = transformCageVertices(cage.vertices, [4], { kind: 'move', deltaMm: [0, 0, 0.4] });
  const patch = cageFeaturePatch(cage, vertices);
  assert.deepEqual(Object.keys(patch), ['cage']);
  assert.deepEqual(patch.cage.faces, cage.faces);
  assert.deepEqual(params.cage, SUBD_EXAMPLE.cage);
  assert.ok(Math.abs(cageBrushPreview(patch.cage, brushes).vertices[4][2] - 10.5963648) < 1e-6);

  const oc = await init({ wasmBinary: fs.readFileSync(new URL('../node_modules/replicad-opencascadejs/dist/replicad_single.wasm', import.meta.url)) });
  const kernel = new CadKernel(oc);
  try {
    const nextParams = { ...params, ...patch };
    const document = { version: 2, features: [{ id: 'subd', op: 'subdBody', params, refs: [] }], imports: {} };
    const baseline = (await kernel.rebuild(document)).bodies[0];
    document.features[0].params = nextParams;
    const next = (await kernel.rebuild(document)).bodies[0];
    assert.equal(next.solidCount, 1);
    assert.ok(next.volume > baseline.volume);
    assert.ok(next.subdApproximation.volumeRelativeError < 0.02);
    assert.equal(next.subdApproximation.brushReport[0].affectedControlPoints, 1);
    assert.deepEqual(nextParams.brushes, brushes);
    console.log(JSON.stringify({
      solidCount: next.solidCount,
      volumeBeforeMm3: baseline.volume,
      volumeAfterMm3: next.volume,
      boundsBefore: baseline.bounds,
      boundsAfter: next.bounds,
      volumeRelativeError: next.subdApproximation.volumeRelativeError,
    }));
  } finally {
    kernel.dispose();
  }
});