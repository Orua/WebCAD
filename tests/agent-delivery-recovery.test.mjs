import assert from 'node:assert/strict';
import {test} from 'node:test';
import {createDeliverySession,finishDelivery} from '../src/agent/delivery-session.js';

const context={sessionId:'session',documentId:'doc',documentInstanceId:'instance',expectedRevision:3};
const {expectedRevision:revision,...rest}=context;
const receiptContext={...rest,revision};
const oneStep = [{id:'first',method:'getState'}];
const packet={context,idempotencyKey:'original',steps:oneStep};

function page() {
  const jobs=new Map();
  return {jobs,
    getState:async()=>({requestContext:context}),
    submit:async({jobId,args})=>{
      const receipt={status:'completed',context:receiptContext,idempotencyKey:args.idempotencyKey};
      jobs.set(jobId,{jobId,status:'committed',context:receiptContext,result:receipt});
    },
    getBatchReceipt:async()=>({found:false,receipt:null}),
    getJob:async({jobId})=>jobs.get(jobId),
    awaitJob:async({jobId})=>jobs.get(jobId),
  };
}

test('unavailable status after accepted submit permits only original reconciliation',async()=>{
  const api=page(), submit=api.submit, getJob=api.getJob;
  let connected=false, submissions=0;
  api.submit=async request=>{submissions++;await submit(request);throw Error('connection lost');};
  api.getJob=async request=>{if (!connected) throw Error('unavailable'); return getJob(request);};
  const session=createDeliverySession(api,{context,timeoutMs:0});
  assert.equal((await session.run(packet)).status,'unknown');
  await assert.rejects(session.run({...packet,idempotencyKey:'new'}),{code:'PREVIOUS_ATTEMPT_UNKNOWN'});
  connected=true;
  assert.equal((await session.reconcile(packet.idempotencyKey)).status,'completed');
  assert.equal((await session.run(packet)).status,'completed');
  await assert.rejects(session.run({...packet,steps:[{id:'other',method:'getState'}]}),{code:'IDEMPOTENCY_KEY_REUSED'});
  assert.equal(submissions,1);
});

test('one diagnosed fit-grid adjustment preserves the requested geometry and keeps preview uncommitted',async()=>{
  const api=page();
  const args={op:'subdBody',opVersion:1,schemaHash:'schema',refs:[],params:{fitGrid:9,fittingTolerance:.02,sewingTolerance:.02,cage:{template:'crescentMoon',widthMm:19}}};
  const submissions=[];
  api.getTool=async()=>({id:'subdBody',version:1,schemaHash:'schema',refsSchema:{type:'array'},inputSchema:{type:'object'}});
  api.prepareOperation=async()=>({status:'prepared'});
  api.submit=async({jobId,args:input})=>{
    submissions.push(input);
    const result=input.idempotencyKey==='original' ? {status:'failed',commitState:'not_committed',error:{code:'GEOMETRY_INVALID',report:{finalSurfaceDeviation:{sampleCount:330,failedSamples:0,maxDeviation:.023}}}} :
      {status:'previewing',commitState:'not_committed',preview:{previewId:'preview',generation:1,baseRevision:3,active:true}};
    api.jobs.set(jobId,{jobId,status:'committed',context:receiptContext,result:{status:result.status==='failed'?'failed':'completed',context:receiptContext,idempotencyKey:input.idempotencyKey,results:[{id:'operation',result}]}});
  };
  const session=createDeliverySession(api,{context,allowFitGridAdjustment:true});
  assert.equal((await session.preview({context,idempotencyKey:'original',args})).status,'failed');
  await assert.rejects(session.adjustFitGrid({previewKey:'original',idempotencyKey:'bad-grid',fitGrid:18}),{code:'RECOVERY_NOT_ALLOWED'});
  const alternate=await session.adjustFitGrid({previewKey:'original',idempotencyKey:'denser-grid',fitGrid:17});
  assert.equal(alternate.result.status,'previewing');
  assert.deepEqual(submissions[1].steps[0].args.args,{...args,params:{...args.params,fitGrid:17}});
  assert.equal(alternate.adjustment.diagnostic.toleranceMm,.02);
  await assert.rejects(session.adjustFitGrid({previewKey:'original',idempotencyKey:'another-grid',fitGrid:15}),{code:'RECOVERY_NOT_ALLOWED'});
});

test('failed independent measurement prevents generating deliverables',async()=>{
  const result=await finishDelivery(page(),{context,bodyIds:['body'],name:'part',measure:async()=>({status:'FAIL'}),
    writeArtifact:async()=>assert.fail('unexpected write'),reopen:async()=>assert.fail('unexpected reopen')});
  assert.equal(result.status,'unverified');
  assert.deepEqual(result.artifacts,[]);
});
