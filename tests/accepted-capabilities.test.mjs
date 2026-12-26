import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createPageAPI} from '../src/page-api.js';
import {decodeProject, encodeProjectV4} from '../src/project-container.js';
import {validateProject} from '../src/document-validation.js';
import {CadKernel} from '../src/cad-kernel.js';
import {describeWorkbenchOutput} from '../src/ui/forms/workbench-panel.js';
import init from 'replicad-opencascadejs';
import {assertAcceptedCapabilities, currentCapabilities} from '../scripts/accepted-capabilities.mjs';

test('accepted inventory checks coordinated removals and mismatched routes independently of generated docs', () => {
  const live = currentCapabilities();
  assertAcceptedCapabilities(live);
  for (const [area, id] of [['models', 'clipFlatBack'], ['extensions', 'cad.input'],
    ['tools', 'workbench.modelCapabilities'], ['workbenchTools', 'workbench.apply'],
    ['operations', 'surfaceFill']]) {
    const changed = {...live, [area]: live[area].filter(item => item !== id)};
    assert.throws(() => assertAcceptedCapabilities(changed), error => error.message.includes(area + '/' + id));
  }
  assert.throws(() => assertAcceptedCapabilities({...live, routes: {...live.routes, jsWorkbenchSolid: 'info'}}),
    /route\/jsWorkbenchSolid/);
  assert.throws(() => assertAcceptedCapabilities({...live, ribbon: {...live.ribbon, create: []}}),
    /ribbon\/create\/jsWorkbenchSolid/);
});

test('preview preserves peak height and volume alongside exact program measurements', () => {
  const item = {key:'part', bounds:{max:[2,3,4.125]}, volume:12.345};
  const legacy = describeWorkbenchOutput(item);
  assert.match(legacy, /Zmax 4\.125 mm/);
  assert.match(legacy, /12\.345 mm³/);
  const details = describeWorkbenchOutput({...item, inputIds:['stock'], modelReport:{
    stepCount:2, checks:[{op:'clipFlatBack', removedVolumeMm3:.125, trimWireCount:2}],
  }});
  assert.ok(details.startsWith(legacy));
  assert.match(details, /2 步 · 1 个来源/);
  assert.match(details, /0\.12500 mm³，保留 2 个边界环/);
});

test('workbench creation dispatch and the real page API reach the exact modeling host', async () => {
  const ui = readFileSync(new URL('../src/ui.js', import.meta.url), 'utf8');
  assert.match(ui, /action\s*===\s*['"]jsWorkbenchSolid['"][^;]*return\s+showWorkbenchPanel\(/);
  const context = {sessionId:'s', documentId:'p', documentInstanceId:'i', revision:1};
  const calls = [];
  const api = createPageAPI({
    files: assert.fail, confirmSaved: assert.fail,
    state: () => ({context, summary:{busy:false,kernelReady:true}, preview:{active:false,computing:false}}),
    previewWorkbench: async args => {
      calls.push(args.workbenchId);
      return {outputs:[], fields:[], sourceHash:'hash', values:{}, rebuiltBodyIds:[]};
    },
  });
  const request = api.createRequestContext();
  const result = await api.workbench.modelCapabilities({context:request});
  assert.equal(result.programVersion, 1);
  assert.deepEqual(result.operations.map(o => o.op).sort(), currentCapabilities().models.sort());
  const preview = await api.workbench.preview({context:request, workbenchId:'probe', idempotencyKey:'test-preview'});
  assert.equal(preview.status, 'preview', JSON.stringify(preview.error));
  assert.deepEqual(calls, ['probe']);
});

test('frozen pre-program JSON opens, rebuilds and survives migration to the current container', async () => {
  const bytes = readFileSync(new URL('./fixtures/workbench-legacy.json', import.meta.url));
  const doc = await decodeProject(bytes);
  assert.equal(doc.version, 2);
  const oc = await init({wasmBinary:readFileSync(new URL('../node_modules/replicad-opencascadejs/dist/replicad_single.wasm', import.meta.url))});
  for (const project of [doc, await decodeProject(encodeProjectV4({...doc,version:4}, {includeTimeline:false}))]) {
    validateProject(project);
    const kernel = new CadKernel(oc);
    try {
      const result = await kernel.rebuild(project, {headless:true});
      assert.deepEqual(result.bodies.map(b => b.id), ['surface', 'copy']);
      for (const body of result.bodies) {
        assert.equal(body.solidCount, 1);
        assert.ok(Math.abs(body.volume - 18) < 1e-6);
      }
    } finally { kernel.dispose(); }
  }
  const invalid = structuredClone(doc);
  delete invalid.features[0].params.wall;
  assert.throws(() => validateProject(invalid), {code:'PARAM_SCHEMA_INVALID'});
});
