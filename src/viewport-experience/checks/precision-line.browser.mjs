import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {mkdir, writeFile} from 'node:fs/promises';
import {join} from 'node:path';

const require = createRequire(import.meta.url);
const {chromium} = require(process.env.E_PLAYWRIGHT_ROOT || 'playwright');
const url = process.env.E_APP_URL || 'http://127.0.0.1:16768/';
const evidence = process.env.E_EVIDENCE_DIR;
const channel = process.env.E_BROWSER_CHANNEL || 'msedge';
const browser = await chromium.launch({channel, headless: true, args: ['--enable-unsafe-swiftshader']});
const errors = [];
const frame = {origin: [2, 3, 7], quaternion: [Math.SQRT1_2, 0, 0, Math.SQRT1_2]};
const close = (actual, expected, tolerance = 1e-7) => assert.ok(Math.abs(actual - expected) < tolerance, `${actual} ≠ ${expected}`);

try {
  const page = await browser.newPage({viewport: {width: 1600, height: 1000}});
  page.setDefaultTimeout(14000);
  page.on('pageerror', error => errors.push(error.message));
  await page.goto(url);
  await page.waitForFunction(() => {
    const state = window.webcad?.api?.getState();
    return state?.summary?.kernelReady || state?.capabilities?.kernelReady || state?.kernelProgress?.status === 'ready';
  }, undefined, {timeout: 20000});
  const reference = await page.evaluate(async args => {
    const api = window.webcad.api;
    return api.execute({context: api.createRequestContext(), idempotencyKey: crypto.randomUUID(),
      action: 'reference.setWorkFrame', args});
  }, frame);
  assert.notEqual(reference.status, 'error', JSON.stringify(reference));

  await page.getByRole('tab', {name: '路径', exact: true}).click();
  await page.getByRole('button', {name: '绘制轮廓', exact: true}).click();
  const dialog = page.locator('[data-command-id="sketchProfile"]').filter({has: page.locator('form')});
  await dialog.getByRole('button', {name: '清空', exact: true}).click();
  await dialog.getByRole('button', {name: '连线工具'}).click();
  await dialog.getByRole('button', {name: '输出线框', exact: true}).click();
  const svg = dialog.getByRole('img', {name: '本任务轮廓平面绘图区'});
  const clickOrigin = async () => {
    const point = await svg.evaluate(element => new DOMPoint(0, 0).matrixTransform(element.getScreenCTM()).toJSON());
    await page.mouse.click(point.x, point.y);
  };
  await clickOrigin();
  const panel = dialog.getByRole('region', {name: '精确连线'});
  const length = panel.getByRole('textbox', {name: '长度 mm'});
  const angle = panel.getByRole('textbox', {name: '角度 °', exact: true});
  const relativeAngle = panel.getByRole('textbox', {name: '相对角 °'});
  const mode = panel.getByRole('combobox', {name: '尺寸输入方式'});
  const rows = dialog.locator('.profile-entity-row');
  await length.fill('25');
  await page.keyboard.press('Tab');
  assert.equal(await angle.evaluate(node => node === document.activeElement), true);
  await angle.fill('35');
  if (evidence) {
    await mkdir(evidence, {recursive: true});
    await page.screenshot({path: join(evidence, 'E01-preview.png')});
  }
  await angle.press('Enter');
  assert.equal(await rows.count(), 1);

  const relative = async (value, angleValue) => {
    await mode.selectOption('relative');
    await length.fill(value);
    await relativeAngle.fill(angleValue);
    await relativeAngle.press('Enter');
  };
  await relative('12', '90');
  assert.equal(await rows.count(), 2);
  await mode.selectOption('relative');
  await length.fill('1');
  await relativeAngle.fill('-50');
  await relativeAngle.press('Escape');
  assert.equal(await rows.count(), 2);
  await relative('8.125', '-45');
  assert.equal(await rows.count(), 3);
  await length.fill('3');
  await angle.fill('-10');
  await angle.press('Enter');
  assert.equal(await rows.count(), 4);
  await dialog.getByRole('button', {name: '撤销绘制', exact: true}).click();
  assert.equal(await rows.count(), 3);
  await dialog.getByRole('button', {name: '完成轮廓', exact: true}).click();
  await page.waitForFunction(() => window.webcad.api.getState().features.some(feature => feature.op === 'sketchProfile'));
  const result = await page.evaluate(async () => {
    const api = window.webcad.api;
    const state = api.getState();
    const feature = state.features.find(item => item.op === 'sketchProfile');
    const bodyId = state.bodies.find(body => body.id === feature.id)?.id ?? feature.id;
    const profile = await api.inspectProfile({context: api.createRequestContext(), bodyId});
    const geometry = await api.queryGeometry({context: api.createRequestContext(), bodyId, kind: 'edge', limit: 20});
    return {feature, profile, geometry, revision: state.context.revision, display: state.display};
  });
  assert.equal(result.profile.source, 'saved-analytic-profile');
  assert.equal(result.profile.summary.blockingCount, 0, JSON.stringify(result.profile));
  assert.equal(result.geometry.status, 'read', JSON.stringify(result.geometry));
  const entities = result.feature.params.entities;
  assert.equal(entities.length, 3);
  const lengths = [25, 12, 8.125];
  const directions = [35, 125, 80];
  entities.forEach(({startMm, endMm}, index) => {
    const [dx, dy] = endMm.map((value, axis) => value - startMm[axis]);
    close(Math.hypot(dx, dy), lengths[index]);
    close(Math.atan2(dy, dx) * 180 / Math.PI, directions[index]);
    if (index) endMm.forEach((_, axis) => close(startMm[axis], entities[index - 1].endMm[axis]));
  });
  assert.equal(result.geometry.total ?? result.geometry.items?.length ?? result.geometry.candidates?.length, 3, JSON.stringify(result.geometry));
  result.geometry.items.forEach((edge, index) => {
    close(edge.lengthMm, lengths[index]);
    for (const [local, world] of [[entities[index].startMm, edge.startPoint], [entities[index].endMm, edge.endPoint]]) {
      close(world[0], frame.origin[0] + local[0]);
      close(world[1], frame.origin[1]);
      close(world[2], frame.origin[2] + local[1]);
    }
  });
  assert.deepEqual(errors, []);
  if (evidence) {
    await page.screenshot({path: join(evidence, 'E01-committed.png')});
    await writeFile(join(evidence, 'E01-result.json'), JSON.stringify(result, null, 2));
  }
  const afterUndo = await page.evaluate(async () => {
    const api = window.webcad.api;
    await api.execute({context: api.createRequestContext(), idempotencyKey: crypto.randomUUID(),
      action: 'history.undo', args: {}});
    return api.getState().features.length;
  });
  assert.equal(afterUndo, 0);
  const replay = await page.evaluate(async () => {
    const api = window.webcad.api;
    const context = () => api.createRequestContext();
    const redo = await api.execute({context: context(), idempotencyKey: crypto.randomUUID(),
      action: 'history.redo', args: {}});
    const {context: before, features} = api.getState();
    const saved = await api.files.save({context: context(), name: 'e-precision.webcad', mode: 'editable'});
    if (saved.status === 'failed') throw new Error(saved.error.message);
    const data = await api.files.read({resourceId: saved.resourceId, as: 'bytes'});
    const resource = await api.files.register({name: 'e-precision.webcad', data});
    const opened = await api.files.open({context: context(), resourceId: resource.resourceId, unsaved: 'discard'});
    if (opened.status === 'failed') throw new Error(opened.error.message);
    const state = api.getState();
    const restored = state.features.find(item => item.op === 'sketchProfile');
    const exact = await api.queryGeometry({context: context(), bodyId: restored.id, kind: 'edge', limit: 20});
    return {redo: redo.status, featureCount: features.length, instanceChanged: before.documentInstanceId !== state.context.documentInstanceId,
      revision: state.context.revision, exact, params: restored.params, artifactSize: data.byteLength};
  });
  assert.equal(replay.redo, 'committed');
  assert.equal(replay.featureCount, 1);
  assert.equal(replay.instanceChanged, true);
  assert.deepEqual(replay.params, result.feature.params);
  assert.equal(replay.exact.status, 'read');
  for (const [index, edge] of replay.exact.items.entries()) {
    close(edge.lengthMm, result.geometry.items[index].lengthMm);
    for (const key of ['startPoint', 'endPoint']) {
      edge[key].forEach((value, axis) => close(value, result.geometry.items[index][key][axis]));
    }
  }
  if (evidence) await writeFile(join(evidence, 'E01-reopened.json'), JSON.stringify(replay, null, 2));
  console.log(JSON.stringify({revision: result.revision, entities, exactEdges: result.geometry.total ?? 3}));
} finally {
  await browser.close();
}
