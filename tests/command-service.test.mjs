import test from 'node:test';
import assert from 'node:assert/strict';
import {createHostControl,installHostInteractionGuard} from '../src/host-control.js';

test('host lock isolates human events, allows canvas orbit, and releases without document state',()=>{
 let applied,changes=0;const control=createHostControl(state=>{applied=state;changes++;}),listeners=new Map(),canvas={};
 const surface={addEventListener:(type,handler)=>listeners.set(type,handler),removeEventListener:type=>listeners.delete(type)};
 const dispose=installHostInteractionGuard(surface,()=>control.get().locked,target=>target===canvas);
 const dispatch=(type,target,isTrusted=true)=>{let blocked=false;listeners.get(type)({type,target,isTrusted,preventDefault(){blocked=true;},stopImmediatePropagation(){blocked=true;}});return blocked;};
 assert.equal(dispatch('click',{}),false);
 assert.equal(control.set({locked:true,connected:true}).pageApiWritable,true);assert.equal(applied.mouseMode,'view');
 control.set({locked:true,connected:true});assert.equal(changes,1,'polling identical state must preserve Agent previews');
 for(const type of ['click','pointerdown','input','change','submit','keydown','drop','dragover'])assert.equal(dispatch(type,{}),true,type);
 const recovery={closest:selector=>selector.includes('[data-host-control-allowed="true"]')?recovery:null};
 for(const type of ['click','keydown','submit'])assert.equal(dispatch(type,recovery),false,`${type} remains available in recovery dialogs`);
 assert.equal(dispatch('pointerdown',canvas),false);assert.equal(dispatch('click',canvas),false);assert.equal(dispatch('keydown',canvas),true);assert.equal(dispatch('drop',canvas),true);
 assert.equal(dispatch('click',{},false),false,'programmatic API download links keep working');
 assert.throws(()=>control.set({locked:'true'}),{code:'HOST_CONTROL_INVALID'});assert.throws(()=>control.set({unexpected:true}),{code:'HOST_CONTROL_INVALID'});
 control.set({locked:false});assert.equal(control.get().connected,true);assert.equal(dispatch('click',{}),false);dispose();assert.equal(listeners.size,0);
});

test('new creation freezes current work anchor while explicit world, old edits and API writes survive the host lock',async()=>{
 const referenceSystem=createReferenceSystem();referenceSystem.workFrame.origin=[100,50,7];referenceSystem.workFrame.frameVersion=3;
 const s={sessionId:'s',documentId:'d',documentInstanceId:'i',revision:1,features:[],bodies:[],kernelReady:true,busy:false,referenceSystem,hostControl:{locked:true}};
 const commands=[];const service=createCommandService({snapshot:()=>structuredClone(s),execute:async(command,args)=>{commands.push({command,args:structuredClone(args)});if(command==='add_feature'){const f={id:'f'+commands.length,op:args.op,params:args.params,refs:args.refs,...(args.placement?{placement:args.placement,semanticsVersion:2}:{})};s.features.push(f);s.bodies.push({id:f.id});s.revision++;}else if(command==='edit_feature'){s.features.find(f=>f.id===args.featureId).params=args.params;s.revision++;}else if(command==='file_import')s.revision++;}});
 const context=()=>({sessionId:'s',documentId:'d',documentInstanceId:'i',expectedRevision:s.revision});
 const add=placement=>service.execute({context:context(),idempotencyKey:crypto.randomUUID(),action:'feature.add',args:{op:'box',opVersion:getOperation('box').version,schemaHash:getOperation('box').schemaHash,refs:[],params:{width:10,depth:8,height:4},...(placement?{placement}:{})}});
 assert.equal((await add()).status,'committed');assert.deepEqual(commands[0].args.placement.frameSnapshot.origin,[100,50,7]);assert.equal(commands[0].args.placement.sourceAnchor.kind,'bottom-center');
 s.referenceSystem.workFrame.origin=[200,0,0];s.referenceSystem.workFrame.frameVersion++;
 assert.deepEqual(s.features[0].placement.frameSnapshot.origin,[100,50,7]);
 assert.equal((await add({version:1,frame:{kind:'world'},sourceAnchor:{kind:'model-origin'}})).status,'committed');assert.deepEqual(commands[1].args.placement.frameSnapshot.origin,[0,0,0]);
 s.features.push({id:'legacy',op:'box',params:{width:10,depth:8,height:4},refs:[]});s.bodies.push({id:'legacy'});
 assert.equal((await service.execute({context:context(),idempotencyKey:'edit-legacy',action:'feature.edit',args:{featureId:'legacy',opVersion:getOperation('box').version,schemaHash:getOperation('box').schemaHash,params:{width:12}}})).status,'committed');assert.equal(Object.hasOwn(commands[2].args,'placement'),false);
 assert.equal((await service.fileCommand({context:context(),action:'import',args:{resourceId:'source'}})).status,'committed');assert.deepEqual(commands[3].args.placement.frame,{kind:'work',expectedFrameVersion:4});
});

test('preview ownership distinguishes human tasks from Agent tasks for safe host takeover',async()=>{
 const referenceSystem=createReferenceSystem(),s={sessionId:'s',documentId:'d',documentInstanceId:'i',revision:1,features:[],bodies:[],kernelReady:true,busy:false,referenceSystem};let owner;
 const service=createCommandService({snapshot:()=>structuredClone(s),execute:async(_command,args)=>{owner=args.previewIdentity.owner;s.preview=true;s.previewInfo=args.previewIdentity;}});
 const input=key=>({context:{sessionId:'s',documentId:'d',documentInstanceId:'i',expectedRevision:1},idempotencyKey:key,action:'preview.start',args:{op:'box',opVersion:getOperation('box').version,schemaHash:getOperation('box').schemaHash,refs:[],params:{width:4,depth:3,height:2}}});
 assert.equal((await service.execute(input('human'),{fromUI:true})).status,'previewing');assert.equal(owner,'ui');s.preview=false;s.previewInfo=null;
 assert.equal((await service.execute(input('agent'))).status,'previewing');assert.equal(owner,'api');
});
import { createCommandService } from '../src/command-service.js';
import { getOperation } from '../src/operation-registry.js';
import { EDITOR_ACTIONS, validateEditorAction } from '../src/editor-actions.js';
import { createReferenceSystem } from '../src/work-frame.js';

