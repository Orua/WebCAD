import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {LIMITS} from '../src/limits.js';
import {AGENT_CONTRACT} from '../src/agent/protocol.js';
import {FILE_TYPED_BYTE_BUDGETS,FILE_LIMITS,fileByteBudget} from '../src/browser-file-contracts.js';
import {createCommandService} from '../src/command-service.js';
import {getOperation} from '../src/operation-registry.js';
import {createReferenceSystem} from '../src/work-frame.js';

test('batch step cap is 40 and published in the agent contract',()=>{
  assert.equal(LIMITS.batch.maxSteps,40);
  assert.equal(AGENT_CONTRACT.limits.batch.maxSteps,40);
  assert.equal(AGENT_CONTRACT.limits.transport.waitMaxMs,25000);
});
test('published per-format capacities follow explicit format budgets',()=>{
  const M=1024*1024;
  assert.deepEqual({...FILE_TYPED_BYTE_BUDGETS},{step:256*M,stp:256*M,brep:256*M,brp:256*M,stl:256*M,mesh:768*M,webcad:1024*M,sculta:256*1024});
  assert.equal(LIMITS.mesh.maxSourceBytes,256*M);assert.equal(LIMITS.mesh.maxAssetBytes,768*M);assert.equal(LIMITS.mesh.maxProjectBytes,1024*M);
  assert.equal(FILE_LIMITS.maxBytes,LIMITS.transport.maxInputBytes);assert.equal(FILE_LIMITS.maxBytes,200*M);assert.equal(FILE_LIMITS.maxTotalBytes,1024*M);
  assert.equal(fileByteBudget('a.step'),256*M);assert.equal(fileByteBudget('a.webcad'),1024*M);assert.equal(fileByteBudget('a.dxf'),FILE_LIMITS.maxBytes);
  assert.equal(LIMITS.transport.maxArtifactBytes,LIMITS.transport.maxInputBytes);assert.equal(LIMITS.transport.maxArtifactBytes,200*M);assert.equal(LIMITS.transport.chunkBytes,4*M);
  assert.equal(LIMITS.transport.maxResultBytes,12*M);assert.equal(LIMITS.transport.commandTimeoutMs,90000);
});
test('page-batch reads the published cap rather than a literal 20',()=>{
  const src=readFileSync(new URL('../src/page-batch.js',import.meta.url),'utf8');
  assert.match(src,/LIMITS\.batch\.maxSteps/);assert.doesNotMatch(src,/length>20\)/);
});
test('write receipts carry a reusable requestContext; capture supports maxWidth/webp',()=>{
  const cs=readFileSync(new URL('../src/command-service.js',import.meta.url),'utf8');
  assert.match(cs,/requestContext:\{sessionId:afterCtx\.sessionId/);
  assert.match(cs,/compact/);
  const api=readFileSync(new URL('../src/page-api.js',import.meta.url),'utf8');
  assert.match(api,/check\(input,\['context','maxWidth','format','quality','detail','comparisonSlot'\]\)/);
  const schema=AGENT_CONTRACT.methodSchemas.capture;
  assert.deepEqual(schema.properties.comparisonSlot.enum,['A','B']);
  assert.equal(schema.additionalProperties,false);
  assert.deepEqual(schema.required,['context']);
  assert.deepEqual(schema.properties.format.enum,['png','webp']);
  const vp=readFileSync(new URL('../src/viewport.js',import.meta.url),'utf8');
  assert.match(vp,/image\/webp/);
});

test('receipt requestContext chains writes without getState; stale revision still rejected; compact state',async()=>{
  const s={sessionId:'s',documentId:'d',documentInstanceId:'i',revision:1,features:[],bodies:[],kernelReady:true,busy:false,referenceSystem:createReferenceSystem()};
  const service=createCommandService({snapshot:()=>structuredClone(s),execute:async(command,args)=>{const f={id:'f'+(s.features.length+1),op:args.op,params:args.params,refs:args.refs};s.features.push(f);s.bodies.push({id:f.id,name:'B',kind:'solid'});s.revision++;}});
  const box=getOperation('box');
  const add=(context,key)=>service.execute({context,idempotencyKey:key,action:'feature.add',args:{op:'box',opVersion:box.version,schemaHash:box.schemaHash,refs:[],params:{width:10,depth:8,height:4}}});
  const first=await add({sessionId:'s',documentId:'d',documentInstanceId:'i',expectedRevision:1},'k1');
  assert.equal(first.status,'committed');assert.deepEqual(first.requestContext,{sessionId:'s',documentId:'d',documentInstanceId:'i',expectedRevision:2});
  const second=await add(first.requestContext,'k2');assert.equal(second.status,'committed');assert.equal(second.requestContext.expectedRevision,3);
  const replay=await add({sessionId:'s',documentId:'d',documentInstanceId:'i',expectedRevision:1},'k1');
  assert.equal(replay.revisionAfter,2,'same idempotency key returns the original receipt, no re-execution');assert.equal(s.revision,3);
  const stale=await add(first.requestContext,'k3');
  assert.notEqual(stale.status,'committed');
  assert.equal(stale.error?.code??stale.code,'REVISION_CONFLICT');
  const compact=service.getState({sessionId:'s',compact:true});
  assert.deepEqual(compact.bodies,[{id:'f1',name:'B',kind:'solid'},{id:'f2',name:'B',kind:'solid'}]);
  assert.equal(compact.features,undefined);
  assert.equal(compact.requestContext.expectedRevision,3);
});
