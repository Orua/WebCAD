import test from 'node:test';
import assert from 'node:assert/strict';
import {createHostAdapter} from '../src/agent/host-adapter.js';
import {AGENT_CONTRACT, editsDocument, validatePayload} from '../src/agent/protocol.js';
import {READ_METHODS, VIEW_METHODS, JOB_METHODS, EDIT_ACTIONS, HOST_ONLY_METHODS} from '../src/agent/protocol.js';
import {infoMetadata} from '../src/page-api-docs.js';
import {EDITOR_ACTIONS} from '../src/editor-actions.js';
import {REFERENCE_ACTIONS} from '../src/reference-contracts.js';
import {PAGE_CLIENT_METHODS,createPageClient} from '../skills/webcad-page-api/scripts/page-client.mjs';
import {createPageJobs} from '../src/page-jobs.js';

test('every public method is remotely supported or has an explicit host-only reason',()=>{
  const info=infoMetadata(), supported=new Set([...READ_METHODS,...VIEW_METHODS,...JOB_METHODS]);
  for(const method of [...info.methods,...info.filesMethods.map(name=>'files.'+name)])assert.ok(supported.has(method)||HOST_ONLY_METHODS[method],method);
  for(const method of info.methods)assert.ok(PAGE_CLIENT_METHODS.includes(method),`helper missing ${method}`);
  for(const action of [...Object.keys(EDITOR_ACTIONS),...REFERENCE_ACTIONS])assert.ok(EDIT_ACTIONS.has(action),action);
});
test('the public page helper dispatches readLogo with its caller-supplied context intact',async()=>{
  let sent;
  const client=createPageClient({send:async(method,params)=>{sent={method,params};return {result:{value:{status:'read'}}};}});
  const args={context:requestContext,resourceId:'registered-logo'};
  const result=await client.call('readLogo',args);
  assert.equal(result.status,'read');
  assert.equal(sent.method,'Runtime.evaluate');
  assert.match(sent.params.expression,/method="readLogo"/);
  assert.match(sent.params.expression,/"context":\{"sessionId":"page","documentId":"document","documentInstanceId":"instance","expectedRevision":0\}/);
});

const context={sessionId:'page',documentId:'document',documentInstanceId:'instance',revision:0};
const requestContext={...context,expectedRevision:0};delete requestContext.revision;
const session={cadSessionId:'cad',leaseEpoch:1,binding:context,scopes:['cad.read','cad.edit','cad.export']};
const envelope=payload=>({protocol:'goldenluck.webcad/1',cadSessionId:'cad',leaseEpoch:1,taskId:'task',commandId:'a'.repeat(32),requestHash:'hash',deadline:Date.now()/1000+30,payload});
const payload={method:'run',args:{context:requestContext,idempotencyKey:'first',steps:[{id:'part',method:'add',args:{op:'box',params:{},refs:[]}}]}};

test('workbench methods advertise their executable permissions and preserve the edit boundary',()=>{
 const {revision,...identityContext}=context;
 for(const [method,policy] of Object.entries(AGENT_CONTRACT.contextPolicies)){
  if(!method.startsWith('workbench.'))continue;
  assert.ok(AGENT_CONTRACT.methodSchemas[method], method);
  const args={context:requestContext};
  if(policy==='identity'){
   assert.equal(AGENT_CONTRACT.methodTools[method],'webcad_read');
   assert.doesNotThrow(()=>validatePayload({method,args:{context:identityContext}},context,['cad.read']));
  }else{
   assert.equal(AGENT_CONTRACT.methodTools[method],'webcad_submit');
   assert.ok(AGENT_CONTRACT.jobMethods.includes(method),method);
   assert.ok(AGENT_CONTRACT.editMethods.includes(method),method);
   assert.throws(()=>validatePayload({method,args},context,['cad.read']),{code:'scope_denied'});
   assert.doesNotThrow(()=>validatePayload({method,args},context,session.scopes));
   assert.throws(()=>validatePayload({method,args:{context:identityContext}},context,session.scopes),{code:'PARAM_SCHEMA_INVALID'});
  }
 }
 assert.equal(editsDocument({method:'workbench.importDefinition'}),true);
 assert.equal(editsDocument({method:'workbench.apply'}),true);
 assert.equal(editsDocument({method:'workbench.preview'}),false);
 assert.throws(()=>validatePayload({...payload,args:{...payload.args,steps:[{id:'wb',method:'workbench.preview',args:{}}]}},context,session.scopes),{code:'method_not_allowed'});
});

