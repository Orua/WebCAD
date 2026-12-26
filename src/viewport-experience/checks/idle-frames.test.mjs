import assert from 'node:assert/strict';
import {test} from 'node:test';
import {createIdleFramePolicy, stableDisplayMatrix, summarizeViewportFrames} from '../performance/idle-frames.js';

test('only reusable settled animation frames are skipped and forced frames always render', () => {
  const model = {documentInstanceId: 'one', revision: 3};
  const viewport = {modelContext: model, renderedContext: model, lastFrameKey: 'ready',
    cachedFrameReused: true, viewInteraction: 'settled'};
  let time = 0;
  const policy = createIdleFramePolicy(viewport, {now: () => time, enable: true});
  const frame = {frameSource: 'animation-frame'};
  for (const timestamp of [0, 100, 215]) {
    time = timestamp;
    assert.equal(policy.allow(false, frame), true);
    policy.completed(frame);
  }
  time = 230;
  assert.equal(policy.allow(false, frame), false);
  assert.equal(policy.allow(true, frame), true);
  assert.equal(policy.allow(false, {frameSource: 'synchronous'}), true);
  time = 330;
  assert.equal(policy.allow(false, frame), true);
  time = 340;
  viewport.viewInteraction = 'moving';
  assert.equal(policy.allow(false, frame), true);
  viewport.viewInteraction = 'settled';
  policy.set(false);
  assert.equal(policy.allow(false, frame), true);
});

test('frame summaries keep CPU work, cadence and actual drawing calls separate', () => {
  const result = summarizeViewportFrames([
    {cpuMs: 0.2, intervalMs: 16, skipped: true}, {cpuMs: 4, intervalMs: 25, calls: 37, triangles: 1200},
  ]);
  assert.deepEqual(result.callbackCpuMs, {p50: .2, p95: 4});
  assert.deepEqual(result.cadenceMs, {p50: 16, p95: 25});
  assert.equal(result.skipped, 1);
  assert.equal(result.calls, 37);
});

test('display fingerprints ignore matrix jitter well below a display pixel', () => {
  assert.deepEqual(stableDisplayMatrix([55, 1, .005]), stableDisplayMatrix([55 + 1e-12, 1 - 1e-12, .005]));
  assert.notDeepEqual(stableDisplayMatrix([55, 1]), stableDisplayMatrix([55 + 1e-5, 1]));
});
