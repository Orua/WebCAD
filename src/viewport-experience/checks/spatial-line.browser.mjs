import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {mkdir, writeFile} from 'node:fs/promises';
import {join} from 'node:path';

const require = createRequire(import.meta.url);
const {chromium} = require(process.env.E_PLAYWRIGHT_ROOT || 'playwright');
const browser = await chromium.launch({...(process.env.E_BROWSER_EXECUTABLE?{executablePath:process.env.E_BROWSER_EXECUTABLE}:{channel:process.env.E_BROWSER_CHANNEL || 'msedge'}),
  headless: true, args: ['--enable-unsafe-swiftshader']});
const evidence = process.env.E_EVIDENCE_DIR;
const near = (a, b) => a.forEach((value, index) =>
  assert.ok(Math.abs(value - b[index]) < 1e-7, `${JSON.stringify(a)} ≠ ${JSON.stringify(b)}`));

try {
  const page = await browser.newPage({viewport: {width: 1440, height: 930}});
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.goto(process.env.E_APP_URL || 'http://127.0.0.1:16768/');
  await page.waitForFunction(() => window.webcad?.api?.getState()?.summary.kernelReady);
  assert.equal(await page.locator('#viewport .viewport-e-spatial > button').count(),0);
  assert.equal(await page.getByRole('button',{name:'空间直线',exact:true}).count(),0);
  const shortcuts=await page.locator('.viewport-topbar .view-actions > button').evaluateAll(buttons=>buttons.map(button=>({
    name:button.getAttribute('aria-label'),title:button.title,text:button.textContent.trim(),icons:button.querySelectorAll('svg').length,
    shape:[...button.querySelectorAll('svg path')].map(path=>path.getAttribute('d')).join(' '),
  })));
  assert.equal(shortcuts.length,7);
  assert.ok(shortcuts.every(({name,title,text,icons})=>name&&title&&!text&&icons===1));
  assert.equal(new Set(shortcuts.map(({shape})=>shape)).size,shortcuts.length);
  const menu=await page.evaluate(()=>window.webcad.api.getUILayout().tabs.find(tab=>tab.id==='path').groups.find(([,actions])=>actions.includes('spatialLine'))?.[0]);
  assert.equal(menu,'导入与绘制');
  const setup = await page.evaluate(async () => {
    const api = window.webcad.api;
    const context = () => api.createRequestContext();
    const box = await api.run({context: context(), idempotencyKey: crypto.randomUUID(), steps: [{
      id: 'box', method: 'add', args: {op: 'box', params: {width: 10, depth: 8, height: 3}, refs: []},
    }]});
    if (box.status !== 'completed') throw new Error(JSON.stringify(box));
    const body = api.getState().bodies[0];
    const edges = await api.queryGeometry({context: context(), bodyId: body.id, kind: 'edge'});
    const points = edges.items.flatMap(edge => [edge.startPoint, edge.endPoint]);
    const start = points.find(p => p[0] === 5 && p[1] === -4 && p[2] === 3);
    const last = points.find(p => p[0] === 5 && p[1] === -4 && p[2] === 0);
    const rotate = await api.execute({context: context(), idempotencyKey: crypto.randomUUID(),
      action: 'reference.setWorkFrame', args: {origin: [2, 3, 7],
        quaternion: [Math.SQRT1_2, 0, 0, Math.SQRT1_2]}});
    if (rotate.status !== 'committed') throw new Error(JSON.stringify(rotate));
    return {start, last, revision: api.getState().context.revision};
  });
  const view = (target, delta) => page.evaluate(async ({target, delta}) => {
    const api = window.webcad.api;
    await api.setView({context: api.createRequestContext(), projection: 'orthographic', selectionMode: 'view',
      selectedIds: [], grid: false, snap: true, anchorVisible: false,
      camera: {target, position: target.map((n, i) => n + delta[i]), up: [0, 0, 1], orthographicHeightMm: 24}});
  }, {target, delta});
  await view(setup.start, [20, -30, 23]);
  await page.getByRole('tab',{name:'路径',exact:true}).click();
  const toggle=page.locator('.ribbon').getByRole('button',{name:'空间直线',exact:true});
  if(evidence){
    await mkdir(evidence,{recursive:true});
    await page.screenshot({path:join(evidence,'path-menu.png')});
  }
  const panel = page.getByRole('region', {name: '空间直线输入'});
  const picker = async () => {
    const box = await page.locator('#viewport canvas').boundingBox();
    const x = box.x + box.width / 2;
    const y = box.y + box.height / 2;
    await page.mouse.move(x, y);
    await panel.locator('output').getByText(/端点/).waitFor();
    await page.mouse.click(x, y);
  };
  const readDraft = () => page.evaluate(() => (window.webcad.api.getState().view.experience?.spatialLine ?? window.webcadViewportExperience.spatialLine.read()));

  await toggle.click();
  assert.equal(await page.evaluate(()=>window.webcad.api.getState({fields:['inspection']}).inspection.spatialLine.active),true);
  await picker();
  await panel.getByRole('button', {name: '提交线段'}).waitFor();
  near((await readDraft()).start, setup.start);
  await panel.getByRole('textbox', {name: '世界 X', exact: true}).fill('15');
  await page.keyboard.press('Escape');
  assert.equal(await panel.isVisible(), false);
  assert.equal(await toggle.evaluate(button=>button===document.activeElement),true);
  assert.equal(await page.evaluate(() => window.webcad.api.getState().context.revision), setup.revision);

  await toggle.click();
  await picker();
  await panel.getByRole('button', {name: '提交线段'}).waitFor();
  await panel.getByRole('combobox', {name: '空间输入方式'}).selectOption('localDelta');
  await panel.getByRole('textbox', {name: '工作 ΔX'}).fill('4');
  await panel.getByRole('textbox', {name: '工作 ΔY'}).fill('6');
  const z = panel.getByRole('textbox', {name: '工作 ΔZ'});
  await z.fill('3');
  if (evidence) {
    await mkdir(evidence, {recursive: true});
    await page.screenshot({path: join(evidence, 'E01-space-line.png')});
  }
  await z.press('Enter');
  await page.waitForFunction(previous => window.webcad.api.getState().context.revision === previous + 1, setup.revision);
  await page.waitForFunction(() => !(window.webcad.api.getState().view.experience?.spatialLine ?? window.webcadViewportExperience.spatialLine.read()).pending);
  const offPlane = [9, -7, 9];
  near((await readDraft()).start, offPlane);

  await view(setup.last, [20, -35, -25]);
  await picker();
  await page.waitForFunction(previous => window.webcad.api.getState().context.revision === previous + 2, setup.revision);
  await page.waitForFunction(() => !(window.webcad.api.getState().view.experience?.spatialLine ?? window.webcadViewportExperience.spatialLine.read()).pending);
  near((await readDraft()).start, setup.last);
  await panel.getByRole('button', {name: '结束', exact: true}).click();

  const saved = await page.evaluate(async () => {
    const api = window.webcad.api;
    const context = () => api.createRequestContext();
    const read = async () => {
      const ids = api.getState().features.filter(feature => feature.name === '空间直线').map(feature => feature.id);
      return Promise.all(ids.map(async bodyId => {
        const report = await api.queryGeometry({context: context(), bodyId, kind: 'edge'});
        if (report.status !== 'read') throw new Error(JSON.stringify(report));
        return report.items;
      }));
    };
    const initial = await read();
    const undo = await api.execute({context: context(), idempotencyKey: crypto.randomUUID(), action: 'history.undo', args: {}});
    const remaining = (await read()).length;
    const redo = await api.execute({context: context(), idempotencyKey: crypto.randomUUID(), action: 'history.redo', args: {}});
    const restored = await read();
    const before = context();
    const resource = await api.files.save({context: before, name: 'e-space-line.webcad', mode: 'editable'});
    if (resource.status === 'failed') throw new Error(resource.error.message);
    const data = await api.files.read({resourceId: resource.resourceId, as: 'bytes'});
    const registered = await api.files.register({name: 'e-space-line.webcad', data});
    const opened = await api.files.open({context: context(), resourceId: registered.resourceId, unsaved: 'discard'});
    if (opened.status === 'failed') throw new Error(opened.error.message);
    return {initial, undo: undo.status, remaining, redo: redo.status, restored, reopened: await read(),
      reopenedInstance: before.documentInstanceId !== context().documentInstanceId};
  });
  assert.deepEqual([saved.undo, saved.redo, saved.remaining, saved.reopenedInstance], ['committed', 'committed', 1, true]);
  for (const paths of [saved.initial, saved.restored, saved.reopened]) {
    assert.equal(paths.length, 2);
    for (let i = 0; i < paths.length; i++) {
      assert.equal(paths[i].length, 1);
      const [edge] = paths[i];
      assert.equal(edge.curveType, 'line');
      const from = i ? offPlane : setup.start;
      const to = i ? setup.last : offPlane;
      near(edge.startPoint, from);
      near(edge.endPoint, to);
      near([edge.lengthMm], [Math.hypot(...from.map((v, axis) => v - to[axis]))]);
    }
  }
  assert.deepEqual(errors, []);
  if (evidence) await writeFile(join(evidence, 'E01-space-line.json'), JSON.stringify({menu, shortcuts, setup, saved}, null, 2));
  console.log(JSON.stringify({start: setup.start, offPlane, snappedEnd: setup.last, reopened: saved.reopenedInstance}));
} finally {
  await browser.close();
}
