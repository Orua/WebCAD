import test from 'node:test';
import assert from 'node:assert/strict';
import {
  WORKBENCH_METHODS,
  WORKBENCH_METHOD_CONTRACTS,
  WORKBENCH_RUNTIME_EXTENSIONS,
  assertWorkbenchMethodsRegistered,
  normalizeScriptExtensions,
  workbenchToolId,
} from '../src/workbench/contracts.js';
import {runWorkbenchScript} from '../src/workbench/runtime.js';
import {sourceHash} from '../src/workbench/workbench-hash.js';
import {pageCatalogHash, pageDocsHash, searchTools, getTools, infoMetadata, readDocs} from '../src/page-api-docs.js';
import {contextPolicy} from '../src/page-context-policy.js';
import {attachWorkbenchAPI} from '../src/workbench/page-api.js';

test('contracts cover every planned workbench method with complete fields', () => {
  assert.ok(WORKBENCH_METHODS.includes('putScript'));
  assert.ok(WORKBENCH_METHODS.includes('listExtensions'));
  assert.ok(WORKBENCH_METHODS.includes('invokeExtension'));
  for (const name of WORKBENCH_METHODS) {
    const c = WORKBENCH_METHOD_CONTRACTS[name];
    assert.equal(typeof c.title, 'string');
    assert.equal(typeof c.purpose, 'string');
    assert.equal(typeof c.input, 'string');
    assert.equal(typeof c.output, 'string');
    assert.ok(Array.isArray(c.argumentKeys));
    assert.ok(Array.isArray(c.errorCodes));
    assert.ok(['identity', 'revision'].includes(c.contextPolicy));
    assert.equal(contextPolicy(workbenchToolId(name)), c.contextPolicy);
  }
});

test('assertWorkbenchMethodsRegistered catches drift', () => {
  assert.equal(assertWorkbenchMethodsRegistered(WORKBENCH_METHODS), true);
  assert.throws(() => assertWorkbenchMethodsRegistered(WORKBENCH_METHODS.filter(n => n !== 'apply')), /WORKBENCH_CATALOG_DRIFT|Workbench API/);
  assert.throws(() => assertWorkbenchMethodsRegistered([...WORKBENCH_METHODS, 'extraThing']), /WORKBENCH_CATALOG_DRIFT|Workbench API/);
});

test('catalog emits a complete card for every workbench method', () => {
  const ids = WORKBENCH_METHODS.map(workbenchToolId);
  const cards = [];
  for (let i = 0; i < ids.length; i += 20) cards.push(...getTools({ids: ids.slice(i, i + 20)}).items);
  assert.equal(cards.length, ids.length);
  for (const item of cards) {
    assert.equal(item.status, 'read');
    assert.ok(item.card);
    assert.equal(item.card.category, 'workbench');
    assert.ok(item.card.purpose || item.card.description);
    assert.ok(item.card.inputContract);
    assert.ok(item.card.outputContract);
    assert.equal(item.card.executableStatus, 'executable');
    assert.ok(Array.isArray(item.card.blockingReasons));
    assert.ok(Array.isArray(item.card.argumentKeys));
    assert.ok(item.card.docsHash);
  }
  const search = searchTools({query: 'workbench putScript', limit: 20});
  assert.ok(search.items.some(hit => hit.id === 'workbench.putScript'));
  const meta = infoMetadata({buildId: 'test', browserReady: true});
  assert.ok(meta.workbenchMethods.includes('putScript'));
  assert.ok(meta.workbenchMethods.includes('listExtensions'));
  assert.equal(typeof pageCatalogHash, 'string');
  assert.equal(typeof pageDocsHash, 'string');
  assert.ok(pageCatalogHash.length > 8);
});

test('api.workbench docs readable', () => {
  const doc = readDocs({docId: 'api.workbench'});
  assert.equal(doc.status, 'read');
  assert.match(doc.body || doc.content || JSON.stringify(doc), /listExtensions|putScript/);
});