test('dispatch expiry and released control have separate receipts and never invoke CAD',async()=>{
 for(const released of [false,true]){
  let calls=0;const reports=[];
  const api={connect(){},getState:()=>({context}),invoke:async()=>{calls++;},submit(){calls++;}};
  const adapter=createHostAdapter({api,session,now:()=>1000,report:async(kind,command,body)=>reports.push({kind,body})});
  if(released)await adapter.release();
  const command={...envelope({method:'getState',args:{}}),deadline:released?10:.5};
  const result=await adapter.receive(command);
  assert.equal(result.status,'failed');assert.equal(result.commitState,'not_committed');assert.equal(calls,0);
  assert.equal(result.error.code,released?'lease_revoked':'COMMAND_EXPIRED');
  assert.equal(result.error.recovery.classification,released?'host-control':'dispatch');
  assert.equal(adapter.state().editing,false);assert.equal(reports.some(x=>x.kind==='ack'),false);
 }
});

test('every advertised Agent job method is accepted by the real page job dispatcher',async()=>{
 const invoked=[];
 const api={getState:()=>({context}),invoke:async request=>{invoked.push(request.method);return {status:'read',context};}};
 Object.assign(api,createPageJobs(api));
 for(const method of JOB_METHODS){
  const jobId='contract-'+method;
  assert.equal(api.submit({jobId,method,args:{context:requestContext}}).status,'queued',method);
  const result=await api.awaitJob({jobId,timeoutMs:1000});
  assert.equal(result.status,'completed',method);
 }
 assert.deepEqual(new Set(invoked),JOB_METHODS);
});

test('readLogo reaches the operation once through the real adapter and asynchronous page jobs',async()=>{
 let calls=0;
 const api={connect(){},getState:()=>({context}),invoke:async request=>{calls++;assert.equal(request.method,'readLogo');assert.equal(request.args.resourceId,'original-jpeg');return {status:'read',context,logo:{regions:[]}};}};
 Object.assign(api,createPageJobs(api));
 const adapter=createHostAdapter({api,session,report:async()=>{}});
 const command=envelope({method:'readLogo',args:{context:requestContext,resourceId:'original-jpeg',targetWidthMm:30,sizeConfirmed:true,allowUpload:true}});
 const result=await adapter.receive(command);
 assert.equal(result.status,'read');assert.equal(calls,1);
 await adapter.receive(command);assert.equal(calls,1,'same command retains its original receipt');
});

test('only executing edits hold the canvas; terminal geometry unlocks before report transport',async()=>{
  let resolveReport,resolveReached;
  const reportHeld=new Promise(resolve=>{resolveReport=resolve;});
  const reached=new Promise(resolve=>{resolveReached=resolve;});
  let adapter,submitted=false;
  const states=[];
  const api={connect(){},getState:()=>({context}),invoke:async()=>({status:'read'}),
    submit(){assert.equal(adapter.state().editing,true);submitted=true;},
    getJob:()=>({status:'completed',result:{status:'completed',context}})};
  adapter=createHostAdapter({api,session,onStateChange:()=>states.push(adapter.state().editing),report:async kind=>{
    if(kind==='result'){resolveReached();await reportHeld;}
  }});
  assert.equal(adapter.state().editing,false);
  const executing=adapter.receive(envelope(payload));
  await reached;
  assert.ok(submitted);
  assert.equal(adapter.state().editing,false,'report latency must not reserve editing');
  assert.deepEqual(states,[true,false]);
  resolveReport();await executing;
});

test('read-only run and measured results do not reserve canvas editing',async()=>{
  const {adapter,api}=setup();
  api.submit=()=>assert.equal(adapter.state().editing,false);
  api.getJob=()=>({status:'completed',result:{status:'completed',context}});
  const reading={method:'run',args:{context:requestContext,idempotencyKey:'read',steps:[{id:'state',method:'getState',args:{}}]}};
  await adapter.receive(envelope(reading));
  assert.equal(adapter.state().editing,false);
});

