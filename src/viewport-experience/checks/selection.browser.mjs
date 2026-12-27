import {waitForViewport} from '../../../scripts/acceptance/viewport-ui.mjs';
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
  const initial = await page.evaluate(async () => {
    const api = window.webcad.api;
    const receipts = [];
    for (const [z, name] of [[0, '下框'], [10, '上板']]) {
      const result = await api.run({context: api.createRequestContext(), idempotencyKey: crypto.randomUUID(), steps: [{
        id: 'part', method: 'add', args: {op: 'box', name, params: {width: 35, depth: 25, height: 4}, refs: [],
          placement: {version: 1, frame: {kind: 'snapshot', origin: [0, 0, z], quaternion: [0, 0, 0, 1]},
            sourceAnchor: {kind: 'model-origin'}}},
      }]});
      receipts.push(result);
    }
    await api.setView({context: api.createRequestContext(), direction: 'top', projection: 'orthographic',
      selectionMode: 'face', selectedIds: [], grid: false, anchorVisible: false, fit: false,
      camera: {position: [17.5, 12.5, 70], target: [17.5, 12.5, 0], up: [0, 1, 0], orthographicHeightMm: 44}});
    const state = api.getState();
    return {selection: state.selection, count: state.bodies.length, revision: state.context.revision, receipts};
  });
  assert.equal(initial.count, 2, JSON.stringify(initial.receipts));
  const canvas = page.locator('#viewport canvas');
  const box = await canvas.boundingBox();
  const x = box.x + box.width / 2;
  const y = box.y + box.height / 2;
  const open = async () => {
    await page.mouse.move(x, y);
    await page.keyboard.down('Alt');
    await page.mouse.click(x, y);
    await page.keyboard.up('Alt');
  };
  await open();
  const chooser = page.getByRole('region', {name: '重叠选取'});
  const rows = chooser.getByRole('option');
  assert.equal(await rows.count(), 4);
  const options = await rows.allTextContents();
  await rows.nth(2).hover();
  assert.equal(await rows.nth(2).getAttribute('aria-selected'), 'true');
  assert.deepEqual(await page.evaluate(() => window.webcad.api.getState().selection), initial.selection);
  await page.keyboard.press('Escape');
  assert.equal(await chooser.count(), 0);
  assert.deepEqual(await page.evaluate(() => window.webcad.api.getState().selection), initial.selection);

  await open();
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Tab');
  assert.equal(await rows.nth(2).getAttribute('aria-selected'), 'true');
  if (evidence) {
    await mkdir(evidence, {recursive: true});
    await page.screenshot({path: join(evidence, 'E03-alt-prehighlight.png')});
  }
  await page.keyboard.press('Enter');
  assert.equal(await chooser.count(), 0);
  const end = await page.evaluate(() => {
    const state = window.webcad.api.getState();
    return {selection: state.selection, revision: state.context.revision};
  });
  assert.notDeepEqual(end.selection, initial.selection);
  assert.equal(end.revision, initial.revision);
  assert.deepEqual(errors, []);
  if (evidence) await writeFile(join(evidence, 'E03-alt-result.json'), JSON.stringify({options, end}, null, 2));
  console.log(JSON.stringify({options, end}));
} finally {
  await browser.close();
}