test('spine authoring freezes the new roll and ellipse order defaults without changing legacy edits',async()=>{
 const params={pathType:'spine',spine:{pointsMm:[[0,0,0],[0,0,10]]},widthLaw:2,depthLaw:1,rollLawDeg:30};
 const s={sessionId:'s',documentId:'d',documentInstanceId:'i',revision:1,kernelReady:true,busy:false,referenceSystem:createReferenceSystem(),
  bodies:[{id:'old'}],features:[{id:'old',op:'curveSweep',params,refs:[]}]};
 const commands=[];
 const service=createCommandService({allowAdvisory:true,snapshot:()=>structuredClone(s),execute:async(_,args)=>{commands.push(args.params);s.revision++;}});
 const c=getOperation('curveSweep'),contract={opVersion:c.version,schemaHash:c.schemaHash};
 const send=async(action,args)=>service.execute({
  context:{sessionId:'s',documentId:'d',documentInstanceId:'i',expectedRevision:s.revision},idempotencyKey:crypto.randomUUID(),action,args
 });
 assert.equal((await send('feature.add',{...contract,op:'curveSweep',refs:[],params})).status,'committed');
 assert.equal(commands.at(-1).rollMode,'absolute');
 assert.equal(commands.at(-1).autoAlign,false);
 assert.equal((await send('feature.add',{...contract,op:'curveSweep',refs:[],params:{...params,autoAlign:true,rollMode:'incremental'}})).status,'committed');
 assert.equal(commands.at(-1).rollMode,'incremental');
 assert.equal(commands.at(-1).autoAlign,true);
 assert.equal((await send('feature.edit',{...contract,featureId:'old',params:{widthLaw:3}})).status,'committed');
 assert.equal(Object.hasOwn(commands.at(-1),'rollMode'),false);
 assert.equal(Object.hasOwn(commands.at(-1),'autoAlign'),false);
});

test('typed exact imports preserve unkeyed callers and enforce explicit-key replay',async()=>{
 const s={sessionId:'s',documentId:'d',documentInstanceId:'i',revision:1,features:[],bodies:[],kernelReady:true,busy:false,referenceSystem:createReferenceSystem()};
 let calls=0;
 const service=createCommandService({snapshot:()=>structuredClone(s),execute:async(command,args)=>{assert.equal(command,'file_import');assert(args.data instanceof Uint8Array);calls++;s.revision++;}});
 const context=()=>({sessionId:'s',documentId:'d',documentInstanceId:'i',expectedRevision:s.revision});
 const data=new Uint8Array([73,83,79]);
 const legacy=await service.fileCommand({context:context(),action:'import',args:{name:'part.stp',data}});
 assert.equal(legacy.status,'committed',JSON.stringify(legacy));assert.equal(calls,1);
 const input={context:context(),action:'import',args:{name:'part.brep',data,idempotencyKey:'exact-import'}};
 const first=await service.fileCommand(input);assert.equal(first.status,'committed',JSON.stringify(first));
 assert.deepEqual(await service.fileCommand(input),first);assert.equal(calls,2);
 const conflict=await service.fileCommand({...input,args:{...input.args,data:new Uint8Array([73,83,80])}});
 assert.equal(conflict.error.code,'IDEMPOTENCY_KEY_REUSED');assert.equal(calls,2);
});

test('large typed file preview hashes source bytes without enumerating or copying them into request metadata',async()=>{
 const data=new Uint8Array(21*1024*1024+3);data[0]=73;data[data.length-1]=255;
 Object.defineProperty(data,'mustNotEnumerate',{enumerable:true,get(){throw Error('Source bytes were enumerated as JSON metadata');}});
 const s={sessionId:'s',documentId:'d',documentInstanceId:'i',revision:1,features:[],bodies:[],kernelReady:true,busy:false,referenceSystem:createReferenceSystem()};
 let calls=0;
 const service=createCommandService({snapshot:()=>structuredClone(s),execute:async(command,args)=>{assert.equal(command,'preview_file');assert.equal(args.fileImport.data,data,'immutable source is shared with preview');calls++;s.preview=true;s.previewInfo=args.previewIdentity;}});
 const input={context:{sessionId:'s',documentId:'d',documentInstanceId:'i',expectedRevision:1},idempotencyKey:'large-preview',action:'preview.start',args:{fileImport:{resourceId:'registered',name:'large.STP',data,placement:{version:1,frame:{kind:'world'},sourceAnchor:{kind:'model-origin'}}}}};
 const first=await service.execute(input);assert.equal(first.status,'previewing',JSON.stringify(first));
 assert.equal(s.revision,1);assert.deepEqual(await service.execute(input),first);assert.equal(calls,1);
 data[data.length-1]^=1;
 const conflict=await service.execute(input);assert.equal(conflict.error.code,'IDEMPOTENCY_KEY_REUSED');assert.equal(calls,1);
});

test('editor contracts reject invalid colors/materials/references and preserve exact intent',()=>{
 const state={bodies:[{id:'b',solidCount:2}],features:[{id:'f'}]};
 const valid={ 'document.reliefDesign':{id:'d',expectedDraftRevision:0,draft:{schemaVersion:1,name:'人工约束',support:{kind:'rect',centerMm:[0,0],widthMm:10,heightMm:10},throughHoles:[],protectedZones:[],heightRangeMm:[0,2],points:[]}},'feature.compileServices':{featureId:'f',allowUpload:true},'body.align':{bodyIds:['b'],target:{kind:'origin'}},'history.restore':{stateId:'saved-state'},'document.rename':{name:'设计'},'feature.rename':{featureId:'f',name:'导入体'},'body.visibility':{bodyIds:['b'],visible:false},'body.appearance':{bodyIds:['b'],color:'#123abc',finish:'design'},'document.appearance':{finish:'nickel'},'body.explode':{bodyId:'b'}};
 valid['document.materials']={settings:{version:1,defaultMaterial:'zincAlloy',densities:{zincAlloy:6.6,copper:8.94,iron:7.87,steel:7.85,brass:8.5,stainless:7.9,aluminum:2.7},bodyMaterials:{}}};
 for(const id of Object.keys(EDITOR_ACTIONS))assert.deepEqual(validateEditorAction(id,valid[id],state).args.values,valid[id]);
 for(const a of [{bodyIds:['b'],color:'red'},{bodyIds:['b'],color:'#123456',extra:1},{bodyIds:['wrong'],color:'#123456'},{bodyIds:['b','b'],finish:'design'},{bodyIds:['b'],finish:'fake'},{bodyIds:[]}])assert.throws(()=>validateEditorAction('body.appearance',a,state));
 assert.deepEqual(validateEditorAction('body.appearance',{bodyIds:['b'],color:null,finish:null},state).args.values,{bodyIds:['b'],color:null,finish:null});
});