function setup({loseResult=false,loseAck=false}={}) {
  let invokes=0,submits=0,failed=false;
  const reports=[],jobs=new Map();
  const api={connect(){},getState:()=>({context}),invoke:async()=>{invokes++;return {status:'read',context};},
    submit(input){submits++;jobs.set(input.jobId,{status:'committed',result:{status:'completed',context,results:[]}});},
    getJob:({jobId})=>jobs.get(jobId),cancelJob:()=>({cancelled:false,reason:'RUNNING_KERNEL_NOT_INTERRUPTIBLE'})};
  const adapter=createHostAdapter({api,session,report:async(kind,command,body)=>{
    if(!failed && (loseResult && kind==='result' || loseAck && kind==='ack')) {failed=true;throw new Error('network lost');}
    reports.push({kind,command,body});
  }});
  return {adapter,reports,counts:()=>({invokes,submits}),api};
}

test('uses the public job and uploads its original receipt once',async()=>{
  const {adapter,reports,counts}=setup();
  const result=await adapter.receive(envelope(payload));
  assert.equal(result.status,'completed');assert.equal(counts().submits,1);
  assert.deepEqual(reports.map(item=>item.kind),['ack','result']);
});

test('slow result delivery does not hold the serial execution queue',async()=>{
 let release,reported=0,invoked=0;const gate=new Promise(resolve=>{release=resolve;});
 const api={connect(){},getState:()=>({context}),invoke:async()=>{invoked++;return {status:'read',context};},submit(){},getJob(){}};
 const adapter=createHostAdapter({api,session,report:async kind=>{if(kind==='result'&&++reported===1)await gate;}});
 const first=envelope({method:'getState',args:{}}),second={...envelope({method:'getState',args:{}}),commandId:'b'.repeat(32)};
 await adapter.receive(first);await adapter.receive(second);assert.equal(invoked,2);release();await adapter.retryReports();
});
test('files.save can run while an earlier geometry job remains active',async()=>{
 const jobs=new Map();let geometryDone=false;
 const api={connect(){},getState:()=>({context}),invoke(){},submit({jobId,method}){jobs.set(jobId,method==='files.save'?{status:'completed',result:{status:'read',context}}:{status:'running'});},
  getJob:({jobId})=>jobs.get(jobId),awaitJob:async({jobId})=>{await new Promise(resolve=>setTimeout(resolve,1));if(jobId==='wc_'+('c'.repeat(32))&&geometryDone)jobs.set(jobId,{status:'completed',result:{status:'completed',context}});}};
 const adapter=createHostAdapter({api,session,report:async()=>{}});
 const geometry=envelope({...payload,args:{...payload.args,idempotencyKey:'long'}});geometry.commandId='c'.repeat(32);
 const running=adapter.receive(geometry);await new Promise(resolve=>setImmediate(resolve));
 const save=await adapter.receive(envelope({method:'files.save',args:{context:requestContext,name:'rescue.webcad'}}));assert.equal(save.status,'read');
 geometryDone=true;const result=await running;assert.equal(result.status,'completed');
});

test('verified native project attachment confirms save only with matching bytes',async()=>{
  let confirmed=0;
  const descriptor={status:'generated',resourceId:'output',size:3,sha256:'abc'};
  const api={connect(){},getState:()=>({context}),invoke:async()=>descriptor,submit(){},getJob:()=>({status:'completed',result:descriptor}),
    files:{read:async()=>new Uint8Array(3),confirmWritten:async()=>{confirmed++;return {status:'write_verified'};}}};
  const adapter=createHostAdapter({api,session,report:async()=>{},artifact:async()=>({status:'agent_write_verified',size:3,sha256:'abc'})});
  const result=await adapter.receive(envelope({method:'files.save',args:{context:requestContext}}));
  assert.equal(confirmed,1);assert.equal(result.saveConfirmation.status,'write_verified');
});

