import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {mkdir, writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {frameDifferences} from '../comparison/frame-comparison.js';

const require = createRequire(import.meta.url);
const {chromium} = require(process.env.E_PLAYWRIGHT_ROOT || 'playwright');
const browser = await chromium.launch({channel: process.env.E_BROWSER_CHANNEL || 'msedge',
  headless: true, args: ['--enable-unsafe-swiftshader']});
const evidence = process.env.E_EVIDENCE_DIR;
const errors = [];

try {
  if (evidence) await mkdir(evidence, {recursive: true});
  const page = await browser.newPage({viewport: {width: 1440, height: 900}});
  page.on('pageerror', error => errors.push(error.message));
  page.on('console', message => {
    if (message.type() === 'error' && /WebGLProgram|shader|WebGL context/i.test(message.text())) errors.push(message.text());
  });
  await page.goto(process.env.E_APP_URL || 'http://127.0.0.1:18673/');
  await page.waitForFunction(() => window.webcad?.api?.getState()?.summary.kernelReady);
  const model = await page.evaluate(async () => {
    const api = window.webcad.api;
    const context = () => api.createRequestContext();
    const made = await api.run({context: context(), idempotencyKey: crypto.randomUUID(), steps: [
      {id: 'box', method: 'add', args: {op: 'box', refs: [], params: {width: 25, depth: 18, height: 6}}},
    ]});
    if (made.status !== 'completed') throw Error(JSON.stringify(made));
    const bodyId = api.getState().bodies[0].id;
    const finish = await api.execute({context: context(), idempotencyKey: crypto.randomUUID(),
      action: 'body.appearance', args: {bodyIds: [bodyId], finish: 'light-gold'}});
    if (finish.status !== 'committed') throw Error(JSON.stringify(finish));
    await api.setView({context: context(), direction: 'iso', projection: 'orthographic', grid: false,
      anchorVisible: false, selectedIds: []});
    return {bodyId, buildId: api.info().buildId};
  });
  const experience = input => page.evaluate(input => {
    const api = window.webcad.api;
    return api.setView({context: api.createRequestContext(), experience: input});
  }, input);
  const inspect = input => page.evaluate(input => {
    const api = window.webcad.api;
    return api.surfaceAnalysis({context: api.createRequestContext(), ...input});
  }, input);
  const get = () => page.evaluate(() => {
    const api = window.webcad.api;
    const state = api.getState();
    return {revision: state.context.revision, view: state.view.experience, features: state.features,
      appearance: state.appearance, history: api.getHistory(), cookie: document.cookie, summary: state.summary};
  });
  const capture = async comparisonSlot => {
    const image = await page.evaluate(comparisonSlot => {
      const api = window.webcad.api;
      return api.capture({context: api.createRequestContext(),
        ...(comparisonSlot ? {comparisonSlot} : {detail: 'current'})});
    }, comparisonSlot);
    assert.equal(image.status, 'read', JSON.stringify(image.error));
    return image;
  };
  const write = async (image, name) => {
    if (evidence) await writeFile(join(evidence, name), Buffer.from(image.dataUrl.split(',')[1], 'base64'));
  };

  assert.equal((await experience({action: 'render', mode: 'product', contactShadow: false, studio: {highlightSoftness: .65}})).status, 'read');
  const before = await get();
  const product = await capture();
  const noSeam = await experience({action: 'seamLocation', operation: 'locate'});
  assert.equal(noSeam.error.code, 'STALE_REFERENCE');
  const hiddenReport = await inspect({mode: 'seams', bodyId: model.bodyId, edgeId: 0, samples: 51, showInView: false});
  assert.equal(hiddenReport.source, 'exact-brep');
  assert.equal((await get()).view.seamLocation.available, false);
  const report = await inspect({mode: 'seams', bodyId: model.bodyId, edgeId: 0, samples: 51, showInView: true});
  assert.equal(report.status, 'read');
  assert.equal(report.source, 'exact-brep');
  assert.equal(report.viewApplied, true);
  assert.equal(report.diagnostics.worst.code, 'G1');
  assert.equal(report.continuity.maxAngleDeg, 90);
  assert.equal(report.continuity.validSamples, 51);
  assert.equal((await capture()).dataUrl, product.dataUrl, 'seam analysis stays out of product frames');

  await page.locator('.file-menu > summary').click();
  await page.locator('[data-viewport-panel="display"]').click();
  await page.getByRole('button', {name: '定位最差接缝', exact: true}).click();
  const located = await get();
  const witness = report.diagnostics.worst;
  assert.equal(located.view.render.mode, 'inspect');
  assert.equal(located.view.seamLocation.active, true);
  assert.deepEqual(located.view.seamLocation.location.pointMm, witness.pointMm);
  assert.deepEqual(located.view.camera.target, witness.pointMm);
  assert.equal(located.view.seamLocation.location.angleDeg, 90);
  const markerFrame = await capture();
  assert.notEqual(markerFrame.dataUrl, product.dataUrl);
  await write(markerFrame, 'S3.2-worst-seam.png');

  const sweep = page.locator('.viewport-e-sweep');
  await sweep.locator('summary').click();
  await page.waitForFunction(() => window.webcad.api.getState().view.experience.lightSweep.active);
  await sweep.getByRole('button', {name: '存为 A', exact: true}).click();
  await sweep.getByText('已采集 A').waitFor();
  await sweep.getByRole('slider', {name: '扫光方位 °'}).press('End');
  await sweep.getByRole('button', {name: '采集 B', exact: true}).click();
  await sweep.getByText('已采集 B').waitFor();
  const a = await capture('A');
  const b = await capture('B');
  assert.deepEqual(frameDifferences(a.comparison, b.comparison), []);
  assert.notEqual(a.dataUrl, b.dataUrl);
  assert.equal(a.comparison.revision, before.revision);
  assert.equal(b.comparison.revision, before.revision);
  await write(a, 'S3.2-sweep-A.png');
  await write(b, 'S3.2-sweep-B.png');

  await sweep.locator('summary').click();
  await page.waitForFunction(() => !window.webcad.api.getState().view.experience.lightSweep.active);
  const stripes = await inspect({mode: 'zebra', bodyId: model.bodyId, showInView: true});
  assert.equal(stripes.source, 'display-normals');
  assert.equal(stripes.viewApplied, true);
  const zebra = await capture();
  assert.notEqual(zebra.dataUrl, markerFrame.dataUrl);
  await write(zebra, 'S3.2-reflection-lines.png');
  assert.equal((await get()).view.seamLocation.active, true);
  await page.getByRole('button', {name: '返回产品视图', exact: true}).click();
  const after = await get();
  assert.equal(after.view.seamLocation.active, false);
  assert.equal(after.view.render.mode, 'product');
  assert.deepEqual(after.view.render.studio, before.view.render.studio);
  assert.deepEqual(frameDifferences({camera: before.view.camera}, {camera: after.view.camera}), []);
  const restored = await capture();
  assert.equal(restored.dataUrl, product.dataUrl);
  await write(restored, 'S3.2-product-restored.png');
  for (const key of ['revision', 'features', 'history', 'appearance', 'cookie', 'summary']) {
    assert.deepEqual(before[key], after[key], key);
  }
  const measuredAgain = await inspect({mode: 'seams', bodyId: model.bodyId, edgeId: 0, samples: 51, showInView: true});
  assert.deepEqual(measuredAgain.continuity, report.continuity);
  assert.equal((await experience({action: 'seamLocation', operation: 'locate'})).status, 'read');
  assert.equal((await experience({action: 'seamLocation', operation: 'return'})).status, 'read');
  assert.deepEqual(errors, []);
  const result = {model, revision: before.revision, points: report.continuity.validSamples, witness,
    camera: after.view.camera, compare: [a.comparison, b.comparison], restoredProductIdentical: true, errors};
  if (evidence) {
    await page.screenshot({path: join(evidence, 'S3.2-desktop.png')});
    await writeFile(join(evidence, 'S3.2.json'), JSON.stringify(result, null, 2));
  }
  console.log(JSON.stringify(result));
} finally {
  await browser.close();
}

