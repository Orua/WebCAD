import test from 'node:test';
import assert from 'node:assert/strict';
import {replaceExactSource} from '../src/exact-source.js';
import {createBrowserFiles} from '../src/browser-files.js';

function fixture(){
  return {features:[{id:'part',op:'import',params:{key:'original'},placement:{x:2},name:'Heart'},
    {id:'other',op:'import',params:{key:'original'}}],imports:{original:{format:'step',data:'AQ=='}}};
}

test('replacement retains identity, placement, previous revision and shared source',()=>{
  const doc=fixture(),before=structuredClone(doc);
  const r=replaceExactSource(doc,'part','new.brp',Uint8Array.of(2));
  const key=doc.features[0].params.key;
  assert.equal(r.id,'part');
  assert.notEqual(key,'original');
  assert.equal(doc.imports[key].format,'brep');
  assert.deepEqual(doc.imports.original,before.imports.original);
  before.features[0].params.key=key;
  assert.deepEqual(doc.features,before.features);
});

test('reject dependent, unknown and non-exact targets without mutation',()=>{
  const doc=fixture();
  doc.features.push({id:'machining',op:'transform',refs:['part']});
  const before=structuredClone(doc);
  for(const id of ['part','machining','missing'])
    assert.throws(()=>replaceExactSource(doc,id,'new.step',Uint8Array.of(2)));
  assert.deepEqual(doc,before);
});

test('files.import enforces replacement contract before dispatch',async()=>{
  const calls=[];
  const files=createBrowserFiles({confirmSaved:()=>{},command:async input=>{calls.push(input);return {status:'committed'};}});
  const {resourceId}=await files.register({name:'heart.stp',data:Uint8Array.of(1)});
  const input={resourceId,replaceFeatureId:'part',idempotencyKey:'unique'};
  for(const bad of [{idempotencyKey:undefined},{replaceFeatureId:''},{placement:{}},{units:'mm'}])
    await assert.rejects(files.import({...input,...bad}),{code:'PARAM_SCHEMA_INVALID'});
  await files.import(input);
  assert.equal(calls.length,1);
  assert.equal(calls[0].args.replaceFeatureId,'part');
});
