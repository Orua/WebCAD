import {togglePanel, waitForViewport} from '../../../scripts/acceptance/viewport-ui.mjs';
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {mkdir, writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {frameDifferences} from '../comparison/frame-comparison.js';

const require = createRequire(import.meta.url);
const {chromium} = require(process.env.E_PLAYWRIGHT_ROOT || 'playwright');
const browser = await chromium.launch({channel: process.env.E_BROWSER_CHANNEL || 'msedge',
  headless: true, args: ['--enable-unsafe-swiftshader']});
const evidence = process.env.E_EVIDENCE_DIR;
const fixtures = [
  ['frame', 'light-gold', {op: 'quickModel', params: {kind: 'roundedFlatFrame',
    outerWidth: 35, outerHeight: 25, innerWidth: 27, innerHeight: 17, outerRadius: 6, innerRadius: 2,
    thickness: 4, edgeRadius: 1.25}, refs: []}],
  ['petal', 'rose-gold', {op: 'surfaceFill', params: {boundary: {kind: 'points', curve: 'smooth',
    points: [[0, -12, 0], [-6, -8, .15], [-10, -3, .8], [-11, 3, 1.5], [-9, 8, 2.7],
      [-2, 12, 4.2], [5, 11, 3.7], [11, 7, 2.65], [12, 1, 1.0], [7, -6, .3]]},
    points: [[0, 0, 2.8]], output: {kind: 'thickened', thicknessMm: -.8}}, refs: []}],
];

try {
  for (const [name, finish, args] of fixtures) {
    const page = await browser.newPage({viewport: {width: 1440, height: 930}});
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.goto(process.env.E_APP_URL || 'http://127.0.0.1:16768/');
    await waitForViewport(page);
    const model = await page.evaluate(async ({args, finish}) => {
      const api = window.webcad.api;
      const made = await api.run({context: api.createRequestContext(), idempotencyKey: crypto.randomUUID(),
        steps: [{id: 'fixture', method: 'add', args}]});
      let body = api.getState().bodies[0];
      if (!body) return {made};
      if (args.op === 'surfaceFill') {
        const exact = await api.measure({context: api.createRequestContext(), bodyId: body.id});
        const z = exact.bounds.max[2] - exact.bounds.min[2];
        const resized = await api.run({context: api.createRequestContext(), idempotencyKey: crypto.randomUUID(), steps: [{
          id: 'target-dimensions', method: 'add', args: {
            op: 'transform', refs: [body.id], params: {sizeMm: [25, 25, z], resizeAnchor: 'center'},
          },
        }]});
        const current = api.getState().bodies[0];
        if (current.id === body.id) return {made: resized};
        body = current;
      }
      await api.execute({context: api.createRequestContext(), idempotencyKey: crypto.randomUUID(),
        action: 'body.appearance', args: {bodyIds: [body.id], finish}});
      await api.setView({context: api.createRequestContext(), direction: 'iso', projection: 'orthographic',
        grid: false, selectedIds: []});
      const state = api.getState();
      const measure = await api.measure({context: api.createRequestContext(), bodyId: body.id});
      return {revision: state.context.revision, measure, appearance: state.appearance, cookie: document.cookie};
    }, {args, finish});
    assert.ok(model.measure, JSON.stringify(model.made));
    assert.equal(model.measure.source, 'exact-brep');
    if (name === 'petal') {
      for (const axis of [0, 1]) {
        const extent = model.measure.bounds.max[axis] - model.measure.bounds.min[axis];
        assert.ok(Math.abs(extent - 25) < 2e-5, `Petal extent ${axis}: ${extent}`);
      }
    }
    const modes = page.locator('.viewport-e-render-modes');
    await togglePanel(page);
    await modes.getByRole('combobox', {name: '当前显示模式'}).selectOption('product');
    const box = modes.getByLabel('金属调校');
    await box.uncheck();
    const capture = slot => page.evaluate(async slot => {
      const api = window.webcad.api;
      await api.setView({context: api.createRequestContext(), experience: {action: 'compareCapture', slot}});
      const saved = await api.capture({context: api.createRequestContext(), comparisonSlot: slot});
      const {documentId, documentInstanceId} = saved.context;
      return {...saved.comparison, documentId, documentInstanceId, dataUrl: saved.dataUrl};
    }, slot);
    const baseline = await capture('A');
    await box.check();
    const tuned = await capture('B');
    assert.deepEqual(frameDifferences(baseline, tuned), []);
    const evidenceResult = await page.evaluate(async bodyId => {
      const api = window.webcad.api;
      const state = api.getState();
      return {appearance: state.appearance, revision: state.context.revision, cookie: document.cookie,
        measure: await api.measure({context: api.createRequestContext(), bodyId})};
    }, model.measure.bodyId);
    evidenceResult.files = [baseline, tuned].map(frame => Buffer.from(frame.dataUrl.split(',')[1], 'base64'));
    assert.ok(evidenceResult.files.every(file => file.length > 0));
    assert.equal(evidenceResult.revision, model.revision);
    assert.deepEqual(evidenceResult.appearance, model.appearance);
    assert.deepEqual(evidenceResult.measure.bounds, model.measure.bounds);
    assert.equal(evidenceResult.measure.volume, model.measure.volume);
    assert.equal(evidenceResult.cookie, model.cookie);
    assert.ok(!Buffer.from(evidenceResult.files[0]).equals(Buffer.from(evidenceResult.files[1])));
    assert.deepEqual(errors, []);
    if (evidence) {
      await mkdir(evidence, {recursive: true});
      for (const [index, suffix] of ['before', 'after'].entries()) {
        await writeFile(join(evidence, `E07-${name}-${suffix}.png`), Buffer.from(evidenceResult.files[index]));
      }
      await writeFile(join(evidence, `E07-${name}.json`), JSON.stringify(
        {bounds: model.measure.bounds, volume: model.measure.volume, finish, revision: model.revision,
          dimensions: [baseline.width, baseline.height]}, null, 2));
    }
    console.log(JSON.stringify({name, finish, bounds: model.measure.bounds, volume: model.measure.volume}));
    await page.close();
  }
} finally {
  await browser.close();
}
