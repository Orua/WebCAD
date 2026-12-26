import {runInNewContext} from 'node:vm';
import test from 'node:test';
import assert from 'node:assert/strict';
import { createPageAPI } from '../src/page-api.js';
import { getTool, infoMetadata, readDocs } from '../src/page-api-docs.js';
import { UI_API_ROUTES } from '../src/ui-api-coverage.js';
import {prepareAnalyticProfileEdit} from '../src/profile-editing.js';
import {validateSchema} from '../src/contracts/operation-schema.js';

const context = () => ({ sessionId: 'page-1', documentId: 'doc-1', documentInstanceId: 'instance-1', expectedRevision: 7 });
test('revision-protected writes reject a missing expectedRevision with a field path before execution',async()=>{
 const {api,calls}=fixture(),{expectedRevision,...identity}=context();
 const result=await api.execute({context:identity,idempotencyKey:'qa-missing-revision',action:'history.undo',args:{}});
 assert.equal(result.status,'failed');assert.equal(result.commitState,'not_committed');assert.equal(result.error.code,'PARAM_SCHEMA_INVALID');assert.equal(result.error.path,'context.expectedRevision');assert.equal(calls.execute,0);
});
test('workbench definition reads accept identity alone and writes retain their revision guard',async()=>{
 const {api}=fixture(),{expectedRevision,...identity}=context();
 const args={context:identity,library:'builtin',definitionId:'example.petal-pair',version:'3'};
 const definition=await api.invoke({method:'workbench.readDefinition',args});
 assert.equal(definition.status,'read');
 assert.equal(definition.pack.definitionId,args.definitionId);
 const foreign=await api.workbench.readDefinition({...args,context:{...identity,documentInstanceId:'foreign'}});
 assert.equal(foreign.error.code,'INSTANCE_MISMATCH');
 const write=await api.workbench.importDefinition({context:identity,pack:definition.pack,idempotencyKey:'draft'});
 assert.equal(write.error.path,'context.expectedRevision');
 assert.equal(api.getState().context.revision,expectedRevision);
});
test('getState publishes strict argument schema matching the existing object-input boundary',()=>{
 const card=getTool({id:'getState'}),schema=card.inputSchema,{api}=fixture();
 assert.equal(card.contextPolicy,'none');assert.equal(schema.additionalProperties,false);
 assert.deepEqual(Object.keys(schema.properties),['featureIds','featureFields','bodyIds','bodyFields','include','compact','fields','sinceRevision']);
 assert.match(readDocs({docId:'api.run',limitChars:8000}).text,/steps\[\]\.id 必须各不相同/);
 for(const input of [{},{compact:true},{include:[]},{include:['reliefDesigns','summary']},{fields:['appearance','renderFinish'],sinceRevision:0}]){
  assert.doesNotThrow(()=>validateSchema(schema,input,'input'));assert.doesNotThrow(()=>api.getState(input));
 }
 for(const input of [{context:context()},{extra:true},{compact:'true'},{include:['appearance']},{fields:[]},{fields:['']},{fields:['x'.repeat(41)]},{sinceRevision:-1},{sinceRevision:1.5}]){
  assert.throws(()=>validateSchema(schema,input,'input'));
  let expected;try{validateSchema(schema,input,'args');}catch(error){expected=error;}
  assert.throws(()=>api.getState(input),error=>error.code===expected.code&&error.path===expected.path);
 }
});
test('LOGO read/export produces host artifacts without geometry or workspace file writes',async()=>{
  const f=fixture(),logo={version:1,regions:[{outer:[[0,0],[50,0],[50,2],[0,2]],holes:[[[10,.2],[11,.2],[11,1],[10,1]]]}],source:{reviewed:false,sha256:'a'.repeat(64)}};
  const file=await f.api.files.register({name:'letters.logo.json',data:new TextEncoder().encode(JSON.stringify(logo))});
  const read=await f.api.readLogo({context:context(),resourceId:file.resourceId,name:file.name});
  assert.equal(read.status,'read');assert.equal(typeof read.logoId,'string');
  const out=await f.api.exportDrawing({context:context(),logoId:read.logoId,name:'letters.dxf'});
  assert.equal(read.reviewPolicy,'automatic');assert.equal(read.reviewRequired,false);assert.equal(read.logo.source.reviewed,true);
  assert.equal(out.status,'generated');assert.equal(out.reviewRequired,false);assert.deepEqual(out.contours,{regions:1,holes:1,units:'mm'});
  assert.match(new TextDecoder().decode(await f.api.files.read({resourceId:out.resourceId,as:'bytes'})),/LWPOLYLINE/);
  const packet=await f.api.exportDrawing({context:context(),logoId:read.logoId,format:'json',name:'letters.logo.json'});
  const exportedLogo=JSON.parse(new TextDecoder().decode(await f.api.files.read({resourceId:packet.resourceId,as:'bytes'})));
  assert.equal(exportedLogo.type,'webcad-logo');assert.equal(exportedLogo.units,'mm');assert.deepEqual(exportedLogo.regions,logo.regions);assert.equal(exportedLogo.source.reviewed,true);assert.equal(exportedLogo.source.sha256,logo.source.sha256);
  assert.equal(f.calls.execute,0);assert.equal(f.calls.files,0);assert.equal(f.api.getState().context.revision,7);
  assert.equal((await f.api.exportDrawing({context:context(),logoId:'expired'})).error.code,'RESOURCE_EXPIRED');
  assert.equal((await f.api.exportDrawing({context:{...context(),documentInstanceId:'other'},logoId:read.logoId})).error.code,'INSTANCE_MISMATCH');
  assert.equal((await f.api.exportDrawing({context:context(),logoId:read.logoId,format:'dwg'})).error.code,'FORMAT_UNSUPPORTED');
});
test('formal mesh height query is callable through Agent API and rejects stale input/output',async()=>{
 const f=fixture(),p={context:context(),bodyId:'body-1',inputGeometryHash:'sha256:'+'0'.repeat(64),support:{originMm:[0,0,0],xAxis:[1,0,0],normal:[0,0,1]},pointsMm:[[0,0]]};let called=0;
 f.host.sampleMeshRelief=async()=>{called++;return {source:'authoritative-mesh-f64',samples:[{uvMm:[0,0],heightsMm:[-2,.4],hit:true}]};};
 assert.equal((await f.api.sampleMeshRelief({...p,context:{...p.context,documentInstanceId:'other'}})).error.code,'INSTANCE_MISMATCH');assert.equal(called,0);
 assert.equal((await f.api.invoke({method:'sampleMeshRelief',args:p})).source,'authoritative-mesh-f64');assert.equal(called,1);
 assert.equal((await f.api.sampleMeshRelief({...p,pointsMm:[[0,0,1]]})).error.code,'PARAM_RANGE_INVALID');
 f.host.sampleMeshRelief=async()=>{f.documentInstanceId="other";return {samples:[]};};assert.equal((await f.api.sampleMeshRelief(p)).error.code,'INSTANCE_MISMATCH');
 assert.ok(getTool({id:'sampleMeshRelief'}).inputSchema);
});
test('explicit topology upgrade previews exact original feature without computing or migrating and checks revision',async()=>{
 const {api,host}=fixture(),base=host.state;
 const params={faceId:0,widthMm:12,heightMm:12,depthMm:.5,curveToleranceMm:.01,values:Array.from({length:4},()=>Array(4).fill(1)),regions:[{outer:[[-.4,-.4],[.4,-.4],[.4,.4],[-.4,.4]]}]},original=structuredClone(params);
 host.state=()=>({...base(),features:[{id:'original-relief',op:'relief',params,refs:[]}]});
 assert.equal((await api.prepareReliefTopologyUpgrade({context:context(),featureId:'original-relief'})).error.code,'RELIEF_UPGRADE_STRATEGY_REQUIRED');
 const receipt=await api.prepareReliefTopologyUpgrade({context:context(),featureId:'original-relief',maskStrategy:'faceWithHolesExtrude'});
 assert.equal(receipt.status,'prepared');assert.equal(receipt.canCommit,true);assert.equal(receipt.receipt.geometryComputed,false);assert.equal(receipt.receipt.toleranceMm,.01);assert.equal(receipt.receipt.featureId,'original-relief');assert.notEqual(receipt.receipt.beforeRecipeFingerprint,receipt.receipt.afterRecipeFingerprint);assert.deepEqual(params,original);
 assert.equal((await api.prepareReliefTopologyUpgrade({context:{...context(),documentInstanceId:'other'},featureId:'original-relief',maskStrategy:'cutHoleSolids'})).error.code,'INSTANCE_MISMATCH');
 assert.equal(getTool({id:'prepareReliefTopologyUpgrade'}).implementationStatus,'implemented');
});
test('round preflight is discoverable and rejects stale context before host planning',async()=>{
 const {api,host}=fixture(),state=host.state;host.state=()=>({...state(),bodies:[{id:'body-1',solidCount:1}]});let calls=0;
 host.inspectRound=async input=>{calls++;assert.equal(input.params.radiusMm,.3);return {attemptCount:0,feasibility:'not-proven'};};
 const request={context:context(),bodyId:'body-1',params:{edgeIds:[0],mode:'edge',radiusMm:.3}};
 assert.equal((await api.inspectRound(request)).attemptCount,0);assert.equal(calls,1);assert.equal(getTool({id:'inspectRound'}).docs,'api.round-preflight');
 assert.equal((await api.inspectRound({...request,context:{...context(),documentInstanceId:'other'}})).error.code,'INSTANCE_MISMATCH');assert.equal(calls,1);
 assert.equal((await api.inspectRound({...request,params:{edgeIds:[0],surprise:true}})).status,'failed');assert.equal(calls,1);
});

