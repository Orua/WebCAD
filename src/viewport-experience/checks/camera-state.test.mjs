import {test} from 'node:test';
import assert from 'node:assert/strict';
import {cameraDifferences, interpolateCamera, validateCameraState} from '../navigation/camera-state.js';
import {createCameraBookmarks} from '../navigation/camera-bookmarks.js';

const front = {position: [0, 0, 20], target: [0, 0, 0], up: [0, 1, 0], orientation: [0, 0, 0, 1],
  projection: 'orthographic', orthographicHeightMm: 30, aspect: 1.5,
  section: {enabled: false, axis: 'Z', position: 0}};

test('compare orientation independent of quaternion sign and reject changes in projection or section', () => {
  const copy = {...front, orientation: [0, 0, 0, -1]};
  assert.deepEqual(cameraDifferences(front, copy), []);
  assert.deepEqual(cameraDifferences(front, {...copy, aspect: 2, projection: 'perspective',
    section: {...front.section, enabled: true}}), ['projection', 'section', 'aspect']);
  assert.throws(() => validateCameraState({...front, position: front.target}), /观察方向/);
});

test('animation follows a noncollapsing camera orbit even when changing to the opposite view', () => {
  const other = {...front, position: [0, 0, -20], orientation: [0, 1, 0, 0]};
  const middle = interpolateCamera(front, other, .5);
  assert.ok(Math.abs(Math.hypot(...middle.position) - 20) < 1e-10);
  assert.ok(Math.abs(middle.position[2]) < 1e-10);
});

test('bookmark names are scoped, checked and persisted through injected storage', async () => {
  const map = new Map();
  const storage = {getItem: key => map.get(key), setItem: (key, value) => map.set(key, value)};
  let id = 'a';
  const viewport = {
    camera: {aspect: 1.5, isOrthographicCamera: true, quaternion: {toArray: () => [0, 0, 0, 1]}, updateMatrixWorld() {}},
    cameraPose: () => ({position: front.position, target: front.target, up: front.up, orthographicHeightMm: 30}),
  };
  const deps = {viewport, getContext: () => ({documentId: id, documentInstanceId: id}), storage};
  const first = createCameraBookmarks(deps);
  first.save(' Front ');
  assert.throws(() => first.save('Front'), {code: 'VIEW_NAME_EXISTS'});
  id = 'b';
  assert.deepEqual(first.list(), []);
  await assert.rejects(first.restore('Front'), {code: 'VIEW_NOT_FOUND'});
  id = 'a';
  const reopened = createCameraBookmarks(deps);
  assert.equal(reopened.list()[0].name, 'Front');
  reopened.remove('Front');
  assert.deepEqual(reopened.list(), []);
});