test('workbench apply rejects stale previews after drafting or opening another instance', async () => {
  const context = {sessionId:'s', documentId:'p', documentInstanceId:'instance-1', revision:1};
  const draft = {workbenchId:'wb_id', draftSourceHash:sourceHash('v1'), draftParameters:{height:8}};
  const doc = {workbenches:{wb_id:draft}};
  let applied = 0;
  const api = {};
  attachWorkbenchAPI(api, {
    host: {
      document: () => doc,
      previewWorkbench: async () => ({sourceHash:draft.draftSourceHash, values:{...draft.draftParameters}, outputs:[]}),
      applyWorkbench: async () => {applied++; return {status:'committed'};},
    },
    current: () => ({context}),
    requestContext: value => value,
    check() {},
    guarded: operation => operation,
    fail: (code, message) => {throw Object.assign(new Error(message), {code});},
  });
  const args = {workbenchId:'wb_id'};
  const preview = await api.workbench.preview(args);
  assert.equal(preview.status, 'preview');
  draft.draftParameters.height = 10;
  await assert.rejects(api.workbench.apply({...args, runId:preview.runId}), {code:'WORKBENCH_PARAM_CONFLICT'});
  context.revision++;
  await assert.rejects(api.workbench.apply({...args, runId:preview.runId}), {code:'REVISION_CONFLICT'});
  const fresh = await api.workbench.preview(args);
  assert.equal((await api.workbench.apply({...args, runId:fresh.runId})).status, 'committed');
  context.documentInstanceId = 'instance-2';
  await assert.rejects(api.workbench.apply({...args, runId:fresh.runId}), {code:'REVISION_CONFLICT'});
  assert.equal(applied, 1);
});

test('script extensions normalize, describe, and invoke without main-thread CAD', async () => {
  const source = `
defineWorkbench({
  apiVersion: 1,
  title: 'ext-demo',
  fields() { return []; },
  build() {},
  extensions: [
    {
      id: 'script.estimateVolumeHint',
      title: '体积提示',
      description: '纯函数估算提示值',
      inputSchema: {type:'object', properties:{width:{type:'number',minimum:1,maximum:10}, height:{type:'number'}, depth:{type:'number'}}, required:['width','height','depth'], additionalProperties:false},
      run(args) {
        return {hintMm3: Number(args.width) * Number(args.height) * Number(args.depth)};
      }
    }
  ]
});
`;
  const {extensions: cards} = await runWorkbenchScript({source});
  assert.equal(cards.length, 1);
  assert.equal(cards[0].id, 'script.estimateVolumeHint');
  assert.equal(cards[0].callable, true);
  assert.equal('run' in cards[0], false);
  const invoke = args => runWorkbenchScript({source, type:'invokeExtension', extensionId:cards[0].id, argumentSchema:cards[0].inputSchema, args});
  const valid = {width:2, height:3, depth:4};
  const {result} = await invoke(valid);
  assert.deepEqual(result, {hintMm3: 24});
  for (const [args, path] of [[{}, 'args.width'], [{...valid, width:'2'}, 'args.width'],
    [{...valid, width:0}, 'args.width'], [{...valid, width:11}, 'args.width'], [{...valid, extra:true}, 'args.extra'], [null, 'args']]) {
    await assert.rejects(invoke(args), {code:'PARAM_SCHEMA_INVALID', path});
  }
  assert.throws(() => normalizeScriptExtensions([{id: 'cad.output', run() {}}]), /reserved cad/);
  assert.ok(WORKBENCH_RUNTIME_EXTENSIONS.some(x => x.id === 'cad.output' && x.callable === false));
  assert.equal(typeof sourceHash(source), 'string');
});