test('editor changes share revision guards, queue and duplicate receipts',async()=>{
 let calls=0;const s={sessionId:'s',documentId:'d',documentInstanceId:'i',revision:1,features:[],bodies:[{id:'b'}],selectedIds:[],kernelReady:true,busy:false};
 const service=createCommandService({snapshot:()=>structuredClone(s),execute:async(command,args)=>{assert.equal(command,'editor_action');calls++;s.colors={b:args.values.color};s.revision++;}});
 const input={context:{sessionId:'s',documentId:'d',documentInstanceId:'i',expectedRevision:1},idempotencyKey:'color',action:'body.appearance',args:{bodyIds:['b'],color:'#123456'}};
 const [a,b]=await Promise.all([service.execute(input),service.execute(input)]);assert.deepEqual(a,b);assert.equal(calls,1);assert.equal(a.validation.geometry,'unchanged');
 const stale=await service.execute({...input,idempotencyKey:'stale'});assert.equal(stale.error.code,'REVISION_CONFLICT');assert.equal(calls,1);
});

test('alignment and history restore report rebuilt geometry; editor no-ops do not claim a geometry commit',async()=>{
 for(const [action,args]of [['body.align',{bodyIds:['b'],target:{kind:'origin'}}],['history.restore',{stateId:'saved-state'}],['body.explode',{bodyId:'b'}]]){
  for(const changed of [true,false]){
   let calls=0;const s={sessionId:'s',documentId:'d',documentInstanceId:'i',revision:1,features:[],bodies:[{id:'b',solidCount:2,bounds:{min:[5,0,0],max:[10,2,2]}}],selectedIds:[],kernelReady:true,busy:false};
   const service=createCommandService({snapshot:()=>structuredClone(s),execute:async()=>{calls++;if(changed){s.bodies[0].bounds={min:[0,0,0],max:[5,2,2]};s.revision++;}}});
   const request={context:{sessionId:'s',documentId:'d',documentInstanceId:'i',expectedRevision:1},idempotencyKey:'editor',action,args};
   const result=await service.execute(request);assert.equal(result.status,changed?'committed':'no_change');assert.equal(result.validation.geometry,changed?'passed':'unchanged');
   assert.deepEqual(await service.execute(request),result);assert.equal(calls,1);
  }
 }
});
test('active previews can be committed or cancelled through the same command queue',async()=>{
 const s={sessionId:'s',documentId:'d',documentInstanceId:'i',revision:1,features:[],bodies:[],kernelReady:true,busy:false,preview:true};
 const service=createCommandService({snapshot:()=>structuredClone(s),execute:async command=>{assert.equal(command,'preview.cancel');s.preview=false;}});
 const r=await service.execute({context:{sessionId:'s',documentId:'d',documentInstanceId:'i',expectedRevision:1},idempotencyKey:'cancel',action:'preview.cancel',args:{}});
 assert.equal(r.status,'no_change');assert.equal(r.preview.active,false);
});
function setup(){
  let state={sessionId:'s',documentId:'d',documentInstanceId:'i',revision:1,features:[],bodies:[],selectedIds:[],selectedTopology:null,kernelReady:true,busy:false,preview:false,persistence:{level:'memory',checkpoint:'pending'}};
  let calls=0,lateAbort;
  const service=createCommandService({snapshot:()=>structuredClone(state),query:async({bodyId,kind})=>({bodyId,kind,geometryFingerprint:'fingerprint',matchCount:2,items:[{topologyId:0},{topologyId:1}]}),execute:async(command,args)=>{
    calls++;
    if(command==='add_feature'){state.features.push({id:'f'+calls,op:args.op,params:args.params,refs:args.refs});state.bodies=[{id:'f'+calls}];state.revision++;}
    if(command==='refresh')state.revision++;
    lateAbort?.abort();
  }});
  const context=()=>({sessionId:state.sessionId,documentId:state.documentId,documentInstanceId:state.documentInstanceId,expectedRevision:state.revision});
  const add=(params={width:50,depth:30,height:3},extra={})=>({context:context(),idempotencyKey:crypto.randomUUID(),action:'feature.add',args:{op:'box',opVersion:getOperation('box').version,schemaHash:getOperation('box').schemaHash,params,refs:[]},...extra});
  return {service,state,context,add,get calls(){return calls;},abortAfterCommit(c){lateAbort=c;}};
}
test('same-instance receipts replay exact result, conflicting reuse rejected, reconnect replay works',async()=>{
 const t=setup(),input=t.add();const first=await t.service.execute(input);assert.equal(first.status,'committed');
 assert.deepEqual(await t.service.execute(input),first);assert.equal(t.calls,1);
 const changed=structuredClone(input);changed.args.params.width=60;assert.equal((await t.service.execute(changed)).error.code,'IDEMPOTENCY_KEY_REUSED');
 t.state.sessionId='new-session';input.context.sessionId='new-session';assert.deepEqual(await t.service.execute(input),first);assert.equal(t.calls,1);
});
test('context checks and strict input rejection precede any model modification',async()=>{
 for(const field of ['documentId','documentInstanceId','expectedRevision']){
  const t=setup(),a=t.add();a.context[field]=field==='expectedRevision'?999:'wrong';const result=await t.service.execute(a);assert.equal(result.status,'failed');assert.equal(t.calls,0);
 }
 for(const params of [{width:1,depth:2,height:3,diameter:4},{width:NaN,depth:2,height:3},{width:'50',depth:30,height:3}]){
  const t=setup();assert.equal((await t.service.execute(t.add(params))).status,'failed');assert.equal(t.calls,0);
 }
});

