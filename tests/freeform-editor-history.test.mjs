import assert from 'node:assert/strict';
import test from 'node:test';
import { createCageDraftHistory } from '../src/modeling/freeform-editor/draft-history.js';

test('draft undo and redo restore coordinates, brush history and fixed selections together', () => {
  const history = createCageDraftHistory();
  const start = { vertices: [[0, 1, 2]], brushes: [], pins: [] };
  const adjusted = { vertices: [[1, 1, 2]], brushes: [{ mode: 'push' }], pins: [0] };
  history.remember(start);
  assert.deepEqual(history.state(), { canUndo: true, canRedo: false });
  assert.deepEqual(history.undo(adjusted), start);
  assert.deepEqual(history.state(), { canUndo: false, canRedo: true });
  assert.deepEqual(history.redo(start), adjusted);
  assert.deepEqual(history.undo(adjusted), start);
  history.remember(start);
  assert.equal(history.redo(start), null, 'the first new edit after undo discards the stale redo branch');
});

test('draft history is bounded without changing current draft values', () => {
  const history = createCageDraftHistory(2);
  history.remember('original');
  history.remember('first');
  history.remember('second');
  assert.equal(history.undo('third'), 'second');
  assert.equal(history.undo('second'), 'first');
  assert.equal(history.undo('first'), null);
});