test('LOGO and drawing exports transfer their original generated bytes once through the Agent',async()=>{
  for(const kind of ['logo','drawing']){
    const method='exportDrawing';
    let uploads=0,reads=0;
    const descriptor={status:'generated',resourceId:'dxf',size:3,sha256:'abc'};
    const api={connect(){},getState:()=>({context}),invoke:async()=>descriptor,submit(){},getJob:()=>({status:'completed',result:descriptor}),files:{read:async()=>{reads++;return new Uint8Array([1,2,3]);}}};
    const adapter=createHostAdapter({api,session,report:async()=>{},artifact:async(command,result,bytes)=>{uploads++;assert.equal(command.payload.method,method);assert.deepEqual(bytes,new Uint8Array([1,2,3]));return {status:'agent_write_verified',size:3,sha256:'abc'};}});
    const command=envelope({method,args:{context:requestContext,format:'dxf',...(kind==='logo'?{logoId:'accepted-contours'}:{drawingId:'generated-drawing'})}}),result=await adapter.receive(command);
    assert.equal(result.attachment.status,'agent_write_verified');await adapter.receive(command);
    assert.equal(uploads,1);assert.equal(reads,1);
    assert.throws(()=>validatePayload(command.payload,context,['cad.read']),{code:'scope_denied'});
  }
});

test('batch checkpoints transfer original resources even after a later step fails, without replaying geometry',async()=>{
  let submitted=0,confirmed=0;
  const uploaded=[];
  const project={status:'generated',resourceId:'project',name:'阶段一.webcad',size:3,sha256:'abc'};
  const exported={status:'generated',resourceId:'step',name:'阶段一.step',size:4,sha256:'def'};
  const receipt={status:'partial',results:[{id:'save',result:project},{id:'export',result:exported},{id:'later',result:{status:'failed'}}]};
  const api={connect(){},getState:()=>({context}),invoke(){},submit(){submitted++;},getJob:()=>({status:'completed',result:receipt}),
    files:{read:async({resourceId})=>new Uint8Array(resourceId==='project'?3:4),confirmWritten:async()=>{confirmed++;return {saved:true};}}};
  let adapter;
  adapter=createHostAdapter({api,session,report:async()=>{},artifact:async(command,result,bytes)=>{
    assert.equal(adapter.state().editing,false,'artifact transport must release the geometry lock');
    assert.equal(command.payload.method,'run');uploaded.push(result.resourceId);
    return {status:'agent_write_verified',size:bytes.length,sha256:result.sha256};
  }});
  const command=envelope({method:'run',args:{context:requestContext,idempotencyKey:'checkpoints',steps:[
    {id:'save',method:'files.save',args:{}},{id:'export',method:'files.export',args:{format:'step'}},
    {id:'later',method:'add',args:{op:'box',params:{},refs:[]}}
  ]}});
  const result=await adapter.receive(command);
  assert.deepEqual(uploaded,['project','step']);assert.equal(confirmed,1);
  assert.equal(result.results[0].result.attachment.status,'agent_write_verified');
  assert.equal(result.results[1].result.attachment.status,'agent_write_verified');
  assert.equal(result.results[2].result.status,'failed');
  await adapter.receive(command);assert.equal(submitted,1);assert.equal(uploaded.length,2);
});
test('lost result can be resent without geometry replay',async()=>{
  const {adapter,counts}=setup({loseResult:true});
  assert.equal((await adapter.receive(envelope(payload))).status,'completed');await adapter.retryReports();
  const result=await adapter.receive(envelope(payload));
  assert.equal(result.status,'completed');assert.equal(counts().submits,1);
});

