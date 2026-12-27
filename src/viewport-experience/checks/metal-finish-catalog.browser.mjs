import {togglePanel, waitForViewport} from '../../../scripts/acceptance/viewport-ui.mjs';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {createRequire} from 'node:module';
import {mkdir, writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {DEFAULT_METAL_CONFIG} from '../../metal-presets.js';
import {cameraDifferences} from '../navigation/camera-state.js';

const {chromium} = createRequire(import.meta.url)(process.env.E_PLAYWRIGHT_ROOT || 'playwright');
const browser = await chromium.launch({channel: process.env.E_BROWSER_CHANNEL || 'msedge',
  headless: true, args: ['--enable-unsafe-swiftshader']});
const evidence = process.env.E_EVIDENCE_DIR;
const errors = [];
const finishes = DEFAULT_METAL_CONFIG.materials.filter(finish => finish.id !== 'design');
const viewport = {width: 1440, height: 930};

try {
  const page = await browser.newPage({viewport});
  page.on('pageerror', error => errors.push(error.message));
  page.on('console', message => {
    if (message.type() === 'error' && /WebGLProgram|shader/i.test(message.text())) errors.push(message.text());
  });
  await page.goto(process.env.E_APP_URL || 'http://127.0.0.1:16768/');
  await waitForViewport(page);
  const setup = await page.evaluate(async () => {
    const api = window.webcad.api;
    const context = () => api.createRequestContext();
    const model = await api.run({context: context(), idempotencyKey: crypto.randomUUID(), steps: [{
      id: 'ring', method: 'add', args: {op: 'quickModel', refs: [], params: {kind: 'roundedFlatFrame',
        outerWidth: 35, outerHeight: 25, innerWidth: 27, innerHeight: 17, outerRadius: 6, innerRadius: 2,
        thickness: 4, edgeRadius: 1.25}},
    }]});
    if (model.status !== 'completed') throw new Error(JSON.stringify(model.results?.[0]?.result ?? model.error));
    const id = api.getState().bodies[0].id;
    const read = await api.measure({context: context(), bodyId: id});
    const report = await api.queryGeometry({context: context(), bodyId: id, kind: 'edge', limit: 1});
    await api.setView({context: context(), direction: 'iso', projection: 'orthographic', display: 'solid',
      grid: false, anchorVisible: false, selectedIds: []});
    const gl = document.querySelector('#viewport canvas').getContext('webgl2');
    const ext = gl.getExtension('WEBGL_debug_renderer_info');
    return {id, bounds: read.bounds, volume: read.volume, topology: report.geometryFingerprint,
      camera: window.webcad.api.getState().view.experience.camera,
      renderer: ext ? gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER)};
  });
  const mode = page.locator('.viewport-e-render-modes');
  await togglePanel(page);
  await mode.getByRole('combobox', {name: '当前显示模式'}).selectOption('product');
  await mode.getByLabel('接触阴影').uncheck();
  const calibration = mode.getByLabel('金属调校');
  if (evidence) await mkdir(evidence, {recursive: true});

  const capture = async (finish, suffix) => {
    const result = await page.evaluate(() => {
      const canvas = document.querySelector('#viewport canvas');
      const gl = canvas.getContext('webgl2');
      const pixels = new Uint8Array(canvas.width * canvas.height * 4);
      gl.readPixels(0, 0, canvas.width, canvas.height, gl.RGBA, gl.UNSIGNED_BYTE, pixels);
      const base = pixels.slice(0, 3);
      let count = 0, chroma = 0, luma = 0, highlights = 0, shadows = 0;
      for (let i = 0; i < pixels.length; i += 16) {
        const r = pixels[i], g = pixels[i + 1], b = pixels[i + 2];
        if (Math.max(Math.abs(r - base[0]), Math.abs(g - base[1]), Math.abs(b - base[2])) <= 3) continue;
        count++;
        chroma += Math.max(r, g, b) - Math.min(r, g, b);
        const y = .2126 * r + .7152 * g + .0722 * b;
        luma += y;
        if (Math.min(r, g, b) >= 252) highlights++;
        if (y < 20) shadows++;
      }
      const api = window.webcad.api;
      return {
        png: canvas.toDataURL('image/png').split(',')[1],
        camera: window.webcad.api.getState().view.experience.camera,
        revision: api.getState().context.revision, rendered: api.getState().display.rendered?.revision,
        resolution: [canvas.width, canvas.height],
        pixels: {sampledForeground: count, chroma: chroma / count, luma: luma / count,
          whiteClippingFraction: highlights / count, darkFraction: shadows / count},
      };
    });
    const {png, ...data} = result;
    assert.ok(data.pixels.sampledForeground > 1000, JSON.stringify(data));
    assert.deepEqual(cameraDifferences(setup.camera, data.camera), []);
    assert.equal(data.rendered, data.revision);
    const bytes = Buffer.from(png, 'base64');
    if (evidence) await writeFile(join(evidence, `${finish}-${suffix}.png`), bytes);
    return {...data, sha256: createHash('sha256').update(bytes).digest('hex')};
  };

  const results = [];
  for (const {id, label} of finishes) {
    const revision = await page.evaluate(async ({bodyId, finish}) => {
      const api = window.webcad.api;
      const result = await api.execute({context: api.createRequestContext(), idempotencyKey: crypto.randomUUID(),
        action: 'body.appearance', args: {bodyIds: [bodyId], finish}});
      if (result.status !== 'committed') throw new Error(JSON.stringify(result.error));
      return api.getState().context.revision;
    }, {bodyId: setup.id, finish: id});
    await calibration.uncheck();
    const before = await capture(id, 'before');
    await calibration.check();
    const after = await capture(id, 'after');
    assert.deepEqual(after.resolution, before.resolution);
    assert.equal(before.revision, revision);
    assert.equal(after.revision, revision);
    results.push({id, label, before, after});
  }
  const sameModel = await page.evaluate(async bodyId => {
    const api = window.webcad.api;
    const read = await api.measure({context: api.createRequestContext(), bodyId});
    const report = await api.queryGeometry({context: api.createRequestContext(), bodyId, kind: 'edge', limit: 1});
    return {bounds: read.bounds, volume: read.volume, topology: report.geometryFingerprint};
  }, setup.id);
  assert.deepEqual(sameModel, {bounds: setup.bounds, volume: setup.volume, topology: setup.topology});
  if (evidence) await writeFile(join(evidence, 'E07-finish-catalog.json'),
    JSON.stringify({engine: browser.version(), viewport, setup, results}, null, 2));
  console.log(JSON.stringify(results.map(({id, before, after}) => ({id, changed: before.sha256 !== after.sha256,
    chroma: +after.pixels.chroma.toFixed(1), luma: +after.pixels.luma.toFixed(1)}))));
  assert.deepEqual(errors, []);
  for (const {label, before, after} of results) assert.notEqual(before.sha256, after.sha256, label);
  assert.equal(new Set(results.map(item => item.after.sha256)).size, finishes.length);
  const matte = results.find(finish => finish.id === 'matt-gunmetal');
  assert.ok(matte.before.pixels.darkFraction - matte.after.pixels.darkFraction >= .05,
    'The matte gunmetal fixture should retain visible dark detail');
  assert.ok(matte.after.pixels.whiteClippingFraction <= matte.before.pixels.whiteClippingFraction);
} finally {
  await browser.close();
}
