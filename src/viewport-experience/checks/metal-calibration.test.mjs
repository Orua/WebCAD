import assert from 'node:assert/strict';
import {test} from 'node:test';
import {Color} from 'three';
import {applyProductCalibration, productLighting} from '../rendering/metal-calibration.js';

test('the same source preferences get distinct safe settings per existing finish', () => {
  const prefs = {exposure: 1, fillIntensity: .45, roughnessOffset: 0};
  const light = productLighting('light-gold', prefs, true);
  const dark = productLighting('gunmetal', prefs, true);
  assert.ok(light.preferences.exposure < 1);
  assert.ok(dark.preferences.exposure > 1);
  assert.ok(dark.preferences.fillIntensity > light.preferences.fillIntensity);
  assert.equal(productLighting('custom-new', prefs, true).preferences, prefs);
  assert.equal(productLighting('light-gold', prefs, false).preferences, prefs);
  assert.deepEqual(prefs, {exposure: 1, fillIntensity: .45, roughnessOffset: 0});
  const material = {color: new Color().setRGB(1, .66, .23)};
  applyProductCalibration(material, undefined, light.profile);
  assert.ok(material.color.r - material.color.b < .77);
});
