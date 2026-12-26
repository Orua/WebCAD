import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {mkdir, writeFile} from 'node:fs/promises';
import {join} from 'node:path';

const require = createRequire(import.meta.url);
const {chromium} = require(process.env.E_PLAYWRIGHT_ROOT || 'playwright');
const browser = await chromium.launch({channel: process.env.E_BROWSER_CHANNEL || 'msedge',
  headless: true, args: ['--enable-unsafe-swiftshader']});
const evidence = process.env.E_EVIDENCE_DIR;
const near = (v, target) => assert.ok(Math.abs(v - target) < 1e-7, `${v} != ${target}`);

try {
  const page = await browser.newPage({viewport: {width: 1600, height: 1000}});
  page.setDefaultTimeout(14000);
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.goto(process.env.E_APP_URL || 'http://127.0.0.1:16768/');
  await page.waitForFunction(() => window.webcad?.api?.getState()?.summary.kernelReady);
  await page.getByRole('tab', {name: '路径', exact: true}).click();
  await page.getByRole('button', {name: '绘制轮廓', exact: true}).click();
  const dialog = page.locator('[data-command-id="sketchProfile"]').filter({has: page.locator('form')});
  await dialog.getByRole('button', {name: '输出线框', exact: true}).click();
  await dialog.getByRole('button', {name: '连线工具'}).click();
  const svg = dialog.getByRole('img', {name: '本任务轮廓平面绘图区'});
  const live = svg.locator('.viewport-e-sketch-snap');
  const rows = dialog.locator('.profile-entity-row');
  const fields = keys => rows.last().evaluate((row, names) =>
    names.map(key => Number(row.querySelector(`[data-field="${key}"]`).value)), keys);
  const move = async (x, y) => {
    const point = await svg.evaluate((element, local) =>
      new DOMPoint(local[0], -local[1]).matrixTransform(element.getScreenCTM()).toJSON(), [x, y]);
    await page.mouse.move(point.x, point.y);
    return point;
  };
  const click = async (x, y) => {
    const point = await move(x, y);
    await page.mouse.click(point.x, point.y);
  };

  await move(20, .15);
  assert.equal(await live.getAttribute('data-snap-kind'), 'midpoint');
  await click(20, .15);
  const length = dialog.getByRole('textbox', {name: '长度 mm'});
  await length.fill('3.75');
  const angle = dialog.getByRole('textbox', {name: '角度 °', exact: true});
  await angle.fill('40');
  assert.equal(await live.getAttribute('data-snap-kind'), null);
  await angle.press('Enter');
  assert.equal(await rows.count(), 2);
  const midpoint = await fields(['sx', 'sy', 'ex', 'ey']);
  near(midpoint[0], 20);
  near(midpoint[1], 0);
  near(Math.hypot(midpoint[2] - 20, midpoint[3]), 3.75);

  await page.keyboard.press('Escape');
  await dialog.getByRole('button', {name: '清空', exact: true}).click();
  await dialog.getByRole('button', {name: '圆', exact: true}).click();
  await dialog.getByRole('button', {name: '画圆工具'}).click();
  await move(.2, .15);
  assert.equal(await live.getAttribute('data-snap-kind'), 'concentric', JSON.stringify(await svg.evaluate(el => ({
    view: el.getAttribute('viewBox'), paths: [...el.querySelectorAll('[data-entity-id]')].map(node => node.getAttribute('d')),
    rows: [...el.closest('form').querySelectorAll('.profile-entity-row')].map(row => row.dataset.type),
    messages: [...el.parentElement.querySelectorAll('p')].map(node => node.textContent),
  }))));
  await click(.2, .15);
  await click(5.8, 5.7);
  const concentric = await fields(['cx', 'cy']);
  assert.deepEqual(concentric, [0, 0]);

  await dialog.getByRole('button', {name: '连线工具'}).click();
  await click(15, 0);
  const tx = 100 / 15;
  const contact = await move(tx + .12, Math.sqrt(100 - tx ** 2));
  let kind = await live.getAttribute('data-snap-kind');
  for (let index = 0; index < 7 && kind !== 'tangent'; index++) {
    await page.keyboard.press('Space');
    kind = await live.getAttribute('data-snap-kind');
  }
  assert.equal(kind, 'tangent');
  if (evidence) {
    await mkdir(evidence, {recursive: true});
    await page.screenshot({path: join(evidence, 'E02-tangent.png')});
  }
  await page.mouse.click(contact.x, contact.y);
  const tangent = await fields(['sx', 'sy', 'ex', 'ey']);
  near(Math.hypot(tangent[2], tangent[3]), 10);
  near(tangent[2] * (tangent[2] - tangent[0]) + tangent[3] * (tangent[3] - tangent[1]), 0);
  await page.keyboard.down('Control');
  await move(9.94, .01);
  assert.equal(await live.getAttribute('data-snap-kind'), null);
  await page.keyboard.up('Control');
  await dialog.getByRole('button', {name: '完成轮廓', exact: true}).click();
  await page.waitForFunction(() => window.webcad.api.getState().features.some(feature => feature.op === 'sketchProfile'));
  const exact = await page.evaluate(async () => {
    const api = window.webcad.api;
    const feature = api.getState().features.find(item => item.op === 'sketchProfile');
    const report = await api.queryGeometry({context: api.createRequestContext(), bodyId: feature.id, kind: 'edge'});
    return {...report, entities: feature.params.entities};
  });
  assert.equal(exact.status, 'read', JSON.stringify(exact));
  const authoredCircles = exact.entities.filter(entity => entity.type === 'circle');
  const circularEdges = exact.items.filter(edge => edge.curveType === 'circle');
  assert.equal(authoredCircles.length, 2);
  assert.ok(circularEdges.length >= 2);
  near(circularEdges.reduce((sum, edge) => sum + edge.lengthMm, 0),
    Math.PI * authoredCircles.reduce((sum, circle) => sum + circle.diameterMm, 0));
  const straight = exact.items.find(edge => edge.curveType === 'line');
  near(straight.startPoint[0], tangent[0]);
  near(straight.endPoint[0], tangent[2]);
  near(straight.endPoint[1], tangent[3]);
  assert.deepEqual(errors, []);
  if (evidence) await writeFile(join(evidence, 'E02-result.json'), JSON.stringify({midpoint, concentric, tangent, exact}, null, 2));
  console.log(JSON.stringify({midpoint, concentric, tangent}));
} finally {
  await browser.close();
}
