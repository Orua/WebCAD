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
const size = {width: 1440, height: 930};

try {
  const page = await browser.newPage({viewport: size});
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.goto(process.env.E_APP_URL || 'http://127.0.0.1:16768/');
  await page.waitForFunction(() => window.webcad?.api?.getState()?.summary.kernelReady);
  const baseline = await page.evaluate(async () => {
    const api = window.webcad.api;
    const context = () => api.createRequestContext();
    const began = performance.now();
    for (let batch = 0; batch < 2; batch++) {
      const steps = Array.from({length: 32}, (_, offset) => {
        const i = offset + 32 * batch;
        return {id: 'ring-' + i, method: 'add', args: {
          op: 'torus', refs: [], params: {majorRadius: 7 + i % 4, minorRadius: 1.5},
          placement: {version: 1, frame: {kind: 'snapshot',
            origin: [i % 8 * 24, Math.floor(i / 8) * 25, i % 3], quaternion: [0, 0, 0, 1]},
          sourceAnchor: {kind: 'model-origin'}},
        }};
      });
      const result = await api.run({context: context(), idempotencyKey: crypto.randomUUID(), steps});
      if (result.status !== 'completed') throw new Error(JSON.stringify(result.progress || result.error));
    }
    await api.setView({context: context(), direction: 'iso', grid: false, anchorVisible: false, selectedIds: []});
    const state = api.getState();
    const gl = document.querySelector('#viewport canvas').getContext('webgl2');
    const extension = gl.getExtension('WEBGL_debug_renderer_info');
    return {count: state.bodies.length, revision: state.context.revision, readyMs: performance.now() - began,
      renderer: extension ? gl.getParameter(extension.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER),
      geometry: window.webcadViewportExperience.framePerformance.read()};
  });
  assert.equal(baseline.count, 64);
  const canvas = page.locator('#viewport canvas');
  const signature = () => canvas.evaluate(node => node.toDataURL());
  const snapshot = () => page.evaluate(() => {
    const state = window.webcad.api.getState();
    return {frame: state.display.frame, camera: window.webcadViewportExperience.bookmarks.read(), detail: state.display.detail,
      clip: [state.display.camera.near, state.display.camera.far],
      revision: state.context.revision, rendered: state.display.rendered, count: state.bodies.length,
      resources: window.webcadViewportExperience.framePerformance.read()};
  });
  const waitMs = duration => page.evaluate(duration => new Promise(resolve => setTimeout(resolve, duration)), duration);
  const begin = name => page.evaluate(name => window.webcadViewportExperience.framePerformance.measurePhase(name), name);
  const report = () => page.evaluate(() => window.webcadViewportExperience.framePerformance.report());
  async function idle(name) {
    await waitMs(450);
    await begin(name);
    await waitMs(1100);
    return report();
  }
  const control = page.locator('.viewport-e-render-modes > summary');
  const idleOff = await idle('64 rings, idle policy off');
  const baselineImage = await signature();
  const baselineDisplay = await snapshot();
  await control.click();
  await page.getByLabel('空闲时按需绘制').check();
  await control.click();
  const idleOn = await idle('64 rings, idle policy on');
  assert.ok(idleOn.skipped > 0, JSON.stringify(idleOn));
  assert.ok(idleOn.cpuTotalMs < idleOff.cpuTotalMs, JSON.stringify({idleOff, idleOn}));
  const settledImage = await signature();
  const currentIdle = await snapshot();
  assert.deepEqual(cameraDifferences(baselineDisplay.camera, currentIdle.camera), []);
  assert.equal(currentIdle.rendered.revision, baselineDisplay.rendered.revision);
  assert.deepEqual(currentIdle.detail, baselineDisplay.detail);
  assert.equal(currentIdle.resources.triangles, baselineDisplay.resources.triangles);
  assert.ok(currentIdle.clip.every((value, i) => Math.abs(value - baselineDisplay.clip[i]) < 1e-7));
  const idlePixels = settledImage === baselineImage ? {changed: 0, peak: 0, alpha: 0} :
    await page.evaluate(async ({before, after}) => {
      async function rgba(url) {
        const bitmap = await createImageBitmap(await (await fetch(url)).blob());
        const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
        const context = canvas.getContext('2d');
        context.drawImage(bitmap, 0, 0);
        bitmap.close();
        return context.getImageData(0, 0, canvas.width, canvas.height);
      }
      const [a, b] = await Promise.all([rgba(before), rgba(after)]);
      if (a.width !== b.width || a.height !== b.height) throw new Error('Idle image size changed');
      let changed = 0, peak = 0, alpha = 0;
      for (let i = 0; i < a.data.length; i += 4) {
        const difference = Math.max(Math.abs(a.data[i] - b.data[i]), Math.abs(a.data[i + 1] - b.data[i + 1]),
          Math.abs(a.data[i + 2] - b.data[i + 2]));
        if (difference) changed++;
        peak = Math.max(peak, difference);
        if (a.data[i + 3] !== b.data[i + 3]) alpha++;
      }
      return {changed, peak, alpha};
    }, {before: baselineImage, after: settledImage});

  // Two isolated one-level RGB differences were observed on the fixed GT 730
  // fixture after a redraw, at the same pose, revision and display quality.
  // Retain diagnostics and the original strict comparison at integration.
  const equalAtRasterPrecision = settledImage === baselineImage;
  if (!equalAtRasterPrecision && evidence) {
    await mkdir(evidence, {recursive: true});
    const writeImage = (name, url) => writeFile(join(evidence, name), Buffer.from(url.split(',')[1], 'base64'));
    await writeImage('E10-idle-mismatch-before.png', baselineImage);
    await writeImage('E10-idle-mismatch-after.png', settledImage);
    await writeFile(join(evidence, 'E10-idle-mismatch.json'), JSON.stringify(
      {baselineDisplay, current: currentIdle, idleOff, idleOn, idlePixels}, null, 2));
  }
  assert.ok(equalAtRasterPrecision, JSON.stringify(idlePixels));
  const first = await snapshot();
  const box = await canvas.boundingBox();
  const x = box.x + box.width * .42;
  const y = box.y + box.height * .45;
  await begin('64 rings, pointer orbit');
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x + 110, y - 36, {steps: 24});
  const dragged = await snapshot();
  await page.mouse.up();
  const motion = await report();
  assert.ok(dragged.frame > first.frame);
  assert.notDeepEqual(dragged.camera.position, first.camera.position);
  assert.ok(motion.calls > 0 && motion.cadenceMs.p50 > 0);
  await page.waitForFunction(() => window.webcad.api.getState().display.detail.phase === 'fine');
  assert.notEqual(await signature(), baselineImage);
  const settled = await snapshot();
  assert.equal(settled.detail.fullTriangles, first.detail.fullTriangles);
  assert.equal(settled.resources.geometries, first.resources.geometries);
  assert.equal(settled.resources.textures, first.resources.textures);

  const beforeUpdate = await signature();
  const appearance = await page.evaluate(async () => {
    const api = window.webcad.api;
    const state = api.getState();
    const at = performance.now();
    const receipt = await api.execute({context: api.createRequestContext(), idempotencyKey: crypto.randomUUID(),
      action: 'body.appearance', args: {bodyIds: [state.bodies[0].id], color: '#b62b2f'}});
    return {status: receipt.status, at};
  });
  assert.equal(appearance.status, 'committed');
  const changed = async from => {
    await page.waitForFunction(old => {
      const state = window.webcad.api.getState();
      return state.context.revision > old && state.display.rendered?.revision === state.context.revision;
    }, from);
    return snapshot();
  };
  const updated = await changed(settled.revision);
  assert.notEqual(await signature(), beforeUpdate);
  const appearanceDisplayedMs = await page.evaluate(at => performance.now() - at, appearance.at);
  const beforeGeometry = await signature();
  const edit = await page.evaluate(async () => {
    const api = window.webcad.api;
    const at = performance.now();
    const result = await api.run({context: api.createRequestContext(), idempotencyKey: crypto.randomUUID(),
      steps: [{id: 'extra', method: 'add', args: {op: 'box', params: {width: 20, depth: 20, height: 12}, refs: []}}]});
    return {status: result.status, at};
  });
  assert.equal(edit.status, 'completed');
  const modelAfter = await changed(updated.revision);
  const geometryDisplayedMs = await page.evaluate(at => performance.now() - at, edit.at);
  assert.equal(modelAfter.count, 65);
  assert.notEqual(await signature(), beforeGeometry);
  assert.deepEqual(errors, []);
  const result = {size, browserVersion: browser.version(), baseline, idleOff, idleOn, idlePixels, motion,
    rotationCadenceFpsApprox: 1000 / motion.cadenceMs.p50, settled, updated, modelAfter,
    appearanceDisplayedMs, geometryDisplayedMs};
  if (evidence) {
    await mkdir(evidence, {recursive: true});
    await page.screenshot({path: join(evidence, 'E10-64-wake.png')});
    await writeFile(join(evidence, 'E10-64-wake.json'), JSON.stringify(result, null, 2));
  }
  console.log(JSON.stringify({renderer: baseline.renderer, parts: baseline.count, idleOff, idleOn, idlePixels,
    motionCadenceMs: motion.cadenceMs, motionCpuMs: motion.callbackCpuMs, rendered: modelAfter.rendered,
    appearanceDisplayedMs, geometryDisplayedMs}));
} finally {
  await browser.close();
}
