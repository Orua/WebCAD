import test from 'node:test';
import assert from 'node:assert/strict';
import {createKernel,measureExact} from './freeform-exchange.mjs';
import {setFeatureSuppression,describeSuppression,effectiveDocument} from '../src/feature-suppression.js';
import {rebuildWithPool} from '../src/rebuild-dispatch.js';
import {recordTimeline,restoreTimeline,validateTimeline} from '../src/document-timeline.js';
import {decodeProject,encodeProjectV4} from '../src/project-container.js';
import {validateProject} from '../src/document-validation.js';

function sample(){
  return {documentId:'plate',version:4,imports:{},binaryAssets:{},features:[
    {id:'stock',op:'box',params:{width:20,depth:12,height:4},refs:[]},
    {id:'drill',op:'cylinder',params:{radius:2,height:6},refs:[]},
    {id:'position',op:'transform',params:{x:6,y:5,z:-1},refs:['drill']},
    {id:'bore',op:'cut',params:{},refs:['stock','position']},
    {id:'other',op:'sphere',params:{radius:3},refs:[]}
  ]};
}

test('nested suppression retains explicit decisions, dependency blockers and the original recipe',()=>{
  const doc=sample(),paused=setFeatureSuppression(doc,'drill',true);
  assert.deepEqual(effectiveDocument(paused).features.map(f=>f.id),['stock','other']);
  assert.equal(doc.features[1].suppression,undefined);
  const nested=setFeatureSuppression(paused,'bore',true);
  const rows=describeSuppression(nested.features);
  assert.deepEqual(rows[3].suppressionState,{explicit:true,blockedBy:['position']});
  const partial=setFeatureSuppression(nested,'drill',false);
  assert.deepEqual(effectiveDocument(partial).features.map(f=>f.id),['stock','drill','position','other']);
  assert.deepEqual(setFeatureSuppression(partial,'bore',false),doc);
  assert.throws(()=>setFeatureSuppression(doc,'invalid',true),{code:'STALE_REFERENCE'});
  assert.throws(()=>setFeatureSuppression(doc,'bore','false'),{code:'PARAM_SCHEMA_INVALID'});
  for(const bad of [null,true,{version:2,enabled:false},{version:1,enabled:true}]){
    const invalid=sample();invalid.features[1].suppression=bad;
    assert.throws(()=>effectiveDocument(invalid),{code:'HISTORY_INVALID'});
  }
});

test('suppressed dependencies rebuild incrementally, survive V4, resume with new dimensions and reject a failed resume',async()=>{
  const kernel=await createKernel(),doc=sample();
  const run=d=>rebuildWithPool(kernel,d,{workers:0});
  try{
    const original=await run(doc),other=kernel.activeShape('other');
    const volume=20*12*4-16*Math.PI;
    assert.ok(Math.abs(original.bodies.find(b=>b.id==='bore').volume-volume)<1e-6);
    const paused=setFeatureSuppression(doc,'drill',true);
    recordTimeline(doc,paused,{label:'pause cutter'});
    const restored=await decodeProject(encodeProjectV4(paused));
    validateTimeline(restored);validateProject(restored);
    assert.deepEqual((await run(restored)).bodies.map(b=>b.id),['stock','other']);
    assert.equal(kernel.activeShape('other'),other);
    assert.equal(kernel.shapes.has('bore'),false);
    const previous=restoreTimeline(restored,restored.timeline.baseId);
    assert.ok(Math.abs((await run(previous)).bodies.find(b=>b.id==='bore').volume-volume)<1e-6);
    const wider=structuredClone(restored);
    wider.features[0].params.width=25;
    const stockVolume=(await run(wider)).bodies.find(b=>b.id==='stock').volume;
    assert.ok(Math.abs(stockVolume-1200)<1e-9);
    const broken=setFeatureSuppression(wider,'drill',false);
    broken.features[1]={...broken.features[1],params:{radius:-2,height:6}};
    await assert.rejects(run(broken));
    assert.equal(kernel.activeShape('other'),other);
    assert.equal(measureExact(kernel,kernel.activeShape('stock')).volume,stockVolume);
    const resumed=setFeatureSuppression(wider,'drill',false);
    await run(resumed);
    const checked=measureExact(kernel,kernel.activeShape('bore'));
    assert.ok(checked.valid&&checked.closed&&checked.solidCount===1);
    assert.ok(Math.abs(checked.volume-(1200-16*Math.PI))<1e-6);
    assert.equal(kernel.activeShape('other'),other);
  }finally{kernel.dispose();}
});

test('feature.edit toggles through the shared command contract with revision and dependency receipts',async()=>{
  const {createCommandService}=await import('../src/command-service.js');
  const {getTool}=await import('../src/page-api-docs.js');
  const card=getTool({id:'feature.edit'});
  assert.match(card.inputContract,/suppressed/);
  let doc=sample(),revision=1;
  const base={sessionId:'s',documentId:'plate',documentInstanceId:'inst'};
  const service=createCommandService({
    snapshot:()=>({...base,revision,features:doc.features,bodies:[],kernelReady:true,busy:false,preview:false,selectedIds:[]}),
    execute:async(command,args)=>{
      assert.equal(command,'set_feature_suppression');
      doc=setFeatureSuppression(doc,args.featureId,args.suppressed);
      revision++;
    }
  });
  const input=(key,suppressed,params={})=>({action:'feature.edit',idempotencyKey:key,
    context:{...base,expectedRevision:revision},args:{featureId:'drill',params,suppressed}});
  for(const bad of [input('type','true'),input('mixed',true,{radius:1})]){
    assert.equal((await service.execute(bad)).status,'failed');
    assert.equal(revision,1);
  }
  const pause=input('pause',true);
  const result=await service.execute(pause);
  assert.equal(result.status,'committed',result.error?.message);
  assert.deepEqual(result.suppression.paused,['drill','position','bore']);
  const read=service.getState({sessionId:'s',include:['features']});
  assert.deepEqual(read.features[3].suppressionState,{explicit:false,blockedBy:['position']});
  await service.execute(pause);
  assert.equal(revision,2);
  assert.deepEqual((await service.execute(input('undo-switch',false))).suppression.resumed,['drill','position','bore']);
});
