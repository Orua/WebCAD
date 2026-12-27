import {waitForViewport} from '../../../scripts/acceptance/viewport-ui.mjs';
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {mkdir} from 'node:fs/promises';
import {join} from 'node:path';

const require = createRequire(import.meta.url);
const {chromium} = require(process.env.E_PLAYWRIGHT_ROOT || 'playwright');
const browser = await chromium.launch({channel: process.env.E_BROWSER_CHANNEL || 'msedge',
  headless: true, args: ['--enable-unsafe-swiftshader']});
const evidence = process.env.E_EVIDENCE_DIR;

try {
  const page = await browser.newPage({viewport: {width: 1280, height: 800}});
  page.setDefaultTimeout(12000);
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.goto(process.env.E_APP_URL || 'http://127.0.0.1:16768/');
  await waitForViewport(page);
  const revision = await page.evaluate(async () => {
    const api = window.webcad.api;
    await api.run({context: api.createRequestContext(), idempotencyKey: crypto.randomUUID(), steps: [{
      id: 'first', method: 'add', args: {op: 'box', name: '快捷测试件', params: {width: 35, depth: 25, height: 4}, refs: []},
    }]});
    const state = api.getState();
    await api.setView({context: api.createRequestContext(), selectedIds: [state.bodies[0].id]});
    return state.context.revision;
  });
  const canvas = page.locator('#viewport canvas');
  const bounds = await canvas.boundingBox();
  const x = bounds.x + bounds.width / 2;
  const y = bounds.y + bounds.height / 2;
  const panel = page.getByRole('region', {name: '上下文快捷操作'});
  await page.mouse.move(x, y);
  await page.mouse.down({button: 'right'});
  await page.mouse.move(x + 20, y + 10);
  await page.mouse.up({button: 'right'});
  assert.equal(await panel.count(), 0);
  await page.mouse.click(x, y, {button: 'right'});
  await panel.waitFor();
  const placed = await panel.boundingBox();
  assert.ok(x < placed.x || x > placed.x + placed.width || y < placed.y || y > placed.y + placed.height);
  await panel.getByRole('button', {name: '设为常用 仅看选中'}).click();
  await panel.getByRole('button', {name: '取消常用 仅看选中'}).waitFor();
  if (evidence) {
    await mkdir(evidence, {recursive: true});
    await page.screenshot({path: join(evidence, 'E04-shortcuts.png')});
  }
  await panel.getByRole('button', {name: '仅看选中', exact: true}).click();
  await page.waitForFunction(() => window.webcad.api.getState().view.temporaryDisplay === 'selectedOnly');
  await page.getByRole('button', {name: '恢复显示', exact: true}).click();
  await page.waitForFunction(() => window.webcad.api.getState().view.temporaryDisplay === 'normal');
  assert.equal(await page.evaluate(() => window.webcad.api.getState().context.revision), revision);

  await canvas.focus();
  await page.keyboard.press('Shift+F10');
  const search = panel.getByRole('searchbox', {name: '搜索快捷命令'});
  await search.fill('box');
  await panel.locator('[data-command="box"]').waitFor();
  await page.keyboard.press('Escape');
  assert.equal(await panel.count(), 0);
  const settings = await page.evaluate(() => JSON.parse(localStorage.getItem('webcad.viewport-e.quick-commands.v1')));
  assert.equal(settings.favorites[0], 'isolateSelected');
  assert.equal(settings.recent[0], 'isolateSelected');
  assert.deepEqual(errors, []);
  console.log(JSON.stringify({revision, settings}));
} finally {
  await browser.close();
}