test('invalid cone and torus dimensions never enter the kernel adapter; cone defaults are explicit',async()=>{
  for(const [op,params] of [['cone',{radius1:0,radius2:0,height:5}],['torus',{majorRadius:2,minorRadius:2}]]){
    const t=setup(),card=getOperation(op),request=t.add();
    request.args={op,opVersion:card.version,schemaHash:card.schemaHash,params,refs:[]};
    const result=await t.service.execute(request);
    assert.equal(result.status,'failed');assert.equal(result.error.code,'PARAM_RANGE_INVALID');assert.equal(t.calls,0);
  }
  const t=setup(),card=getOperation('cone'),request=t.add();
  request.args={op:'cone',opVersion:card.version,schemaHash:card.schemaHash,params:{height:5},refs:[]};
  assert.equal((await t.service.execute(request)).status,'committed');
  assert.deepEqual(t.state.features[0].params,{radius1:10,radius2:0,height:5});
});
test('late abort retains committed receipt and early abort does not execute',async()=>{
 const t=setup(),controller=new AbortController();t.abortAfterCommit(controller);const r=await t.service.execute(t.add(),{signal:controller.signal});assert.equal(r.status,'committed');assert(controller.signal.aborted);
 const q=setup();assert.equal((await q.service.execute(q.add(),{signal:controller.signal})).status,'failed');assert.equal(q.calls,0);
});
test('concurrent duplicate commands produce one edit',async()=>{
 const t=setup(),a=t.add(),[x,y]=await Promise.all([t.service.execute(a),t.service.execute(a)]);assert.deepEqual(x,y);assert.equal(t.calls,1);
});
test('query ambiguity, pagination, stale reference and preview isolation',async()=>{
 const t=setup();await t.service.execute(t.add());const q={context:t.context(),bodyId:'f1',kind:'edge',filter:{}};
 const tooLarge=await t.service.queryGeometry({...q,filter:{curveType:'circle'},requireUnique:false,limit:200});
 assert.equal(tooLarge.status,'failed');
 assert.equal(tooLarge.error.code,'PARAM_RANGE_INVALID');
 assert.equal(tooLarge.error.path,'limit');
 assert.deepEqual(tooLarge.error.details,{operation:'queryGeometry',requestedValue:200,minimum:1,maximum:100});
 assert.equal(tooLarge.selectionToken,undefined);
 const listed=await t.service.queryGeometry({...q,limit:1});assert.equal(listed.status,'read');assert.equal(listed.matchCount,2);assert.equal(listed.items.length,1);assert(listed.nextCursor);
 assert.equal((await t.service.queryGeometry({...q,requireUnique:true,limit:1})).error.code,'AMBIGUOUS_SELECTION');
 const changed=await t.service.queryGeometry({...q,requireUnique:false,expectedCount:3});assert.equal(changed.error.code,'SELECTION_COUNT_CHANGED');assert.equal(changed.error.report.matchCount,2);assert.equal(changed.error.report.attemptCount,0);assert.equal(changed.selectionToken,undefined);
 assert.equal((await t.service.queryGeometry({...q,requireUnique:false,expectedCount:2})).status,'read');
 const page=await t.service.queryGeometry({...q,requireUnique:false,limit:1});assert.equal(page.matchCount,2);assert.equal(page.items.length,1);assert(page.nextCursor);
 const second=await t.service.queryGeometry({...q,requireUnique:false,limit:1,cursor:page.nextCursor});assert.equal(second.items[0].topologyId,1);
 t.state.preview=true;assert.equal((await t.service.queryGeometry(q)).error.code,'PREVIEW_ACTIVE');t.state.preview=false;t.state.revision++;
 assert.equal((await t.service.queryGeometry(q)).error.code,'REVISION_CONFLICT');
});
test('undo with no history is no_change and refresh increases revision',async()=>{
 const t=setup();let r=await t.service.execute({context:t.context(),idempotencyKey:'undo',action:'history.undo',args:{}});assert.equal(r.status,'no_change');assert.equal(t.state.revision,1);
 r=await t.service.execute({context:t.context(),idempotencyKey:'refresh',action:'document.refresh',args:{}});assert.equal(r.status,'committed');assert.equal(t.state.features.length,0);
});
test('upstream edit rejects unproven downstream index references',async()=>{
 const t=setup();await t.service.execute(t.add());t.state.features.push({id:'downstream',op:'fillet',params:{edgeIds:[1]},refs:['f1']});
 const card=getOperation('box');const r=await t.service.execute({context:t.context(),idempotencyKey:'edit',action:'feature.edit',args:{featureId:'f1',opVersion:card.version,schemaHash:card.schemaHash,params:{width:60}}});
 assert.equal(r.error.code,'UNSAFE_LEGACY_REFERENCE');assert.equal(t.calls,1);
 assert.equal(r.error.featureId,'f1');assert.deepEqual(r.error.affectedFeatureIds,['downstream']);
});

test('explicit small dimensions are preserved and returned with the effective exact parameters',async()=>{
 const t=setup(),r=await t.service.execute(t.add({width:20.005,depth:2.345,height:0.004}));
 assert.equal(r.status,'committed');assert.equal(t.state.features[0].params.height,0.004);
 assert.equal(r.numericInput.policy,'exact');assert.deepEqual(r.numericInput.requestedParams,r.numericInput.effectiveParams);
 assert.deepEqual(r.numericInput.quantizationWarnings,[]);
});

test('unrelated later selectors permit edits while no-op edits remain allowed',async()=>{
 const t=setup();await t.service.execute(t.add());t.state.features.push({id:'other',op:'box',params:{width:5,depth:5,height:2},refs:[]},{id:'rounded',op:'fillet',params:{edgeIds:[1]},refs:['other']});
 const card=getOperation('box'),args={featureId:'f1',opVersion:card.version,schemaHash:card.schemaHash,params:{width:60}};
 const result=await t.service.execute({context:t.context(),idempotencyKey:'independent',action:'feature.edit',args});assert.notEqual(result.status,'failed');assert.equal(t.calls,2);
});