test('nested batch receipts transfer file artifacts recursively at the leaf result',async()=>{
 const descriptor={status:'generated',resourceId:'nested-output',name:'leaf.step',size:3,sha256:'nested'};let uploads=0;
 const api={connect(){},getState:()=>({context}),invoke(){},submit(){},getJob:()=>({status:'completed',result:{status:'completed',results:[{id:'group',result:{status:'completed',results:[{id:'save',result:descriptor}]}}]}}),files:{read:async()=>new Uint8Array(3)}};
 const adapter=createHostAdapter({api,session,report:async()=>{},artifact:async()=>{uploads++;return {status:'uploaded'};}});
 const command=envelope({method:'files.export',args:{context:requestContext,format:'step'}});
 const result=await adapter.receive(command);assert.equal(uploads,1);assert.equal(result.results[0].result.results[0].result.attachment.status,'uploaded');
});
test('lost submit acknowledgement reconciles the existing job',async()=>{
  const {adapter,counts}=setup({loseAck:true});
  assert.equal((await adapter.receive(envelope(payload))).status,'completed');
  assert.equal(counts().submits,1);
});
test('changed command ID contents are rejected',async()=>{
  const {adapter}=setup();await adapter.receive(envelope(payload));
  assert.throws(()=>adapter.receive(envelope({method:'getState',args:{}})),/different payload/);
});
test('never evaluates arbitrary code, including within native run',()=>{
  assert.throws(()=>validatePayload({method:'eval',args:{code:'danger'}},context,session.scopes),/structured/);
  const nested=structuredClone(payload);nested.args.steps[0].method='invoke';
  assert.throws(()=>validatePayload(nested,context,session.scopes),/structured/);
});
test('old page instances and missing edit grants are rejected',()=>{
  const stale=structuredClone(payload);stale.args.context.documentInstanceId='old';
  assert.throws(()=>validatePayload(stale,context,session.scopes),/instance/);
  assert.throws(()=>validatePayload(payload,context,['cad.read']),/edit/);
});

test('adapter accepts public identity contexts for measurements and views without weakening writes',async()=>{
  const identity={sessionId:context.sessionId,documentId:context.documentId,documentInstanceId:context.documentInstanceId};
  for(const method of ['measure','setView'])for(const readContext of [identity,context,requestContext]){
    const reading={method,args:{context:readContext,...(method==='measure'?{bodyId:'body'}:{fit:true})}};
    const original=structuredClone(reading);
    assert.doesNotThrow(()=>validatePayload(reading,context,['cad.read']));
    const {adapter,counts}=setup();await adapter.receive(envelope(reading));
    assert.equal(counts().invokes+counts().submits,1);assert.deepEqual(reading,original);
    assert.throws(()=>validatePayload({...reading,args:{...reading.args,context:{...readContext,documentInstanceId:'old'}}},context,['cad.read']),/instance/);
  }
  for(const writeContext of [identity,context])assert.throws(()=>validatePayload({...payload,args:{...payload.args,context:writeContext}},context,session.scopes),/expectedRevision required/);
});
test('only the three contextless Services reads dispatch without identity and the adapter still enforces page binding',async()=>{
  const methods=['getServices','getServicesCapabilities','getServicesRouting'];
  for(const method of methods){
    const reading={method,args:{}};
    assert.doesNotThrow(()=>validatePayload(reading,context,session.scopes),method);
    assert.throws(()=>validatePayload({method,args:{includeSecrets:false}},context,session.scopes),/instance/);
    assert.throws(()=>validatePayload({method,args:{context:{...requestContext,documentInstanceId:'old'}}},context,session.scopes),/instance/);
    for(const otherMethod of ['measure','queryGeometry','readLogo','files.save'])
      assert.throws(()=>validatePayload({method:otherMethod,args:{}},context,session.scopes),/instance/);
  }

  let current=context,invoked=[];
  const api={connect(){},getState:()=>({context:current}),invoke:async input=>{invoked.push(input.method);return {status:'read',method:input.method};},submit(){},getJob(){}};
  const adapter=createHostAdapter({api,session,report:async()=>{}});
  let commandId=0;
  for(const method of methods){
    const command=envelope({method,args:{}});command.commandId=(++commandId).toString(16).padStart(32,'0');
    const result=await adapter.receive(command);
    assert.equal(result.status,'read',method);
  }
  assert.deepEqual(invoked,methods);
  current={...context,documentInstanceId:'different-page'};
  const wrongPage=envelope({method:'getServices',args:{}});wrongPage.commandId=(++commandId).toString(16).padStart(32,'0');
  const rejected=await adapter.receive(wrongPage);
  assert.equal(rejected.error.code,'INSTANCE_MISMATCH');
  assert.deepEqual(invoked,methods,'bad host page binding must stop before api.invoke');
});
test('released adapter retains receipts and stops new geometry',async()=>{
  const {adapter,counts}=setup();adapter.release();
  const result=await adapter.receive(envelope(payload));
  assert.equal(result.status,'failed');assert.equal(counts().submits,0);
});
test('wrong server binding cannot reach the page',()=>{
  const {adapter}=setup();assert.throws(()=>adapter.receive({...envelope(payload),cadSessionId:'other'}),/envelope/);
});
test('native partial results survive unchanged',async()=>{
  const {adapter,api}=setup();api.submit=input=>{};api.getJob=()=>({status:'partial',result:{status:'partial',progress:{completedStepIds:['part'],unattemptedStepIds:['later']},context}});
  const result=await adapter.receive(envelope(payload));assert.equal(result.status,'partial');assert.deepEqual(result.progress.completedStepIds,['part']);
});

