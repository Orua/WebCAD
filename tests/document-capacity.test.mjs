import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import {createViewportSelectionIntent,applyViewportSelectionRecovery} from '../src/ui/freeform/reference-selection.js';
import {applyReferenceUpdates} from '../src/apply-reference-updates.js';
import {placementPolicy} from '../src/placement-policy.js';
import {DOCUMENT_LIMITS,assertFeatureCapacity,serializeBoundedDocument,assertDocumentCapacity} from '../src/document-limits.js';
import {recordTimeline,validateTimeline} from '../src/document-timeline.js';
import {createCommandService} from '../src/command-service.js';
import {getOperation} from '../src/operation-registry.js';
import {createReferenceSystem,validateReferenceSystem,validateResolvedPlacement} from '../src/work-frame.js';
import {debugJournal} from '../src/debug-journal.js';
import {validateReliefDesigns} from '../src/relief-design-drafts.js';
import {loadMaterialSettings,validateMaterialSettings,inheritBodyMaterials} from '../src/material-density.js';
import {validateMetalMaterials} from '../src/metal-presets.js';
import {getTool} from '../src/page-api-docs.js';
import {bodyWarnings} from '../src/body-state.js';
import {legacySweepWarnings} from '../src/operation-registry.js';
import {binaryHash} from '../src/contracts/operation-schema.js';
import {geometryFeatureRecord} from '../src/services/geometry-signature.js';
import {rebuildHardTimeoutMs} from '../src/kernel-timeout.js';
import {pruneHiddenIds} from '../src/hidden-ids.js';
import {sanitizeSurface} from '../src/surface-overrides.js';
import {deferredMetricFields} from '../src/body-state.js';

