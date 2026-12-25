import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import * as cad from 'replicad';
import init from 'replicad-opencascadejs';
import { CadKernel } from '../src/cad-kernel.js';
import { inspectReferenceGeometry } from '../src/modeling/feature-references/geometry.js';
import {
  captureViewportSelectionReferences, resolveViewportSelectionReferences,
} from '../src/modeling/feature-references/selection.js';
import {
  applyViewportSelectionRecovery, createViewportSelectionIntent,
} from '../src/ui/freeform/reference-selection.js';

const oc = await init({ wasmBinary: fs.readFileSync(new URL('../node_modules/replicad-opencascadejs/dist/replicad_single.wasm', import.meta.url)) });
const context = { documentInstanceId: 'project-instance', revision: 7 };
const scope = ['workpiece'];

function locateEdge(shape, id) {
  const edges = shape.edges;
  const midpoint = edges[id].pointAt(0.5);
  try {
    return { length: cad.measureLength(edges[id]), point: midpoint.toTuple() };
  } finally {
    midpoint.delete();
    edges.forEach(edge => edge.delete());
  }
}

function apply(result, intent, previousSelection, extra = {}) {
  return applyViewportSelectionRecovery(result, {
    intent, ...context, previousSelection, selectedIds: scope, bodyIds: scope, ...extra,
  });
}

test('a real inclined BRep selection survives dimension edits without restoring the old hit point', () => {
  const kernel = new CadKernel(oc);
  const source = cad.makeBox([0, 0, 0], [16, 10, 6]).rotate(37, [0, 0, 0], [1, 2, 3]);
  const changed = cad.makeBox([0, 0, 0], [20, 11, 7]).rotate(37, [0, 0, 0], [1, 2, 3]);
  try {
    const before = inspectReferenceGeometry(source, cad);
    const after = inspectReferenceGeometry(changed, cad);
    assert.equal(before.faces.filter(face => face.extreme?.axis === null).length, 6);
    const selected = before.edges.find(edge => edge.role?.startsWith('full-line:') && edge.role.includes(','));
    assert.ok(selected?.role);
    const oldEdge = locateEdge(source, selected.id);
    const previousSelection = { bodyId: 'workpiece', type: 'edge', ids: [selected.id], point: oldEdge.point };
    const intent = createViewportSelectionIntent(previousSelection, context);
    const ticket = captureViewportSelectionReferences(source, cad, intent);

    const exact = resolveViewportSelectionReferences(source, cad, ticket);
    assert.deepEqual(apply(exact, intent, previousSelection).selection.point, oldEdge.point);

    const resolved = resolveViewportSelectionReferences(changed, cad, ticket);
    assert.equal(resolved.status, 'restored');
    assert.equal(resolved.bindings[0].method, 'unique-role');
    const restored = apply(resolved, intent, previousSelection);
    assert.equal(restored.status, 'restored');
    const [id] = restored.selection.ids;
    assert.equal(after.edges[id].role, selected.role);
    assert.ok(locateEdge(changed, id).length > oldEdge.length);
    assert.equal(Object.hasOwn(restored.selection, 'point'), false);
    console.log(JSON.stringify({ role: selected.role, oldLengthMm: oldEdge.length, newLengthMm: locateEdge(changed, id).length }));
  } finally {
    source.delete();
    changed.delete();
    kernel.dispose();
  }
});

test('a stale response cannot replace a newer pick, and unavailable geometry only clears the sub-selection', () => {
  const previous = { bodyId: 'workpiece', type: 'face', ids: [2], point: [8, 0, 1] };
  const intent = createViewportSelectionIntent(previous, context);
  const result = {
    status: 'restored', intent, selection: { bodyId: 'workpiece', type: 'face', ids: [4], geomType: 'PLANE' },
    bindings: [{ oldId: 2, id: 4, method: 'unique-role' }],
  };
  assert.deepEqual(apply(result, intent, previous).selection, { bodyId: 'workpiece', type: 'face', ids: [4], geomType: 'PLANE' });
  assert.equal(apply(result, intent, previous, { revision: 8 }).status, 'superseded');
  assert.equal(apply(result, intent, { ...previous, ids: [3] }).status, 'superseded');
  assert.equal(apply(result, intent, { ...previous, point: [5, 0, 1] }).status, 'superseded');
  assert.equal(apply(result, intent, previous, { documentInstanceId: 'another-instance' }).status, 'superseded');
  assert.equal(apply(result, intent, previous, { selectedIds: [] }).status, 'ignored');
  assert.equal(apply(result, intent, previous, { hiddenIds: scope }).status, 'cleared');
  assert.equal(apply(result, intent, previous, { bodyIds: [] }).reason, 'missing');

  const unavailable = captureViewportSelectionReferences(null, cad, intent);
  const cleared = apply(resolveViewportSelectionReferences(null, cad, unavailable), intent, previous);
  assert.equal(cleared.status, 'cleared');
  assert.equal(cleared.reason, 'missing');
  assert.match(cleared.message, /重新选择/);
  assert.equal(cleared.selection, null);
  assert.deepEqual(scope, ['workpiece']);
});

test('untrusted or mismatched worker bindings cannot restore an unrelated selector', () => {
  const previous = { bodyId: 'workpiece', type: 'face', ids: [2, 8] };
  const intent = createViewportSelectionIntent(previous, context);
  const invalid = {
    status: 'restored', intent, selection: { bodyId: 'workpiece', type: 'face', ids: [4, 9] },
    bindings: [{ oldId: 8, id: 4, method: 'exact' }, { oldId: 2, id: 9, method: 'unique-role' }],
  };
  assert.equal(apply(invalid, intent, previous).status, 'cleared');
  assert.equal(createViewportSelectionIntent({ bodyId: 'workpiece', type: 'face', ids: [2, 2] }, context), null);
});