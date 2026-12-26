import test from 'node:test';
import assert from 'node:assert/strict';
import {applyReferenceAction} from '../src/reference-contracts.js';
import {createReferenceSystem,identityFrame,resolvePlacement} from '../src/work-frame.js';
import {unchangedEditorAction} from '../src/editor-actions.js';
import {patchDocumentParameters,unchangedParameterEdit} from '../src/named-parameters.js';
import {defaultMaterialSettings} from '../src/material-density.js';

test('reference revisions track provenance and actual edits, not repeated assignments',()=>{
 let state=createReferenceSystem();
 const apply=(action,args)=>state=applyReferenceAction(state,'reference.'+action,args);
 const frame=identityFrame();
 apply('resetWorkFrame',{scope:'all'});
 assert.equal(state.workFrame.frameVersion,1);
 apply('saveFrame',{name:'base',frame});
 const {frameId}=state.savedFrames[0],ref={frameId,expectedFrameVersion:1};
 apply('renameFrame',{...ref,name:' base '});
 apply('saveFrame',{...ref,name:'base',frame});
 apply('activateFrame',ref);
 apply('activateFrame',ref);
 assert.equal(state.workFrame.frameVersion,2);
 apply('renameFrame',{...ref,name:'jig'});
 assert.equal(state.savedFrames[0].frameVersion,2);
 for(const action of ['activateFrame','renameFrame','saveFrame','deleteFrame']){
   const extra=action==='saveFrame'?{name:'jig',frame}:action==='renameFrame'?{name:'jig'}:{};
   assert.throws(()=>apply(action,{...ref,...extra}),{code:'STALE_REFERENCE',path:'args.expectedFrameVersion'});
 }
 assert.throws(()=>resolvePlacement({version:1,frame:{kind:'saved',...ref}},state,'box'),{path:'args.placement.frame.expectedFrameVersion'});
 assert.throws(()=>apply('deleteFrame',{...ref,frameId:'missing'}),{path:'args.frameId'});
 apply('setLocked',{locked:true});
 assert.throws(()=>apply('resetWorkFrame',{scope:'all'}),{code:'REFERENCE_LOCKED'});
});

test('body anchor proof and version are independently checked on identical input',()=>{
 const proof={bodyId:'plate',geometryFingerprint:'brep-sha256:abc',worldPoint:[0,0,0]};
 const args={bodyId:'plate',name:'corner',referenceId:'ref',quaternion:identityFrame().quaternion};
 const state=applyReferenceAction(createReferenceSystem(),'reference.setBodyAnchor',args,proof);
 const ref={bodyId:'plate',anchorId:state.bodyAnchors[0].anchorId,expectedAnchorVersion:1};
 const update=(extra,evidence=proof)=>applyReferenceAction(state,'reference.setBodyAnchor',{...args,...ref,...extra},evidence);
 assert.deepEqual(update({}),state);
 assert.equal(update({},{...proof,worldPoint:[1,0,0]}).bodyAnchors[0].anchorVersion,2);
 assert.throws(()=>update({expectedAnchorVersion:2}),{path:'args.expectedAnchorVersion'});
 assert.throws(()=>applyReferenceAction(state,'reference.deleteBodyAnchor',{...ref,expectedAnchorVersion:0}),{path:'args.expectedAnchorVersion'});
 assert.throws(()=>update({},{...proof,bodyId:'other'}),{path:'args.referenceId'});
});

test('unchanged parameter and material tables ignore map ordering and preserve meaningful edits',()=>{
 const stock={features:[{id:'b',op:'box',params:{width:20,height:5,depth:10},refs:[]}]};
 const patch={parameters:{H:{value:5,unit:'mm'}},bindings:{b:{height:'H'}}};
 const bound=patchDocumentParameters(stock,patch);
 assert.equal(unchangedParameterEdit(stock,bound),false);
 assert.ok(unchangedParameterEdit(bound,patchDocumentParameters(bound,{...patch,parameters:{H:{unit:'mm',value:5}}})));
 assert.equal(unchangedParameterEdit(bound,patchDocumentParameters(bound,{bindings:{b:{height:null}}})),false);
 assert.equal(unchangedParameterEdit(bound,patchDocumentParameters(bound,{parameters:{H:{value:7,unit:'mm'}}})),false);
 const materialSettings=defaultMaterialSettings(),before={materialSettings};
 const same=next=>unchangedEditorAction('document.materials',{},before,{materialSettings:next});
 assert.ok(same(Object.fromEntries(Object.entries(materialSettings).reverse())));
 assert.equal(same({...materialSettings,bodyMaterials:{b:'steel'}}),false);
});

test('locked work frame diagnostics match the published command cards',async()=>{
 const {getTool}=await import('../src/page-api-docs.js');
 const state=applyReferenceAction(createReferenceSystem(),'reference.setLocked',{locked:true});
 for(const [action,args] of [['reference.setWorkFrame',identityFrame()],['reference.resetWorkFrame',{scope:'all'}],['reference.activateFrame',{frameId:'fixture',expectedFrameVersion:1}]]){
   assert.throws(()=>applyReferenceAction(state,action,args),{code:'REFERENCE_LOCKED'});
   const card=getTool({id:action});
   assert.ok(card.errorCodes.includes('REFERENCE_LOCKED'));
   assert.match(card.description,/REFERENCE_LOCKED/);
 }
 assert.equal(getTool({id:'reference.setLocked'}).errorCodes.includes('REFERENCE_LOCKED'),false);
});
