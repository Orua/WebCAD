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
const contexts = [
  {name: 'desktop', viewport: {width: 1600, height: 1000}},
  {name: 'laptop', viewport: {width: 1280, height: 800}},
  {name: 'narrow-hidpi', viewport: {width: 760, height: 840}, deviceScaleFactor: 2, reducedMotion: 'reduce'},
];
const firstPose = {position: [35, -42, 38], target: [4, 7, 0], up: [0, 0, 1], orthographicHeightMm: 62.75};
const secondPose = {position: [6, 39, 15], target: [0, 0, 0], up: [0, 0, 1]};

try {
  for (const {name, ...dimensions} of contexts) {
    const page = await browser.newPage(dimensions);
    page.setDefaultTimeout(14000);
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.goto(url);
    await page.waitForFunction(() => window.webcad?.api?.getState()?.summary.kernelReady);
    const prepared = await page.evaluate(async pose => {
      const api = window.webcad.api;
      const context = api.createRequestContext();
      const box = await api.run({context, idempotencyKey: crypto.randomUUID(),
        steps: [{id: 'box', method: 'add', args: {op: 'box', params: {width: 35, depth: 25, height: 4}, refs: []}}]});
      const result = await api.setView({context: api.createRequestContext(), projection: 'orthographic', fit: false,
        camera: pose, section: {axis: 'Y', position: 6, enabled: true}});
      return {box, result, pose: window.webcadViewportExperience.bookmarks.read(), revision: api.getState().context.revision};
    }, firstPose);
    assert.equal(prepared.pose.projection, 'orthographic', JSON.stringify(prepared.result));
    assert.equal(prepared.pose.orthographicHeightMm, 62.75);
    assert.ok(prepared.pose.section.enabled);
    assert.equal(await page.evaluate(() => window.webcad.api.getState().bodies.length), 1, JSON.stringify(prepared.box));

    const details = page.locator('.viewport-e-bookmarks');
    await details.locator('summary').click();
    const panel = details.getByRole('region', {name: '观察机位'});
    await panel.getByRole('textbox', {name: '机位名称'}).fill('切面检查');
    await panel.getByRole('button', {name: '保存', exact: true}).click();
    await page.evaluate(async pose => {
      const api = window.webcad.api;
      await api.setView({context: api.createRequestContext(), projection: 'perspective', fit: false, camera: pose,
        section: {axis: 'X', position: 5, enabled: false}});
    }, secondPose);
    assert.equal(await page.evaluate(() => window.webcadViewportExperience.bookmarks.read().projection), 'perspective');
    const bounds = await panel.boundingBox();
    assert.ok(bounds.x >= 0 && bounds.x + bounds.width <= dimensions.viewport.width);
    assert.ok(bounds.y >= 0 && bounds.y + bounds.height <= dimensions.viewport.height);
    if (name === 'laptop') await panel.getByLabel('平滑切换').uncheck();
    if (name === 'narrow-hidpi') assert.equal(await panel.getByLabel('平滑切换').isChecked(), false);

    await panel.getByRole('button', {name: '恢复', exact: true}).click();
    await panel.getByText('机位已恢复', {exact: true}).waitFor();
    const restored = await page.evaluate(async expected => {
      const {cameraDifferences} = await import('/src/viewport-experience/navigation/camera-state.js');
      const pose = window.webcadViewportExperience.bookmarks.read();
      return {pose, differences: cameraDifferences(expected, pose), revision: window.webcad.api.getState().context.revision};
    }, prepared.pose);
    assert.deepEqual(restored.differences, []);
    assert.equal(restored.revision, prepared.revision);
    assert.deepEqual(errors, []);

    if (evidence) {
      await mkdir(evidence, {recursive: true});
      await page.screenshot({path: join(evidence, `E05-${name}.png`)});
      await writeFile(join(evidence, `E05-${name}.json`), JSON.stringify({name, restored, dimensions}, null, 2));
    }
    console.log(JSON.stringify({name, revision: restored.revision, differences: restored.differences}));
    await page.close();
  }
} finally {
  await browser.close();
}