test('kernel failure identifies the failed feature in the final public receipt',async()=>{
 const t=setup(),s=t.state;const service=createCommandService({snapshot:()=>structuredClone(s),execute:async()=>{throw Object.assign(new Error('Bad cutter'),{code:'GEOMETRY_INVALID',featureId:'failed-hole'});}});
 const result=await service.execute(t.add());assert.equal(result.error.featureId,'failed-hole');assert.equal(result.commitState,'not_committed');
});
test('versioned preview updates reject stale generations and keep draft edits out of model revision',async()=>{
 const s={sessionId:'s',documentId:'d',documentInstanceId:'i',revision:4,features:[],bodies:[],kernelReady:true,busy:false,preview:true,referenceSystem:createReferenceSystem(),previewInfo:{previewId:'preview-1',generation:1,baseRevision:4,owner:'api'},previewDraft:{op:'box',params:{width:20,depth:10,height:3},refs:[],name:'板件'}};
 const service=createCommandService({snapshot:()=>structuredClone(s),execute:async(command,args)=>{if(command==='preview_update'){s.previewInfo=args.previewIdentity;s.previewDraft.params=args.params;}else if(command==='preview.cancel'){s.preview=false;s.previewInfo=null;}else throw Error(command);}});
 const context={sessionId:'s',documentId:'d',documentInstanceId:'i',expectedRevision:4};
 const update=(generation,key)=>service.execute({context,idempotencyKey:key,action:'preview.update',args:{previewId:'preview-1',expectedGeneration:generation,patch:{params:{width:25}}}});
 const first=await update(1,'update-1');assert.equal(first.status,'previewing');assert.equal(first.preview.generation,2);assert.equal(s.revision,4);assert.equal(s.features.length,0);
 const stale=await update(1,'stale');
 assert.equal(stale.error.code,'STALE_REFERENCE');
 assert.equal(stale.error.path,'args.expectedGeneration');
 for(const action of ['preview.commit','preview.cancel']){
   for(const [previewId,path] of [['preview-1','args.expectedGeneration'],['other','args.previewId']]){
     const r=await service.execute({context,idempotencyKey:crypto.randomUUID(),action,args:{previewId,expectedGeneration:1}});
     assert.equal(r.error.code,'STALE_REFERENCE');
     assert.equal(r.error.path,path);
   }
 }
 assert.equal((await service.execute({context,idempotencyKey:'bad-commit',action:'preview.commit',args:{previewId:'preview-1',expectedGeneration:1}})).error.code,'STALE_REFERENCE');
 const cancelled=await service.execute({context,idempotencyKey:'cancel-2',action:'preview.cancel',args:{previewId:'preview-1',expectedGeneration:2}});assert.equal(cancelled.status,'no_change');assert.equal(cancelled.preview.active,false);
});
test('registered file preview uses explicit placement and versioned update before commit',async()=>{
 const s={sessionId:'s',documentId:'d',documentInstanceId:'i',revision:2,features:[],bodies:[],kernelReady:true,busy:false,preview:false,referenceSystem:createReferenceSystem()};
 const service=createCommandService({snapshot:()=>structuredClone(s),execute:async(command,args)=>{if(command==='preview_file'){s.preview=true;s.previewInfo=args.previewIdentity;s.previewDraft={op:'import',params:{key:'input'},refs:[],placement:args.fileImport.placement};}else if(command==='preview_file_update'){s.previewInfo=args.previewIdentity;s.previewDraft.placement=args.placement;}else if(command==='preview.commit'){s.preview=false;s.previewInfo=null;s.previewDraft=null;s.revision++;}else throw Error(command);}});
 const context={sessionId:'s',documentId:'d',documentInstanceId:'i',expectedRevision:2},fileImport={resourceId:'registered',name:'part.step',data:'QQ==',placement:{version:1,frame:{kind:'world'},sourceAnchor:{kind:'model-origin'}}};
 const start=await service.execute({context,idempotencyKey:'start-file',action:'preview.start',args:{fileImport}});assert.equal(start.status,'previewing',JSON.stringify(start));assert.equal(start.preview.generation,1);assert.equal(s.revision,2);
 const updated=await service.execute({context,idempotencyKey:'update-file',action:'preview.update',args:{previewId:start.preview.previewId,expectedGeneration:1,patch:{placement:{version:1,frame:{kind:'snapshot',origin:[100,50,0],quaternion:[0,0,0,1]},sourceAnchor:{kind:'bounds-center'}}}}});assert.equal(updated.status,'previewing',JSON.stringify(updated));assert.equal(updated.preview.generation,2);assert.equal(s.previewDraft.placement.frameSnapshot.origin[0],100);
 const committed=await service.execute({context,idempotencyKey:'commit-file',action:'preview.commit',args:{previewId:start.preview.previewId,expectedGeneration:2}});assert.equal(committed.status,'committed');assert.equal(s.revision,3);
});
test('reference candidates verify point, geometry fingerprint and revision before moving work frame',async()=>{
 const state={sessionId:'s',documentId:'d',documentInstanceId:'i',revision:1,features:[],bodies:[{id:'b'}],selectedIds:[],kernelReady:true,busy:false,preview:false,referenceSystem:createReferenceSystem()};
 let fingerprint='brep-sha256:first',calls=0;
 const service=createCommandService({snapshot:()=>structuredClone(state),query:async()=>({geometryFingerprint:fingerprint}),execute:async(command,args)=>{assert.equal(command,'reference_action');calls++;state.referenceSystem=args.referenceSystem;state.revision++;}});
 const context=()=>({sessionId:'s',documentId:'d',documentInstanceId:'i',expectedRevision:state.revision});
 const register=(id)=>service.registerReferenceCandidates(context(),[{referenceId:id,kind:'point',worldPoint:[2,3,4],source:{bodyId:'b',topologyKind:'edge',geometryFingerprint:fingerprint},context:{documentId:'d',documentInstanceId:'i',revision:state.revision}}]);
 const move=(id,origin,key)=>service.execute({context:context(),idempotencyKey:key,action:'reference.setWorkFrame',args:{referenceId:id,origin,quaternion:[0,0,0,1]}});
 register('a');assert.equal((await move('a',[2,3,5],'mismatch')).error.code,'SOURCE_ANCHOR_INVALID');assert.equal(calls,0);
 fingerprint='brep-sha256:changed';assert.equal((await move('a',[2,3,4],'changed')).error.code,'STALE_REFERENCE');assert.equal(calls,0);
 register('b');assert.equal((await move('b',[2,3,4],'valid')).status,'committed');assert.equal(calls,1);assert.deepEqual(state.referenceSystem.workFrame.origin,[2,3,4]);
 assert.equal((await move('b',[2,3,4],'old')).error.code,'STALE_REFERENCE');assert.equal(calls,1);
 state.documentInstanceId='next';state.revision=1;assert.throws(()=>service.registerReferenceCandidates({sessionId:'s',documentId:'d',documentInstanceId:'i',expectedRevision:1},[]),{code:'INSTANCE_MISMATCH'});
});
test('named body anchors are verified metadata with versioned update and deletion',async()=>{
 const state={sessionId:'s',documentId:'d',documentInstanceId:'i',revision:1,features:[],bodies:[{id:'b'}],selectedIds:[],kernelReady:true,busy:false,preview:false,referenceSystem:createReferenceSystem()};
 let fingerprint='brep-sha256:initial';
 const service=createCommandService({snapshot:()=>structuredClone(state),query:async()=>({geometryFingerprint:fingerprint}),execute:async(command,args)=>{assert.equal(command,'reference_action');state.referenceSystem=args.referenceSystem;state.revision++;}});
 const context=()=>({sessionId:'s',documentId:'d',documentInstanceId:'i',expectedRevision:state.revision});
 const register=(id)=>service.registerReferenceCandidates(context(),[{referenceId:id,kind:'point',worldPoint:[5,6,7],source:{bodyId:'b',topologyKind:'edge',geometryFingerprint:fingerprint},context:{documentId:'d',documentInstanceId:'i',revision:state.revision}}]);
 const action=(name,args)=>service.execute({context:context(),idempotencyKey:crypto.randomUUID(),action:name,args});
 register('p1');assert.equal((await action('reference.setBodyAnchor',{bodyId:'wrong',referenceId:'p1',name:'安装点',quaternion:[0,0,0,1]})).error.code,'STALE_REFERENCE');
 const created=await action('reference.setBodyAnchor',{bodyId:'b',referenceId:'p1',name:'安装点',quaternion:[0,0,0,1]});assert.equal(created.status,'committed');
 const anchor=state.referenceSystem.bodyAnchors[0];assert.equal(anchor.anchorVersion,1);assert.deepEqual(anchor.worldPoint,[5,6,7]);
 assert.equal((await action('reference.deleteBodyAnchor',{bodyId:'b',anchorId:anchor.anchorId,expectedAnchorVersion:2})).error.code,'STALE_REFERENCE');
 register('p2');fingerprint='brep-sha256:changed';assert.equal((await action('reference.setBodyAnchor',{bodyId:'b',anchorId:anchor.anchorId,expectedAnchorVersion:1,referenceId:'p2',name:'安装点2',quaternion:[0,0,0,1]})).error.code,'STALE_REFERENCE');
 register('p3');assert.equal((await action('reference.setBodyAnchor',{bodyId:'b',anchorId:anchor.anchorId,expectedAnchorVersion:1,referenceId:'p3',name:'安装点2',quaternion:[0,0,0,1]})).status,'committed');assert.equal(state.referenceSystem.bodyAnchors[0].anchorVersion,2);
 assert.equal((await action('reference.deleteBodyAnchor',{bodyId:'b',anchorId:anchor.anchorId,expectedAnchorVersion:2})).status,'committed');assert.equal(state.referenceSystem.bodyAnchors.length,0);
});
test('state excludes imported file bytes and explicitly reports memory persistence',()=>{
 const t=setup();t.state.imports={key:{data:'secret bytes'}};const result=t.service.getState({sessionId:'s'});assert.equal(result.status,'read');assert(!JSON.stringify(result).includes('secret bytes'));assert.equal(result.persistence.level,'memory');
});

