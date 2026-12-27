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
const url = process.env.E_APP_URL || 'http://127.0.0.1:18673/';
const viewport = {width: 1440, height: 900};

try {
  const page = await browser.newPage({viewport});
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  page.on('console', message => {
    if (message.type() === 'error' && /WebGLProgram|shader|WebGL context/i.test(message.text())) errors.push(message.text());
  });
  await page.goto(url);
  await page.waitForFunction(() => window.webcad?.api?.getState()?.summary.kernelReady, undefined, {timeout: 60000});

  const scene = await page.evaluate(async () => {
    const api = window.webcad.api;
    const result = await api.run({context: api.createRequestContext(), idempotencyKey: crypto.randomUUID(), steps: [
      {id: 'flower', method: 'add', args: {op: 'subdBody', refs: [], params: {cage: {template: 'naturalFlower'}}}},
    ]});
    if (result.status !== 'completed') throw Error(JSON.stringify(result));
    const bodyId = api.getState().bodies[0].id;
    const view = await api.setView({context: api.createRequestContext(), projection: 'orthographic',
      camera: {position: [13, -21, 54], target: [0, 0, 2], up: [0, 0, 1], orthographicHeightMm: 40},
      grid: false, anchorVisible: false, selectedIds: []});
    if (view.status !== 'read') throw Error(JSON.stringify(view));
    const renderer = document.querySelector('#viewport canvas').getContext('webgl2');
    const debugRenderer = renderer.getExtension('WEBGL_debug_renderer_info');
    return {bodyId, buildId: api.info().buildId, renderer: renderer.getParameter(debugRenderer?.UNMASKED_RENDERER_WEBGL ?? renderer.RENDERER)};
  });

  const render = input => page.evaluate(async input => {
    const api = window.webcad.api;
    return api.setView({context: api.createRequestContext(), experience: {action: 'render', ...input}});
  }, input);
  assert.equal((await render({mode: 'product', contactShadow: false})).status, 'read');
  await page.locator('.file-menu > summary').click();
  await page.locator('[data-viewport-panel="display"]').click();
  await page.locator('.viewport-product-studio summary').click();
  const controls = page.getByRole('group', {name: '摄影棚灯光', exact: true});
  await controls.getByRole('slider', {name: '展示曝光'}).press('ArrowLeft');
  assert.ok((await page.evaluate(() => window.webcad.api.getState().view.experience.render.studio.exposure)) < 1);
  await controls.getByRole('button', {name: '恢复原灯光'}).click();

  async function snapshot(slot) {
    return page.evaluate(async slot => {
      const api = window.webcad.api;
      const context = api.createRequestContext();
      const capture = await api.setView({context, experience: {action: 'compareCapture', slot}});
      if (capture.status !== 'read') throw Error(JSON.stringify(capture));
      const imageReceipt = await api.capture({context, comparisonSlot: slot});
      if (imageReceipt.status !== 'read') throw Error(JSON.stringify(imageReceipt));
      const frame = {...imageReceipt.comparison, documentId: context.documentId, documentInstanceId: context.documentInstanceId};
      const state = api.getState();
      const bodyId = state.bodies[0].id;
      const exact = await api.measure({context: api.createRequestContext(), bodyId});
      const {width, height} = frame;
      const blob = await (await fetch(imageReceipt.dataUrl)).blob();
      const bitmap = await createImageBitmap(blob);
      const image = document.createElement('canvas');
      image.width = width;
      image.height = height;
      const ctx = image.getContext('2d');
      ctx.drawImage(bitmap, 0, 0);
      bitmap.close();
      const pixels = ctx.getImageData(0, 0, width, height).data;
      const background = pixels.slice(0, 3);
      const histogram = new Uint32Array(256);
      let count = 0;
      let dark = 0;
      let bright = 0;
      for (let offset = 0; offset < pixels.length; offset += 4) {
        const [r, g, b] = pixels.subarray(offset, offset + 3);
        if (Math.max(Math.abs(r - background[0]), Math.abs(g - background[1]), Math.abs(b - background[2])) < 5) continue;
        const luma = Math.round(r * .2126 + g * .7152 + b * .0722);
        histogram[luma]++;
        count++;
        if (luma < 57) dark++;
        if (luma > 206) bright++;
      }
      const percentile = fraction => {
        let accumulated = 0;
        return histogram.findIndex(n => (accumulated += n) >= count * fraction);
      };
      return {frame, exact: {bounds: exact.bounds, volume: exact.volume, source: exact.source},
        revision: state.context.revision, history: api.getHistory(), features: state.features,
        cookie: document.cookie, appearance: state.appearance, studio: state.view.experience.render.studio,
        png: image.toDataURL().split(',')[1],
        statistics: {pixels: count, dark, bright, p10: percentile(.1), p50: percentile(.5), p95: percentile(.95)}};
    }, slot);
  }

  const result = [];
  const tuned = {softboxWidth: .34, highlightSoftness: .75, exposure: 1};
  for (const finish of ['light-gold', 'nickel', 'gunmetal']) {
    const saved = await page.evaluate(({finish, bodyId}) => {
      const api = window.webcad.api;
      return api.execute({context: api.createRequestContext(), idempotencyKey: crypto.randomUUID(),
        action: 'body.appearance', args: {bodyIds: [bodyId], finish}});
    }, {finish, bodyId: scene.bodyId});
    assert.equal(saved.status, 'committed');
    await controls.getByRole('button', {name: '恢复原灯光'}).click();
    const before = await snapshot('A');
    assert.equal((await render({studio: tuned})).status, 'read');
    const after = await snapshot('B');
    assert.deepEqual(after.studio, tuned);
    assert.deepEqual(before.frame.lighting.studio, {softboxWidth:.24,highlightSoftness:0,exposure:1});
    assert.deepEqual(after.frame.lighting.studio, tuned);
    assert.equal(await controls.getByRole('slider', {name: '柔光宽度'}).inputValue(), String(tuned.softboxWidth));
    assert.deepEqual(frameDifferences(before.frame, after.frame), []);
    assert.equal(before.exact.source, 'exact-brep');
    for (const key of ['revision', 'features', 'cookie', 'appearance', 'history', 'exact']) {
      assert.deepEqual(before[key], after[key], key);
    }
    assert.notEqual(before.png, after.png);
    assert.ok(after.statistics.p95 < before.statistics.p95, JSON.stringify({finish, before: before.statistics, after: after.statistics}));
    if (finish === 'light-gold') assert.ok(after.statistics.dark < before.statistics.dark * .85);
    assert.ok(after.statistics.pixels > 10000);
    await controls.getByRole('button', {name: '恢复原灯光'}).click();
    assert.equal((await snapshot('B')).png, before.png);
    if (evidence) {
      await mkdir(evidence, {recursive: true});
      for (const [image, name] of [[before, 'before'], [after, 'after']]) {
        await writeFile(join(evidence, 'S3.1-' + finish + '-' + name + '.png'), Buffer.from(image.png, 'base64'));
      }
    }
    result.push({finish, before: before.statistics, after: after.statistics, camera: before.frame.camera,
      exact: before.exact, revision: before.revision, tuned});
  }
  assert.deepEqual(errors, []);
  const report = {browserVersion: browser.version(), viewport, ...scene, results: result, errors};
  if (evidence) await writeFile(join(evidence, 'S3.1.json'), JSON.stringify(report, null, 2));
  console.log(JSON.stringify(report));
} finally {
  await browser.close();
}

