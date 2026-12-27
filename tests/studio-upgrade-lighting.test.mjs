import assert from 'node:assert/strict';
import test from 'node:test';
import {validateSchema} from '../src/contracts/operation-schema.js';
import {EXPERIENCE_SCHEMA} from '../src/viewport/experience-schema.js';
import {productStudioSettings} from '../src/viewport/product-studio.js';
import {createRenderModes} from '../src/viewport-experience/rendering/render-modes.js';

test('product lighting keeps legacy defaults and accepts bounded partial view settings', () => {
  const defaults = {softboxWidth: .24, highlightSoftness: 0, exposure: 1};
  assert.deepEqual(productStudioSettings(), defaults);
  const modes = createRenderModes({host: {dataset: {}}});
  assert.equal(modes.read().studio, undefined);
  modes.set({mode: 'product', studio: {softboxWidth: .37}});
  const read = modes.set({studio: {highlightSoftness: .75}});
  assert.deepEqual(read.studio, {...defaults, softboxWidth: .37, highlightSoftness: .75});
  read.studio.softboxWidth = 0;
  assert.equal(modes.read().studio.softboxWidth, .37);
  assert.throws(() => modes.set({studio: {exposure: Infinity}}));
  assert.equal(modes.read().studio.exposure, 1);
  for (const studio of [{bogus: 1}, {softboxWidth: .61}, {highlightSoftness: -.1}, {exposure: 1.51}, {}]) {
    assert.throws(() => validateSchema(EXPERIENCE_SCHEMA, {action: 'render', studio}, 'experience'));
  }
  validateSchema(EXPERIENCE_SCHEMA, {action: 'render', studio: defaults}, 'experience');
  modes.dispose();
  assert.equal(modes.read().studio, undefined);
});

