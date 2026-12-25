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
  slideCageEdgeRing,
  subdivideCageFace,
  symmetrizeCage,
  validateEditableCage,
  weldCageVertices,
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
test('closed ring slides on continuous side rails with pins and immutable source topology', () => {
  const { cage, addedEdges } = insertCageEdgeRing(SUBD_EXAMPLE.cage, [0, 4]);
  const first = addedEdges[0][0];
  const left = slideCageEdgeRing(cage, addedEdges[0], -0.2, [first]);
  const right = slideCageEdgeRing(cage, addedEdges[0], 0.2);
  assert.deepEqual(left.vertices[first], cage.vertices[first]);
  assert.equal(new Set(right.vertices.slice(8).map(p => p[2])).size, 1);
  assert.deepEqual(right.vertices.slice(8).map(p => p[2]), [2, 2, 2, 2]);
  assert.deepEqual(left.vertices.filter((_, id) => id >= 8 && id !== first).map(p => p[2]), [-2, -2, -2]);
  assert.deepEqual(left.faces, cage.faces);
  assert.throws(() => slideCageEdgeRing(SUBD_EXAMPLE.cage, [0, 1], 0.1), /四价/);
});

test('symmetry reconciles paired controls and crease weights; unmatched topology is rejected', () => {
  const cage = setCageCreaseWeight(SUBD_EXAMPLE.cage, [[0, 4]], 0.4);
  cage.vertices[0][1] += 0.001;
  const mirrored = symmetrizeCage(cage, { axis: 'x', toleranceMm: 0.002 });
  assert.equal(mirrored.vertices[0][1], mirrored.vertices[1][1]);
  assert.equal(mirrored.creases.find(c => c.edge.includes(1) && c.edge.includes(5)).sharpness, 0.4);
  assert.notDeepEqual(mirrored.vertices, cage.vertices);
  assert.throws(() => symmetrizeCage(cage, { axis: 'x', toleranceMm: 0.0005 }), /镜像配对/);
});

test('explicit welding closes an unwelded seam while rejecting a collapsed quad', () => {
  const open = structuredClone(SUBD_EXAMPLE.cage);
  open.vertices.push(...open.vertices.slice(4).map(point => [...point]));
  open.faces[1] = [8, 9, 10, 11];
  const { cage, vertexIndexMap } = weldCageVertices(open, [[4, 8], [5, 9], [6, 10], [7, 11]]);
  assert.deepEqual(cage, SUBD_EXAMPLE.cage);
  assert.deepEqual(vertexIndexMap.slice(8), [4, 5, 6, 7]);
  assert.throws(() => weldCageVertices(cage, [[0, 1]], { toleranceMm: 25 }), /四边面退化/);
});

test('topology rejects opposite cage edges that really cross in three dimensions', () => {
  const cage = structuredClone(SUBD_EXAMPLE.cage);
  cage.vertices[5] = [10, 10, 10];
  cage.vertices[6] = [12, -8, 10];
  assert.throws(() => validateEditableCage(cage), /交叉四边面/);

  cage.vertices[5][2] = 14;
  assert.doesNotThrow(() => validateEditableCage(cage), 'opposite boundaries only cross after flattening the skew face');
});