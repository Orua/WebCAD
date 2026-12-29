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
import {prepareMatrix, checkMatrixResult} from './acceptance122/run.mjs';
import {listOperations} from '../src/operation-registry.js';
import {createReferenceSystem, newFeaturePlacement, resolvePlacement} from '../src/work-frame.js';
import {createKernel, measureExact} from './freeform-exchange.mjs';

test('geometry matrix requires explicit operation fixtures and exact rows and filenames', () => {
  const cards = listOperations(), cases = prepareMatrix(cards);
  const ids = cards.map(c => c.id);
  assert.deepEqual(Object.keys(cases), ids);
  assert.throws(() => prepareMatrix([...cards, cards[0]]), /Duplicate/);
  assert.throws(() => prepareMatrix(cards.filter(c => c.id !== 'pathPattern')), /pathPattern/);
  assert.throws(() => prepareMatrix([...cards, {...cards[0], id:'untested'}]), /Missing fixture: untested/);
  const invalid = structuredClone(cards);
  invalid.find(c => c.id === 'box').minimalExample.params.width = -1;
  assert.throws(() => prepareMatrix(invalid), {code:'PARAM_RANGE_INVALID', path:'params.width'});
  const rows = {}, files = [];
  for (const name of ids) {
    rows[name] = {name, stage:'done', undoRedo:true};
    files.push(name + '.webcad');
    if (name === 'remove') continue;
    const format = ['meshBoolean','meshReliefEdit','meshReliefPlate','meshHeightfieldRelief'].includes(name)
      ? 'stl' : 'step';
    rows[name].file = {format};
    files.push(name + '.' + format);
  }
  const result = {rows, files, network:[]};
  checkMatrixResult(cases, result);
  assert.throws(() => checkMatrixResult(cases, {...result, files:files.map(f =>
    f === 'pathPattern.step' ? 'box.step' : f)}));
  const {pathPattern, ...partial} = rows;
  assert.throws(() => checkMatrixResult(cases, {...result, rows:{...partial, untested:pathPattern}}));
});

test('geometry matrix path pattern uses five disjoint solids on both legs', async () => {
  const {pathPattern} = prepareMatrix(), [seed] = pathPattern.refs;
  const system = createReferenceSystem();
  const request = newFeaturePlacement(undefined, system, seed.op);
  const placement = resolvePlacement(request, system, seed.op, seed.params);
  const kernel = await createKernel();
  try {
    await kernel.rebuild({version:4, documentId:'pattern-matrix', imports:{}, binaryAssets:{}, features:[
      {...seed, id:'seed', placement, semanticsVersion:2},
      {...pathPattern, id:'pattern', refs:['seed']},
    ]}, {headless:true});
    const shape = kernel.activeShape('pattern');
    const m = measureExact(kernel, shape);
    assert.ok(m.valid && m.closed);
    assert.equal(m.solidCount, 5);
    assert.ok(Math.abs(m.volume - 960) < 1e-6);
    const solids = shape.solids;
    try {
      const points = solids.map(s => {
        const box = s.boundingBox;
        try {
          const [min,max] = box.bounds;
          return min.map((x,i)=>(x+max[i])/2);
        } finally { box.delete(); }
      });
      for (const [x,y] of [[0,0],[12,0],[24,0],[24,12],[24,24]])
        assert.equal(points.filter(([a,b,c]) => Math.hypot(a-x,b-y,c-2)<1e-5).length,1);
    } finally { solids.forEach(s=>s.delete()); }
  } finally { kernel.dispose(); }
});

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

