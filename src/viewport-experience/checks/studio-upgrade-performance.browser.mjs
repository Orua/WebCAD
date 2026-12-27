import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {createRequire} from 'node:module';
import {mkdir, writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {setTimeout as pause} from 'node:timers/promises';

const require = createRequire(import.meta.url);
const {chromium} = require(process.env.E_PLAYWRIGHT_ROOT || 'playwright');
const backend = process.env.E_SOFTWARE_RENDERING === '1' ? 'software' : 'hardware';
const browser = await chromium.launch({channel: process.env.E_BROWSER_CHANNEL || 'msedge', headless: true,
  args: ['--enable-unsafe-swiftshader', ...(backend === 'software' ? ['--use-angle=swiftshader'] : [])]});
const evidence = process.env.E_EVIDENCE_DIR;
const label = process.env.E_BUILD_LABEL || 'candidate';
const settings = {viewport: {width: 1440, height: 900}, deviceScaleFactor: 1};
const steps = 72;
const waitPerStepMs = 15;
const errors = [];
const percentile = (values, p) => [...values].sort((a, b) => a - b)[Math.ceil(values.length * p) - 1];

async function memoryByProcess() {
  const session = await browser.newBrowserCDPSession();
  try {
    const {processInfo} = await session.send('SystemInfo.getProcessInfo');
    const ids = processInfo.map(({id}) => id).filter(id => Number.isSafeInteger(id) && id > 0);
    if (process.platform !== 'win32' || !ids.length) return processInfo;
    const command = '@(' + ids.join(',') + ') | ForEach-Object { Get-Process -Id $_ -ErrorAction SilentlyContinue }'
      + ' | Select-Object Id,WorkingSet64,PeakWorkingSet64,PrivateMemorySize64 | ConvertTo-Json -Compress';
    const raw = execFileSync('pwsh.exe', ['-NoProfile', '-Command', command], {encoding: 'utf8', windowsHide: true});
    const memory = [JSON.parse(raw)].flat();
    return processInfo.map(record => ({...record, ...memory.find(p => p.Id === record.id)}));
  } finally {
    await session.detach();
  }
}

try {
  if (evidence) await mkdir(evidence, {recursive: true});
  const page = await browser.newPage(settings);
  page.on('pageerror', error => errors.push(error.message));
  page.on('console', message => {
    if (message.type() === 'error' && /WebGLProgram|shader|WebGL context/i.test(message.text())) errors.push(message.text());
  });
  await page.goto(process.env.E_APP_URL || 'http://127.0.0.1:18673/');
  await page.waitForFunction(() => window.webcad?.api?.getState()?.summary.kernelReady, undefined, {timeout: 60000});
  const scene = await page.evaluate(async () => {
    const api = window.webcad.api;
    const steps = Array.from({length: 24}, (_, index) => ({id: 'part-' + index, method: 'add',
      args: {op: 'torus', params: {majorRadius: 8 + index % 3, minorRadius: 1.6}, refs: [],
        placement: {version: 1, frame: {kind: 'snapshot', origin: [index % 6 * 24, Math.floor(index / 6) * 26, index % 2],
          quaternion: [0, 0, 0, 1]}, sourceAnchor: {kind: 'model-origin'}}}}));
    const response = await api.run({context: api.createRequestContext(), idempotencyKey: crypto.randomUUID(), steps});
    if (response.status !== 'completed') throw Error(JSON.stringify(response));
    await api.setView({context: api.createRequestContext(), direction: 'iso', selectionMode: 'view',
      grid: false, anchorVisible: false, selectedIds: []});
    const state = api.getState();
    const gl = document.querySelector('#viewport canvas').getContext('webgl2');
    const debug = gl.getExtension('WEBGL_debug_renderer_info');
    return {buildId: api.info().buildId, count: state.bodies.length, camera: state.view.camera, revision: state.context.revision,
      triangles: state.display.detail.fullTriangles, renderer: gl.getParameter(debug?.UNMASKED_RENDERER_WEBGL ?? gl.RENDERER),
      mode: state.view.experience.render.mode, finish: state.displayPreferences.defaultFinish};
  });
  assert.equal(scene.count, 24);
  assert.equal(scene.mode, 'modeling');
  assert.equal(scene.finish, 'design');
  assert.equal(/SwiftShader|llvmpipe|Software/i.test(scene.renderer), backend === 'software');

  const canvas = page.locator('#viewport canvas');
  const rect = await canvas.boundingBox();
  const x0 = rect.x + rect.width * .35;
  const y0 = rect.y + rect.height * .6;

  async function reset() {
    await page.evaluate(camera => {
      const api = window.webcad.api;
      return api.setView({context: api.createRequestContext(), camera});
    }, scene.camera);
    await pause(400);
    await page.mouse.move(x0, y0);
  }

  async function orbit() {
    await page.mouse.down();
    for (let index = 1; index <= steps; index++) {
      const t = index / steps;
      await page.mouse.move(x0 + 152 * t, y0 - 52 * Math.sin(t * Math.PI / 2));
      await pause(waitPerStepMs);
    }
    await page.mouse.up();
  }

  await reset();
  await orbit();
  const rounds = [];
  for (let round = 1; round <= 3; round++) {
    await reset();
    const started = await page.evaluate(() => {
      const sample = {frames: [], heap: 0, start: performance.now(), done: false};
      window.__studioPerf = sample;
      let previous;
      const tick = time => {
        if (sample.done) return;
        if (previous !== undefined) sample.frames.push(time - previous);
        previous = time;
        sample.heap = Math.max(sample.heap, performance.memory?.usedJSHeapSize ?? 0);
        requestAnimationFrame(tick);
      };
      requestAnimationFrame(tick);
      return window.webcad.api.getState().display.frame;
    });
    await orbit();
    const shot = await page.evaluate(() => {
      const sample = window.__studioPerf;
      sample.done = true;
      const state = window.webcad.api.getState();
      return {frames: sample.frames, heap: sample.heap, elapsedMs: performance.now() - sample.start,
        renderedFrames: state.display.frame, camera: state.view.camera, revision: state.display.rendered?.revision};
    });
    assert.ok(shot.frames.length >= 15, JSON.stringify(shot));
    assert.notDeepEqual(shot.camera, scene.camera);
    assert.equal(shot.revision, scene.revision);
    assert.ok(shot.renderedFrames > started);
    rounds.push({...shot, round, renderedFrames: shot.renderedFrames - started,
      p50Ms: percentile(shot.frames, .50), p95Ms: percentile(shot.frames, .95)});
  }
  const memory = await memoryByProcess();
  const glError = await canvas.evaluate(node => node.getContext('webgl2').getError());
  assert.equal(glError, 0);
  assert.deepEqual(errors, []);
  const frames = rounds.flatMap(round => round.frames);
  const result = {label, backend, browserVersion: browser.version(), settings, scene, trajectory: {steps, waitPerStepMs, x0, y0},
    p50Ms: percentile(frames, .5), p95Ms: percentile(frames, .95),
    peakPageHeapBytes: Math.max(...rounds.map(round => round.heap)), memory, rounds, glError, errors};
  if (evidence) await writeFile(join(evidence, 'S3.3-perf-' + label + '-' + backend + '.json'), JSON.stringify(result, null, 2));
  console.log(JSON.stringify({...result, rounds: rounds.map(({frames, ...round}) => ({...round, samples: frames.length}))}));
} finally {
  await browser.close();
}

