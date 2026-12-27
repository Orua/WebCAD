import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {mkdir, writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {cameraDifferences} from '../navigation/camera-state.js';

const require = createRequire(import.meta.url);
const {chromium} = require(process.env.E_PLAYWRIGHT_ROOT || 'playwright');
const browser = await chromium.launch({channel: process.env.E_BROWSER_CHANNEL || 'msedge', headless: true,
  args: ['--enable-unsafe-swiftshader']});
const evidence = process.env.E_EVIDENCE_DIR;

try {
  if (evidence) await mkdir(evidence, {recursive: true});
  const page = await browser.newPage({viewport: {width: 1440, height: 900}});
  page.on('pageerror', error => console.error(error));
  await page.goto(process.env.E_APP_URL || 'http://127.0.0.1:18673/');
  await page.waitForFunction(() => window.webcad?.api?.getState()?.summary.kernelReady, undefined, {timeout: 60000});
  const result = await page.evaluate(async () => {
    const api = window.webcad.api;
    const context = () => api.createRequestContext();
    const ensure = (value, status) => {
      if (value.status !== status) throw Error(JSON.stringify(value.error ?? value));
      return value;
    };
    ensure(await api.run({context: context(), idempotencyKey: crypto.randomUUID(), steps: [
      {id: 'flower', method: 'add', args: {op: 'subdBody', refs: [], params: {cage: {template: 'naturalFlower'}}}},
    ]}), 'completed');
    const bodyId = api.getState().bodies[0].id;
    ensure(await api.execute({context: context(), idempotencyKey: crypto.randomUUID(),
      action: 'body.appearance', args: {bodyIds: [bodyId], finish: 'light-gold'}}), 'committed');
    const appearance = api.getState().appearance;
    const revision = api.getState().context.revision;
    const history = api.getHistory();
    const set = input => api.setView({context: context(), ...input});
    const tune = async patch => ensure(await set({experience: {action: 'render', ...patch}}), 'read');
    const size = {position: [13, -21, 54], target: [0, 0, 2], up: [0, 0, 1], orthographicHeightMm: 40};
    ensure(await set({projection: 'orthographic', camera: size, grid: false, anchorVisible: false, selectedIds: []}), 'read');
    await tune({mode: 'product', contactShadow: false, studio: {softboxWidth: .34, highlightSoftness: .75, exposure: 1}});
    const capture = async name => {
      const shot = ensure(await api.capture({context: context(), detail: 'current'}), 'read');
      return {name, png: shot.dataUrl.split(',')[1], display: shot.display.metalRendering,
        camera: api.getState().view.experience.camera, triangles: shot.display.submittedTriangles};
    };
    const shots = [await capture('studio')];
    ensure(await set({display: 'wire'}), 'read');
    shots.push(await capture('cavity-disabled'));
    ensure(await set({display: 'edges'}), 'read');
    const original = api.getState().displayPreferences.lightAzimuth;
    const changed = ensure(await api.setDisplayPreferences({context: context(), values: {lightAzimuth: 30}}), 'applied');
    if (changed.values.lightAzimuth !== 30) throw Error('azimuth did not change');
    shots.push(await capture('azimuth-30'));
    ensure(await api.setDisplayPreferences({context: context(), values: {lightAzimuth: original}}), 'applied');
    await tune({mode: 'inspect'});
    const stripes = ensure(await api.surfaceAnalysis({context: context(), bodyId, mode: 'zebra', stripes: 20, showInView: true}), 'read');
    shots.push(await capture('zebra'));

    const topologyIds = [];
    let cursor;
    do {
      const receipt = ensure(await api.queryGeometry({context: context(), bodyId, kind: 'edge', fields: ['geomType'], limit: 100,
        ...(cursor ? {cursor} : {})}), 'read');
      topologyIds.push(...receipt.items.map(edge => edge.topologyId));
      cursor = receipt.nextCursor;
    } while (cursor);
    const reports = [];
    for (let offset = 0; offset < topologyIds.length; offset += 12) {
      const edgeIds = topologyIds.slice(offset, offset + 12);
      const receipt = ensure(await api.surfaceAnalysis({context: context(), bodyId, mode: 'seams', edgeIds,
        samples: 11, showInView: false}), 'read');
      if (receipt.source !== 'exact-brep') throw Error('seam evidence must read exact geometry');
      reports.push(receipt.continuity);
    }
    const current = api.getState();
    return {shots, appearance, revision, history, current: {appearance: current.appearance, revision: current.context.revision, history: api.getHistory()},
      stripes: {viewApplied: stripes.viewApplied, source: stripes.source}, reports, topologyIds, buildId: api.info().buildId};
  });
  assert.equal(result.topologyIds.length, 128);
  for (const shot of result.shots.slice(1)) assert.deepEqual(cameraDifferences(result.shots[0].camera, shot.camera), []);
  for (const key of ['revision', 'history', 'appearance']) assert.deepEqual(result[key], result.current[key]);
  assert.equal(result.stripes.source, 'display-normals');
  assert.equal(result.stripes.viewApplied, true);
  assert.equal(result.shots[0].display.enabled, true);
  assert.equal(result.shots[1].display.enabled, false);
  assert.notEqual(result.shots[0].png, result.shots[2].png);
  const summary = {
    validSamples: result.reports.reduce((total, report) => total + report.validSamples, 0),
    missingSamples: result.reports.reduce((total, report) => total + report.missingSamples, 0),
    maxGapMm: Math.max(...result.reports.map(report => report.maxGapMm)),
    maxAngleDeg: Math.max(...result.reports.map(report => report.maxAngleDeg)),
    maxCurvatureDeltaPerMm: Math.max(...result.reports.map(report => report.maxCurvatureDeltaPerMm)),
  };
  assert.equal(summary.validSamples, 1408);
  assert.equal(summary.missingSamples, 0);
  assert.ok(summary.maxAngleDeg < .1);
  if (evidence) for (const shot of result.shots) {
    await writeFile(join(evidence, 'S3.2-flower-' + shot.name + '.png'), Buffer.from(shot.png, 'base64'));
  }
  const report = {buildId: result.buildId, revision: result.revision, stripes: result.stripes, summary,
    shots: result.shots.map(({png, ...shot}) => shot)};
  if (evidence) await writeFile(join(evidence, 'S3.2-flower-diagnostics.json'), JSON.stringify(report, null, 2));
  console.log(JSON.stringify(report));
} finally {
  await browser.close();
}