test('native connect and getState objects are successful read receipts',async()=>{
  const {adapter,api}=setup();api.invoke=async()=>({product:'WebCAD',context});
  const result=await adapter.receive(envelope({method:'connect',args:{}}));
  assert.equal(result.status,'read');assert.equal(result.product,'WebCAD');
});

test('a missing submitted job result stays unknown and later reconciles without replay',async()=>{
  const {adapter,api,counts}=setup();let unavailable=true;
  api.getJob=()=>{if(unavailable)throw new Error('receipt unavailable');return {status:'committed',result:{status:'committed',context}};};
  assert.equal((await adapter.receive(envelope(payload))).status,'unknown');
  adapter.endTask('task');assert.equal(adapter.state().pending.length,1);
  unavailable=false;await adapter.reconcilePending();
  assert.equal(adapter.state().pending.length,0);assert.equal(adapter.state().activeTask,null);
  assert.equal(counts().submits,1);
});

test('ended tasks cannot dispatch queued new geometry',async()=>{
  const {adapter,counts}=setup();adapter.endTask('task');
  assert.equal((await adapter.receive(envelope(payload))).error.code,'task_ended');
  assert.equal(counts().submits,0);
});

test('more than 100 commands in one task and later tasks retain replay protection',async()=>{
  const {adapter,counts}=setup();const first={...envelope(payload),commandId:'0'.repeat(31)+'1'};
  await adapter.receive(first);
  for(let i=2;i<=160;i++)await adapter.receive({...envelope({method:'getState',args:{}}),commandId:i.toString(16).padStart(32,'0')});
  adapter.endTask('task');
  for(let i=161;i<=320;i++){
    const taskId='task-'+i;
    await adapter.receive({...envelope({method:'getState',args:{}}),taskId,commandId:i.toString(16).padStart(32,'0')});
    adapter.endTask(taskId);
  }
  assert.equal((await adapter.receive(first)).status,'already_reported');
  assert.equal(counts().submits,1);assert.equal(counts().invokes,319);
  assert.throws(()=>adapter.receive({...first,payload:{method:'getState',args:{}}}),/different payload/);
  assert.equal(adapter.state().pending.length,0);
});

test('task retirement preserves unreported results until acknowledged without repeating edits',async()=>{
  const {adapter,counts,reports}=setup({loseResult:true});
  assert.equal((await adapter.receive(envelope(payload))).status,'completed');
  adapter.endTask('task');await adapter.retryReports();
  assert.equal((await adapter.receive(envelope(payload))).status,'already_reported');
  assert.equal(counts().submits,1);assert.equal(reports.filter(x=>x.kind==='result').length,1);
});

