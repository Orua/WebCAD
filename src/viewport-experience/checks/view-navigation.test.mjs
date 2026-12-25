import assert from 'node:assert/strict';
import {test} from 'node:test';
import {OrthographicCamera, EventDispatcher, BoxGeometry, Mesh} from 'three';
import {createViewNavigation} from '../navigation/view-navigation.js';

test('history keeps focus and prior poses and clears when the document instance changes', async () => {
  const controls = new EventDispatcher();
  controls.zoomToCursor = false;
  const camera = new OrthographicCamera(-10, 10, 10, -10);
  camera.aspect = 1;
  let target = [0, 0, 0];
  let documentInstanceId = 'doc-one';
  let fitTo;
  const root = new Mesh(new BoxGeometry(6, 6, 2));
  root.position.set(5, 7, 1);
  const viewport = {
    camera, controls,
    cameraPose: () => ({position: [target[0], target[1], 30], target: [...target], up: [0, 1, 0], orthographicHeightMm: 20}),
    fit: box => { fitTo = box; target = box.getCenter(root.position.clone()).toArray(); },
    drawEntries: () => [{logicalId: 'A', root}],
  };
  const bookmarks = {restoreState: async pose => { target = pose.target; return {status: 'applied'}; }};
  const navigation = createViewNavigation({viewport, bookmarks, getContext: () => ({documentInstanceId}),
    getSelection: () => ({bodyIds: ['A']})});
  navigation.focus();
  assert.ok(!fitTo.isEmpty());
  assert.equal(navigation.read().count, 2);
  await navigation.previous();
  assert.deepEqual(target, [0, 0, 0]);
  await navigation.next();
  assert.deepEqual(target, [5, 7, 1]);
  navigation.zoomToCursor(true);
  assert.equal(controls.zoomToCursor, true);
  documentInstanceId = 'doc-two';
  navigation.check();
  assert.equal((await navigation.previous()).status, 'unavailable');
  navigation.dispose();
  assert.equal(controls.zoomToCursor, false);
});
