import {waitForViewport} from '../../../scripts/acceptance/viewport-ui.mjs';
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {mkdir, writeFile} from 'node:fs/promises';
import {join} from 'node:path';

const require = createRequire(import.meta.url);
const {chromium} = require(process.env.E_PLAYWRIGHT_ROOT || 'playwright');
const context = await chromium.launchPersistentContext('', {channel: 'msedge', headless: true,
  viewport: {width: 1440, height: 930}, args: ['--no-first-run', '--enable-unsafe-swiftshader']});
const evidence = process.env.E_EVIDENCE_DIR;

try {
  const settings = context.pages()[0];
  await settings.goto('edge://settings/appearance', {waitUntil: 'domcontentloaded'});
  const zoom = settings.locator('fluent-menu-button[aria-label^="页面缩放"], fluent-menu-button[aria-label^="Page zoom"]');
  await zoom.click();
  await settings.getByRole('menuitemradio', {name: '125%', exact: true}).click();
  await settings.locator('fluent-menu-button[aria-label$="125%"]').waitFor();

  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.goto(process.env.E_APP_URL || 'http://127.0.0.1:16768/');
  await waitForViewport(page);
  const layout = await page.evaluate(() => ({ratio: devicePixelRatio, cssWidth: innerWidth, cssHeight: innerHeight,
    actual: document.querySelector('#viewport canvas').width}));
  assert.ok(Math.abs(layout.ratio - 1.25) < 1e-9, JSON.stringify(layout));
  await page.getByRole('tab', {name: '路径', exact: true}).click();
  await page.getByRole('button', {name: '绘制轮廓', exact: true}).click();
  const dialog = page.locator('[data-command-id="sketchProfile"]').filter({has: page.locator('form')});
  await dialog.getByRole('button', {name: '清空', exact: true}).click();
  await dialog.getByRole('button', {name: '连线工具'}).click();
  await dialog.getByRole('button', {name: '输出线框', exact: true}).click();
  const svg = dialog.getByRole('img', {name: '本任务轮廓平面绘图区'});
  const coordinates = await svg.evaluate(element => new DOMPoint(0, 0).matrixTransform(element.getScreenCTM()).toJSON());
  await page.mouse.click(coordinates.x, coordinates.y);
  const panel = dialog.getByRole('region', {name: '精确连线'});
  const bounds = await panel.boundingBox();
  assert.ok(bounds.x >= 0 && bounds.y >= 0 && bounds.x + bounds.width <= layout.cssWidth
    && bounds.y + bounds.height <= layout.cssHeight);
  await panel.getByRole('textbox', {name: '长度 mm'}).fill('18.5');
  await page.keyboard.press('Tab');
  await panel.getByRole('textbox', {name: '角度 °', exact: true}).fill('-15');
  if (evidence) {
    await mkdir(evidence, {recursive: true});
    await page.screenshot({path: join(evidence, 'E01-browser-zoom-125.png')});
  }
  await page.keyboard.press('Enter');
  await dialog.getByRole('button', {name: '完成轮廓', exact: true}).click();
  await page.waitForFunction(() => window.webcad.api.getState().features.some(item => item.op === 'sketchProfile'));
  const exact = await page.evaluate(async () => {
    const api = window.webcad.api;
    const bodyId = api.getState().bodies[0].id;
    return api.queryGeometry({context: api.createRequestContext(), bodyId, kind: 'edge'});
  });
  assert.equal(exact.status, 'read');
  assert.equal(exact.items.length, 1);
  assert.ok(Math.abs(exact.items[0].lengthMm - 18.5) < 1e-7);
  assert.deepEqual(errors, []);
  const result = {layout, bounds, lengthMm: exact.items[0].lengthMm};
  if (evidence) await writeFile(join(evidence, 'E01-browser-zoom-125.json'), JSON.stringify(result, null, 2));
  console.log(JSON.stringify(result));
} finally {
  await context.close();
}
