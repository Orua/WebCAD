import {framePhases} from '../../../scripts/acceptance/frame-samples.mjs';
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
const browserSize = {width: 1440, height: 930};

try {
  const page = await browser.newPage({viewport: browserSize});
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.goto(process.env.E_APP_URL || 'http://127.0.0.1:16768/');
  await waitForViewport(page);
  const scene = await page.evaluate(async () => {
    const api = window.webcad.api;
    const steps = Array.from({length: 24}, (_, i) => ({
      id: 'piece-' + i, method: 'add',
      args: {op: 'torus', params: {majorRadius: 8 + i % 3, minorRadius: 1.6}, refs: [],
        placement: {version: 1, frame: {kind: 'snapshot', origin: [i % 6 * 24, Math.floor(i / 6) * 26, i % 2],
          quaternion: [0, 0, 0, 1]}, sourceAnchor: {kind: 'model-origin'}}},
    }));
    const began = performance.now();
    const receipt = await api.run({context: api.createRequestContext(), idempotencyKey: crypto.randomUUID(), steps});
    await api.setView({context: api.createRequestContext(), direction: 'iso', grid: false, anchorVisible: false, selectedIds: []});
    const state = api.getState();
    const {framePerformance} = api.getState({fields: ['inspection']}).inspection;
    const gl = document.querySelector('#viewport canvas').getContext('webgl2');
    const extension = gl.getExtension('WEBGL_debug_renderer_info');
    return {count: state.bodies.length, revision: state.context.revision, viewport: framePerformance,
      camera: state.view.experience.camera, detail: state.display.detail, readyAndRenderMs: performance.now() - began,
      renderer: extension ? gl.getParameter(extension.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER),
      status: receipt.status, error: receipt.error};
  });
  assert.equal(scene.count, 24, JSON.stringify(scene));
  const canvas = page.locator('#viewport canvas');
  const location = await canvas.boundingBox();
  await togglePanel(page);
  const toggle = page.getByLabel('空闲时按需绘制');
  const {begin: report, finish} = framePhases(page);
  const elapsedSample = duration => page.evaluate(duration => new Promise(resolve => setTimeout(resolve, duration)), duration);
  const signature = () => canvas.evaluate(element => element.toDataURL());
  const full = () => page.waitForFunction(() => window.webcad.api.getState().display?.detail?.phase === 'fine');
  const bookmark = action => page.evaluate(action => {
    const api = window.webcad.api;
    return api.setView({context: api.createRequestContext(), experience: {action, name: 'performance'}});
  }, action);
  const saved = await bookmark('bookmarkSave');
  assert.equal(saved.status, 'read', JSON.stringify(saved.error));
  const result = [];
  let baseline;
  for (const enabled of [false, true]) {
    if (enabled) await toggle.check();
    else await toggle.uncheck();
    await togglePanel(page);
    const restored = await bookmark('bookmarkRestore');
    assert.equal(restored.status, 'read', JSON.stringify(restored.error));
    await page.mouse.move(location.x + location.width * .4, location.y + location.height * .5);
    await full();
    await elapsedSample(500);
    const unchanged = await signature();
    if (baseline) assert.equal(unchanged, baseline);
    else baseline = unchanged;
    await report('idle');
    await elapsedSample(1200);
    const idle = await finish();
    assert.equal(await signature(), unchanged);
    await report('orbit');
    const startX = location.x + location.width * .4;
    const startY = location.y + location.height * .5;
    await page.mouse.move(startX, startY);
    await page.mouse.down();
    await page.mouse.move(startX + 155, startY - 42, {steps: 40});
    await page.mouse.up();
    const began = await page.evaluate(() => performance.now());
    const orbit = await finish();
    await full();
    const measured = await page.evaluate(began => {
      const api = window.webcad.api;
      return {fineMs: performance.now() - began, detail: api.getState().display.detail,
        resources: window.webcad.api.getState({fields: ['inspection']}).inspection.framePerformance};
    }, began);
    assert.equal(measured.resources.renderRevision, scene.revision);
    assert.notEqual(await signature(), unchanged);
    result.push({enabled, idle, orbit, ...measured});
    if (!enabled) await togglePanel(page);
  }
  assert.ok(result[0].idle.callbacks > 5);
  assert.ok(result[1].idle.skipped > 5, JSON.stringify(result.map(({enabled,idle,orbit,fineMs,resources})=>({enabled,idle,orbit,fineMs,resources}))));
  assert.ok(result[1].idle.cpuTotalMs < result[0].idle.cpuTotalMs, JSON.stringify(result));
  assert.ok(result.every(item => item.orbit.triangles > 0 && item.orbit.calls > 0));
  assert.equal(result[0].detail.fullTriangles, result[1].detail.fullTriangles);
  assert.equal(result[0].resources.geometries, result[1].resources.geometries);
  assert.equal(result[0].resources.textures, result[1].resources.textures);
  assert.deepEqual(errors, []);
  if (evidence) {
    await mkdir(evidence, {recursive: true});
    await page.screenshot({path: join(evidence, 'E10-24-parts.png')});
    await writeFile(join(evidence, 'E10-performance.json'),
      JSON.stringify({browserVersion: browser.version(), browserSize, scene, result}, null, 2));
  }
  console.log(JSON.stringify({browser: browser.version(), renderer: scene.renderer, first: scene.viewport.firstAnimationMs,
    modelReady: scene.readyAndRenderMs, result: result.map(({enabled, idle, orbit, fineMs, resources}) =>
      ({enabled, idle, orbit, fineMs, resources}))}));
} finally {
  await browser.close();
}
