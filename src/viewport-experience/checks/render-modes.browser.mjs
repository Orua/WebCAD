import {togglePanel, waitForViewport} from '../../../scripts/acceptance/viewport-ui.mjs';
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
  await page.goto(process.env.E_APP_URL || 'http://127.0.0.1:16768/');
  await waitForViewport(page);
  const original = await page.evaluate(async () => {
    const api = window.webcad.api;
    await api.run({context: api.createRequestContext(), idempotencyKey: crypto.randomUUID(), steps: [{
      id: 'ring', method: 'add', args: {op: 'quickModel', refs: [], params: {kind: 'roundedFlatFrame',
        outerWidth: 35, outerHeight: 25, innerWidth: 27, innerHeight: 17, outerRadius: 6, innerRadius: 2,
        thickness: 4, edgeRadius: 1.25}},
    }]});
    const id = api.getState().bodies[0].id;
    await api.execute({context: api.createRequestContext(), idempotencyKey: crypto.randomUUID(),
      action: 'body.appearance', args: {bodyIds: [id], finish: 'light-gold'}});
    await api.setView({context: api.createRequestContext(), direction: 'iso', anchorVisible: true, grid: true,
      selectedIds: [id], display: 'edges'});
    return {state: api.getState(), cookies: document.cookie, camera: window.webcad.api.getState().view.experience.camera};
  });
  const details = page.locator('.viewport-e-render-modes');
  await togglePanel(page);
  const modes = details.getByRole('combobox', {name: '当前显示模式'});
  const screenshot = async name => {
    if (!evidence) return;
    await mkdir(evidence, {recursive: true});
    await page.screenshot({path: join(evidence, `E06-${name}.png`)});
  };
  const signature = () => page.evaluate(() => document.querySelector('#viewport canvas').toDataURL());
  const readMode = () => page.evaluate(() => window.webcad.api.getState().view.experience.render);
  const modeling = await signature();
  await screenshot('modeling');
  await modes.selectOption('inspect');
  assert.equal((await readMode()).mode, 'inspect');
  const inspect = await signature();
  assert.notEqual(inspect, modeling);
  await screenshot('inspection');
  await modes.selectOption('product');
  const product = await signature();
  assert.notEqual(product, inspect);
  // Check both the setting and the actual shadow render targets (two textures).
  const textures = () => page.evaluate(() => window.webcad.api.getState({fields: ['inspection']}).inspection.framePerformance.textures);
  assert.equal((await readMode()).contactShadow, true);
  const withShadow = await textures();
  const shadow = details.getByLabel('接触阴影');
  await shadow.uncheck();
  assert.equal((await readMode()).contactShadow, false);
  assert.equal(await textures(), withShadow - 2);
  assert.notEqual(await signature(), product);
  await shadow.check();
  assert.equal(await textures(), withShadow);
  assert.equal(await signature(), product);
  await screenshot('product');
  const modesWithGuides = details.getByLabel('显示编辑辅助');
  await modesWithGuides.check();
  assert.equal((await readMode()).showGuides, true);
  await modesWithGuides.uncheck();
  await modes.selectOption('modeling');
  assert.equal((await readMode()).temporaryMaterials, 0);
  assert.equal(await signature(), modeling);

  const current = await page.evaluate(() => ({state: window.webcad.api.getState(), cookies: document.cookie,
    camera: window.webcad.api.getState().view.experience.camera}));
  for (const field of ['selection', 'hidden', 'appearance', 'displayPreferences', 'features']) {
    assert.deepEqual(current.state[field], original.state[field]);
  }
  assert.equal(current.state.context.revision, original.state.context.revision);
  assert.equal(current.cookies, original.cookies);
  assert.deepEqual(cameraDifferences(current.camera, original.camera), []);
  assert.equal(current.state.display.error, null);
  assert.deepEqual(errors, []);
  if (evidence) await writeFile(join(evidence, 'E06-mode-result.json'),
    JSON.stringify({revision: current.state.context.revision, state: await readMode(), camera: current.camera}, null, 2));
  console.log(JSON.stringify({revision: current.state.context.revision, state: await readMode()}));
} finally {
  await browser.close();
}