test('layered sculpt preparation and draft sampling share explicit layer and grid selection',async()=>{
 const {api,host}=fixture(),base=host.state;
 const layer={name:'horse',heightMm:.5,regions:[{outer:[[-.4,-.4],[.4,-.4],[.4,.4],[-.4,.4]]}]};
 const params={faceId:0,widthMm:12,heightMm:12,depthMm:1,layers:[layer,{...layer,name:'protected'}]},copy=structuredClone(params);
 host.state=()=>({...base(),features:[{id:'layered',op:'relief',params,refs:[]}]});
 const request={context:context(),featureId:'layered',layerIndex:0,samples:17,strokes:[{mode:'raise',radiusMm:2,amountMm:.1,points:[[0,0]]}]};
 const result=await api.prepareReliefSculpt(request);assert.equal(result.status,'prepared');assert.ok(result.report.changedControls>0);assert.deepEqual(result.params.layers[1],params.layers[1]);
 const sample=await api.sampleReliefHeight({context:context(),featureId:'layered',layerIndex:0,samples:17,draft:result.params.layers[0].sculpt,point:[0,0]});
 assert.equal(sample.status,'read');assert.equal(sample.targetMm,.6);assert.deepEqual(params,copy);
 assert.equal((await api.prepareReliefSculpt({...request,layerIndex:undefined})).error.code,'PARAM_SCHEMA_INVALID');
 assert.equal((await api.prepareReliefSculpt({...request,context:{...context(),documentInstanceId:'other'}})).error.code,'INSTANCE_MISMATCH');
});

