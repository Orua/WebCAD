import assert from 'node:assert/strict';
import {test} from 'node:test';
import {PerspectiveCamera} from 'three';
import {createLightSweep} from '../studio/light-sweep.js';

test('scan stops and restores view controls when the geometry revision changes', () => {
  const camera = new PerspectiveCamera();
  camera.position.z = 50;
  let patch;
  const state = {documentInstanceId: 'x', revision: 2};
  const viewport = {camera, controls: {enabled: true},
    cameraPose: () => ({position: [0, 0, 50], target: [0, 0, 0], up: [0, 1, 0]}), setCamera() {}};
  const sweep = createLightSweep({viewport, getContext: () => state, modes: {setSweep: value => {patch = value;}}});
  sweep.start();
  assert.equal(viewport.controls.enabled, false);
  sweep.set({azimuth: 80, width: .15});
  assert.equal(patch.azimuth, 80);
  assert.equal(patch.width, .15);
  assert.throws(() => sweep.set({elevation: 180}));
  state.revision++;
  assert.equal(sweep.guard(), false);
  assert.equal(patch, null);
  assert.equal(viewport.controls.enabled, true);
});
