import test from 'node:test';
import assert from 'node:assert/strict';
import {createCommandService} from '../src/command-service.js';
import {recordTimeline,validateTimeline,restoreTimeline} from '../src/document-timeline.js';
import {decodeProject} from '../src/project-container.js';
import {SUBD_EXAMPLE} from '../src/subd-contract.js';
import {encodeCommittedProject,saveCommittedProject,snapshotForSave} from '../src/project-save.js';
import {getTool,infoMetadata} from '../src/page-api-docs.js';
import {AGENT_CONTRACT} from '../src/agent/protocol.js';
test('editable V4 retains the cage timeline and render defaults even without a codec worker',async()=>{
 const base={version:4,documentId:'test',features:[],imports:{},binaryAssets:{}};
 const doc={...base,features:[{id:'cage',op:'subdBody',refs:[],params:{...SUBD_EXAMPLE,conversionMode:'exactRegular'}}]};
 recordTimeline(base,doc);
 const snapshot=snapshotForSave(doc,{},'editable');
 assert.equal(doc.timeline.base.renderMaterials,undefined);
 assert.equal(snapshotForSave(doc,{},'final').timeline,undefined);
 const saved=await saveCommittedProject(snapshot,[],{mode:'editable',createWorker(){throw new Error('offline');}});
 const reopened=await decodeProject(saved.bytes);
 validateTimeline(reopened);
 assert.deepEqual(reopened.features,doc.features);
 assert.equal(reopened.timeline.entries.length,1);
 assert.equal(restoreTimeline(reopened,reopened.timeline.baseId).features.length,0);
 assert.deepEqual(reopened.renderMaterials,{});
});
const state={sessionId:'s',documentId:'d',documentInstanceId:'i',revision:9,documentName:'retained',features:[],bodies:[],kernelReady:false,busy:true,preview:true,previewComputing:true};
const context={sessionId:'s',documentId:'d',documentInstanceId:'i',expectedRevision:9};
test('save is available on an unavailable/busy kernel and active preview, without mutating the revision',async()=>{
 let writes=0;
 const service=createCommandService({snapshot:()=>structuredClone(state),execute:async command=>{
  assert.equal(command,'file_save');writes++;return {revision:9,documentId:'d',documentInstanceId:'i',data:new Uint8Array([1,2,3]),encoding:'bytes',extension:'webcad'};
 }});
 const saved=await service.fileCommand({context,action:'save'});
 assert.equal(saved.status,'read');assert.equal(saved.revision,9);assert.equal(writes,1);assert.equal(state.revision,9);
 assert.equal((await service.fileCommand({context:{...context,expectedRevision:8},action:'save'})).error.code,'REVISION_CONFLICT');
 assert.equal((await service.fileCommand({context,action:'export'})).error.code,'CAPABILITY_UNAVAILABLE');
});
test('v4 save uses an independent codec worker and retains source buffers',async()=>{
 const asset=new Uint8Array([7,8,9]);let terminated=false,posted;
 const codec={postMessage(value){posted=value;queueMicrotask(()=>codec.onmessage({data:{ok:true,bytes:new Uint8Array([4,5])}}));},terminate(){terminated=true;}};
 const bytes=await encodeCommittedProject({version:4,binaryAssets:{hash:asset}},{createWorker:()=>codec});
 assert.deepEqual([...bytes],[4,5]);assert.equal(posted.document.binaryAssets.hash,asset);assert.deepEqual([...asset],[7,8,9]);assert.equal(terminated,true);
});
test('codec worker message errors and synchronous send failures terminate and settle once',async()=>{
 for(const mode of ['messageerror','send']){
  let terminated=false,codec;
  codec={postMessage(){if(mode==='send')throw new Error('clone failed');},terminate(){terminated=true;}};
  const pending=encodeCommittedProject({version:4},{createWorker:()=>codec});
  if(mode==='messageerror')codec.onmessageerror();
  await assert.rejects(pending,{code:mode==='send'?'PROJECT_ENCODING_SEND_FAILED':'PROJECT_ENCODING_MESSAGE_ERROR'});assert.equal(terminated,true);
 }
});
test('codec timeout rejects the old save and tears down its worker',async()=>{
 let terminated=false,expire;
 const pending=encodeCommittedProject({version:4},{createWorker:()=>({postMessage(){},terminate(){terminated=true;}}),setTimer:callback=>(expire=callback,1),clearTimer(){}});
 expire();await assert.rejects(pending,{code:'PROJECT_ENCODING_TIMEOUT'});assert.equal(terminated,true);
});
test('recovery is discoverable and the downloadable contract matches current page metadata',()=>{
 assert.equal(getTool({id:'recoverKernel'}).implementationStatus,'implemented');
 assert.equal(infoMetadata().agentProtocol.contractHash,AGENT_CONTRACT.contractHash);
 assert(AGENT_CONTRACT.jobMethods.includes('recoverKernel'));
 assert(AGENT_CONTRACT.readMethods.includes('getModelLibrary'));
});
test('missing final geometry still saves the original committed recipe and assets',async()=>{
 const document={version:2,documentId:'retained',name:'existing',features:[{id:'star',op:'box',params:{width:30}}],imports:{original:{data:'source'}},hidden:[],appearance:{star:{color:'#123456'}}};
 const saved=await saveCommittedProject(document,undefined);
 assert.equal(saved.report.saveMode,'recovery');
 const decoded=JSON.parse(new TextDecoder().decode(saved.bytes));
 assert.deepEqual(decoded.features,document.features);assert.deepEqual(decoded.imports,document.imports);assert.deepEqual(decoded.appearance,document.appearance);
});
test('codec startup failure falls back to encoding committed data without the geometry worker',async()=>{
 const document={version:2,documentId:'retained',features:[],hidden:[]};
 const saved=await saveCommittedProject(document,[],{createWorker(){throw new Error('worker denied');}});
 assert.equal(saved.bytes.length>0,true);assert.equal(saved.snapshot.version,4);
});