test('Agent workbench progress, exact replay, cancellation and terminal receipts stay bound to the instance',async()=>{
  const {createPageAPI}=await import('../src/page-api.js');
  const context={sessionId:'page',documentId:'project',documentInstanceId:'instance',revision:1};
  const draft={workbenchId:'w',draftSourceHash:sourceHash('v1'),draftParameters:{height:8}};
  const doc={workbenches:{w:draft}};
  let builds=0,imports=0,applies=0,drops=0,release;
  const firstStarted=Promise.withResolvers();
  const api=createPageAPI({
    files:()=>{},confirmSaved:()=>{},document:()=>doc,display:()=>({}),
    state:()=>({context:{...context},summary:{kernelReady:true,busy:false},preview:{active:false},bodies:[],features:[]}),
    previewWorkbench:async()=>{
      if(++builds===1){firstStarted.resolve();await new Promise(resolve=>{release=resolve;});}
      return {sourceHash:draft.draftSourceHash,values:{...draft.draftParameters},outputs:[{key:'test',volume:12}]};
    },
    cancelWorkbench:async()=>{drops++;return {cancelled:true};},
    applyWorkbench:async()=>{applies++;context.revision++;return {status:'committed'};},
    importWorkbenchDefinition:async()=>{context.revision++;return {status:'committed',workbenchId:'import'+(++imports)};},
    mutateWorkbench:async input=>{
      if(input.action==='putScript')throw Object.assign(Error('source error'),{code:'WORKBENCH_SCRIPT_INVALID',line:1,column:65,path:'source'});
      context.revision++;return {status:'committed'};
    }
  });
  const request=()=>api.createRequestContext();
  const call=(name,args={})=>api.invoke({method:'workbench.'+name,args:{context:request(),...args}});
  const original={context:request(),pack:{title:'A'},idempotencyKey:'import1'};
  const [a,b]=await Promise.all([call('importDefinition',original),call('importDefinition',original)]);
  assert.equal(a.status,'committed');assert.deepEqual(a,b);assert.equal(imports,1);
  assert.deepEqual(await call('importDefinition',original),a);
  assert.equal((await call('importDefinition',{...original,pack:{title:'B'}})).error.code,'IDEMPOTENCY_CONFLICT');
  assert.equal((await call('status')).run,null);
  const args={workbenchId:'w',idempotencyKey:'p1'};
  const first=call('preview',args),retry=call('preview',args);
  await firstStarted.promise;
  const during=await call('status',{workbenchId:'w'});
  assert(during.active&&during.run.runId&&during.run.status==='running');
  assert.equal((await call('cancel',{runId:'bad'})).error.code,'RESOURCE_EXPIRED');
  assert.equal(drops,0);
  release();
  const result=await first;
  assert.deepEqual(await retry,result);assert.equal(builds,1);
  assert.equal(result.runId,during.run.runId);
  const view=await call('status');view.run.outputs[0].volume=23;
  assert.equal((await call('status')).run.outputs[0].volume,12);
  await call('setParameters',{workbenchId:'w',patch:{height:8},idempotencyKey:'params'});
  assert.equal(drops,1);assert.equal((await call('status')).run.status,'cancelled');
  assert.equal((await call('cancel',{runId:result.runId})).status,'no_change');
  const old=await call('preview',{...args,idempotencyKey:'p2'});
  const fresh=await call('preview',{...args,idempotencyKey:'p3'});
  assert.equal((await call('status',{runId:old.runId})).run.status,'superseded');
  const commit=await call('apply',{workbenchId:'w',runId:fresh.runId,idempotencyKey:'apply'});
  assert.equal(commit.status,'committed');
  assert.equal(applies,1);
  const late=await call('cancel',{runId:fresh.runId});
  assert.equal(late.status,'no_change');assert.equal(late.cancelled,false);assert.equal(late.runStatus,'committed');
  const bad=await call('putScript',{source:'throw',idempotencyKey:'bad-code'});
  assert.equal(bad.error.line,1);assert.equal(bad.error.column,65);
  context.documentInstanceId='new';
  assert.equal((await call('status')).run,null);
  assert.equal((await call('status',{runId:fresh.runId})).error.code,'RESOURCE_EXPIRED');
  assert.equal((await call('importDefinition',original)).error.code,'INSTANCE_MISMATCH');
});
