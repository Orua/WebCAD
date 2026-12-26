import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {mkdir, writeFile} from 'node:fs/promises';
import {join} from 'node:path';

const require = createRequire(import.meta.url);
const {chromium} = require(process.env.E_PLAYWRIGHT_ROOT || 'playwright');
const browser = await chromium.launch({channel: process.env.E_BROWSER_CHANNEL || 'msedge',
  headless: true, args: ['--enable-unsafe-swiftshader']});
const evidence = process.env.E_EVIDENCE_DIR;
const baselineOnly = process.env.E_TRANSPARENCY_BASELINE === '1';
const errors = [];
const viewport = {width: 1440, height: 930};

try {
  const page = await browser.newPage({viewport});
  page.on('pageerror', error => errors.push(error.message));
  page.on('console', message => {
    if (message.type() === 'error' && /WebGLProgram|shader/i.test(message.text())) errors.push(message.text());
  });
  await page.goto(process.env.E_APP_URL || 'http://127.0.0.1:16768/');
  await page.waitForFunction(() => window.webcad?.api?.getState()?.summary.kernelReady);
  const geometry = await page.evaluate(async () => {
    const api = window.webcad.api;
    const context = () => api.createRequestContext();
    const parts = [
      {id: 'red', name: '红透明板', angle: 26, color: '#e52128', opacity: .57, size: [36, 26, 1.4], origin: [0, 0, 0]},
      {id: 'blue', name: '蓝透明板', angle: -26, color: '#213de0', opacity: .57, size: [36, 26, 1.4], origin: [0, 0, 0]},
      {id: 'blocker', name: '不透明遮挡件', angle: 0, color: '#38a532', opacity: 1, size: [10, 5, 1], origin: [0, 8, 12]},
    ];
    for (const part of parts) {
      const [width, depth, height] = part.size;
      const angle = part.angle * Math.PI / 360;
      const build = await api.run({context: context(), idempotencyKey: crypto.randomUUID(), steps: [{
        id: part.id, method: 'add', args: {op: 'box', name: part.name, refs: [], params: {width, depth, height},
          placement: {version: 1, frame: {kind: 'snapshot', origin: part.origin,
            quaternion: [0, Math.sin(angle), 0, Math.cos(angle)]}, sourceAnchor: {kind: 'bounds-center'}}},
      }]});
      if (build.status !== 'completed') throw new Error(JSON.stringify(build.results?.[0]?.result ?? build.error));
      part.bodyId = api.getState().bodies.find(body => body.name === part.name)?.id;
      const appearance = await api.execute({context: context(), idempotencyKey: crypto.randomUUID(),
        action: 'body.appearance', args: {bodyIds: [part.bodyId], color: part.color, opacity: part.opacity}});
      if (appearance.status !== 'committed') throw new Error(JSON.stringify(appearance.error));
    }
    const bounds = await Promise.all(parts.map(part => api.measure({context: context(), bodyId: part.bodyId})));
    const camera = {position: [0, 0, 75], target: [0, 0, 0], up: [0, 1, 0], orthographicHeightMm: 48};
    const view = await api.setView({context: context(), projection: 'orthographic', display: 'solid',
      grid: false, selectedIds: [], anchorVisible: false, camera});
    if (view.status === 'failed') throw new Error(JSON.stringify(view.error));
    return {parts, bounds: bounds.map(result => result.bounds), camera, context: api.getState().context};
  });
  for (const box of geometry.bounds.slice(0, 2)) {
    for (const axis of [0, 1, 2]) assert.ok(Math.abs(box.min[axis] + box.max[axis]) < 1e-5, JSON.stringify(box));
  }

  const capture = async name => {
    const result = await page.evaluate(() => {
      const canvas = document.querySelector('#viewport canvas');
      const gl = canvas.getContext('webgl2');
      const pixels = [[-8, 0], [8, 0], [2, 8]].map(([x, y]) => {
        const pixel = new Uint8Array(4);
        gl.readPixels(Math.round(canvas.width / 2 + x * canvas.height / 48),
          Math.round(canvas.height / 2 + y * canvas.height / 48), 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, pixel);
        return [...pixel];
      });
      const state = window.webcad.api.getState();
      return {pixels, screen: [canvas.width, canvas.height], revision: state.context.revision,
        rendered: state.display.rendered?.revision, camera: window.webcadViewportExperience.bookmarks.read(),
        transparency: window.webcadViewportExperience.transparency?.read() ?? null};
    });
    if (evidence) {
      await mkdir(evidence, {recursive: true});
      await page.screenshot({path: join(evidence, `E06-crossing-${name}.png`)});
    }
    return result;
  };

  if (!baselineOnly) {
    await page.locator('.viewport-e-render-modes > summary').click();
    await page.getByLabel('交叉透明排序').uncheck();
    await page.locator('.viewport-e-render-modes > summary').click();
  }
  const before = await capture('before');
  const wrong = before.pixels[0][0] <= before.pixels[0][2] || before.pixels[1][2] <= before.pixels[1][0];
  assert.ok(wrong, JSON.stringify(before));
  if (baselineOnly) {
    if (evidence) await writeFile(join(evidence, 'E06-crossing-baseline.json'), JSON.stringify({geometry, before}, null, 2));
    console.log(JSON.stringify({baseline: before.pixels}));
  } else {
    await page.locator('.viewport-e-render-modes > summary').click();
    await page.getByLabel('交叉透明排序').check();
    await page.locator('.viewport-e-render-modes > summary').click();
    const after = await capture('after');
    const [left, right, occluded] = after.pixels;
    assert.ok(left[0] > left[2] + 15 && right[2] > right[0] + 15, JSON.stringify(after));
    assert.ok(occluded[1] > occluded[0] + 20 && occluded[1] > occluded[2] + 20, JSON.stringify(after));
    assert.deepEqual(occluded, before.pixels[2]);
    assert.equal(after.revision, geometry.context.revision);
    assert.equal(after.rendered, after.revision);
    assert.deepEqual(after.screen, before.screen);
    const {cameraDifferences} = await import('../navigation/camera-state.js');
    assert.deepEqual(cameraDifferences(before.camera, after.camera), []);
    assert.equal(after.transparency.active, true);

    const options = page.locator('.viewport-e-render-modes');
    await options.locator(':scope > summary').click();
    await options.getByRole('combobox', {name: '当前显示模式'}).selectOption('product');
    await options.getByLabel('接触阴影').uncheck();
    await options.locator(':scope > summary').click();
    const product = await capture('product');
    assert.deepEqual(cameraDifferences(before.camera, product.camera), []);
    assert.equal(product.rendered, after.rendered);
    assert.equal(product.transparency.active, true);
    assert.ok(product.pixels[0][0] > product.pixels[0][2] && product.pixels[1][2] > product.pixels[1][0],
      JSON.stringify(product));

    const textures = () => page.evaluate(() => window.webcadViewportExperience.framePerformance.read().textures);
    const activeTextures = await textures();
    await options.locator(':scope > summary').click();
    await options.getByLabel('交叉透明排序').uncheck();
    assert.ok(await textures() < activeTextures, 'turning off sorting should release its render targets');
    assert.equal(await page.evaluate(() => window.webcadViewportExperience.transparency.read().active), false);
    if (evidence) await writeFile(join(evidence, 'E06-crossing-result.json'), JSON.stringify({geometry, before, after, product, activeTextures, disabledTextures: await textures()}, null, 2));
    console.log(JSON.stringify({before: before.pixels, after: after.pixels, mode: after.transparency}));
  }
  assert.deepEqual(errors, []);
} finally {
  await browser.close();
}
