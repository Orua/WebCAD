import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import init from 'replicad-opencascadejs';
import { CadKernel } from '../src/cad-kernel.js';
import { SUBD_EXAMPLE } from '../src/subd-contract.js';
import {
  extrudeCageFace,
  insertCageEdgeRing,
  setCageCreaseWeight,
  subdivideCageFace,
  validateEditableCage,
} from '../src/modeling/freeform-editor/cage-topology.js';

test('edge ring adds a closed four-edge loop and splits existing crease weights without reindexing old vertices', () => {
  const input = setCageCreaseWeight(SUBD_EXAMPLE.cage, [[0, 4]], 0.6);
  const { cage, addedEdges } = insertCageEdgeRing(input, [0, 4], 0.25);
  assert.equal(addedEdges.length, 4);
  assert.equal(cage.vertices.length, 12);
  assert.equal(cage.faces.length, 10);
  assert.deepEqual(cage.vertices.slice(0, 8), input.vertices);
  const inserted = cage.vertices.findIndex(p => p[0] === -10 && p[1] === -10 && p[2] === -5);
  assert.ok(inserted >= 8);
  assert.deepEqual(cage.creases, [{ edge: [0, inserted], sharpness: 0.6 }, { edge: [4, inserted], sharpness: 0.6 }]);
  const topology = validateEditableCage(cage);
  for (const edge of addedEdges) assert.equal(topology.edgeFaces.get([...edge].sort((a, b) => a - b).join(':')).length, 2);
  assert.throws(() => insertCageEdgeRing(input, [0, 6]), /现有控制边/);
});

test('local face inset and extrusion produce closed quads; zero-distance extrusion is rejected', () => {
  const source = structuredClone(SUBD_EXAMPLE.cage);
  const inset = subdivideCageFace(source, 1);
  assert.equal(inset.faces.length, 10);
  assert.deepEqual(inset.vertices[8], [-5, -5, 10]);
  assert.deepEqual(inset.faces[0], source.faces[0]);
  const raised = extrudeCageFace(source, 1, 3);
  assert.deepEqual(raised.vertices[8], [-10, -10, 13]);
  assert.equal(raised.faces.length, 10);
  assert.throws(() => extrudeCageFace(source, 1, 0), /非零/);
  assert.throws(() => validateEditableCage({ ...source, vertices: source.vertices.map((point, id) => id === 4 ? source.vertices[5] : point) }), /退化边/);
  assert.deepEqual(source, SUBD_EXAMPLE.cage);
});

test('extruded control face rebuilds as a precise solid through the real kernel', async () => {
  const cage = extrudeCageFace(SUBD_EXAMPLE.cage, 1, 3);
  const oc = await init({ wasmBinary: fs.readFileSync(new URL('../node_modules/replicad-opencascadejs/dist/replicad_single.wasm', import.meta.url)) });
  const kernel = new CadKernel(oc);
  try {
    const features = [{ id: 'subd', op: 'subdBody', params: { ...SUBD_EXAMPLE, cage }, refs: [] }];
    const body = (await kernel.rebuild({ version: 2, features, imports: {} })).bodies[0];
    assert.equal(body.solidCount, 1);
    assert.ok(body.bounds.max[2] > 8.5);
    assert.ok(body.subdApproximation.volumeRelativeError < 0.02);
    assert.equal(body.subdApproximation.representation, 'sewn-occt-bspline-faces');
    console.log(JSON.stringify({ solidCount: body.solidCount, bounds: body.bounds, volumeMm3: body.volume,
      volumeRelativeError: body.subdApproximation.volumeRelativeError }));
  } finally {
    kernel.dispose();
  }
});