test('existing-feature previews preserve identity and revision through update, cancel and one commit',async()=>{
 const original={id:'original',op:'box',params:{width:10,depth:8,height:3},refs:[]},state={sessionId:'s',documentId:'d',documentInstanceId:'i',revision:1,features:[original],bodies:[{id:'original'}],kernelReady:true,busy:false,preview:false,referenceSystem:createReferenceSystem()},calls=[];
 const service=createCommandService({snapshot:()=>structuredClone(state),execute:async(command,args)=>{calls.push(command);if(command==='preview_feature_edit'||command==='preview_feature_edit_update'){state.preview=true;state.previewInfo=args.previewIdentity;state.previewDraft={...original,params:args.params};}else if(command==='preview.cancel'){state.preview=false;state.previewInfo=null;state.previewDraft=null;}else if(command==='preview.commit'){state.features=[state.previewDraft];state.revision++;state.preview=false;state.previewInfo=null;state.previewDraft=null;}else throw Error('Unexpected preview dispatch');}}),context=()=>({sessionId:'s',documentId:'d',documentInstanceId:'i',expectedRevision:state.revision});
 const start=await service.execute({context:context(),idempotencyKey:'edit-preview',action:'preview.start',args:{featureEdit:{featureId:'original',params:{width:11}}}});assert.equal(start.status,'previewing',JSON.stringify(start));assert.equal(state.features[0].params.width,10);assert.equal(state.revision,1);assert.equal(state.previewDraft.id,'original');
 const update=await service.execute({context:context(),idempotencyKey:'edit-update',action:'preview.update',args:{previewId:start.preview.previewId,expectedGeneration:1,patch:{params:{width:12}}}});assert.equal(update.status,'previewing',JSON.stringify(update));assert.equal(state.previewDraft.params.width,12);assert.equal(state.revision,1);
 await service.execute({context:context(),idempotencyKey:'edit-cancel',action:'preview.cancel',args:{previewId:start.preview.previewId,expectedGeneration:2}});assert.equal(state.features[0].params.width,10);assert.equal(state.revision,1);
 const again=await service.execute({context:context(),idempotencyKey:'edit-again',action:'preview.start',args:{featureEdit:{featureId:'original',params:{width:13}}}});const commit=await service.execute({context:context(),idempotencyKey:'edit-commit',action:'preview.commit',args:{previewId:again.preview.previewId,expectedGeneration:1}});assert.equal(commit.status,'committed',JSON.stringify(commit));assert.equal(state.revision,2);assert.equal(state.features.length,1);assert.equal(state.features[0].id,'original');assert.equal(state.features[0].params.width,13);assert(calls.includes('preview_feature_edit_update'));
});
test('UP-11/13: feature.edit contract errors name the edited feature card and stay strict',async()=>{
 const t=setup();await t.service.execute(t.add());const box=getOperation('box'),other=getOperation('cylinder');
 // The thickness edit in the v9 failure supplied a hash that is not the box card's hash.
 for(const [args,code,field] of [
  [{opVersion:box.version,schemaHash:other.schemaHash},'SCHEMA_MISMATCH','args.schemaHash'],
  [{opVersion:box.version,schemaHash:'sha256:'+'0'.repeat(64)},'SCHEMA_MISMATCH','args.schemaHash'],
  [{opVersion:'0.0.0',schemaHash:box.schemaHash},'OPERATION_VERSION_UNSUPPORTED','args.opVersion']]){
  const r=await t.service.execute({context:t.context(),idempotencyKey:crypto.randomUUID(),action:'feature.edit',args:{featureId:'f1',...args,params:{height:5}}});
  assert.equal(r.status,'failed');assert.equal(r.error.code,code);assert.equal(r.error.path,field);
  assert.deepEqual(r.error.details,{featureId:'f1',op:'box',toolId:'box',field});
  assert.match(r.error.message,/box 工具卡/);assert.ok(!r.error.message.includes(box.schemaHash),'the error never hands out the hash');
  assert.equal(t.calls,1,'nothing is committed on a contract mismatch');assert.equal(t.state.features[0].params.height,3);
 }
 const ok=await t.service.execute({context:t.context(),idempotencyKey:'thickness',action:'feature.edit',args:{featureId:'f1',opVersion:box.version,schemaHash:box.schemaHash,params:{height:5}}});
 assert.notEqual(ok.status,'failed');assert.equal(t.calls,2,'the correct box card reaches edit_feature');
 const filled=await t.service.execute({context:t.context(),idempotencyKey:'auto-contract',action:'feature.edit',args:{featureId:'f1',params:{height:6}}});
 assert.notEqual(filled.status,'failed',JSON.stringify(filled.error));assert.equal(t.calls,3,'omitted opVersion/schemaHash is filled from the box card');
});
test('preview commit accepts generation and names an unknown field',async()=>{
 const original={id:'original',op:'box',params:{width:10,depth:8,height:3},refs:[]},state={sessionId:'s',documentId:'d',documentInstanceId:'i',revision:1,features:[original],bodies:[{id:'original'}],kernelReady:true,busy:false,preview:false,referenceSystem:createReferenceSystem()};
 const service=createCommandService({snapshot:()=>structuredClone(state),execute:async(command,args)=>{if(command==='preview_feature'){state.preview=true;state.previewInfo=args.previewIdentity;state.previewDraft={...original,params:args.params};}else if(command==='preview.commit'){state.features=[state.previewDraft];state.revision++;state.preview=false;state.previewInfo=null;}else throw Error(command);}}),context=()=>({sessionId:'s',documentId:'d',documentInstanceId:'i',expectedRevision:state.revision});
 const box=getOperation('box');
 const start=await service.execute({context:context(),idempotencyKey:'prev',action:'preview.start',args:{op:'box',opVersion:box.version,schemaHash:box.schemaHash,params:{width:4,depth:4,height:4},refs:[]}});
 assert.equal(start.status,'previewing',JSON.stringify(start));assert.equal(typeof start.generation,'number');
 const wrong=await service.execute({context:context(),idempotencyKey:'bad-field',action:'preview.commit',args:{previewId:start.previewId,notGeneration:start.generation}});
 assert.equal(wrong.status,'failed');assert.equal(wrong.error.details.unknownField,'notGeneration');assert.ok(wrong.error.details.expectedFields.includes('expectedGeneration'));
 const committed=await service.execute({context:context(),idempotencyKey:'commit-alias',action:'preview.commit',args:{previewId:start.previewId,generation:start.generation}});
 assert.equal(committed.status,'committed',JSON.stringify(committed.error));assert.equal(state.revision,2);
});
test('UP-11/13: published static tool cards carry the runtime schemaHash for every operation',async()=>{
 const {listOperations}=await import('../src/operation-registry.js');const fs=await import('node:fs');
 const index=JSON.parse(fs.readFileSync(new URL('../public/automation/index.json',import.meta.url),'utf8'));
 const operations=listOperations(),cards=new Map((Array.isArray(index.cards)?index.cards:Object.values(index.cards)).map(card=>[card.id,card]));assert.ok(operations.length>50);
 for(const card of operations){const published=cards.get(card.id);assert.ok(published,'missing published card '+card.id);assert.equal(published.version,card.version,card.id);assert.equal(published.schemaHash,card.schemaHash,card.id);}
});

