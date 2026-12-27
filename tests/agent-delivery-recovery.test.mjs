import assert from 'node:assert/strict';
import {test} from 'node:test';
import {readDocs} from '../src/page-api-docs.js';
import {createDeliverySession,finishDelivery} from '../src/agent/delivery-session.js';
import {createPageBatch} from '../src/page-batch.js';
import {createPageJobs} from '../src/page-jobs.js';
import {requestContext} from '../src/page-context.js';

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

// Exercise the page's actual progress, receipt and job formats with synthetic geometry.
async function interruptedModel({failure={}, first=false, refs=['gone'], busy=false}={}) {
  const current={...receiptContext}, bodies=[{id:'plate'},{id:'fixture'}], writes=[];
  const api={
    getState:()=>({context:{...current},requestContext:requestContext(current),
      bodies:structuredClone(bodies),coverageDetails:{bodies:{complete:true}},summary:{kernelReady:true,busy:false},preview:{active:false}}),
    getTool:()=>({version:1,schemaHash:'schema'}),
    execute:async({args})=>{
      if (args.op==='hole' && busy) {
        busy=false;
        return {status:'failed',commitState:'not_committed',error:{code:'CAPABILITY_UNAVAILABLE',message:'Busy'}};
      }
      if (args.refs.includes('gone')) return {status:'failed',commitState:'not_committed',
        error:{code:'STALE_REFERENCE',path:'args.refs',message:'Missing source'},...failure};
      writes.push(args.op);
      const id=args.op==='box'?'base':'drilled';
      bodies.push({id});
      return {status:'committed',revisionBefore:current.revision,revisionAfter:++current.revision,createdBodyIds:[id]};
    },
    measure:async({bodyId})=>({status:'read',bodyId}),
  };
  const runBatch=createPageBatch(api);
  Object.assign(api,createPageJobs(api,{runBatch}),{getBatchReceipt:runBatch.getReceipt});
  const submitted=[],submit=api.submit;
  api.submit=input=>{submitted.push(input.jobId);return submit(input);};
  const session=createDeliverySession(api,{context});
  const drill={id:'drill',method:'add',args:{op:'hole',params:{radius:1,depth:12},refs}};
  const inspect={id:'inspect',method:'measure',args:{bodyId:{$ref:'drill.createdBodyIds.0'}}};
  const steps=first?[]:[{id:'base',method:'add',args:{op:'box',params:{width:20,height:4,depth:12}}}];
  const original=await session.run({...packet,steps:[...steps,drill,inspect]});
  const next={priorKey:'original',idempotencyKey:'repair',context:original.context,
    steps:[{...drill,args:{...drill.args,refs:refs.map(id=>id==='gone'?'plate':id)}},inspect]};
  return {api,session,current,writes,submitted,original,next};
}

const blocked={code:'PREVIOUS_ATTEMPT_UNKNOWN'};

test('ordinary recovery keeps the same live body, parameters and downstream steps',async()=>{
  const {session,next,original,writes,submitted}=await interruptedModel({refs:['plate'],busy:true});
  assert.equal(original.receipt.error.code,'CAPABILITY_UNAVAILABLE');
  const changed=structuredClone(next);
  changed.steps[0].args.refs=['fixture'];
  await assert.rejects(session.resume(changed),blocked);
  changed.steps[0].args.refs=['plate'];
  changed.steps[0].args.params.radius=2;
  await assert.rejects(session.resume(changed),blocked);
  const pending=session.resume(next);
  next.steps[0].args.params.radius=4;
  const resumed=await pending;
  assert.equal(resumed.status,'completed');
  assert.equal(resumed.receipt.results[0].inputFingerprint,original.receipt.results[1].inputFingerprint);
  assert.deepEqual(writes,['box','hole']);
  assert.deepEqual(submitted,['delivery:original','delivery:repair']);
});

test('resume binds the original methods, geometry, dependencies and order before any submit',async()=>{
  const {session,submitted,writes,original,next}=await interruptedModel();
  assert.equal(original.status,'partial');
  for (const change of [
    ([a])=>{a.method='execute';},
    ([a])=>{a.args.op='box';},
    ([a])=>{a.args.params.radius=2;},
    ([a])=>{a.args.params.depth=6;},
    ([a])=>{a.args.refs.push('fixture');},
    ([a])=>{a.args.refs=['missing'];},
    ([,b])=>{b.method='add';},
    ([,b])=>{b.args.bodyId.$ref='base.createdBodyIds.0';},
    ([,b])=>{b.args.bodyId='fixture';},
    steps=>steps.reverse(), steps=>steps.shift(), steps=>steps.push(steps[0]),
  ]) {
    const changed=structuredClone(next);
    change(changed.steps);
    await assert.rejects(session.resume(changed),blocked);
  }
  assert.deepEqual(submitted,['delivery:original']);
  assert.deepEqual(writes,['box']);
  next.steps[0].args.params={depth:12,radius:1};
  const repaired=await session.resume(next);
  assert.equal(repaired.status,'completed');
  assert.equal(repaired.receipt.results[1].result.bodyId,'drilled');
  assert.deepEqual(writes,['box','hole']);
});

