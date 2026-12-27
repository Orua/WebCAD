import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {mkdir, writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {cameraDifferences} from '../navigation/camera-state.js';

const require = createRequire(import.meta.url);
const {chromium} = require(process.env.E_PLAYWRIGHT_ROOT || 'playwright');
const browser = await chromium.launch({channel: process.env.E_BROWSER_CHANNEL || 'msedge',
  headless: true, args: ['--enable-unsafe-swiftshader']});
const evidence = process.env.E_EVIDENCE_DIR;

try {
  const page = await browser.newPage({viewport: {width: 1440, height: 930}, deviceScaleFactor: 2});
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.goto(process.env.E_APP_URL || 'http://127.0.0.1:16768/');
  await page.waitForFunction(() => window.webcad?.api?.getState()?.summary.kernelReady);
  const baseline = await page.evaluate(async () => {
    const api = window.webcad.api;
    await api.run({context: api.createRequestContext(), idempotencyKey: crypto.randomUUID(), steps: [{
      id: 'part', method: 'add', args: {op: 'box', params: {width: 35, depth: 25, height: 4}, refs: []},
    }]});
    await api.setView({context: api.createRequestContext(), direction: 'iso', grid: false,
      anchorVisible: false, selectionMode: 'face', selectedIds: []});
    return {revision: api.getState().context.revision, camera: window.webcad.api.getState().view.experience.camera,
      split: window.webcad.api.getState().view.experience.layout};
  });
  await page.locator('.file-menu > summary').click();
  await page.locator('[data-viewport-panel="display"]').click();
  const choices = page.getByRole('combobox', {name: '视口布局'});
  await choices.selectOption('dual');
  const overlay = page.locator('.viewport-e-multiview');
  assert.deepEqual(await overlay.locator('span').allTextContents(), ['正视', '透视']);
  await choices.selectOption('quad');
  assert.deepEqual(await overlay.locator('span').allTextContents(), ['正视', '俯视', '右视', '透视']);
  assert.equal(await page.locator('#viewport canvas').count(), 1);
  const denied = await page.evaluate(() => window.webcad.api.setView({
    context: window.webcad.api.createRequestContext(), experience: {action:'compareCapture',slot:'A'}
  }));
  assert.equal(denied.status, 'failed');
  assert.equal(denied.error.code, 'UI_TASK_ACTIVE');
  assert.match(denied.error.message, /单视图/);
  const pick = async (view, previous) => {
    const pane = await overlay.locator(`[data-view="${view}"]`).boundingBox();
    await page.mouse.click(pane.x + pane.width * .5, pane.y + pane.height * .5);
    await page.waitForFunction(previous => {
      const active = window.webcad.api.getState().selection.topology?.ids?.[0];
      return Number.isInteger(active) && active !== previous;
    }, previous);
    return page.evaluate(async () => {
      const api = window.webcad.api;
      const selected = api.getState().selection.topology;
      const result = await api.measure({context: api.createRequestContext(), kind: 'face',
        bodyId: selected.bodyId, topologyId: selected.ids[0]});
      return {id: selected.ids[0], area: result.area, point: selected.point, source: result.source};
    });
  };
  const front = await pick('front');
  const top = await pick('top', front.id);
  const right = await pick('right', top.id);
  for (const [result, area] of [[front, 140], [top, 875], [right, 100]]) {
    assert.ok(Math.abs(result.area - area) < 1e-6, JSON.stringify(result));
    assert.equal(result.source, 'exact-brep');
  }
  if (evidence) {
    await mkdir(evidence, {recursive: true});
    await page.screenshot({path: join(evidence, 'E05-quad-hidpi.png')});
  }
  const quad = await page.evaluate(() => window.webcad.api.getState().view.experience.layout);
  await choices.selectOption('single');
  assert.equal(await overlay.isVisible(), false);
  const end = await page.evaluate(() => ({camera: window.webcad.api.getState().view.experience.camera,
    revision: window.webcad.api.getState().context.revision, split: window.webcad.api.getState().view.experience.layout}));
  assert.deepEqual(cameraDifferences(baseline.camera, end.camera), []);
  assert.equal(end.revision, baseline.revision);
  assert.ok(quad.meshes > 0);
  assert.equal(quad.meshes, baseline.split.meshes);
  await page.getByRole('button',{name:'关闭显示模式'}).click();
  await page.locator('.file-menu > summary').click();
  await page.locator('[data-viewport-panel="bookmarks"]').click();
  await page.getByRole('button', {name: '设旋转中心', exact: true}).click();
  const pivot = await page.evaluate(() => window.webcad.api.getState().view.experience.camera.target);
  pivot.forEach((value, index) => assert.ok(Math.abs(value - right.point[index]) < 1e-6));
  assert.deepEqual(errors, []);
  const result = {front, top, right, pivot, layouts: [baseline.split, quad, end.split]};
  if (evidence) await writeFile(join(evidence, 'E05-quad-result.json'), JSON.stringify(result, null, 2));
  console.log(JSON.stringify(result));
} finally {
  await browser.close();
}