test('relief height eyedropper is discoverable, read-only, draft-aware and callable through invoke and run',async()=>{
 const {api,host,calls}=fixture(),base=host.state;
 const params={widthMm:12,heightMm:12,depthMm:2,surfaceMode:'smooth',mode:'engrave',values:Array.from({length:5},()=>Array(5).fill(.5)),regions:[{outer:[[-.4,-.4],[.4,-.4],[.4,.4],[-.4,.4]]}]};
 host.state=()=>({...base(),features:[{id:'relief-1',op:'relief',params,refs:[]}]});
 const input={context:context(),featureId:'relief-1',point:[0,0]},copy=structuredClone(params);
 const direct=await api.sampleReliefHeight(input);assert.equal(direct.status,'read');assert.equal(direct.targetMm,1);assert.equal(direct.quantity,'depth');assert.equal(direct.context.revision,7);
 const prepared=await api.prepareReliefSculpt({context:context(),featureId:'relief-1',strokes:[{mode:'lower',radiusMm:3,amountMm:.25,points:[[0,0]]}]});
 const sampled=await api.invoke({method:'sampleReliefHeight',args:{...input,draft:prepared.params.sculpt}});assert.equal(sampled.targetMm,1.25);
 const batch=await api.run({context:context(),idempotencyKey:'height-read',steps:[{id:'pick',method:'sampleReliefHeight',args:{featureId:'relief-1',point:[0,0]}},{id:'flatten',method:'prepareReliefSculpt',args:{featureId:'relief-1',strokes:[{mode:'flatten',radiusMm:3,targetMm:{$ref:'pick.targetMm'},points:[[0,0]]}]}}]});
 assert.equal(batch.status,'completed');assert.equal(batch.results[1].result.report.changedControls,0);
 assert.equal(getTool({id:'sampleReliefHeight'}).implementationStatus,'implemented');
 assert.ok(UI_API_ROUTES.reliefSculpt.tools.includes('sampleReliefHeight'));
 assert.equal((await api.sampleReliefHeight({...input,context:{...context(),documentInstanceId:'other'}})).error.code,'INSTANCE_MISMATCH');
 assert.equal((await api.sampleReliefHeight({...input,featureId:'missing'})).error.code,'STALE_REFERENCE');
 assert.equal((await api.sampleReliefHeight({...input,point:[.45,0]})).error.code,'RELIEF_SAMPLE_OUTSIDE');
 assert.equal((await api.sampleReliefHeight({...input,point:[2,0]})).error.code,'PARAM_RANGE_INVALID');
 assert.equal((await api.sampleReliefHeight({...input,draft:null})).error.code,'PARAM_SCHEMA_INVALID');
 assert.equal((await api.sampleReliefHeight({...input,draft:{deltaMm:[[0]],mask:[[0]]}})).error.code,'RELIEF_INVALID');
 assert.deepEqual(params,copy);assert.equal(calls.execute,0);assert.equal(api.getState().context.revision,7);
});

test('clipboard calls enforce explicit references and retry-safe paste receipts',async()=>{
 const f=fixture();let pasted=0;f.host.clipboard=async action=>{if(action==='paste'){pasted++;return ['new-body'];}};
 assert.equal((await f.api.copySelection({context:context(),bodyIds:['missing']})).status,'failed');
 assert.equal((await f.api.copySelection({context:context(),bodyIds:['body-1']})).status,'read');
 const input={context:context(),idempotencyKey:'paste-one'};
 const results=await Promise.all([f.api.pasteSelection(input),f.api.pasteSelection(input)]);
 assert.equal(pasted,1);assert.deepEqual(results[0],results[1]);assert.equal(results[0].status,'committed');
 assert.equal((await f.api.pasteSelection({...input,context:{...context(),expectedRevision:8}})).error.code,'IDEMPOTENCY_KEY_REUSED');
 assert.equal((await f.api.setView({context:context(),anchorVisible:false,panels:{left:false,right:true}})).status,'read');
 for(const panels of [{left:'false'},{bottom:true},[]])assert.equal((await f.api.setView({context:context(),panels})).status,'failed');
});

test('settings and translucent view share the discoverable public API without modeling changes',async()=>{
 const {api,host,calls}=fixture();host.preferences=values=>({values,persisted:true,storage:'cookie'});
 const preferences=await api.setDisplayPreferences({context:context(),values:{themeColor:'#2563eb',snapThresholdMm:.2}});
 assert.equal(preferences.status,'applied');assert.equal(preferences.values.snapThresholdMm,.2);
 assert.equal((await api.setDisplayPreferences({context:context(),values:{snapThresholdMm:-1}})).status,'failed');
 assert.equal((await api.setView({context:context(),display:'transparentEdges'})).status,'read');assert.equal(calls.view,1);assert.equal(calls.execute,0);
 const connected=api.connect({queries:['绘制轮廓','拉伸'],includeContracts:true});assert.ok(connected.requestContext);assert.equal(api.getState().context.revision,7);
});

