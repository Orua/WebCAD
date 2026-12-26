import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {mkdir, writeFile} from 'node:fs/promises';
import {join} from 'node:path';

const require = createRequire(import.meta.url);
const {chromium} = require(process.env.E_PLAYWRIGHT_ROOT || 'playwright');
const browser = await chromium.launch({channel: process.env.E_BROWSER_CHANNEL || 'msedge',
  headless: true, args: ['--enable-unsafe-swiftshader']});
const evidence = process.env.E_EVIDENCE_DIR;
const settings = {viewport: {width: 1440, height: 930}};
const url = process.env.E_APP_URL || 'http://127.0.0.1:16768/';
const errors = [];

async function startPage() {
  const page = await browser.newPage(settings);
  page.on('pageerror', error => errors.push(error.message));
  page.on('console', message => {
    if (message.type() === 'error' && /WebGLProgram|shader/i.test(message.text())) errors.push(message.text());
  });
  await page.goto(url);
  await page.waitForFunction(() => window.webcad?.api?.getState()?.summary.kernelReady);
  return page;
}

try {
  if (evidence) await mkdir(evidence, {recursive: true});
  const transparent = await startPage();
  const stack = await transparent.evaluate(async () => {
    const api = window.webcad.api;
    const context = () => api.createRequestContext();
    const names = ['下红', '上蓝'];
    const result = await api.run({context: context(), idempotencyKey: crypto.randomUUID(),
      steps: names.map((name, i) => ({id: 'layer-' + i, method: 'add', args: {op: 'box', refs: [], name,
        params: {width: 20, depth: 20, height: 2},
        placement: {version: 1, frame: {kind: 'snapshot', origin: [0, 0, i * 7], quaternion: [0, 0, 0, 1]},
          sourceAnchor: {kind: 'model-origin'}}}}))});
    if (result.status !== 'completed') throw new Error(JSON.stringify(result.error));
    const bodies = api.getState().bodies;
    for (const [name, color] of [['下红', '#e52128'], ['上蓝', '#213de0']]) {
      const body = bodies.find(item => item.name === name);
      const receipt = await api.execute({context: context(), idempotencyKey: crypto.randomUUID(),
        action: 'body.appearance', args: {bodyIds: [body.id], color, opacity: .57}});
      if (receipt.status !== 'committed') throw new Error(JSON.stringify(receipt.error));
    }
    const report = await api.measure({context: context(), bodyId: bodies[0].id});
    const [x, y] = report.bounds.min.map((value, axis) => (value + report.bounds.max[axis]) / 2);
    return {revision: api.getState().context.revision, x, y};
  });
  const side = async z => transparent.evaluate(async ({x, y, z}) => {
    const api = window.webcad.api;
    await api.setView({context: api.createRequestContext(), projection: 'orthographic', display: 'solid',
      selectedIds: [], grid: false, anchorVisible: false,
      camera: {position: [x, y, z], target: [x, y, 4], up: [0, 1, 0], orthographicHeightMm: 34}});
    const canvas = document.querySelector('#viewport canvas');
    const gl = canvas.getContext('webgl2');
    const sample = new Uint8Array(4);
    gl.readPixels(canvas.width / 2, canvas.height / 2, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, sample);
    const state = api.getState();
    return {rgba: [...sample], revision: state.context.revision, rendered: state.display.rendered.revision};
  }, {...stack, z});
  const top = await side(65);
  if (evidence) await transparent.screenshot({path: join(evidence, 'E06-transparent-top.png')});
  const bottom = await side(-65);
  if (evidence) await transparent.screenshot({path: join(evidence, 'E06-transparent-bottom.png')});
  assert.equal(top.revision, stack.revision);
  assert.equal(bottom.rendered, stack.revision);
  assert.ok(top.rgba[2] > top.rgba[0] && bottom.rgba[0] > bottom.rgba[2], JSON.stringify({top, bottom}));
  await transparent.close();

  const metals = await startPage();
  const bodyId = await metals.evaluate(async () => {
    const api = window.webcad.api;
    await api.run({context: api.createRequestContext(), idempotencyKey: crypto.randomUUID(), steps: [{
      id: 'frame', method: 'add', args: {op: 'quickModel', refs: [], params: {kind: 'roundedFlatFrame',
        outerWidth: 35, outerHeight: 25, innerWidth: 27, innerHeight: 17, outerRadius: 6, innerRadius: 2,
        thickness: 4, edgeRadius: 1.25}},
    }]});
    await api.setView({context: api.createRequestContext(), direction: 'iso', projection: 'orthographic',
      grid: false, selectedIds: []});
    return api.getState().bodies[0].id;
  });
  await metals.locator('.viewport-e-render-modes > summary').click();
  await metals.getByRole('combobox', {name: '当前显示模式'}).selectOption('product');
  const calibration = metals.getByLabel('金属调校');
  const hash = () => metals.evaluate(async () => {
    const png = await new Promise(resolve => document.querySelector('#viewport canvas').toBlob(resolve));
    return [...new Uint8Array(await crypto.subtle.digest('SHA-256', await png.arrayBuffer()))]
      .map(byte => byte.toString(16).padStart(2, '0')).join('');
  });
  const finishes = [];
  for (const finish of ['nickel', 'gunmetal', 'matt-nickel', 'antique-brass', 'silver-925']) {
    const revision = await metals.evaluate(async ({bodyId, finish}) => {
      const api = window.webcad.api;
      const receipt = await api.execute({context: api.createRequestContext(), idempotencyKey: crypto.randomUUID(),
        action: 'body.appearance', args: {bodyIds: [bodyId], finish}});
      if (receipt.status !== 'committed') throw new Error(JSON.stringify(receipt.error));
      return api.getState().context.revision;
    }, {bodyId, finish});
    await calibration.uncheck();
    const before = await hash();
    await calibration.check();
    const after = await hash();
    assert.notEqual(before, after);
    assert.equal(await metals.evaluate(() => window.webcad.api.getState().context.revision), revision);
    if (evidence) await metals.screenshot({path: join(evidence, `E07-finish-${finish}.png`)});
    finishes.push({finish, before, after, revision});
  }
  assert.equal(new Set(finishes.map(item => item.after)).size, finishes.length);
  assert.deepEqual(errors, []);
  if (evidence) await writeFile(join(evidence, 'E06-E07-appearance-current.json'),
    JSON.stringify({transparent: {top, bottom}, finishes}, null, 2));
  console.log(JSON.stringify({top, bottom, finishes: finishes.map(item => item.finish)}));
} finally {
  await browser.close();
}
