import assert from 'node:assert/strict';
import test from 'node:test';
import {OrthographicCamera, Ray, Vector3} from 'three';
import {findViewCell, screenViewCells} from '../src/viewport-experience/navigation/multi-view.js';
import {rectangleCandidates, rectangleDragBounds} from '../src/viewport/rectangle-selection.js';
import {resolveSpatialPointer, spatialFrame} from '../src/viewport-experience/drafting/spatial-line.js';

test('device-pixel boundaries determine both screen picking and a clamped drag', () => {
  const cells = screenViewCells({left: 12, top: 30, width: 391.5, height: 625.2}, {x: 489, y: 781}, 'quad');
  const top = cells.find(cell => cell.view === 'top');
  assert.equal(findViewCell(cells, top.left - .001, top.top + 1).view, 'front');
  assert.equal(findViewCell(cells, top.left, top.top + 1).view, 'top');
  assert.equal(cells[0].width + top.width, 391.5);
  assert.equal(cells[0].height + cells[2].height, 625.2);
  assert.deepEqual(rectangleDragBounds([top.left + 6, top.top + 9], [0, 1000], top),
    [top.left, top.top + 9, top.left + 6, top.top + top.height]);
});

test('a child camera controls normalized selection and unknown children are rejected', () => {
  const camera = new OrthographicCamera(-3, 3, 3, -3, .1, 20);
  camera.position.set(2, 0, 10);
  camera.lookAt(2, 0, 0);
  const entry = (visible, x) => ({root: {visible}, body: {bounds: {min: [x - .5, -.5, 0], max: [x + .5, .5, 1]}}});
  const viewport = {
    objects: new Map([['left', entry(true, -1)], ['right', entry(true, 2)], ['hidden', entry(false, 2)]]),
    multiView: {viewByName: name => name === 'top' ? {camera} : null},
  };
  assert.deepEqual(rectangleCandidates(viewport, {view: 'top', rect: [.35, .35, .65, .65]}), ['right']);
  assert.throws(() => rectangleCandidates(viewport, {view: 'front', rect: [0, 0, 1, 1]}), {code: 'UI_TASK_ACTIVE'});
});

test('an edge-on tile uses its view plane while preserving the working coordinate basis', () => {
  const basis = spatialFrame({origin: [1, 2, 3], quaternion: [0, 0, Math.SQRT1_2, Math.SQRT1_2]});
  const start = [3, 4, 5];
  const front = new Vector3(0, 1, 0);
  const ray = new Ray(new Vector3(8, -9, 10), front);
  assert.deepEqual(resolveSpatialPointer(ray, basis, start, front), {point: [8, 4, 10], plane: 'view'});
  const top = new Vector3(0, 0, -1);
  const fromAbove = new Ray(new Vector3(8, 4, 10), top);
  assert.deepEqual(resolveSpatialPointer(fromAbove, basis, start, top), {point: [8, 4, 5], plane: 'work'});
  assert.equal(resolveSpatialPointer(ray, basis, start), null);
});