test('queryGeometry rejects unknown fields and pages unique failures (Q-01)',async()=>{
 const t=setup();await t.service.execute(t.add());
 const q={context:t.context(),bodyId:'f1',kind:'edge'};
 const unknown=await t.service.queryGeometry({...q,fields:['center','convexity','length','tangent']});
 assert.equal(unknown.error.code,'PARAM_SCHEMA_INVALID');
 assert.match(unknown.error.message,/convexity/);
 assert.match(unknown.error.message,/lengthMm/);
 const unique=await t.service.queryGeometry({...q,filter:{curveType:'line'},requireUnique:true,limit:1});
 assert.equal(unique.error.code,'AMBIGUOUS_SELECTION');
 assert.equal(unique.listingHint,'requireUnique:false');
 assert.ok(unique.nextCursor);
 const next=await t.service.queryGeometry({...q,filter:{curveType:'line'},requireUnique:false,limit:1,cursor:unique.nextCursor});
 assert.equal(next.status,'read');
 assert.equal(next.items[0].topologyId,1);
 const ok=await t.service.queryGeometry({...q,fields:['lengthMm','sharp','center']});
 assert.equal(ok.status,'read');
});

test('queryGeometry can project both face loop fields', async () => {
 const {state, context} = setup();
 state.bodies = [{id: 'letter'}];
 const face = {kind: 'face', topologyId: 12, outerLoopIndex: 0, innerLoopCount: 1, areaMm2: 83.84};
 const service = createCommandService({
  snapshot: () => structuredClone(state),
  query: async () => ({items: [face], matchCount: 1, geometryFingerprint: 'letter-fingerprint'}),
 });
 const result = await service.queryGeometry({
  context: context(), bodyId: 'letter', kind: 'face', fields: ['outerLoopIndex', 'innerLoopCount'],
 });
 assert.equal(result.status, 'read');
 assert.deepEqual(result.items, [{kind: 'face', topologyId: 12, outerLoopIndex: 0, innerLoopCount: 1}]);
 assert.ok(result.selectionToken);
});

test('execute warnings exclude leftover union messages from unrelated bodies (W-01)',async()=>{
 const stale={code:'UNION_NOT_FUSED',message:'未融合、仍为 2 个实体。',bodyId:'old'};
 const s={sessionId:'s',documentId:'d',documentInstanceId:'i',revision:1,features:[{id:'old',op:'union',params:{},refs:[]}],bodies:[{id:'old',warnings:[stale]}],kernelReady:true,busy:false,warnings:[stale]};
 const service=createCommandService({snapshot:()=>structuredClone(s),execute:async(command,args)=>{
  if(command!=='add_feature')return;
  s.features.push({id:'pat',op:args.op,params:args.params,refs:args.refs});
  s.bodies=[...s.bodies,{id:'pat',warnings:[]}];
  s.warnings=[stale,{code:'DISPLAY_FAILED',message:'unrelated display'}];
  s.revision++;
 }});
 const card=getOperation('box');
 const result=await service.execute({context:{sessionId:'s',documentId:'d',documentInstanceId:'i',expectedRevision:1},idempotencyKey:'pat',action:'feature.add',args:{op:'box',opVersion:card.version,schemaHash:card.schemaHash,params:{width:10,depth:8,height:4},refs:[]}});
 assert.equal(result.status,'committed',JSON.stringify(result));
 assert.deepEqual(result.createdBodyIds,['pat']);
 assert.equal(result.warnings.some(w=>w.code==='UNION_NOT_FUSED'),false);
 assert.ok(result.warnings.some(w=>w.code==='DISPLAY_FAILED'));
});


import {createPageAPI} from '../src/page-api.js';
test('public Page API rejects an impossible landmark budget before host execution and preserves valid authoring',async()=>{
 const s={sessionId:'law-s',documentId:'law-d',documentInstanceId:'law-i',revision:0,kernelReady:true,busy:false,referenceSystem:createReferenceSystem(),bodies:[],features:[]},calls=[];
 const service=createCommandService({allowAdvisory:true,snapshot:()=>structuredClone(s),execute:async(command,args)=>{calls.push({command,args});s.features.push({id:'law-feature',op:args.op,params:args.params});s.bodies.push({id:'law-feature'});s.revision++;}});
 const api=createPageAPI({buildId:'law-contract',files:async()=>({status:'read'}),confirmSaved:async()=>({saved:true}),state:()=>service.getState({sessionId:s.sessionId,include:['summary','features','bodies']}),display:()=>({}),execute:r=>service.execute(r)});
 const card=api.getTool({id:'curveSweep'}),params={pathType:'spine',spine:{pointsMm:[[0,0,0],[30,0,0]]},stations:{count:3},widthLaw:{kind:'spline',samples:[[0,3.5],[.17,11],[.4,6],[1,2]]},depthLaw:3,lawSampling:'preserveKnots'};
 const send=async p=>api.execute({context:api.createRequestContext(api.getState().context),idempotencyKey:crypto.randomUUID(),action:'feature.add',args:{op:'curveSweep',opVersion:card.version,schemaHash:card.schemaHash,refs:[],params:p}});
 const rejected=await send(params);assert.equal(rejected.status,'failed');assert.equal(rejected.error.code,'PARAM_SCHEMA_INVALID');assert.equal(calls.length,0);assert.equal(s.revision,0);
 const committed=await send({...params,stations:{count:4}});assert.equal(committed.status,'committed');assert.equal(calls.length,1);assert.equal(calls[0].args.params.lawSampling,'preserveKnots');assert.deepEqual(calls[0].args.params.widthLaw,params.widthLaw);
});

