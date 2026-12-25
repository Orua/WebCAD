import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createInstantMeasure, includedAngle} from '../selection/instant-measure.js';

test('line and planar angle convention works with reversed directions', () => {
  assert.equal(includedAngle([1, 0, 0], [-1, 0, 0]), 0);
  assert.equal(includedAngle([1, 0, 0], [0, 1, 0]), 90);
  assert.equal(includedAngle([0, 0, 0], [0, 1, 0]), null);
});

test('late measurements are discarded on selection, body instance, revision and document changes', async () => {
  const context = {documentId: 'A', documentInstanceId: 'A-1', revision: 1};
  let current = {context, selection: {bodyIds: ['body']}};
  let model = {};
  let resolve;
  let shown;
  const layer = createInstantMeasure({
    api: {measure: () => new Promise(done => {resolve = done;})},
    readState: () => current,
    findBody: () => model,
    publish: value => { shown = value; },
  });
  const response = {status: 'read', source: 'exact-brep', volume: 90, bounds: {min: [0, 0, 0], max: [3, 5, 6]}, context};
  for (const change of [
    () => { current = {...current, selection: {bodyIds: ['other']}}; },
    () => { current = {...current, context: {...context, revision: 2}}; },
    () => { current = {...current, context: {...context, documentInstanceId: 'A-2'}}; },
    () => { model = {}; },
  ]) {
    current = {context, selection: {bodyIds: ['body']}};
    layer.update();
    change();
    const done = resolve;
    layer.update();
    done(response);
    await Promise.resolve();
    assert.equal(shown, null);
  }
  current = {context: {...context, revision: 3}, selection: {bodyIds: ['body']}};
  layer.update();
  resolve({...response, context: current.context});
  await Promise.resolve();
  assert.equal(shown?.volume, 90);
  assert.deepEqual(shown?.dimensions, [3, 5, 6]);
  layer.dispose();
  assert.equal(shown, null);
});