test('analytic edit proposals share UI geometry and remain read-only through batch and invoke',async()=>{
  const {api,host}=fixture(),profile={profileVersion:1,output:'wire',entities:[{id:'a',type:'line',startMm:[0,0],endMm:[10,0]},{id:'b',type:'line',startMm:[20,-10],endMm:[20,10],construction:true}],chains:[{id:'path',edges:[{entityId:'a',reversed:false}]}],loops:[],regions:[]};
  host.prepareProfileEdit=input=>prepareAnalyticProfileEdit(profile,input);
  const input={context:context(),bodyId:'body-1',mode:'extend',entityId:'a',targetId:'b',endpoint:'end'};
  const candidates=await api.prepareProfileEdit(input);assert.equal(candidates.selectionRequired,true);assert.equal(candidates.profile,null);assert.deepEqual(candidates.candidates[0].point,[20,0]);
  const proposed=await api.prepareProfileEdit({...input,candidateId:'intersection-1'});assert.deepEqual(proposed.profile.entities[0].endMm,[20,0]);assert.deepEqual(profile.entities[0].endMm,[10,0]);assert.equal(api.getState().context.revision,7);
  const invoked=await api.invoke({method:'prepareProfileEdit',args:{...input,candidateId:'intersection-1'}});assert.equal(invoked.status,'read');
  const batch=await api.run({context:context(),idempotencyKey:'proposal-read',steps:[{id:'proposal',method:'prepareProfileEdit',args:{bodyId:'body-1',mode:'extend',entityId:'a',targetId:'b',candidateId:'intersection-1'}}]});assert.equal(batch.status,'completed');assert.deepEqual(batch.results[0].result.profile.entities[0].endMm,[20,0]);
  const stale=await api.prepareProfileEdit({...input,context:{...context(),documentInstanceId:'other'}});assert.equal(stale.error.code,'INSTANCE_MISMATCH');
  const invalid=await api.prepareProfileEdit({...input,endpoint:'middle'});assert.equal(invalid.status,'failed');
});

test('view experience actions accept one view change with current identity and reject command injection', async()=>{
  const {api,calls}=fixture(), experience={action:'layout',layout:'quad'};
  for(const args of [
    {experience,fit:true},{experience:{...experience,method:'run'}},
    {experience:{action:'run'}},{experience:{action:'layout',layout:'other'}},
    {experience:{action:'idle',enabled:1}},{experience:{action:'render'}},
    {experience,context:{...context(),documentInstanceId:'different'}}
  ]) assert.equal((await api.setView({context:context(),...args})).status,'failed');
  assert.equal(calls.view,0);
  assert.equal((await api.setView({context:context(),experience})).status,'read');
  assert.equal(calls.view,1);
  assert.equal(calls.execute,0);
});

function fixture() {
  let documentInstanceId='instance-1',revision = 7;
  let displayStatus = 'rendered';
  let renderedRevision = 7;
  let frameError = null;
  const calls = { measure: 0, view: 0, frame: 0, capture: 0, redraw: 0, files: 0, execute: 0 };
  const host = {
    buildId: 'test-build',
    state: () => ({ status: 'read', context: { ...context(), revision,documentInstanceId },
      summary: { name: 'Plate', kernelReady: true, busy: false, dirty: true },
      preview: { active: false, computing: false }, bodies: [{ id: 'body-1',faceCount:6,edgeCount:12 }], features: [] }),
    display: () => ({ status: displayStatus,
      rendered: { documentId: 'doc-1', documentInstanceId, revision: renderedRevision }, frame: 12 }),
    measure: async () => { calls.measure++; return { volume: 42, bounds: { min: [0, 0, 0], max: [7, 3, 2] } }; },
    view: async () => { calls.view++; },
    frame: async () => { calls.frame++; if (frameError) throw frameError; },
    capture: () => { calls.capture++; return 'data:image/png;base64,aW1hZ2U='; },
    redraw: async () => { calls.redraw++; },
    files: async () => { calls.files++; return { status: 'read' }; },
    confirmSaved: async () => ({ saved: true }),
    execute: async () => { calls.execute++; return { status: 'committed' }; },
    query: async () => ({ status: 'read' }),
  };
  return { api: createPageAPI(host), host, calls,
    set revision(value) { revision = value; },
    set documentInstanceId(value){documentInstanceId=value;},
    set renderedRevision(value) { renderedRevision = value; },
    set displayStatus(value) { displayStatus = value; },
    set frameError(value) { frameError = value; } };
}