const features=n=>Array.from({length:n},(_,i)=>({id:'f'+i,op:'box',params:{width:1,depth:1,height:1},refs:[]}));
const empty=()=>({version:2,documentId:'capacity-test',name:'test',features:[],imports:{},hidden:[],referenceSystem:{workFrame:{locked:true}}});
function mainHarness(){
 const source=fs.readFileSync(new URL('../src/main.js',import.meta.url),'utf8');
 const slice=(start,end)=>{const a=source.indexOf(start),b=source.indexOf(end,a);assert.ok(a>=0&&b>a);return source.slice(a,b);};
 const calls=[];
 const c={createViewportSelectionIntent,applyViewportSelectionRecovery,applyReferenceUpdates,rebuildHardTimeoutMs,readLocalSettings:()=>({localTimeoutMs:60000}),pruneHiddenIds,sanitizeSurface,deferredMetricFields,restoredIdentity:null,bodyWarnings,legacySweepWarnings,placementPolicy,performance,debugJournal,validateReliefDesigns,loadMaterialSettings,validateMaterialSettings,inheritBodyMaterials,validateMetalMaterials,validateResolvedPlacement,validateReferenceSystem,geometryFeatureRecord,previewKernelCache:null,lastServicesDecision:null,selectedTopology:null,TextEncoder,structuredClone,clone:structuredClone,crypto,DOCUMENT_LIMITS,serializeBoundedDocument,assertDocumentCapacity,recordTimeline,validateTimeline,createReferenceSystem,documentModel:empty(),revision:7,documentInstanceId:'instance',kernelReady:true,busy:false,bodies:[],selectedIds:[],lastWarnings:[],undoStack:[{sentinel:'undo'}],redoStack:[{sentinel:'redo'}],previewNext:null,previewIdentity:null,previewScopeReport:null,dirty:false,inheritCompoundColors(){},recordTimedTimeline:(...args)=>recordTimeline(...args),validateTimedTimeline:(...args)=>validateTimeline(...args),validateSurfaceAssets(){},historyPerformance:{},autosave(){},
  setBusy:v=>c.busy=v,checkTransaction:()=>{},assertHistoryEditSafe:()=>{},request:async(command,{document})=>{calls.push(structuredClone(document));return {bodies:[],stats:{checkpointCandidates:[]},perFeatureMs:[]};},synchronizeBodyAnchors:async()=>{},viewport:{cancelTask(){},setBodies(){},setWorkFrame(){},setSelection(){},markModel(){}},ui:{clearErrors(){}},applyAppearance(){},setStatus(){},recordQuickModelUse(){},validateReferenceSystem:x=>x};
 vm.createContext(c);vm.runInContext(source.match(/^const kernelFailure=.*$/m)[0]+slice('// Agent batch display deferral','function refresh(')+slice('function pushUndo(','function setBusy(')+slice('async function rebuild(','function featureDocument(')+slice('function validateDocument(','function checkInputFile(')+'\nthis.rebuild=rebuild;this.validateDocument=validateDocument;this.pushUndo=pushUndo;',c);
 return {c,calls};
}
test('the exact UTF-8 compact file limit and 2000 feature boundary are shared',()=>{
 const doc=empty();doc.features=features(2000);assert.doesNotThrow(()=>serializeBoundedDocument(doc));assert.throws(()=>assertFeatureCapacity(doc.features,1),{code:'SIZE_LIMIT'});
 const sized=empty();sized.padding='';const base=serializeBoundedDocument(sized).length;sized.padding='中'+'x'.repeat(DOCUMENT_LIMITS.maxBytes-base-3);
 assert.equal(serializeBoundedDocument(sized).length,DOCUMENT_LIMITS.maxBytes);
 sized.padding+='x';assert.throws(()=>serializeBoundedDocument(sized),{code:'SIZE_LIMIT',path:'document'});
});
test('actual main rebuild rejects an over-capacity mutation before Worker and preserves runtime history',async()=>{
 const {c,calls}=mainHarness(),next={...empty(),features:features(2001)},before=structuredClone(c.documentModel);
 await assert.rejects(c.rebuild(next,{save:false}),{code:'SIZE_LIMIT'});
 assert.equal(calls.length,0);assert.deepEqual(c.documentModel,before);assert.equal(c.revision,7);assert.equal(c.dirty,false);assert.equal(c.busy,false);
 assert.deepEqual(c.undoStack,[{sentinel:'undo'}]);assert.deepEqual(c.redoStack,[{sentinel:'redo'}]);assert.throws(()=>c.validateDocument(next),{code:'SIZE_LIMIT'});
});
test('actual main rebuild commits the feature boundary and the resulting document reopens',async()=>{
 const {c,calls}=mainHarness();await c.rebuild({...empty(),features:features(2000)},{save:false,restoring:true});
 assert.equal(calls.length,1);assert.equal(c.revision,8);assert.equal(c.documentModel.features.length,2000);assert.equal(c.validateDocument(c.documentModel).features.length,2000);
 assert.equal(c.undoStack.length,2);assert.equal(c.redoStack.length,0);validateTimeline(c.documentModel);
});
test('actual main rebuild retains a legacy sweep and reports its ignored field',async()=>{
 const {c,calls}=mainHarness(),params={
  pathType:'arc',points:[[10,0,0],[0,10,0],[-10,0,0]],radius:1,widthLaw:3,
 };
 const feature={id:'sweep',op:'curveSweep',params,refs:[]};
 const next={...empty(),version:4,features:[feature],binaryAssets:{}};
 await c.rebuild(next,{save:false,record:false,newInstance:true});
 assert.equal(calls.length,1);
 assert.deepEqual(c.documentModel.features[0].params,params);
 const notices=c.lastWarnings.filter(warning=>warning.code==='CURVE_SWEEP_LEGACY_LAW_IGNORED');
 assert.equal(notices.length,1);
 assert.equal(notices[0].featureId,'sweep');
 assert.deepEqual(notices[0].fields,['params.widthLaw']);
});

test('post-Worker anchor growth rolls back the Worker before touching document, undo or redo',async()=>{
 for(const record of [true,false]){
  const {c,calls}=mainHarness(),next={...empty(),features:features(1)},before=structuredClone(c.documentModel);
  c.synchronizeBodyAnchors=async(_old,doc)=>{doc.referenceSystem.padding='x'.repeat(DOCUMENT_LIMITS.maxBytes);};
  await assert.rejects(c.rebuild(next,{save:false,record}),{code:'SIZE_LIMIT'});
  assert.equal(calls.length,2);assert.deepEqual(calls[1],before);assert.deepEqual(c.documentModel,before);assert.equal(c.revision,7);assert.equal(c.dirty,false);assert.equal(c.busy,false);
  assert.deepEqual(c.undoStack,[{sentinel:'undo'}]);assert.deepEqual(c.redoStack,[{sentinel:'redo'}]);
 }
});

test('open, refresh and undo rebuilds retain a valid timeline when adding a missing compiled checkpoint',async()=>{
 for(const options of [{newInstance:true},{restoring:true},{}]){
  const {c}=mainHarness(),base={...empty(),referenceSystem:createReferenceSystem()},next=structuredClone(base);
  next.features=features(1);recordTimeline(base,next);const historyId=next.timeline.entries[0].id;
  const bytes=new TextEncoder().encode('checkpoint container fixture'),hash=binaryHash(bytes).slice(7);
  c.request=async(command,{document})=>{
   if(command==='bakeProject')return {document:{...document,version:4,binaryAssets:{},compiledArtifacts:{[hash]:bytes},features:document.features.map(f=>({...f,compiledCheckpoint:{artifactSha256:hash}}))}};
   return {bodies:[],stats:{checkpointCandidates:['f0']},perFeatureMs:[]};
  };
  await c.rebuild(next,{record:false,save:false,...options});
  validateTimeline(c.documentModel);assertDocumentCapacity(c.documentModel);
  assert(c.documentModel.timeline.entries.some(e=>e.id===historyId));
  assert.equal(c.undoStack.length,1,'cache bookkeeping is not a new user undo step');
 }
});