test('a failed first step accepts a verified reference repair once, even across concurrent calls',async()=>{
  const {session,submitted,writes,original,next}=await interruptedModel({first:true});
  assert.equal(original.status,'failed');
  const [a,b]=await Promise.all([session.resume(next),session.resume(next)]);
  assert.equal(a.status,'completed');
  assert.deepEqual(b,a);
  assert.deepEqual(await session.resume(next),a);
  await assert.rejects(session.resume({...next,idempotencyKey:'again'}),blocked);
  assert.deepEqual(submitted,['delivery:original','delivery:repair']);
  assert.deepEqual(writes,['hole']);
});

test('resume requires the original session, document instance and live revision',async()=>{
  const {api,session,submitted,current,next}=await interruptedModel();
  await assert.rejects(createDeliverySession(api,{context}).resume(next),blocked);
  for (const field of ['sessionId','documentId','documentInstanceId','revision']) {
    const prior=current[field];
    current[field]=field==='revision'?prior+1:'other';
    await assert.rejects(session.resume(next),blocked);
    current[field]=prior;
  }
  await assert.rejects(session.resume({...next,context:{...next.context,expectedRevision:3}}),blocked);
  assert.deepEqual(submitted,['delivery:original']);
});

test('only a diagnosed stale operand can change, even when other live targets exist',async()=>{
  for (const failure of [{error:{code:'GEOMETRY_INVALID'}},{error:{code:'STALE_REFERENCE',path:'args.params'}}]) {
    const {session,next,submitted}=await interruptedModel({failure});
    await assert.rejects(session.resume(next),blocked);
    assert.deepEqual(submitted,['delivery:original']);
  }
  const {api,session,next,submitted}=await interruptedModel({refs:['gone','fixture']});
  next.steps[0].args.refs=['plate','base'];
  await assert.rejects(session.resume(next),blocked);
  next.steps[0].args.refs=['plate','fixture'];
  const read=api.getState;
  api.getState=()=>({...read(),coverageDetails:{bodies:{complete:false}}});
  await assert.rejects(session.resume(next),blocked);
  assert.deepEqual(submitted,['delivery:original']);
});

test('a failed modeling step with no proof of non-commit holds the session for reconciliation',async()=>{
  for (const failure of [{commitState:'committed'},{commitState:undefined},{serviceCommitState:'unknown'}]) {
    const {session,next,submitted,original}=await interruptedModel({failure});
    assert.equal(original.status,'unknown');
    await assert.rejects(session.resume(next),blocked);
    await assert.rejects(session.run({...packet,idempotencyKey:'new'}),blocked);
    assert.deepEqual(submitted,['delivery:original']);
  }
});

test('a contradictory or unknown original job blocks further writes until reconciliation',async()=>{
  const {api,session,next,submitted}=await interruptedModel();
  const getJob=api.getJob;
  for (const change of [
    job=>{job.status='unknown';},
    job=>{job.result.results[1].result.serviceCommitState='unknown';},
    job=>{job.result.results[1].result.commitState='committed';},
    job=>{job.result.progress.completedStepIds.push('drill');},
  ]) {
    api.getJob=input=>{const job=getJob(input);change(job);return job;};
    assert.equal((await session.reconcile('original')).status,'unknown');
    await assert.rejects(session.resume(next),blocked);
    await assert.rejects(session.run({...packet,idempotencyKey:'new'}),blocked);
  }
  assert.deepEqual(submitted,['delivery:original']);
  api.getJob=getJob;
  assert.equal((await session.reconcile('original')).status,'partial');
  assert.equal((await session.resume(next)).status,'completed');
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

test('public run guide distinguishes reconciliation from a confirmed safe resume', () => {
  const {text} = readDocs({docId:'api.run'});
  assert.match(text,/reconcile.*禁止换键重放/);
  assert.match(text,/partial.*failed.*同一修订.*resume.*priorKey.*新幂等键/);
  assert.match(text,/原计划顺序.*未尝试.*not_committed.*不重复已完成/);
  assert.match(text,/args.refs.*STALE_REFERENCE.*实体列表完整.*PREVIOUS_ATTEMPT_UNKNOWN/);
});