test('file API rejects misspelled selection fields before export and still accepts binary input',async()=>{
  const {api,calls,host}=fixture();
  assert.throws(()=>api.files.export({context:context(),format:'step',bodyIds:['body-1']}),{code:'PARAM_SCHEMA_INVALID'});
  assert.equal(calls.files,0,'a selection typo must not silently export the entire document');
  const bad=await api.invoke({method:'files.export',args:{context:context(),format:'step',bodyIds:['body-1']}});
  assert.equal(bad.status,'failed');assert.equal(bad.error.code,'PARAM_SCHEMA_INVALID');
  assert.equal(calls.files,0);
  let forwarded;
  host.files=async request=>{forwarded=request;return {status:'read',revision:7,extension:'step',encoding:'base64',data:btoa('fixture')};};
  const resource=await api.files.export({context:context(),format:'step',ids:['body-1']});
  assert.deepEqual(forwarded.args.ids,['body-1']);assert.equal(resource.status,'generated');
  const input=await api.files.register({name:'fixture.step',data:new Blob(['exact input'])});
  assert.equal(await (await api.files.read({resourceId:input.resourceId,as:'blob'})).text(),'exact input');
  assert.equal(await api.files.read({resourceId:input.resourceId,as:'text'}),'exact input');
  await assert.rejects(api.files.read({resourceId:input.resourceId}),error=>error.code==='PARAM_SCHEMA_INVALID');
  assert.throws(()=>api.files.read({resourceId:input.resourceId,format:'base64'}),{code:'PARAM_SCHEMA_INVALID'});
  const card=getTool({id:'files.export'});
  assert(card.argumentKeys.includes('ids'));assert.equal(card.unknownFields,'rejected');
  assert(card.errorCodes.includes('FORMAT_UNSUPPORTED'));
  assert.equal(getTool({id:'files.register'}).runtimeAvailability,'requires_page');
});

test('editor discovery covers every registered UI route and supports paginated inventory',()=>{
  for(const route of Object.values(UI_API_ROUTES))for(const id of route.tools)assert.equal(getTool({id}).id,id);
  assert(infoMetadata().docs.includes('api.editor'));
  assert.equal(getTool({id:'body.appearance'}).minimalExample.args.color,'#e87939');
  const page=readDocs({docId:'api.ui-coverage',limitChars:1000});assert(page.nextCursor);
  assert.equal(getTool({id:'transform'}).docs,'api.interaction');
  assert.ok(getTool({id:'transform'}).relatedTools.includes('setView'));
  assert.equal(getTool({id:'sketchProfile'}).docs,'api.interaction');
  assert.ok(getTool({id:'setView'}).errorCodes.includes('SELECTION_CONFLICT'));
  assert.ok(readDocs({docId:'api.interaction',limitChars:5000}).text.includes('MULTIPLE_SELECTION'));
});
test('draft inspection shares guarded direct, invoke, batch and job entry points',async()=>{
  const f=fixture(),originalState=f.host.state;f.host.state=()=>({...originalState(),bodies:[{id:'body-1',solidCount:1}]});let calls=0;
  f.host.inspectDraft=async()=>{calls++;return {method:'exactPlanarNormal',faces:[{faceId:0,signedAngleDeg:2}]};};
  const args={context:context(),bodyId:'body-1',pullDirection:[0,0,1],thresholdDeg:2};
  assert.equal((await f.api.inspectDraft(args)).status,'read');
  assert.equal((await f.api.invoke({method:'inspectDraft',args})).status,'read');
  assert.equal((await f.api.run({context:context(),idempotencyKey:'draft-read',steps:[{id:'read',method:'inspectDraft',args:{bodyId:'body-1',pullDirection:[0,0,1],thresholdDeg:2}}]})).status,'completed');
  f.api.submit({jobId:'draft-job',method:'inspectDraft',args});await new Promise(resolve=>setTimeout(resolve,20));assert.equal(f.api.getJob({jobId:'draft-job'}).result.status,'read');
  assert.equal(calls,4);assert.equal(f.api.getState().context.revision,7);
  assert.equal((await f.api.inspectDraft({...args,pullDirection:[0,0,0]})).status,'failed');assert.equal(calls,4);
});
test('file preview resolves only a registered STEP resource before entering the command queue',async()=>{
 const f=fixture();let request;f.host.execute=async input=>{request=input;return {status:'previewing'};};
 const registered=await f.api.files.register({name:'source.step',data:new Uint8Array([1,2,3])});
 const placement={version:1,frame:{kind:'world'},sourceAnchor:{kind:'model-origin'}};
 const result=await f.api.execute({context:context(),idempotencyKey:'file-preview',action:'preview.start',args:{fileImport:{resourceId:registered.resourceId,placement}}});
 assert.equal(result.status,'previewing');assert.equal(request.args.fileImport.name,'source.step');assert.deepEqual(request.args.fileImport.data,new Uint8Array([1,2,3]));
 assert.equal((await f.api.execute({context:context(),idempotencyKey:'bad',action:'preview.start',args:{fileImport:{resourceId:'missing',placement}}})).error.code,'RESOURCE_EXPIRED');
});
test('explicit view controls validate before host mutation and point measurement states its source',async()=>{
  const f=fixture();
  for(const args of [{display:'bad'},{snap:1},{grid:'yes'},{camera:{position:[0,0,0],target:[0,0,0]}},{gizmo:'scale'},{selectionMode:'vertex'},{language:'de'}]){
    assert.equal((await f.api.setView({context:context(),...args})).status,'failed');
  }
  assert.equal(f.calls.view,0);
  assert.equal((await f.api.setView({context:context(),display:'wire',grid:false,snap:true,gizmo:'off',selectionMode:'face',language:'zh',camera:{position:[30,40,50],target:[0,0,0]}})).status,'read');
  assert.equal(f.calls.view,1);
  assert.equal((await f.api.setView({context:context(),selectionMode:'view'})).status,'read');
  assert.equal(f.calls.view,2);
  const d=await f.api.measure({context:context(),points:[[1,2,3],[4,6,3]]});
  assert.equal(d.distance,5);assert.equal(d.source,'provided-coordinates');assert.equal(f.calls.measure,0);
  assert.equal((await f.api.measure({context:context(),points:[[0,0,0],[1,2,3]],bodyId:'body-1'})).status,'failed');
});

