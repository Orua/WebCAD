import test from 'node:test';
import assert from 'node:assert/strict';
import {inheritedAnchorPose,synchronizeBodyAnchors} from '../src/anchor-lineage.js';
import {createReferenceSystem} from '../src/work-frame.js';

const frame={origin:[0,0,0],quaternion:[0,0,0,1]},body={id:'source',bounds:{min:[0,0,0],max:[10,20,4]}};
const original={anchorId:'a',anchorVersion:1,bodyId:'source',name:'定位点',worldPoint:[5,10,4],quaternion:[0,0,0,1],geometryFingerprint:'brep-sha256:source',status:'valid'};
const feature=(mode,params,placement={sourcePoint:null,sourceAnchor:{kind:'bounds-center'},frameSnapshot:frame})=>({id:'output',op:'transform',refs:['source'],params:{mode,...params},placement});
const geometry=async id=>({geometryFingerprint:`brep-sha256:${id}`});
test('rigid translation, non-origin rotation and point-to-point preserve anchor geometry',()=>{
 assert.deepEqual(inheritedAnchorPose(original,feature('translate',{delta:[2,3,4]}),body).worldPoint,[7,13,8]);
 const rotated=inheritedAnchorPose(original,feature('rotate',{pivot:[5,10,0],axisVector:[0,1,0],angleDeg:90}),body);
 assert.ok(Math.hypot(...rotated.worldPoint.map((v,i)=>v-[9,10,0][i]))<1e-9);
 assert.deepEqual(inheritedAnchorPose(original,feature('toPoint',{targetPoint:[100,0,0],orientation:'preserve'}),body).worldPoint,[100,0,2]);
});
test('known transform inherits onto the new body; unknown geometry changes mark old anchor stale',async()=>{
 const referenceSystem=createReferenceSystem();referenceSystem.bodyAnchors=[structuredClone(original)];
 const before={features:[{id:'source',op:'box'}],referenceSystem};
 const next={features:[...before.features,feature('translate',{delta:[1,0,0]})],referenceSystem:structuredClone(referenceSystem)};
 await synchronizeBodyAnchors(before,next,[body],[{id:'output'}],geometry);
 assert.equal(next.referenceSystem.bodyAnchors[0].status,'stale');
 assert.equal(next.referenceSystem.bodyAnchors[1].status,'valid');
 assert.equal(next.referenceSystem.bodyAnchors[1].bodyId,'output');
 assert.deepEqual(next.referenceSystem.bodyAnchors[1].worldPoint,[6,10,4]);
 const edited={features:next.features,referenceSystem:structuredClone(next.referenceSystem)};
 await synchronizeBodyAnchors(next,edited,[{id:'output'}],[{id:'output'}],async()=>geometry('changed'));
 assert.equal(edited.referenceSystem.bodyAnchors[1].status,'stale');
});

test('atomic batches inherit named anchors for copies at either end of the plan',async()=>{
 const referenceSystem=createReferenceSystem();referenceSystem.bodyAnchors=[structuredClone(original)];
 const before={features:[{id:'source',op:'box'}],referenceSystem};
 const copy=(id,targetPoint)=>({...feature('toPoint',{targetPoint,orientation:'preserve'},
   {sourcePoint:original.worldPoint,sourceAnchor:{kind:'named',anchorId:original.anchorId},frameSnapshot:frame}),op:'copy',id});
 const first=copy('first',[24,2,6]),last=copy('last',[40,8,6]),marker={id:'marker',op:'sphere'};
 const next={features:[...before.features,first,marker,last],referenceSystem:structuredClone(referenceSystem)};
 await synchronizeBodyAnchors(before,next,[body],[body,...[first,marker,last].map(({id})=>({id}))],geometry);
 assert.deepEqual(next.referenceSystem.bodyAnchors.map(({bodyId,worldPoint,status})=>({bodyId,worldPoint,status})),[
   {bodyId:'source',worldPoint:[5,10,4],status:'valid'},
   {bodyId:'first',worldPoint:[24,2,6],status:'valid'},
   {bodyId:'last',worldPoint:[40,8,6],status:'valid'},
 ]);
});

test('atomic anchor poses follow consumed intermediates using the actual kernel source point',async()=>{
 const referenceSystem=createReferenceSystem();referenceSystem.bodyAnchors=[structuredClone(original)];
 const before={features:[{id:'source',op:'box'}],referenceSystem};
 const copied={...feature('translate',{delta:[2,0,0]}),id:'intermediate',op:'copy'};
 const positioned={...feature('toPoint',{targetPoint:[40,0,0]}),refs:[copied.id]};
 const next={features:[...before.features,copied,positioned],referenceSystem:structuredClone(referenceSystem)};
 const read=async (id,placement)=>{
   if(!placement)return geometry(id);
   assert.equal(id,copied.id);
   assert.equal(placement.sourceAnchor.kind,'bounds-center');
   return {sourcePoint:[7,10,2]};
 };
 await synchronizeBodyAnchors(before,next,[body],[body,{id:positioned.id}],read);
 const result=next.referenceSystem.bodyAnchors;
 assert.equal(result.length,2);
 assert.deepEqual(result[1].worldPoint,[40,0,2]);
 assert.equal(result[1].status,'valid');
 assert.equal(result[1].bodyId,positioned.id);
 const changed={...next,referenceSystem:structuredClone(referenceSystem)};
 await synchronizeBodyAnchors(before,changed,[body],[body,{id:positioned.id}],async()=>geometry('changed'));
 assert.deepEqual(changed.referenceSystem.bodyAnchors,[{...original,status:'stale'}]);
});
