import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {mkdir, writeFile} from 'node:fs/promises';
import {join} from 'node:path';

const require = createRequire(import.meta.url);
const {chromium} = require(process.env.E_PLAYWRIGHT_ROOT || 'playwright');
const browser = await chromium.launch({channel: process.env.E_BROWSER_CHANNEL || 'msedge',
  headless: true, args: ['--enable-unsafe-swiftshader']});
const evidence = process.env.E_EVIDENCE_DIR;
const near = (a, b) => assert.ok(Math.abs(a - b) < 1e-5, `${a} != ${b}`);

try {
  const page = await browser.newPage({viewport: {width: 1440, height: 930}});
  page.setDefaultTimeout(12000);
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.goto(process.env.E_APP_URL || 'http://127.0.0.1:16768/');
  await page.waitForFunction(() => window.webcad?.api?.getState()?.summary.kernelReady);
  const setup = await page.evaluate(async () => {
    const api = window.webcad.api;
    const add = args => api.run({context: api.createRequestContext(), idempotencyKey: crypto.randomUUID(),
      steps: [{id: 'part', method: 'add', args}]});
    await add({op: 'box', params: {width: 35, depth: 25, height: 4}, refs: []});
    const box = api.getState().bodies[0];
    const hole = await add({op: 'hole', params: {radius: 2, depth: 5, x: 10, y: 10, z: 4, axis: 'Z', direction: -1},
      refs: [box.id]});
    await api.setView({context: api.createRequestContext(), projection: 'orthographic',
      selectionMode: 'edge', selectedIds: [api.getState().bodies[0].id], grid: false, anchorVisible: false,
      camera: {position: [0, 0, 70], target: [0, 0, 0], up: [0, 1, 0], orthographicHeightMm: 44}});
    return {hole, revision: api.getState().context.revision};
  });
  const awaitMeasure = async kind => {
    await page.waitForFunction(expected => window.webcadViewportExperience.instantMeasure.read()?.kind === expected, kind);
    return page.evaluate(() => window.webcadViewportExperience.instantMeasure.read());
  };
  const body = await awaitMeasure('body');
  assert.equal(body.source, 'exact-brep');
  [35, 25, 4].forEach((value, index) => near(body.dimensions[index], value));
  near(body.volume, 3500 - 16 * Math.PI);
  const {min, max} = body.bounds;
  const projectAndClick = async point => {
    const target = await page.evaluate(async point => {
      const {Quaternion, Vector3} = await import('/node_modules/.vite-viewport-e/deps/three.js');
      const pose = window.webcadViewportExperience.bookmarks.read();
      const relative = new Vector3(...point).sub(new Vector3(...pose.position))
        .applyQuaternion(new Quaternion(...pose.orientation).invert());
      const rect = document.querySelector('#viewport canvas').getBoundingClientRect();
      const scale = rect.height / pose.orthographicHeightMm;
      return [rect.left + rect.width / 2 + relative.x * scale, rect.top + rect.height / 2 - relative.y * scale];
    }, point);
    await page.mouse.click(...target);
  };
  const click = (mx, my) => projectAndClick([mx, my, max[2]]);
  await click((min[0] + max[0]) / 2, min[1]);
  const edge = await awaitMeasure('edge');
  near(edge.length, 35);
  await page.keyboard.down('Shift');
  await click(max[0], (min[1] + max[1]) / 2);
  await page.keyboard.up('Shift');
  const pair = await awaitMeasure('pair');
  near(pair.angleDeg, 90);
  near(pair.distance, 0);

  await click(12, 10);
  await page.waitForFunction(() => ['circle', 'arc'].includes(window.webcadViewportExperience.instantMeasure.read()?.kind));
  const round = await page.evaluate(() => window.webcadViewportExperience.instantMeasure.read());
  near(round.radius, 2);
  near(round.center[0], 10);
  near(round.center[1], 10);
  if (evidence) {
    await mkdir(evidence, {recursive: true});
    await page.screenshot({path: join(evidence, 'E03-measure-hole.png')});
  }

  const view = input => page.evaluate(input => {
    const api = window.webcad.api;
    return api.setView({context: api.createRequestContext(), ...input});
  }, input);
  await view({selectionMode: 'face', selectedIds: []});
  await click(-5, -5);
  const face = await awaitMeasure('face');
  near(face.area, 875 - 4 * Math.PI);
  await view({direction: 'bottom'});
  await page.keyboard.down('Shift');
  await projectAndClick([-5, -5, min[2]]);
  await page.keyboard.up('Shift');
  const facePair = await awaitMeasure('pair');
  near(facePair.distance, 4);
  near(facePair.angleDeg, 0);
  await view({direction: 'top', selectedIds: [], selectionMode: 'view'});
  await page.getByRole('button', {name: '测量', exact: true}).first().click();
  await click(min[0], min[1]);
  await click(max[0], max[1]);
  const points = await awaitMeasure('points');
  assert.equal(points.source, 'provided-coordinates');
  near(points.delta[0], 35);
  near(points.delta[1], 25);
  const revision = await page.evaluate(() => window.webcad.api.getState().context.revision);
  assert.equal(revision, setup.revision);
  assert.deepEqual(errors, []);
  if (evidence) await writeFile(join(evidence, 'E03-measure-result.json'),
    JSON.stringify({body, edge, pair, face, facePair, round, points, revision}, null, 2));
  console.log(JSON.stringify({body: body.volume, edge: edge.length, angle: pair.angleDeg,
    radius: round.radius, center: round.center, points: points.delta, revision}));
} finally {
  await browser.close();
}
