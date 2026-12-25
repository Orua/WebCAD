import assert from 'node:assert/strict';
import { SUBD_EXAMPLE } from '../src/subd-contract.js';
import { applyCageTopology } from '../src/ui/freeform/cage-topology-panel.js';
import test from 'node:test';
import { pickProjectedCageElement, windowCageElements } from '../src/ui/freeform/cage-viewport.js';
import { showSubdCageEditor } from '../src/ui/freeform/cage-editor.js';

test('cage editor exposes a mount function and resolves overlapping picks by depth', () => {
  assert.equal(typeof showSubdCageEditor, 'function');
  const vertices = [[[15, 20, 0.4]], [[15, 20, 0.1]], [[35, 20, 0]], [null]];
  assert.equal(pickProjectedCageElement('vertex', vertices, [16, 21]), 1);
  assert.equal(pickProjectedCageElement('vertex', vertices, [25, 35]), null);
  const edges = [[[0, 0, 0.5], [20, 20, 0.5]], [[0, 7, 0.3], [20, 7, 0.3]]];
  assert.equal(pickProjectedCageElement('edge', edges, [4, 6]), 1);
  const corners = [[0, 0], [10, 0], [10, 10], [0, 10]];
  const faces = [0.2, 0.1].map(z => corners.map(p => [...p, z]));
  assert.equal(pickProjectedCageElement('face', faces, [4, 4]), 1);
  assert.equal(pickProjectedCageElement('face', faces, [14, 4]), null);
});

test('cage box selection requires the entire element within the selection window', () => {
  const corners = [[[1, 2, 0]], [[11, 0, 0]], [[0, 0, 0], [9, 10, 0]], [[1, 2, 0], null]];
  assert.deepEqual(windowCageElements(corners, [10, 10, 0, 0]), [0, 2]);
});
test('topology panel uses the current selection, keeps pinned boundaries fixed and rejects an arbitrary boundary', () => {
  const cage = SUBD_EXAMPLE.cage, select = { edges: [[0, 4]], faceIds: [], vertexIds: [] };
  assert.throws(() => applyCageTopology(cage, { id: 'boundary' }, 1, 'x', 0, select, []), /正锐边权重/);
  const creased = applyCageTopology(cage, { id: 'crease' }, 0.7, 'x', 0, select, []).cage;
  const moved = applyCageTopology(creased, { id: 'boundary' }, 1, 'x', 0, select, [0]).cage;
  assert.deepEqual(moved.vertices[0], cage.vertices[0]);
  assert.deepEqual(moved.vertices[4], [-9, -10, 10]);
  assert.deepEqual(moved.creases, creased.creases);
});