import {waitForViewport} from '../../../scripts/acceptance/viewport-ui.mjs';
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {mkdir, writeFile} from 'node:fs/promises';
import {join} from 'node:path';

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
  const geometry = await page.evaluate(async () => {
    const api = window.webcad.api;
    async function add(op, params, refs = [], extra = {}) {
      const result = await api.run({context: api.createRequestContext(), idempotencyKey: crypto.randomUUID(),
        steps: [{id: op, method: 'add', args: {op, params, refs, ...extra}}]});
      if (result.status !== 'completed') throw new Error(JSON.stringify(result.results?.[0]?.result?.error ?? result.error));
      return api.getState().features.at(-1).id;
    }
    let body = await add('box', {width: 40, depth: 30, height: 6}, [], {name: '槽孔基座'});
    body = await add('slot', {length: 11, width: 3, depth: 2.2, x: -8, y: -5, z: 6, axis: 'Z', direction: -1}, [body]);
    body = await add('hole', {radius: 2, depth: 7, x: 8, y: 4, z: 6, axis: 'Z', direction: -1}, [body]);
    const edges = await api.queryGeometry({context: api.createRequestContext(), bodyId: body, kind: 'edge'});
    const outside = edges.items.find(item => Math.abs(item.lengthMm - 40) < 1e-7
      && item.lengthMidpoint?.[1] < -14.9 && item.lengthMidpoint?.[2] > 5.9);
    if (!outside) throw new Error('Missing outer edge for the R0.35 fixture');
    body = await add('fillet', {radius: .35, edgeIds: [outside.edgeId]}, [body], {name: '槽孔基座 R0.35'});
    const plate = await add('box', {width: 12, depth: 10, height: 1}, [], {name: '叠放板',
      placement: {version: 1, frame: {kind: 'snapshot', origin: [-8, -5, 9], quaternion: [0, 0, 0, 1]},
        sourceAnchor: {kind: 'model-origin'}}});
    const geometry = kind => api.queryGeometry({context: api.createRequestContext(), bodyId: body, kind});
    const [edgeReport, faceReport] = await Promise.all([geometry('edge'), geometry('face')]);
    const round = edgeReport.items.find(item => Math.abs(item.radiusMm - .35) < 1e-6 && item.lengthMidpoint);
    const wall = faceReport.items.find(item => Math.abs(item.cylinder?.radiusMm - 2) < 1e-6 && item.pointOnFace);
    if (!round || !wall) throw new Error(JSON.stringify({round, wall, faceReport}));
    const plateBounds = (await api.measure({context: api.createRequestContext(), bodyId: plate})).bounds;
    return {body, round, wall, plateBounds, revision: api.getState().context.revision};
  });
  const canvas = page.locator('#viewport canvas');
  const rect = await canvas.boundingBox();
  const x = rect.x + rect.width / 2;
  const y = rect.y + rect.height / 2;
  const chooser = page.getByRole('region', {name: '重叠选取'});
  const aim = async (point, direction, kind, height, up = [0, 0, 1]) => page.evaluate(input => {
    const api = window.webcad.api;
    const {point, direction, kind, height, up} = input;
    return api.setView({context: api.createRequestContext(), projection: 'orthographic', selectionMode: kind,
      selectedIds: [], grid: false, anchorVisible: false,
      camera: {target: point, position: point.map((coordinate, axis) => coordinate + direction[axis]), up,
        orthographicHeightMm: height}});
  }, {point, direction, kind, height, up});
  const altClick = async () => {
    await page.mouse.move(x, y);
    await page.keyboard.down('Alt');
    await page.mouse.click(x, y);
    await page.keyboard.up('Alt');
    await chooser.waitFor();
  };
  const choose = async (kind, topologyId, bodyId = geometry.body) => {
    await chooser.getByRole('option', {name: new RegExp(`· ${kind} ${topologyId}$`)}).click();
    const selected = await page.evaluate(() => window.webcad.api.getState().selection.topology);
    assert.deepEqual(selected.ids, [topologyId]);
    assert.equal(selected.bodyId, bodyId);
  };
  await aim(geometry.round.lengthMidpoint, [Math.sign(geometry.round.lengthMidpoint[0]) * 30, 0, 0], 'edge', 3);
  await altClick();
  await choose('边', geometry.round.edgeId);
  await page.waitForFunction(() => Math.abs(window.webcad.api.getState({fields: ['inspection']}).inspection.instant?.radius - .35) < 1e-6);

  const cylinderPoint = geometry.wall.pointOnFace;
  await aim(cylinderPoint, [8 - cylinderPoint[0], 4 - cylinderPoint[1], 22], 'face', 12, [0, 1, 0]);
  await altClick();
  await choose('面', geometry.wall.faceId);
  assert.equal(await page.evaluate(() => window.webcad.api.getState().context.revision), geometry.revision);

  const {min: plateMin, max: plateMax} = geometry.plateBounds;
  const covered = plateMin.map((value, index) => (value + plateMax[index]) / 2);
  await aim(covered, [0, 0, 55], 'face', 35, [0, 1, 0]);
  await altClick();
  const candidates = await chooser.getByRole('option').allTextContents();
  assert.ok(candidates.some(text => text.startsWith('叠放板')), JSON.stringify(candidates));
  assert.ok(candidates.some(text => text.startsWith('槽孔基座')), JSON.stringify(candidates));
  if (evidence) {
    await mkdir(evidence, {recursive: true});
    await page.screenshot({path: join(evidence, 'E03-mechanical-combined.png')});
    await writeFile(join(evidence, 'E03-mechanical-combined.json'), JSON.stringify({geometry, candidates}, null, 2));
  }
  const rebuilt = await page.evaluate(async previous => {
    const api = window.webcad.api;
    const context = () => api.createRequestContext();
    const cut = await api.run({context: context(), idempotencyKey: crypto.randomUUID(), steps: [{
      id: 'second-bore', method: 'add', args: {op: 'hole', refs: [previous],
        params: {radius: 1, depth: 7, x: -4, y: 6, z: 6, axis: 'Z', direction: -1}},
    }]});
    if (cut.status !== 'completed') throw new Error(JSON.stringify(cut));
    const body = api.getState().features.at(-1).id;
    const [faces, edges, obsolete] = await Promise.all([
      api.queryGeometry({context: context(), bodyId: body, kind: 'face'}),
      api.queryGeometry({context: context(), bodyId: body, kind: 'edge'}),
      api.queryGeometry({context: context(), bodyId: previous, kind: 'face'}),
    ]);
    return {body, obsolete: obsolete.status, revision: api.getState().context.revision,
      round: edges.items.find(item => Math.abs(item.radiusMm - .35) < 1e-6),
      wall: faces.items.find(item => Math.abs(item.cylinder?.radiusMm - 2) < 1e-6)};
  }, geometry.body);
  assert.notEqual(rebuilt.body, geometry.body);
  assert.equal(rebuilt.obsolete, 'failed');
  assert.ok(rebuilt.revision > geometry.revision);
  assert.ok(rebuilt.round?.lengthMidpoint && rebuilt.wall?.pointOnFace);
  assert.equal(await chooser.count(), 0, 'a rebuild must close the old candidate set');
  const roundedPoint = rebuilt.round.lengthMidpoint;
  await aim(roundedPoint, [Math.sign(roundedPoint[0]) * 30, 0, 0], 'edge', 3);
  await altClick();
  await choose('边', rebuilt.round.edgeId, rebuilt.body);
  await page.waitForFunction(() => Math.abs(window.webcad.api.getState({fields: ['inspection']}).inspection.instant?.radius - .35) < 1e-6);
  const wallPoint = rebuilt.wall.pointOnFace;
  await aim(wallPoint, [8 - wallPoint[0], 4 - wallPoint[1], 22], 'face', 12, [0, 1, 0]);
  await altClick();
  await choose('面', rebuilt.wall.faceId, rebuilt.body);

  const overlap = await page.evaluate(async () => {
    const api = window.webcad.api;
    const context = () => api.createRequestContext();
    const names = ['下层重叠边', '上层重叠边'];
    const output = await api.run({context: context(), idempotencyKey: crypto.randomUUID(),
      steps: names.map((name, index) => ({
        id: 'block-' + index, method: 'add', args: {op: 'box', refs: [], name,
          params: {width: 12, depth: 10, height: 1},
          placement: {version: 1, frame: {kind: 'snapshot', origin: [54, 0, 2 + index * 6],
            quaternion: [0, 0, 0, 1]}, sourceAnchor: {kind: 'model-origin'}}},
      }))});
    if (output.status !== 'completed') throw new Error(JSON.stringify(output));
    const state = api.getState();
    const body = state.bodies.find(candidate => candidate.name === names[0]);
    const report = await api.queryGeometry({context: context(), bodyId: body.id, kind: 'edge'});
    const reference = report.items.find(edge => Math.abs(edge.lengthMm - 12) < 1e-6);
    return {names, body: body.id, reference, revision: state.context.revision};
  });
  await aim(overlap.reference.lengthMidpoint, [0, 0, 55], 'edge', 22, [0, 1, 0]);
  await altClick();
  const edgeCandidates = await chooser.getByRole('option').allTextContents();
  for (const name of overlap.names) assert.ok(edgeCandidates.some(item => item.startsWith(name)), JSON.stringify(edgeCandidates));
  await chooser.getByRole('option', {name: overlap.names[0] + ' · 边 ' + overlap.reference.edgeId, exact: true}).click();
  const exactPick = await page.evaluate(() => {
    const state = window.webcad.api.getState();
    return {topology: state.selection.topology, revision: state.context.revision};
  });
  assert.equal(exactPick.topology.bodyId, overlap.body);
  assert.deepEqual(exactPick.topology.ids, [overlap.reference.edgeId]);
  assert.equal(exactPick.revision, overlap.revision);
  if (evidence) {
    await page.screenshot({path: join(evidence, 'E03-overlapping-edges.png')});
    await writeFile(join(evidence, 'E03-topology-refresh.json'),
      JSON.stringify({original: geometry, rebuilt, overlap, edgeCandidates, exactPick}, null, 2));
  }
  assert.deepEqual(errors, []);
  console.log(JSON.stringify({radius: geometry.round.radiusMm, hole: geometry.wall.cylinder.radiusMm, candidates}));
} finally {
  await browser.close();
}