test('move and rotate API validates explicit body selection and returns handle readiness without a geometry commit',async()=>{
  const f=fixture(),readState=f.host.state;
  let selectedIds=[],mode='off',hidden=[];
  f.host.state=()=>({...readState(),bodies:[{id:'body-1'},{id:'body-2'}],view:{gizmo:mode,selectionMode:'body',transform:{mode,bodyIds:[...selectedIds],attached:mode!=='off'&&selectedIds.length===1&&!hidden.length,canDrag:mode!=='off'&&selectedIds.length===1&&!hidden.length,blocker:mode==='off'?'MODE_OFF':!selectedIds.length?'NO_SELECTION':selectedIds.length>1?'MULTIPLE_SELECTION':hidden.length?'HIDDEN_SELECTION':null}}});
  f.host.view=async input=>{f.calls.view++;if(input.gizmo!==undefined)mode=input.gizmo;if(input.selectedIds!==undefined)selectedIds=[...input.selectedIds];};
  for(const selectedIds of [null,false,'body-1',{},[7],[''],Array(201).fill('body-1')]){
    const input={context:context(),gizmo:'translate',selectedIds},result=await f.api.setView(input);let expected;
    try{validateSchema(getTool({id:'setView'}).inputSchema,input,'args');}catch(error){expected=error;}
    assert.equal(result.error.code,expected.code);assert.equal(result.error.path,expected.path);
  }
  assert.equal((await f.api.setView({context:context(),gizmo:'translate',selectedIds:['missing']})).error.code,'STALE_REFERENCE');
  assert.equal((await f.api.setView({context:context(),gizmo:'translate',selectedIds:['body-1','body-1']})).error.code,'PARAM_SCHEMA_INVALID');
  for(const gizmo of ['translate','rotate'])for(const selectionMode of ['face','edge']){
    const result=await f.api.setView({context:context(),gizmo,selectionMode});
    assert.equal(result.error.code,'SELECTION_CONFLICT');assert.equal(result.error.path,'selectionMode');
  }
  assert.equal(f.calls.view,0);
  const waiting=await f.api.setView({context:context(),gizmo:'translate',selectedIds:[]});
  assert.equal(waiting.view.transform.blocker,'NO_SELECTION');assert.equal(waiting.view.transform.canDrag,false);
  const multiple=await f.api.setView({context:context(),gizmo:'translate',selectedIds:['body-1','body-2']});
  assert.equal(multiple.view.transform.blocker,'MULTIPLE_SELECTION');assert.deepEqual(multiple.view.transform.bodyIds,['body-1','body-2']);
  const moving=await f.api.setView({context:context(),gizmo:'translate',selectedIds:['body-1']});
  assert.equal(moving.view.transform.canDrag,true);assert.deepEqual(moving.view.transform.bodyIds,['body-1']);
  const rotating=await f.api.setView({context:context(),gizmo:'rotate'});
  assert.equal(rotating.view.transform.mode,'rotate');assert.equal(rotating.view.transform.attached,true);
  hidden=['body-1'];assert.equal(f.api.getState().view.transform.blocker,'HIDDEN_SELECTION');
  assert.equal((await f.api.setView({context:context(),gizmo:'off',selectionMode:'face'})).view.transform.blocker,'MODE_OFF');
  assert.equal(f.api.getState().context.revision,7);assert.equal(f.calls.execute,0);
  assert.deepEqual(UI_API_ROUTES.moveTool.tools,['setView','transform']);assert.deepEqual(UI_API_ROUTES.rotateTool.tools,['setView','transform']);
  assert.deepEqual(UI_API_ROUTES.sketch.tools,['extrude']);
});

test('sampled twin-window page method strips context, returns closed profiles and preserves revision',async()=>{
  const f=fixture();
  const outerLeft=[[0,21],[-3,10.5],[0,0]],outerRight=[[18,21],[21,10.5],[18,0]];
  const innerLeft=[[3,17.5],[1,10.5],[3,3.5]],innerRight=[[15,17.5],[17,10.5],[15,3.5]];
  const args={context:context(),outerLeft,outerRight,innerLeft,innerRight,barTopY:12,barBottomY:9,simplifyToleranceMm:0.02};
  const result=await f.api.traceTwinWindow(args);
  assert.equal(result.status,'read');
  assert.equal(result.regions[0].holes.length,2);
  assert.deepEqual(result.size,[24,21]);
  assert.equal(result.simplifyToleranceMm,0.02);
  assert.equal(f.api.getState().context.revision,7);
  assert.equal((await f.api.traceTwinWindow({...args,context:{...context(),documentInstanceId:'other'}})).error.code,'INSTANCE_MISMATCH');
});

