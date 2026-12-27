import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {mkdir, writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {PerspectiveCamera, Vector3} from 'three';
import {cameraDifferences} from '../navigation/camera-state.js';

const require = createRequire(import.meta.url);
const {chromium} = require(process.env.E_PLAYWRIGHT_ROOT || 'playwright');
const browser = await chromium.launch({channel: process.env.E_BROWSER_CHANNEL || 'msedge',
  headless: true, args: ['--enable-unsafe-swiftshader']});
const evidence = process.env.E_EVIDENCE_DIR;
const near = (actual, expected, tolerance) => expected.forEach((value, index) =>
  assert.ok(Math.abs(actual[index] - value) <= tolerance, JSON.stringify({actual, expected, tolerance})));

async function setup(page) {
  return page.evaluate(async () => {
    const api = window.webcad.api;
    const context = () => api.createRequestContext();
    const made = await api.run({context: context(), idempotencyKey: crypto.randomUUID(), steps: [
      ['rear', [-11, 0, 0], {width: 10, depth: 10, height: 2}],
      ['front', [-11, 0, 7], {width: 8, depth: 8, height: 2}],
      ['right', [13, 0, 0], {width: 8, depth: 8, height: 3}],
    ].map(([id, origin, params]) => ({id, method: 'add', args: {op: 'box', name: id, refs: [], params,
      placement: {version: 1, frame: {kind: 'snapshot', origin: [origin[0] - params.width / 2, origin[1] - params.depth / 2, origin[2]], quaternion: [0, 0, 0, 1]}, sourceAnchor: {kind: 'model-origin'}}}}))});
    if (made.status !== 'completed') throw Error(JSON.stringify(made));
    const frame = await api.execute({context: context(), idempotencyKey: crypto.randomUUID(),
      action: 'reference.setWorkFrame', args: {origin: [3, 4, 2], quaternion: [0, 0, Math.SQRT1_2, Math.SQRT1_2]}});
    if (frame.status !== 'committed') throw Error(JSON.stringify(frame));
    const view = await api.setView({context: context(), projection: 'perspective', direction: 'iso',
      grid: false, anchorVisible: false, selectionMode: 'body', selectedIds: []});
    if (view.status !== 'read') throw Error(JSON.stringify(view));
    const state = api.getState();
    return {bodies: Object.fromEntries(state.bodies.map(body => [body.name, body.id])),
      camera: state.view.experience.camera, buildId: api.info().buildId, revision: state.context.revision};
  });
}

async function setView(page, input) {
  const report = await page.evaluate(input => {
    const api = window.webcad.api;
    return api.setView({context: api.createRequestContext(), ...input});
  }, input);
  assert.equal(report.status, 'read', JSON.stringify(report.error));
}

async function screen(page, pane, point, camera, zoom = 1) {
  const rect = await page.locator('#viewport canvas').evaluate(canvas => {
    const rect = canvas.getBoundingClientRect();
    return {x: rect.x, y: rect.y, width: rect.width, height: rect.height, w: canvas.width, h: canvas.height};
  });
  const coordinates = {front: [0, 0], top: [1, 0], right: [0, 1], perspective: [1, 1]};
  const [column, row] = coordinates[pane];
  const halves = [Math.floor(rect.w / 2), Math.floor(rect.h / 2)];
  const left = column ? halves[0] : 0;
  const top = row ? halves[1] : 0;
  const width = column ? rect.w - halves[0] : halves[0];
  const height = row ? rect.h - halves[1] : halves[1];
  const aspect = width / height;
  const x = rect.x + left * rect.width / rect.w;
  const y = rect.y + top * rect.height / rect.h;
  const w = width * rect.width / rect.w;
  const h = height * rect.height / rect.h;
  let u;
  let v;
  if (pane === 'perspective') {
    const projection = new PerspectiveCamera(camera.perspectiveFovDeg, aspect, .01, 1000);
    projection.position.fromArray(camera.position);
    projection.quaternion.fromArray(camera.orientation);
    projection.zoom = zoom;
    projection.updateMatrixWorld();
    projection.updateProjectionMatrix();
    const local = new Vector3(...point).project(projection);
    u = (local.x + 1) / 2;
    v = (1 - local.y) / 2;
  } else {
    const half = Math.hypot(33, 10, 9) * .59 / Math.min(1, aspect) / zoom;
    u = .5 + (point[0] - .5) / (2 * half * aspect);
    v = .5 - (pane === 'top' ? point[1] : point[2] - 4.5) / (2 * half);
  }
  return {x: x + w * u, y: y + h * v, u, v, rect: {x, y, w, h}};
}

async function zoomByWheel(page, delta) {
  await page.evaluate(() => {
    window.__studioWheel = null;
    window.addEventListener('wheel', event => {
      window.__studioWheel = {deltaY: event.deltaY, deltaMode: event.deltaMode};
    }, {once: true, capture: true});
  });
  await page.mouse.wheel(0, delta);
  await page.waitForFunction(() => window.__studioWheel !== null);
  const event = await page.evaluate(() => window.__studioWheel);
  assert.equal(event.deltaMode, 0);
  return Math.exp(-event.deltaY * .0015);
}

async function drag(page, a, b, middle) {
  await page.mouse.move(a.x, a.y);
  await page.mouse.down();
  await page.mouse.move(b.x, b.y, {steps: 6});
  if (middle) await middle();
  await page.mouse.up();
}

function read(page) {
  return page.evaluate(() => {
    const state = window.webcad.api.getState();
    return {ids: state.selection.bodyIds ?? state.selection.ids, topology: state.selection.topology,
      view: state.view.experience, revision: state.context.revision,
      draft: window.webcad.api.getState({fields: ['inspection']}).inspection.spatialLine};
  });
}

async function openSpatialLine(page) {
  await page.getByRole('tab', {name: '路径', exact: true}).click();
  await page.locator('.ribbon').getByRole('button', {name: '空间直线', exact: true}).click();
  return page.getByRole('region', {name: '空间直线输入'});
}

async function lines(page) {
  return page.evaluate(async () => {
    const api = window.webcad.api;
    return Promise.all(api.getState().features.filter(feature => feature.name === '空间直线').map(async feature => {
      const result = await api.queryGeometry({context: api.createRequestContext(), bodyId: feature.id, kind: 'edge'});
      if (result.status !== 'read') throw Error(JSON.stringify(result));
      return result.items[0];
    }));
  });
}

try {
  if (evidence) await mkdir(evidence, {recursive: true});
  const reports = [];
  for (const fixture of [
    {name: 'desktop', viewport: {width: 1440, height: 900}, deviceScaleFactor: 1.25},
    {name: 'narrow', viewport: {width: 390, height: 844}, deviceScaleFactor: 2},
  ]) {
    const {name, ...device} = fixture;
    const page = await browser.newPage(device);
    page.setDefaultTimeout(12000);
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    page.on('console', message => {
      if (message.type() === 'error' && /WebGLProgram|shader|WebGL context/i.test(message.text())) errors.push(message.text());
    });
    await page.goto(process.env.E_APP_URL || 'http://127.0.0.1:18673/');
    await page.waitForFunction(() => window.webcad?.api?.getState()?.summary.kernelReady, undefined, {timeout: 60000});
    const scene = await setup(page);
    const {camera} = scene;
    await page.locator('.file-menu > summary').click();
    await page.locator('[data-viewport-panel="display"]').click();
    const modes = page.locator('#viewport-panel-display');
    await modes.getByRole('combobox', {name: '视口布局'}).selectOption('quad');
    assert.equal((await read(page)).view.layout.count, 4);
    if (evidence && name === 'narrow') await page.screenshot({path: join(evidence, 'S3.3-narrow-controls.png')});
    await modes.locator('.viewport-tool-dismiss').click();

    const top = await screen(page, 'top', [-11, 0, 9], camera);
    await page.mouse.click(top.x, top.y);
    assert.deepEqual((await read(page)).ids, [scene.bodies.front], 'nearer top face occludes lower piece');
    assert.equal((await read(page)).view.layout.activeView, 'top');
    const zoom = await zoomByWheel(page, -240);
    const zoomed = await screen(page, 'top', [-11, 0, 9], camera, zoom);
    assert.ok(Math.abs(top.x - zoomed.x) > 6);
    await setView(page, {selectionMode: 'face', selectedIds: []});
    await page.mouse.click(zoomed.x, zoomed.y);
    const topPick = (await read(page)).topology;
    assert.equal(topPick.bodyId, scene.bodies.front);
    near(topPick.point, [-11, 0, 9], .24);

    const perspectivePoint = [13, 0, 3];
    const p = await screen(page, 'perspective', perspectivePoint, camera);
    await page.mouse.click(p.x, p.y);
    const perspectivePick = (await read(page)).topology;
    assert.equal(perspectivePick.bodyId, scene.bodies.right);
    near(perspectivePick.point, perspectivePoint, .36);
    const perspectiveZoom = await zoomByWheel(page, -140);
    const p2 = await screen(page, 'perspective', perspectivePoint, camera, perspectiveZoom);
    await page.mouse.click(p2.x, p2.y);
    near((await read(page)).topology.point, perspectivePoint, .36);
    assert.deepEqual(cameraDifferences((await read(page)).view.camera, camera), []);

    await setView(page, {selectionMode: 'body', selectedIds: []});
    const a = await screen(page, 'top', [-16.6, 5.6, 0], camera, zoom);
    const b = await screen(page, 'top', [-5.4, -5.6, 0], camera, zoom);
    await drag(page, a, b);
    const expected = [scene.bodies.front, scene.bodies.rear].sort();
    assert.deepEqual((await read(page)).ids.sort(), expected);
    const viaAPI = await page.evaluate(rect => {
      const api = window.webcad.api;
      return api.selectRectangle({context: api.createRequestContext(), view: 'top', rect, mode: 'window'});
    }, [a.u, a.v, b.u, b.v]);
    assert.equal(viaAPI.status, 'read', JSON.stringify(viaAPI.error));
    assert.deepEqual(viaAPI.selectedIds.sort(), expected);
    await setView(page, {selectedIds: []});
    await drag(page, {x: b.x, y: a.y}, {x: a.rect.x - 12, y: b.y}, async () => {
      const box = await page.locator('.viewport-rectangle-selection').boundingBox();
      assert.ok(Math.abs(box.x - a.rect.x) <= 1);
      assert.ok(box.x + box.width < a.rect.x + a.rect.w);
      if (evidence) await page.screenshot({path: join(evidence, 'S3.3-' + name + '-locked-box.png')});
    });
    assert.deepEqual((await read(page)).ids.sort(), expected);
    await drag(page, b, a, () => page.keyboard.press('Escape'));
    assert.deepEqual((await read(page)).ids.sort(), expected);
    assert.equal((await read(page)).revision, scene.revision);

    const panel = await openSpatialLine(page);
    await panel.getByRole('combobox', {name: '空间输入方式'}).selectOption('local');
    const first = await screen(page, 'top', [2, -5, 2], camera, zoom);
    await page.keyboard.down('Control');
    const side = await screen(page, 'front', [.5, 4, 3], camera);
    await page.mouse.move(side.x, side.y);
    await panel.locator('output').getByText(/视图平面/).waitFor();
    near((await read(page)).draft.readout.point, [.5, 4, 3], .24);
    await page.mouse.move(first.x, first.y);
    await panel.locator('output').getByText(/工作 XYZ/).waitFor();
    await drag(page, first, {x: first.rect.x - 6, y: first.y});
    assert.equal((await read(page)).draft.start == null, true, 'cross-pane press cancels a line click');
    await page.mouse.click(first.x, first.y);
    await page.keyboard.up('Control');
    await panel.getByRole('button', {name: '提交线段', exact: true}).waitFor();
    const start = (await read(page)).draft.start;
    near(start, [2, -5, 2], .24);
    const second = await screen(page, 'perspective', [7, 2, 2], camera, perspectiveZoom);
    await page.keyboard.down('Control');
    await page.mouse.click(second.x, second.y);
    await page.keyboard.up('Control');
    await page.waitForFunction(previous => window.webcad.api.getState().context.revision === previous + 1, scene.revision);
    await page.waitForFunction(() => !window.webcad.api.getState().view.experience.spatialLine.pending);
    const firstEdge = (await lines(page))[0];
    near(firstEdge.startPoint, start, 1e-7);
    near(firstEdge.endPoint, [7, 2, 2], .36);

    await panel.getByRole('combobox', {name: '空间输入方式'}).selectOption('localDelta');
    for (const [axis, value] of Object.entries({X: '4', Y: '6', Z: '3'})) {
      await panel.getByRole('textbox', {name: '工作 Δ' + axis, exact: true}).fill(value);
    }
    if (evidence) await page.screenshot({path: join(evidence, 'S3.3-' + name + '-space-line.png')});
    await panel.getByRole('button', {name: '提交线段', exact: true}).click();
    await page.waitForFunction(previous => window.webcad.api.getState().context.revision === previous + 2, scene.revision);
    await page.waitForFunction(() => !window.webcad.api.getState().view.experience.spatialLine.pending);
    const records = await lines(page);
    const last = records[1];
    near(last.startPoint, firstEdge.endPoint, 1e-7);
    near(last.endPoint, firstEdge.endPoint.map((value, index) => value + [-6, 4, 3][index]), 1e-7);
    await panel.getByRole('button', {name: '结束', exact: true}).click();
    await setView(page, {experience: {action: 'layout', layout: 'single'}});
    assert.deepEqual(cameraDifferences((await read(page)).view.camera, camera), []);
    assert.deepEqual(errors, []);
    reports.push({fixture, buildId: scene.buildId, beforeRevision: scene.revision, afterRevision: (await read(page)).revision,
      topPick, perspectivePick, selected: expected, normalizedRect: [a.u, a.v, b.u, b.v], edges: records, errors});
    await page.close();
  }
  if (evidence) await writeFile(join(evidence, 'S3.3-interaction.json'), JSON.stringify(reports, null, 2));
  console.log(JSON.stringify(reports));
} finally {
  await browser.close();
}