// Reproduce the browser log: timeout delivered, original job settles, next task edits.
for(const terminal of ['failed','committed','cancelled'])for(const inFlight of [false,true]){
 test(`settled ${terminal} replaces ${inFlight?'in-flight':'delivered'} timeout and permits the next task`,async()=>{
  let clock=1000,submits=0,job={status:'running'},release;
  const gate=new Promise(resolve=>{release=resolve;});
  const ledger=new Map(),delivered=[];
  const api={connect(){},getState:()=>({context}),invoke:async()=>({status:'read',context}),
   submit(){submits++;if(submits===1)clock=31000;},getJob:()=>job,cancelJob(){}};
  const adapter=createHostAdapter({api,session,now:()=>clock,report:async(kind,command,body)=>{
   if(kind!=='result')return;
   const receipt=body.result;
   if(receipt.status==='unknown'&&inFlight)await gate;
   ledger.set(command.commandId,receipt.status);delivered.push(receipt.status);
  }});
  const first={...envelope(payload),deadline:30};
  assert.equal((await adapter.receive(first)).status,'unknown');
  if(!inFlight)await adapter.retryReports();
  adapter.endTask('task');
  assert.equal(adapter.state().editing,true,'unknown geometry remains protected');
  assert.equal(adapter.state().pending.length,1);
  const status=terminal==='cancelled'?'failed':terminal;
  job={status:terminal,result:{status,commitState:terminal==='committed'?'committed':'not_committed',context,
   ...(status==='failed'?{error:{code:terminal==='cancelled'?'JOB_CANCELLED':'GEOMETRY_INVALID'}}:{})}};
  await adapter.reconcilePending();
  assert.equal(adapter.state().editing,false,'terminal geometry releases canvas before transport');
  if(inFlight){assert.equal(adapter.state().pending.length,1,'retain terminal receipt until host acknowledgement');release();}
  await adapter.retryReports();
  assert.deepEqual(delivered,['unknown',status]);
  assert.equal(ledger.get(first.commandId),status,'host must receive the final outcome');
  assert.equal(adapter.state().pending.length,0);
  assert.equal(adapter.state().activeTask,null);
  const second={...envelope(payload),taskId:'next-task',commandId:'b'.repeat(32),deadline:100};
  assert.equal((await adapter.receive(second)).status,status);
  await adapter.retryReports();
  assert.equal(submits,2,'next task submits once; original geometry is never replayed');
  assert.equal((await adapter.receive(first)).status,'already_reported');
 });
}

test('real queued cancellation without a result settles its timeout and frees the next task',async()=>{
 let clock=1000,submits=0,invokes=0;
 const reports=[];
 const api={connect(){},getState:()=>({context}),invoke:async()=>{invokes++;return {status:'committed',context};}};
 const jobs=createPageJobs(api);Object.assign(api,jobs);
 api.submit=input=>{submits++;const job=jobs.submit(input);if(submits===1)clock=31000;return job;};
 const adapter=createHostAdapter({api,session,now:()=>clock,report:async(kind,command,body)=>{if(kind==='result')reports.push(body.result);}});
 const first={...envelope(payload),deadline:30};
 assert.equal((await adapter.receive(first)).status,'unknown');await adapter.retryReports();
 adapter.endTask('task');
 assert.equal(api.getJob({jobId:'wc_'+first.commandId}).status,'cancelled');
 assert.equal(api.getJob({jobId:'wc_'+first.commandId}).result,undefined);
 await adapter.retryReports();
 assert.deepEqual(reports.map(r=>r.status),['unknown','failed']);
 assert.equal(reports[1].error.code,'JOB_CANCELLED');assert.equal(reports[1].commitState,'not_committed');
 assert.equal(adapter.state().pending.length,0);assert.equal(adapter.state().editing,false);
 const next={...envelope(payload),taskId:'next-task',commandId:'c'.repeat(32),deadline:100};
 assert.equal((await adapter.receive(next)).status,'committed');await adapter.retryReports();
 assert.equal(submits,2);assert.equal(invokes,1,'cancelled job is never executed or replayed');
});

test('Agent inspection read survives the actual host adapter and does not enter normal compact updates',async()=>{
  const {createPageAPI}=await import('../src/page-api.js');
  const inspection={relation:{status:'read',cursor:{index:3,delta:-.05}},instant:null};
  const api=createPageAPI({
    state:()=>({status:'read',context,bodies:[],features:[],summary:{busy:false,kernelReady:true}}),
    inspection:()=>structuredClone(inspection),display:()=>({}),buildId:'test',
    files:()=>assert.fail('unexpected file access'),confirmSaved:()=>assert.fail('unexpected save')
  });
  const reports=[];
  const adapter=createHostAdapter({api,session:{...session,scopes:['cad.read']},report:async(kind,command,body)=>reports.push({kind,body})});
  const read=await adapter.receive(envelope({method:'getState',args:{compact:true,fields:['inspection']}}));
  assert.equal(read.status,'read');
  assert.deepEqual(read.inspection,inspection);
  assert.equal(api.getState({compact:true}).inspection,undefined);
  assert(reports.some(({kind})=>kind==='ack'));
  assert.equal(adapter.state().editing,false);
  await adapter.release();
});