test('public API exposes no mutable host internals; read-only methods leave document revision alone', async () => {
  const oldLocation = globalThis.location, oldWindow = globalThis.window;
  globalThis.location = { href: 'https://example.invalid/webcad/' };
  globalThis.window = {}; globalThis.window.top = globalThis.window;
  try {
    const f = fixture();
    assert(Object.isFrozen(f.api));
    assert(Object.isFrozen(f.api.files));
    assert.equal(f.api.host, undefined);
    assert.equal(f.api.viewport, undefined);
    assert.equal(f.api.commandService, undefined);
    assert.equal(f.api.info().context.revision, 7);
    assert.equal(f.api.info().page.topLevel, true);
    assert.equal(f.api.getState().context.revision, 7);
    assert.equal((await f.api.setView({ context: context(), direction: 'top' })).status, 'read');
    assert.equal((await f.api.redraw({ context: context() })).status, 'read');
    assert.equal(f.api.getState().context.revision, 7);
    assert.equal(f.calls.view, 1);
    assert.equal(f.calls.redraw, 1);
    assert.equal(f.calls.execute, 0);
  } finally { globalThis.location = oldLocation; globalThis.window = oldWindow; }
});

test('measure rejects invalid or stale context before the host runs, then returns exact host values', async () => {
  const f = fixture();
  const invalid = await f.api.measure({ context: { ...context(), documentInstanceId: 'other' }, bodyId: 'body-1' });
  assert.equal(invalid.status, 'failed');
  assert.equal(invalid.error.code, 'INSTANCE_MISMATCH');
  const stale = await f.api.measure({ context: { ...context(), documentInstanceId:'other' }, bodyId: 'body-1' });
  assert.equal(stale.error.code, 'INSTANCE_MISMATCH');
  assert.equal(f.calls.measure, 0);
  const unknown = await f.api.measure({ context: context(), bodyId: 'missing' });
  assert.equal(unknown.error.code, 'STALE_REFERENCE');
  assert.equal(f.calls.measure, 0);
  const result = await f.api.measure({ context: context(), bodyId: 'body-1', kind: 'body' });
  assert.equal(result.status, 'read');
  assert.equal(result.source, 'exact-brep');
  assert.equal(result.units.volume, 'mm^3');
  assert.equal(result.units.area, 'mm^2');
  assert.equal(result.volume, 42);
  assert.deepEqual(result.bounds.max, [7, 3, 2]);
  assert.equal(f.calls.measure, 1);
  assert.equal(f.api.getState().context.revision, 7);
});

test('measure detects revision change during host work and does not relabel stale geometry', async () => {
  const f = fixture();
  let release;
  f.host.measure = async () => { f.calls.measure++; return new Promise(resolve => { release = resolve; }); };
  const pending = f.api.measure({ context: context(), bodyId: 'body-1' });
  assert.equal(f.calls.measure, 1);
  f.revision = 8;f.documentInstanceId='other';
  release({ volume: 42 });
  const result = await pending;
  assert.equal(result.error.code, 'INSTANCE_MISMATCH');
  assert.equal(result.volume, undefined);
});

test('measurement modes reject ambiguous topology, out-of-range indices and nonfinite distance results',async()=>{
  const f=fixture(),base={context:context(),bodyId:'body-1'};
  for(const input of [{...base,topologyId:0},{...base,kind:'body',topologyId:0}])assert.equal((await f.api.measure(input)).error.code,'PARAM_SCHEMA_INVALID');
  for(const [kind,topologyId] of [['face',6],['edge',12]])assert.equal((await f.api.measure({...base,kind,topologyId})).error.code,'STALE_REFERENCE');
  assert.equal(f.calls.measure,0);
  assert.equal((await f.api.measure({...base,kind:'face',topologyId:5})).status,'read');
  assert.equal(f.calls.measure,1);
  const huge=await f.api.measure({context:context(),points:[[-1e308,0,0],[1e308,0,0]]});
  assert.equal(huge.status,'failed');assert.equal(huge.error.code,'PARAM_RANGE_INVALID');
  const distance=await f.api.measure({context:context(),points:[[0,0,0],[3,4,0]]});
  assert.equal(distance.distance,5);assert.equal(distance.source,'provided-coordinates');
});

test('capture waits for a matching rendered frame and preserves display failure', async () => {
  const f = fixture();
  const good = await f.api.capture({ context: context() });
  assert.equal(good.status, 'read');
  assert.equal(good.display.rendered.revision, 7);
  assert.equal(good.mime, 'image/png');
  assert.equal(f.calls.frame, 1);
  assert.equal(f.calls.capture, 1);

  f.renderedRevision = 6;
  const stale = await f.api.capture({ context: context() });
  assert.equal(stale.status, 'failed');
  assert.equal(f.calls.capture, 1, 'stale rendered frame must never be labelled current');
  f.renderedRevision = 7;
  f.displayStatus = 'failed';
  const failed = await f.api.capture({ context: context() });
  assert.equal(failed.status, 'failed');
  assert.equal(f.calls.capture, 1);
  f.displayStatus = 'rendered';
  f.frameError = Object.assign(new Error('GPU lost'), { code: 'DISPLAY_FAILED' });
  const frameFailure = await f.api.capture({ context: context() });
  assert.equal(frameFailure.error.code, 'DISPLAY_FAILED');
  assert.equal(f.calls.capture, 1);
  assert.equal(f.api.getState().context.revision, 7);
});


