import {togglePanel, waitForViewport} from '../../../scripts/acceptance/viewport-ui.mjs';
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {mkdir, writeFile} from 'node:fs/promises';
import {join} from 'node:path';

const require = createRequire(import.meta.url);
const {chromium} = require(process.env.E_PLAYWRIGHT_ROOT || 'playwright');
const browser = await chromium.launch({channel: process.env.E_BROWSER_CHANNEL || 'msedge',
  headless: true, args: ['--enable-unsafe-swiftshader']});
const evidence = process.env.E_EVIDENCE_DIR;

try {
  const page = await browser.newPage({viewport: {width: 1440, height: 930}});
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.goto(process.env.E_APP_URL || 'http://127.0.0.1:16768/');
  await waitForViewport(page);
  const setup = await page.evaluate(async () => {
    const api = window.webcad.api;
    const steps = Array.from({length: 9}, (_, i) => ({
      id: 'block-' + i, method: 'add', args: {op: 'box', params: {width: 7, depth: 6, height: 4}, refs: [],
        placement: {version: 1, frame: {kind: 'snapshot', origin: [i % 3 * 16, Math.floor(i / 3) * 16, 0],
          quaternion: [0, 0, 0, 1]}, sourceAnchor: {kind: 'model-origin'}}},
    }));
    await api.run({context: api.createRequestContext(), idempotencyKey: crypto.randomUUID(), steps});
    const state = api.getState();
    await api.setView({context: api.createRequestContext(), projection: 'orthographic', direction: 'iso',
      grid: false, selectedIds: [state.bodies[0].id]});
    return {revision: state.context.revision, count: state.bodies.length, bounds: state.bodies[0].bounds};
  });
  assert.equal(setup.count, 9);
  const read = () => page.evaluate(() => window.webcad.api.getState().view.experience.camera);
  const before = await read();
  const details = page.locator('.viewport-e-bookmarks');
  await togglePanel(page, 'bookmarks');
  const panel = details.getByRole('region', {name: '观察机位'});
  await panel.getByLabel('平滑切换').uncheck();
  await panel.getByRole('button', {name: '聚焦选中', exact: true}).click();
  const focus = await read();
  assert.ok(focus.orthographicHeightMm < before.orthographicHeightMm);
  assert.notDeepEqual(focus.target, before.target);
  await panel.getByRole('button', {name: '局部放大', exact: true}).click();
  const close = await read();
  assert.ok(close.orthographicHeightMm < focus.orthographicHeightMm);
  await panel.getByRole('button', {name: '上个视角', exact: true}).click();
  assert.equal((await read()).orthographicHeightMm, focus.orthographicHeightMm);
  await panel.getByRole('button', {name: '下个视角', exact: true}).click();
  assert.equal((await read()).orthographicHeightMm, close.orthographicHeightMm);
  await panel.getByRole('button', {name: '临时隔离', exact: true}).click();
  assert.equal(await page.evaluate(() => window.webcad.api.getState().view.temporaryDisplay), 'selectedOnly');
  if (evidence) {
    await mkdir(evidence, {recursive: true});
    await page.screenshot({path: join(evidence, 'E05-local-focus.png')});
  }
  await panel.getByRole('button', {name: '显示全部', exact: true}).click();
  assert.equal(await page.evaluate(() => window.webcad.api.getState().view.temporaryDisplay), 'normal');
  await panel.getByLabel('以鼠标为缩放中心').check();
  assert.equal(await page.evaluate(() => window.webcad.api.getState().view.experience.navigation.zoomToCursor), true);
  const canvas = await page.locator('#viewport canvas').boundingBox();
  await page.mouse.move(canvas.x + canvas.width * .4, canvas.y + canvas.height * .3);
  await page.mouse.wheel(0, -180);
  await page.waitForFunction(old => window.webcad.api.getState().view.experience.camera.orthographicHeightMm < old, close.orthographicHeightMm);
  const after = await read();
  assert.notDeepEqual(after.target, close.target);
  const state = await page.evaluate(() => window.webcad.api.getState());
  assert.deepEqual(state.hidden, []);
  assert.equal(state.context.revision, setup.revision);
  assert.deepEqual(errors, []);
  if (evidence) await writeFile(join(evidence, 'E05-local-focus.json'), JSON.stringify({setup, before, focus, close, after}, null, 2));
  console.log(JSON.stringify({count: setup.count, revision: setup.revision,
    heights: [before, focus, close, after].map(state => state.orthographicHeightMm)}));
} finally {
  await browser.close();
}
