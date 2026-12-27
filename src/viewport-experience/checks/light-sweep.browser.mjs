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
  const page = await browser.newPage({viewport: {width: 1440, height: 930}});
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  page.on('console', message => {
    if (message.type() === 'error' && /shader|WebGLProgram/i.test(message.text())) errors.push(message.text());
  });
  await page.goto(process.env.E_APP_URL || 'http://127.0.0.1:16768/');
  await page.waitForFunction(() => window.webcad?.api?.getState()?.summary.kernelReady);
  const baseline = await page.evaluate(async () => {
    const api = window.webcad.api;
    await api.run({context: api.createRequestContext(), idempotencyKey: crypto.randomUUID(), steps: [{
      id: 'ring', method: 'add', args: {op: 'quickModel', refs: [], params: {kind: 'roundedFlatFrame',
        outerWidth: 35, outerHeight: 25, innerWidth: 27, innerHeight: 17, outerRadius: 6, innerRadius: 2,
        thickness: 4, edgeRadius: 1.25}},
    }]});
    await api.setView({context: api.createRequestContext(), direction: 'iso', grid: false, selectedIds: []});
    const host = window.webcad.api.getState().view.experience;
    return {camera: host.camera, state: api.getState(), cookie: document.cookie};
  });
  const canvas = page.locator('#viewport canvas');
  const pixels = () => canvas.evaluate(node => node.toDataURL());
  const initial = await pixels();
  await page.locator('.file-menu > summary').click();
  await page.locator('[data-viewport-panel="display"]').click();
  const details = page.locator('.viewport-e-sweep');
  await details.locator('summary').click();
  const panel = page.getByRole('group', {name: '扫光控制'});
  const read = () => page.evaluate(() => window.webcad.api.getState().view.experience.lightSweep);
  await page.waitForFunction(() => window.webcad.api.getState().view.experience.lightSweep.active);
  const tilt = panel.getByRole('spinbutton', {name: '指定灯光高度 °'});
  await tilt.fill('30');
  await tilt.press('Tab');
  const azimuth = panel.getByRole('spinbutton', {name: '指定扫光方位 °'});
  await azimuth.fill('-120');
  await azimuth.press('Tab');
  await panel.getByRole('button', {name: '存为 A', exact: true}).click();
  await panel.getByText('已采集 A').waitFor();
  const directionA = await read();
  const imageA = await pixels();
  await panel.getByRole('slider', {name: '灯条宽度', exact: true}).press('ArrowRight');
  await azimuth.fill('55');
  await azimuth.press('Tab');
  await panel.getByRole('button', {name: '采集 B', exact: true}).click();
  await panel.getByText('已采集 B').waitFor();
  const directionB = await read();
  assert.notEqual(await pixels(), imageA);
  assert.ok(directionB.width > directionA.width);
  if (evidence) {
    await mkdir(evidence, {recursive: true});
    await page.screenshot({path: join(evidence, 'E08-sweep.png')});
  }
  await panel.getByRole('button', {name: '连续扫光', exact: true}).click();
  await page.waitForFunction(old => window.webcad.api.getState().view.experience.lightSweep.azimuth !== old, directionB.azimuth);
  await panel.getByRole('button', {name: '反向', exact: true}).click();
  assert.equal((await read()).direction, -1);
  await panel.getByRole('button', {name: '暂停', exact: true}).click();
  const paused = await read();
  assert.equal(paused.playing, false);
  await panel.getByRole('button', {name: '恢复默认', exact: true}).click();
  assert.equal((await read()).azimuth, -65);

  const bounds = await canvas.boundingBox();
  await page.mouse.move(bounds.x + bounds.width * .45, bounds.y + bounds.height * .35);
  await page.mouse.down();
  await page.mouse.move(bounds.x + bounds.width * .5, bounds.y + bounds.height * .48, {steps: 6});
  await page.mouse.up();
  const locked = await page.evaluate(() => window.webcad.api.getState().view.experience.camera);
  assert.deepEqual(cameraDifferences(baseline.camera, locked), []);
  await details.locator('summary').click();
  await page.waitForFunction(() => !window.webcad.api.getState().view.experience.lightSweep.active);
  await page.waitForFunction(initial => document.querySelector('#viewport canvas').toDataURL() === initial, initial);
  const result = await page.evaluate(() => {
    const host = window.webcad.api.getState().view.experience;
    const {A, B} = host.comparison;
    return {camera: host.camera, state: window.webcad.api.getState(), cookie: document.cookie,
      mode: host.render, sweep: host.lightSweep, revisions: [A.revision, B.revision]};
  });
  assert.deepEqual(cameraDifferences(baseline.camera, result.camera), []);
  assert.equal(result.mode.temporaryMaterials, 0);
  assert.deepEqual(result.state.features, baseline.state.features);
  assert.deepEqual(result.state.appearance, baseline.state.appearance);
  assert.equal(result.cookie, baseline.cookie);
  assert.deepEqual(errors, []);
  if (evidence) await writeFile(join(evidence, 'E08-sweep-result.json'), JSON.stringify(
    {directionA, directionB, revisions: result.revisions, camera: result.camera, post: result.sweep}, null, 2));
  console.log(JSON.stringify({directionA, directionB, post: result.sweep, revisions: result.revisions}));
} finally {
  await browser.close();
}