test('legacy project metadata is normalized without losing retained timeline states',()=>{
 for(const version of [1,2,3,4]){
  const {c}=mainHarness(),base={version,documentId:'legacy',features:[],imports:{},...(version===4?{binaryAssets:{}}:{})};
  const doc=structuredClone(base);doc.features=features(1);recordTimeline(base,doc);
  const previousId=doc.timeline.entries.at(-1).id;
  const loaded=c.validateDocument(doc);
  assert.equal(loaded.version,Math.max(version,2));assert(loaded.referenceSystem?.workFrame);
  assert(loaded.timeline.entries.some(e=>e.id===previousId));validateTimeline(loaded);
  assert.equal(doc.referenceSystem,undefined,'input source is read-only');
 }
});
test('metadata-only writes validate capacity before changing undo and redo stacks',()=>{
 const {c}=mainHarness();const next=empty();next.name='x'.repeat(DOCUMENT_LIMITS.maxBytes);
 assert.throws(()=>c.pushUndo(next,'rename'),{code:'SIZE_LIMIT'});assert.equal(c.documentModel.name,'test');assert.deepEqual(c.undoStack,[{sentinel:'undo'}]);assert.deepEqual(c.redoStack,[{sentinel:'redo'}]);
});
test('public command guards account for bulk additions and retain edit/remove/cancel access at capacity',async()=>{
 const op=getOperation('box'),addArgs={op:'box',opVersion:op.version,schemaHash:op.schemaHash,params:{width:1,depth:1,height:1},refs:[]};
 for(const count of [1999,2000]){
  const s={sessionId:'s',documentId:'d',documentInstanceId:'i',revision:1,features:features(count),bodies:[{id:'f0',solidCount:2},{id:'f1'}],kernelReady:true,busy:false,referenceSystem:createReferenceSystem()};let calls=0;
  const service=createCommandService({snapshot:()=>structuredClone(s),execute:async()=>{calls++;}}),context={sessionId:'s',documentId:'d',documentInstanceId:'i',expectedRevision:1};
  const execute=(action,args)=>service.execute({context,idempotencyKey:crypto.randomUUID(),action,args});
  for(const [action,args]of [['body.align',{bodyIds:['f0','f1'],target:{kind:'origin'}}],['body.explode',{bodyId:'f0'}]]){
   const result=await execute(action,args);assert.equal(result.error?.code,'SIZE_LIMIT');assert.equal(result.commitState,'not_committed');
  }
  assert.equal(calls,0);
  const added=await execute('feature.add',addArgs);assert.equal(added.status,count===2000?'failed':'no_change');if(count===2000)assert.equal(added.error.code,'SIZE_LIMIT');
  const imported=await service.fileCommand({context,action:'import',args:{}});assert.equal(imported.status,count===2000?'failed':'committed');if(count===2000)assert.equal(imported.error.code,'SIZE_LIMIT');
  if(count===2000){
   assert.equal(calls,0);
   assert.equal((await execute('preview.start',addArgs)).error.code,'SIZE_LIMIT');
   assert.equal((await execute('feature.edit',{featureId:'f0',opVersion:op.version,schemaHash:op.schemaHash,params:{width:2}})).status,'no_change');
   assert.equal((await execute('feature.remove',{bodyIds:['f0']})).status,'no_change');
   s.preview=true;assert.equal((await execute('preview.commit',{})).error.code,'SIZE_LIMIT');assert.equal((await execute('preview.cancel',{})).status,'no_change');assert.equal(calls,3);
  }
 }
});
test('retained timeline baselines cannot hide over-capacity states',()=>{
 const before={...empty(),features:features(2001)},next={...empty(),features:features(2000)};recordTimeline(before,next);
 assert.throws(()=>validateTimeline(next),{code:'HISTORY_INVALID'});
});

test('AI cards expose the same document limits and coded errors for affected entry points',()=>{
 for(const id of ['box','body.align','body.explode','history.restore','preview.start','files.import','files.open','files.save','pasteSelection','execute','document.parameters']){
  const card=getTool({id});assert.deepEqual(card.documentLimits,DOCUMENT_LIMITS,id);assert.ok(card.errorCodes.includes('SIZE_LIMIT'),id);
 }
});
