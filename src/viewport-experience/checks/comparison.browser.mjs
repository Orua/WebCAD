import {frameDifferences} from '../comparison/frame-comparison.js';
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {mkdir, writeFile} from 'node:fs/promises';
import {join} from 'node:path';

const require = createRequire(import.meta.url);
const {chromium} = require(process.env.E_PLAYWRIGHT_ROOT || 'playwright');
const browser = await chromium.launch({
  channel: process.env.E_BROWSER_CHANNEL || 'msedge', headless: true, args: ['--enable-unsafe-swiftshader'],
});
const evidence = process.env.E_EVIDENCE_DIR;
const url = process.env.E_APP_URL || 'http://127.0.0.1:16768/';

try {
  const page = await browser.newPage({viewport: {width: 1600, height: 1000}});
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.goto(url);
  await page.waitForFunction(() => window.webcad?.api?.getState()?.summary.kernelReady);
  const preparation = await page.evaluate(async () => {
    const api = window.webcad.api;
    const model = await api.run({context: api.createRequestContext(), idempotencyKey: crypto.randomUUID(), steps: [{
      id: 'frame', method: 'add', args: {
        op: 'quickModel', refs: [], params: {kind: 'roundedFlatFrame',
          outerWidth: 35, outerHeight: 25, innerWidth: 27, innerHeight: 17,
          outerRadius: 6, innerRadius: 2, thickness: 4, edgeRadius: 1.25},
      },
    }]});
    if (!api.getState().bodies.length) return {model};
    const bodyId = api.getState().bodies[0].id;
    await api.execute({context: api.createRequestContext(), idempotencyKey: crypto.randomUUID(), action: 'body.appearance',
      args: {bodyIds: [bodyId], finish: 'nickel'}});
    await api.setView({context: api.createRequestContext(), direction: 'iso', projection: 'orthographic',
      display: 'solid', grid: false, anchorVisible: false, selectedIds: []});
    return {bodyId, model};
  });
  assert.ok(preparation.bodyId, JSON.stringify(preparation.model));
  const details = page.locator('.viewport-e-compare');
  await page.locator('.file-menu > summary').click();
  await page.locator('[data-viewport-panel="comparison"]').click();
  const panel = details.getByRole('region', {name: '同机位对比'});
  await panel.getByRole('button', {name: '保存 A'}).click();
  await panel.getByText('已保存画面 A').waitFor();
  const a = await page.evaluate(() => window.webcad.api.getState().view.experience.comparison.A);

  await page.evaluate(async bodyId => {
    const api = window.webcad.api;
    await api.execute({context: api.createRequestContext(), idempotencyKey: crypto.randomUUID(), action: 'body.appearance',
      args: {bodyIds: [bodyId], finish: 'light-gold'}});
    await api.setView({context: api.createRequestContext(), direction: 'front', selectedIds: []});
  }, preparation.bodyId);
  await panel.getByRole('button', {name: '采集 B'}).click();
  await panel.getByText('机位已变化，请恢复 A 机位后重新采集 B').waitFor();
  await panel.getByRole('button', {name: '恢复 A 机位'}).click();
  await panel.getByText('已恢复 A 机位').waitFor();

  await page.setViewportSize({width: 1500, height: 1000});
  await page.waitForFunction(previousWidth => document.querySelector('#viewport canvas')?.width !== previousWidth, a.width);
  await panel.getByRole('button', {name: '采集 B'}).click();
  await panel.getByText('请恢复画面 A 的视口比例和分辨率').waitFor();
  await page.setViewportSize({width: 1600, height: 1000});
  await page.waitForFunction(previousWidth => document.querySelector('#viewport canvas')?.width === previousWidth, a.width);

  await panel.getByRole('button', {name: '采集 B'}).click();
  await panel.getByText('已保存同机位画面 B').waitFor();
  const result = await page.evaluate(async () => {
    const api = window.webcad.api;
    const read = async comparisonSlot => {
      const saved = await api.capture({context: api.createRequestContext(), comparisonSlot});
      return {...saved.comparison, documentId: saved.context.documentId,
        documentInstanceId: saved.context.documentInstanceId, url: saved.dataUrl};
    };
    const A = await read('A'), B = await read('B');
    const pixels = await Promise.all([A, B].map(async frame => {
      const bytes = await (await fetch(frame.url)).arrayBuffer();
      const digest = await crypto.subtle.digest('SHA-256', bytes);
      return [...new Uint8Array(digest)].map(byte => byte.toString(16).padStart(2, '0')).join('');
    }));
    return {A, B, pixels};
  });
  result.differences = frameDifferences(result.A, result.B);
  assert.deepEqual(result.differences, []);
  assert.ok(result.B.revision > result.A.revision);
  assert.notEqual(...result.pixels);
  await panel.getByRole('button', {name: '查看对比'}).click();
  const viewer = page.getByRole('region', {name: '同机位画面对照'});
  const mode = viewer.getByRole('combobox', {name: '对照方式'});
  const splitter = viewer.getByRole('slider', {name: '对比分界'});
  await splitter.press('ArrowRight');
  assert.equal(await splitter.inputValue(), '51');
  await mode.selectOption('side');
  if (evidence) {
    await mkdir(evidence, {recursive: true});
    await page.screenshot({path: join(evidence, 'E09-frame-A-B.png')});
    for (const slot of ['A', 'B']) {
      const bytes = await page.evaluate(async url => [...new Uint8Array(await (await fetch(url)).arrayBuffer())], result[slot].url);
      await writeFile(join(evidence, `E09-frame-${slot}.png`), Buffer.from(bytes));
      delete result[slot].url;
    }
    await writeFile(join(evidence, 'E09-frame-result.json'), JSON.stringify(result, null, 2));
  }
  await mode.selectOption('toggle');
  await viewer.getByRole('button', {name: '显示 A'}).click();
  assert.equal(await viewer.getByRole('img', {name: '画面 A'}).isVisible(), true);
  await viewer.getByRole('slider', {name: '局部放大'}).press('End');
  assert.equal(await viewer.getByRole('slider', {name: '局部放大'}).inputValue(), '400');
  await viewer.getByRole('button', {name: '返回视口'}).click();
  assert.equal(await viewer.isVisible(), false);
  assert.deepEqual(errors, []);
  console.log(JSON.stringify({revisions: [result.A.revision, result.B.revision],
    resolution: [result.A.width, result.A.height], differences: result.differences}));
} finally {
  await browser.close();
}