test('generic preview commands cannot consume an unbound workbench candidate',async()=>{
 const s={sessionId:'s',documentId:'d',documentInstanceId:'i',revision:4,features:[],bodies:[],kernelReady:true,busy:false,
   preview:true,referenceSystem:createReferenceSystem(),previewInfo:{previewId:'w1',generation:1,owner:'workbench'}};
 let writes=0;
 const service=createCommandService({snapshot:()=>structuredClone(s),execute:async()=>{writes++;}});
 const context={sessionId:'s',documentId:'d',documentInstanceId:'i',expectedRevision:4};
 for(const action of ['preview.commit','preview.cancel','preview.update']){
   const receipt=await service.execute({context,idempotencyKey:'test-'+action,action,args:{previewId:'w1',expectedGeneration:1}});
   assert.equal(receipt.status,'failed');
   assert.equal(receipt.error.code,'WORKBENCH_RUN_REQUIRED');
   assert.equal(receipt.commitState,'not_committed');
 }
 assert.equal(writes,0);
});

test('feature projection returns direct and transitive impact including suppressed branches without unrelated params',()=>{
 const {service,state}=setup();
 state.features=[
   {id:'plate',op:'box',refs:[],params:{width:2}},
   {id:'drill',op:'cylinder',refs:[],params:{radius:1}},
   {id:'hole',op:'cut',refs:['plate','drill'],suppression:{version:1,enabled:false}},
   {id:'round',op:'fillet',refs:['hole']},
   {id:'other',op:'copy',refs:['plate']},
 ];
 const base={sessionId:'s',include:['features'],featureFields:['impact','suppressionState']};
 const read=service.getState({...base,featureIds:['plate','hole','round','missing']});
 assert.equal(read.status,'read');
 assert.deepEqual(read.features[0].impact.direct,['hole','other']);
 assert.deepEqual(read.features[0].impact.dependents,['hole','round','other']);
 assert.equal(read.features[0].params,undefined);
 assert.deepEqual(read.features[1].impact.inputs,['plate','drill']);
 assert.deepEqual(read.features[2].suppressionState,{explicit:false,blockedBy:['hole']});
 assert.deepEqual(read.featuresRead.missingIds,['missing']);
 assert.equal(service.getState(base).error.path,'featureIds');
 assert(!('impact' in service.getState({sessionId:'s',include:['features']}).features[0]));
});

test('unchanged edits compare normalized inputs without discarding name or placement changes',async()=>{
 const {sameFeatureEdit}=await import('../src/command-service.js');
 const ear={name:'right',params:{width:12,height:3.5},placement:{origin:[10,0,0]}};
 assert.ok(sameFeatureEdit(ear,{...ear,params:{height:3.5,width:12}}));
 for(const patch of [{name:'other'},{params:{width:12,height:2}},{placement:{origin:[-10,0,0]}},{semanticsVersion:2}])
   assert.equal(sameFeatureEdit(ear,{...ear,...patch}),false);
});

test('material receipts describe newly added cutters, never edits or suppression',async()=>{
 const {state,context}=setup();
 state.features=[{id:'base',op:'cylinder',params:{radius:9,height:6},refs:[]}];
 state.bodies=[{id:'base'}];
 const service=createCommandService({snapshot:()=>structuredClone(state),execute:async(command,args)=>{
   if(command==='add_feature')state.features.push({id:'drill',op:args.op,params:args.params,refs:args.refs});
   state.revision++;
 }});
 const send=(action,args)=>service.execute({context:context(),idempotencyKey:crypto.randomUUID(),action,args});
 const card=getOperation('hole');
 const added=await send('feature.add',{op:'hole',opVersion:card.version,schemaHash:card.schemaHash,params:{radius:2,depth:10,x:0,y:0,z:-2,axis:'Z',direction:1},refs:['base']});
 assert.equal(added.validation?.materialRemoved,true,added.error?.message);
 for(const patch of [{name:'new name'},{suppressed:true},{params:{radius:1}}]){
   const edit=await send('feature.edit',{featureId:'drill',params:{},...patch});
   assert.equal(edit.status,'committed',edit.error?.message);
   assert.equal(Object.hasOwn(edit.validation,'materialRemoved'),false);
 }
});

test('failed candidate recovery distinguishes uncommitted steps and stale selections',async()=>{
 const {failureContext}=await import('../src/feature-dependencies.js');
 const describe=code=>failureContext([{id:'candidate',op:'fillet'}],'candidate','feature',{code}).recoverySuggestion;
 assert.match(describe('GEOMETRY_INVALID'),/未提交.*重新添加/);
 assert.match(describe('STALE_REFERENCE'),/重新选择/);
});

test('repeat display edits preserve undo while changed overrides and mixed targets still commit',async()=>{
 const {unchangedEditorAction:same}=await import('../src/editor-actions.js');
 const base={name:'plate',features:[{id:'b',name:'pin'}],hidden:['a','b'],colors:{b:'#2051cc'},appearance:{b:'design'}};
 const args={bodyIds:['b'],featureId:'b',visible:false};
 for(const [action,patch] of [['feature.rename',{features:[{id:'b',name:'other'}]}],['document.rename',{name:'new'}],
   ['body.appearance',{colors:{}}],['body.appearance',{surface:{b:{opacity:0.5}}}],['document.appearance',{renderFinish:'design'}]]){
   assert.ok(same(action,args,base,structuredClone(base)));
   assert.equal(same(action,args,base,{...base,...patch}),false);
 }
 assert.ok(same('body.visibility',args,base,{...base,hidden:['b','a']}));
 assert.equal(same('body.visibility',{...args,bodyIds:['a','c']},base,{...base,hidden:['a','b','c']}),false);
 assert.equal(same('body.appearance',{...args,bodyIds:['a','b']},base,{...base,appearance:{a:'design',b:'design'}}),false);
 assert.equal(same('body.align',args,base,base),false);
});