test('page files API accepts a foreign-realm request object and forwards only copied exact bytes to open',async()=>{
  const f=fixture();let forwarded;
  f.host.files=async input=>{forwarded=input;return {status:'committed'};};
  const request=runInNewContext('({name:"foreign.webcad",data:new Uint8Array([88,0,1,255,99]).subarray(1,4)})');
  const resource=await f.api.files.register(request);request.data.fill(9);
  assert.equal(resource.status,'registered');assert.equal(resource.size,3);
  assert.deepEqual([...await f.api.files.read({resourceId:resource.resourceId,as:'bytes'})],[0,1,255]);
  const opened=await f.api.files.open({context:context(),resourceId:resource.resourceId,unsaved:'fail'});
  assert.equal(opened.status,'committed');assert.equal(forwarded.action,'open');
  assert.ok(forwarded.args.data instanceof Uint8Array);assert.deepEqual([...forwarded.args.data],[0,1,255]);
  assert.equal(forwarded.args.unsaved,'fail');
});

test('inspection details are opt-in, revision-bound and independent of a geometry-only unchanged receipt',async()=>{
 const {createInspectionFeedback}=await import('../src/inspection-feedback.js');
 const f=fixture(),owner={},context=f.api.getState().context;
 let count=0;
 const feedback=createInspectionFeedback(()=>count++);
 const base=f.host.state;
 f.host.state=()=>{const state=base();delete state.context.expectedRevision;return state;};
 f.host.inspection=ctx=>({relation:feedback.read(ctx)});
 f.host.revisionKey=()=>String(count);
 const inspect=()=>f.api.getState({compact:true,fields:['inspection'],sinceRevision:7});
 const seq=inspect().stateSeq;
 feedback.publish(owner,context,{cursor:{index:4,delta:.3}});
 const state=inspect();
 assert(state.unchanged&&state.stateSeq>seq);
 assert(!('inspection' in f.api.getState()));
 assert.equal(state.inspection.relation.cursor.delta,.3);
 state.inspection.relation.cursor.delta=9;
 assert.equal(inspect().inspection.relation.cursor.delta,.3);
 feedback.publish({},context,null);
 assert.equal(inspect().inspection.relation.cursor.index,4);
 f.revision=8;
 assert.equal(inspect().inspection.relation,null);
 f.revision=7;
 f.documentInstanceId='another';
 assert.equal(inspect().inspection.relation,null);
 f.documentInstanceId='instance-1';
 feedback.publish(owner,context,null);
 assert.equal(inspect().inspection.relation,null);
});

test('Agent preparation requests only the references and fields used by each relation mode',async()=>{
 const {api}=fixture();
 const first={bodyId:'body-1',kind:'body'},plane='YZ';
 const prepare=args=>api.prepareToolCall({context:context(),toolId:'measureRelation',args});
 for(const args of [
    {first,plane,mode:'outlineRadius'},{first,plane,mode:'planeSample'},
    {first,pointWorld:[0,0,0],direction:[0,0,1],mode:'rayHits'},
    {first,plane,mode:'reliefProfile',peakRangeMm:[1,2],valleyRangeMm:[3,4]},
 ])assert.equal((await prepare(args)).status,'prepared',args.mode);
 const missing=await prepare({first,plane,mode:'reliefProfile',maxLossMm:0});
 assert.deepEqual(missing.questions.map(q=>q.answerPath).sort(),['args.peakRangeMm','args.second','args.valleyRangeMm']);
 const section=await prepare({first,plane,mode:'sectionCompare'});
 assert.deepEqual(section.questions.map(q=>q.answerPath).sort(),['args.endMm','args.second','args.startMm']);
});

test('API exposes the same zero-based signed station readings as the profile and difference charts',async()=>{
 const {api,host}=fixture(),base=host.state;
 host.state=()=>({...base(),bodies:[{id:'a'},{id:'b'}]});
 const first={bodyId:'a',kind:'body'},second={bodyId:'b',kind:'body'};
 const opts={context:context(),first,second,plane:'YZ',mode:'sectionCompare',startMm:0,endMm:3,includePoints:true,samples:4};
 const stations=[0,1,2,3].map(i=>({stationMm:i,firstPoint:[0,i,2],secondPoint:i===3?null:[0,i,i]}));
 host.measureRelation=async input=>({mode:input.mode,plane:input.plane,stations});
 const result=await api.measureRelation(opts);
 assert.equal(result.status,'read');
 assert.equal(result.probe.initial,0);
 assert.equal(result.probe.valid,3);
 assert.deepEqual(result.probe.rows.map(r=>r.delta),[-2,-1,0,null]);
 assert.equal(result.probe.valueAxis,'Z');
 assert.equal((await api.measureRelation({...opts,includePoints:false})).probe,undefined);
});

test('Agent capture of a saved slot preserves historical revision and never redraws the current frame',async()=>{
  const {api,host,calls}=fixture();
  host.comparisonCapture=async({comparisonSlot})=>({comparison:{revision:2,slot:comparisonSlot},dataUrl:'data:image/png;base64,aW1hZ2U=',scope:'saved-comparison'});
  const result=await api.invoke({method:'capture',args:{context:context(),comparisonSlot:'A'}});
  assert.equal(result.status,'read');
  assert.equal(result.context.revision,7);
  assert.equal(result.comparison.revision,2);
  assert.equal(result.comparison.slot,'A');
  assert.equal(calls.frame,0);
  assert.equal(calls.capture,0);
  for(const args of [{comparisonSlot:'C'},{comparisonSlot:'A',detail:'current'}]){
    const bad=await api.invoke({method:'capture',args:{context:context(),...args}});
    assert.equal(bad.status,'failed');
  }
});
