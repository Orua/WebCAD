import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {mkdir, readFile, writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {createDeliverySession, finishDelivery} from '../src/agent/delivery-session.js';
import {reopenStepProcess} from '../tests/freeform-exchange.mjs';
import {launchDeliveryBrowser, openDeliveryPage} from './agent-delivery-browser.mjs';

const output = process.env.WEBCAD_DELIVERY_OUTPUT;
if (!output) throw Error('WEBCAD_DELIVERY_OUTPUT required');
await mkdir(output,{recursive:true});
const url = process.env.WEBCAD_TEST_URL ?? 'http://127.0.0.1:18678/';
const browser = await launchDeliveryBrowser();
const log = {};
try {
  const {api,page} = await openDeliveryPage(browser,url);
  const {buildId} = await api.info();
  log.buildId = buildId;
  if (process.env.WEBCAD_DELIVERY_EXPECTED_BUILD) assert.equal(buildId,process.env.WEBCAD_DELIVERY_EXPECTED_BUILD);
  await page.waitForFunction(()=>!window.webcad.api.getState({compact:true,fields:['summary']}).summary.busy);
  const start = (await api.getState({compact:true})).requestContext;
  const session = createDeliverySession(api,{context:start});
  const card = await api.getTool({id:'box'});
  const box = {op:'box',opVersion:card.version,schemaHash:card.schemaHash,refs:[],params:{width:20,depth:12,height:4}};
  log.cancelPreview = await session.preview({context:start,idempotencyKey:'cancel-source',args:box});
  assert.equal(log.cancelPreview.result?.status,'previewing',JSON.stringify(log.cancelPreview));
  log.cancel = await session.finishPreview({context:start,idempotencyKey:'cancel-action',previewKey:'cancel-source',action:'cancel'});
  assert.equal(log.cancel.status,'completed');
  log.rejectedCommit = await session.finishPreview({context:start,idempotencyKey:'commit-cancelled',previewKey:'cancel-source'});
  assert.equal(log.rejectedCommit.status,'failed');
  assert.equal((await session.state()).context.revision,start.expectedRevision);
  await session.preview({context:start,idempotencyKey:'plate-preview',args:box});
  log.plate = await session.finishPreview({context:start,idempotencyKey:'plate-commit',previewKey:'plate-preview'});
  assert.equal(log.plate.result?.status,'committed',JSON.stringify(log.plate));
  const plateId = log.plate.result.createdBodyIds[0];
  log.stale = await session.preview({context:start,idempotencyKey:'stale-preview',args:box});
  assert.equal(log.stale.issues[0].code,'REVISION_CONFLICT');
  const holeCard = await api.getTool({id:'hole'});
  const hole = {op:'hole',opVersion:holeCard.version,schemaHash:holeCard.schemaHash,refs:[plateId],
    params:{radius:1,depth:12,x:0,y:0,z:-6,axis:'Z',direction:1}};
  log.invalidRef = await session.preview({context:log.plate.context,idempotencyKey:'invalid-ref',args:{...hole,refs:['unknown']}});
  assert.equal(log.invalidRef.issues[0].code,'STALE_REFERENCE');
  const request = {context:log.plate.context, idempotencyKey:'partial',steps:[
    {id:'rename',method:'execute',args:{action:'document.rename',args:{name:'交付恢复验证'}}},
    {id:'drill',method:'add',args:{op:'hole',refs:['deleted'],params:hole.params}},
    {id:'inspect',method:'measure',args:{bodyId:{$ref:'drill.createdBodyIds.0'}}},
  ]};
  // Drop the transport reply after the real page has accepted the request,
  // then simulate the first status reads being unavailable at the host.
  let submissions = 0, blackout = false;
  const transport = {...api,
    submit:async input=>{submissions++; await api.submit(input); if (blackout) throw Error('Connection interrupted after page acceptance');},
    getBatchReceipt:async input=>{if (blackout) throw Error('Receipt channel temporarily unavailable'); return api.getBatchReceipt(input);},
    getJob:async input=>{if (blackout) throw Error('Status channel temporarily unavailable'); return api.getJob(input);},
    awaitJob:async input=>{if (blackout) throw Error('Status channel temporarily unavailable'); return api.awaitJob(input);},
  };
  const attempt = createDeliverySession(transport,{context:log.plate.context,timeoutMs:25000});
  log.partial = await attempt.run(request);
  assert.equal(log.partial.status,'partial',JSON.stringify(log.partial));
  assert.deepEqual(log.partial.receipt.progress.completedStepIds,['rename']);
  assert.deepEqual(log.partial.receipt.progress.unattemptedStepIds,['inspect']);
  assert.equal(log.partial.receipt.error.code,'STALE_REFERENCE');
  assert.equal(log.partial.receipt.error.commitState,'not_committed');
  await assert.rejects(attempt.resume({priorKey:'partial',context:log.partial.context,idempotencyKey:'repeat-rename',steps:[request.steps[0]]}),{code:'PREVIOUS_ATTEMPT_UNKNOWN'});
  assert.equal(submissions,1);
  submissions=0;
  const remainder = {context:log.partial.context,idempotencyKey:'remainder',steps:[
    {...request.steps[1],args:{op:'hole',refs:[plateId],params:hole.params}}, request.steps[2],
  ]};
  const continuation = {...remainder,priorKey:'partial'};
  log.blocked = [];
  for (const [name,change] of [
    ['method',([drill])=>{drill.method='execute';}],
    ['radius',([drill])=>{drill.args.params.radius=2;}],
    ['dependency',([,inspect])=>{inspect.args.bodyId.$ref='rename.createdBodyIds.0';}],
    ['missing-source',([drill])=>{drill.args.refs=['another-missing'];}],
  ]) {
    const changed=structuredClone(continuation);
    change(changed.steps);
    await assert.rejects(attempt.resume(changed),{code:'PREVIOUS_ATTEMPT_UNKNOWN'});
    log.blocked.push(name);
  }
  assert.equal(submissions,0);
  const beforeRepair = await api.getState({compact:true,include:['features','bodies']});
  assert.deepEqual(beforeRepair.requestContext,log.partial.context);
  assert.deepEqual(beforeRepair.bodies.map(body=>body.id),[plateId]);
  assert.equal(beforeRepair.features.filter(feature=>feature.op==='hole').length,0);
  blackout=true;
  log.unknown = await attempt.resume(continuation);
  assert.equal(log.unknown.status,'unknown');
  await assert.rejects(attempt.resume({...continuation,idempotencyKey:'during-blackout'}),{code:'PREVIOUS_ATTEMPT_UNKNOWN'});
  await assert.rejects(attempt.run({...remainder,idempotencyKey:'another-key'}),{code:'PREVIOUS_ATTEMPT_UNKNOWN'});
  blackout = false;
  log.settled = await attempt.reconcile('remainder',{wait:25000});
  assert.equal(log.settled.status,'completed',JSON.stringify(log.settled));
  log.replay = await attempt.run(remainder);
  assert.deepEqual(log.replay.receipt,log.settled.receipt);
  assert.deepEqual(await attempt.resume(continuation),log.settled);
  await assert.rejects(attempt.resume({...continuation,idempotencyKey:'repeat-drill'}),{code:'PREVIOUS_ATTEMPT_UNKNOWN'});
  assert.equal(submissions,1);
  await assert.rejects(attempt.run({...remainder,steps:[remainder.steps[0]]}),{code:'IDEMPOTENCY_KEY_REUSED'});
  const state = await api.getState({include:['features','bodies','summary'],compact:true});
  assert.equal(state.features.filter(feature=>feature.op==='hole').length,1);
  assert.equal(state.bodies.length,1);
  const bodyId = state.bodies[0].id;
  await page.screenshot({path:join(output,'S6.2-delivery.png')});
  const artifactName = 'S6.2-delivery';
  log.delivery = await finishDelivery(api,{context:state.requestContext,bodyIds:[bodyId],name:artifactName,
    measure:async ({context})=>{
      const result=await api.measure({context,bodyId});
      assert.equal(result.status,'read');
      assert.ok(Math.abs(result.volume-(20*12*4-Math.PI*4))<1e-6,result.volume);
      return {status:'PASS',result};
    },
    writeArtifact:async ({descriptor,bytes})=>{
      const path=join(output,descriptor.name);
      await writeFile(path,bytes);
      const read=await readFile(path);
      return {path,size:read.byteLength,sha256:createHash('sha256').update(read).digest('hex')};
    },
    reopen:async ({measurement,artifacts})=>{
      const step = await reopenStepProcess(await readFile(artifacts[2].written.path));
      assert.ok(step.valid&&step.closed&&step.solidCount===1);
      assert.notEqual(step.readerPid,process.pid);
      assert.ok(Math.abs(step.volume-measurement.result.volume)/step.volume<1e-5);
      assert.equal(step.surfaces.filter(type=>type==='CYLINDRE').length,1,JSON.stringify(step.surfaces));
      const cold = await launchDeliveryBrowser();
      const projects=[];
      try {
        for (const item of artifacts.slice(0,2)) {
          const opened = await openDeliveryPage(cold,url);
          const data = (await readFile(item.written.path)).toString('base64');
          const registered = await opened.page.evaluate(({name,data})=>window.webcad.api.files.register({name,data:Uint8Array.from(atob(data),char=>char.charCodeAt(0))}),{name:item.descriptor.name,data});
          const initial = (await opened.api.getState({compact:true})).requestContext;
          const result = await opened.api.files.open({context:initial,resourceId:registered.resourceId,unsaved:'fail'});
          const fresh = await opened.api.getState({compact:true,include:['bodies','features']});
          assert.notEqual(fresh.context.documentInstanceId,state.context.documentInstanceId);
          assert.equal(fresh.bodies.length,1,JSON.stringify(result));
          const exact = await opened.api.measure({context:fresh.requestContext,bodyId:fresh.bodies[0].id});
          assert.ok(Math.abs(exact.volume-step.volume)/step.volume<1e-5);
          assert.equal(fresh.features.some(feature=>feature.op==='hole'),item.kind==='editable');
          projects.push({kind:item.kind,result,volume:exact.volume});
          await opened.close();
        }
      } finally {await cold.close();}
      return {status:'PASS', step,projects};
    },
  });
  assert.equal(log.delivery.status,'delivered',JSON.stringify(log.delivery.failure));
  log.summary={status:'PASS',buildId,blocked:log.blocked,featureCount:state.features.length,drillCount:1,submissions,
    volume:log.delivery.measurement.result.volume,hostPid:process.pid,stepPid:log.delivery.readback.step.readerPid};
  console.log(JSON.stringify(log.summary));
} catch (error) {
  log.error = {message:error.message,stack:error.stack};
  throw error;
} finally {
  await writeFile(join(output,'S6.2-browser.json'),JSON.stringify(log,null,2));
  await browser.close();
}