test('built-in definitions are separate from project scripts and remain editable in the sandbox',async()=>{
  const context={sessionId:'s',documentId:'p',documentInstanceId:'i',revision:1};
  const api=createPageAPI({files:assert.fail,confirmSaved:assert.fail,document:()=>({}),
    state:()=>({context,summary:{busy:false,kernelReady:true},preview:{active:false,computing:false}})});
  const req={context:api.createRequestContext()};
  const builtin={...req,library:'builtin'};
  const query=await api.workbench.listDefinitions({...builtin,query:'双瓣'});
  assert.deepEqual(query.items.map(i=>i.definitionId),['example.petal-pair']);
  assert.deepEqual((await api.workbench.listDefinitions(req)).items,[]);
  const {definitionId,version}=query.items[0];
  const {pack}=await api.workbench.readDefinition({...builtin,definitionId,version});
  assert.equal((await api.workbench.readDefinition({...builtin,definitionId,version:'missing'})).error.code,'WORKBENCH_DEFINITION_NOT_FOUND');
  assert.equal((await api.workbench.listDefinitions({...req,library:'other'})).error.code,'PARAM_SCHEMA_INVALID');
  const {runWorkbenchScript}=await import('../src/workbench/runtime.js');
  const {validateDefinitionPack}=await import('../src/workbench/definition-pack.js');
  const {source}=validateDefinitionPack(pack);
  const run=values=>runWorkbenchScript({source,values,type:'build'});
  const pair=await run({stage:'原位干拼'});
  assert.deepEqual(pair.fields,pack.fields);
  assert.deepEqual(pair.outputs.map(o=>o.key),['A','B']);
  const joined=await run({stage:'接一道谷',curlB:.2});
  assert.equal(joined.outputs[0].net.top.joins[0].continuity,'G2');
  assert.deepEqual(joined.outputs[0].net.top.grids[0],pair.outputs[0].net.top.points);
  assert.notDeepEqual(joined.outputs[0].net.top.grids[1],pair.outputs[1].net.top.points);
});

test('Agent prepares read-only cage edits from the committed feature with zero-based elements and protected vertices',async()=>{
  const {SUBD_EXAMPLE}=await import('../src/subd-contract.js');
  const {getTool}=await import('../src/page-api-docs.js');
  const context={sessionId:'s',documentId:'d',documentInstanceId:'i',revision:7};
  const feature={id:'cage',op:'subdBody',refs:[],params:structuredClone(SUBD_EXAMPLE)};
  const api=createPageAPI({
    files:assert.fail,confirmSaved:assert.fail,execute:assert.fail,
    state:()=>({context,summary:{busy:false,kernelReady:true},preview:{active:false},features:[feature],bodies:[{id:feature.id}]})
  });
  const request={context:api.createRequestContext(),featureId:feature.id};
  const call=args=>api.invoke({method:'prepareCageEdit',args:{...request,...args}});
  assert.equal(getTool({id:'prepareCageEdit'}).mcpCall.tool,'webcad_read');
  const read=await call({});
  assert.equal(read.status,'read');
  assert.equal(read.edges.length,12);assert.equal(read.featureEdit,null);
  const selection={vertexIds:[0]},edit={kind:'move',deltaMm:[0,0,.5],soft:{radiusMm:30}};
  const moved=await call({selection,edit,pinnedVertexIds:[1]});
  assert.equal(moved.weights[0],1);assert.equal(moved.weights[1],0);
  assert.equal(moved.featureEdit.params.cage.vertices[0][2],-9.5);
  assert.deepEqual(moved.featureEdit.params.cage.vertices[1],SUBD_EXAMPLE.cage.vertices[1]);
  assert.deepEqual(Object.keys(moved.featureEdit).sort(),['featureId','params']);
  const insert=await call({selection:{edges:[[0,1]]},edit:{kind:'insert',amount:.5}});
  assert.equal(insert.status,'read',JSON.stringify(insert.error));
  assert.equal(insert.patch.cage.faces.length,10);
  const extrude=await call({selection:{faceIds:[1]},edit:{kind:'extrude',amount:2}});
  assert.equal(extrude.patch.cage.faces.length,10);
  const stroke={mode:'move',centerMm:[10,10,10],radiusMm:6,deltaMm:[0,0,.4]};
  const brush=await call({edit:{kind:'brush',stroke}});
  assert.deepEqual(brush.changedVertexIds,[6]);
  assert.equal(brush.brushReport.affectedControlPoints,1);
  assert.equal(brush.featureEdit.params.brushes.length,1);
  const invalid=await call({selection:{edges:[[0,6]]},edit:{kind:'insert',amount:.5}});
  assert.equal(invalid.error.code,'STALE_REFERENCE');
  assert.equal((await call({selection,edit,pinnedVertexIds:[0]})).status,'failed');
  assert.equal((await call({selection,edit:{...edit,other:true}})).status,'failed');
  assert.equal((await call({context:{...request.context,expectedRevision:6}})).error.code,'REVISION_CONFLICT');
  assert.deepEqual(feature.params,SUBD_EXAMPLE);
  feature.suppression={version:1,enabled:false};
  assert.equal((await call({})).error.code,'STALE_REFERENCE');
  delete feature.suppression;
  feature.suppressionState={explicit:false,blockedBy:['input']};
  assert.equal((await call({})).error.code,'STALE_REFERENCE');
  assert.equal(context.revision,7);
});
