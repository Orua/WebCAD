import test from 'node:test';
import assert from 'node:assert/strict';
import * as cad from 'replicad';
import {createKernel,measureExact,reopenStep} from './freeform-exchange.mjs';
import {applyReferenceUpdates} from '../src/apply-reference-updates.js';
import {assertHistoryEditSafe} from '../src/history-edit-safety.js';
import {inspectReferenceGeometry} from '../src/modeling/feature-references/geometry.js';
import {setFeatureSuppression} from '../src/feature-suppression.js';
import {rebuildWithPool} from '../src/rebuild-dispatch.js';
import {recordTimeline,validateTimeline} from '../src/document-timeline.js';
import {decodeProject,encodeProjectV4} from '../src/project-container.js';
import {validateProject} from '../src/document-validation.js';

function rectangle(width,rotation=0){
  const corners=[[0,0],[width,0],[width,28],[0,28]];
  const entities=corners.map((p,i)=>({id:'side'+i,type:'line',startMm:p,endMm:corners[(i+1)%4]}));
  const edges=entities.map((_,i)=>({entityId:entities[(i+rotation)%4].id,reversed:false}));
  return {profileVersion:1,entities,loops:[{id:'outer',edges}],regions:[{id:'region',outerLoopId:'outer',holeLoopIds:[]}],output:'face'};
}
const feature=(id,op,params,refs=[])=>({id,op,params,refs});
const role=(items,role)=>{const found=items.filter(item=>item.role===role);assert.equal(found.length,1);return found[0].id;};
const mass=(width,dist=.8)=>width*28*8-32*Math.PI-width*dist**2/2;

test('sketch, extrusion, drilling and chamfer rebind automatically through suppression and editable save',async()=>{
  const k=await createKernel();
  let doc={version:4,documentId:'plate',imports:{},binaryAssets:{},features:[]};
  const commit=async next=>{
    assertHistoryEditSafe(doc,next);
    const result=await rebuildWithPool(k,next,{captureReferences:true,workers:2});
    const accepted=applyReferenceUpdates(next,result.referenceUpdates);
    if(result.referenceUpdates?.length)k.adoptHistorySignature(accepted);
    recordTimeline(doc,accepted);
    validateTimeline(accepted);
    doc=accepted;
    return result;
  };
  const add=(...items)=>commit({...doc,features:[...doc.features,...items]});
  try{
    await add(feature('outline','sketchProfile',rectangle(40)),
      feature('plate','profileExtrude',{operation:'newBody',extent:'distance',direction:1,distanceMm:8},['outline']));
    const top=role(inspectReferenceGeometry(k.activeShape('plate'),cad).faces,'plane:2:max');
    await add(feature('hole','faceHole',{faceId:top,point:[8,8,8],radius:2,through:true},['plate']));
    const edge=role(inspectReferenceGeometry(k.activeShape('hole'),cad).edges,'full-line:0:plane:1:min|plane:2:max');
    await add(feature('chamfer','chamfer',{edgeIds:[edge],distance:.8},['hole']));
    assert.ok(Math.abs(k.measure('chamfer').volume-mass(40))<1e-5);
    assert.equal(doc.features[3].topologyReferences.version,1);
    await commit(setFeatureSuppression(doc,'hole',true));
    assert.equal(k.active.has('chamfer'),false);
    assert.equal(k.active.has('plate'),true);
    const next=structuredClone(doc);
    next.features[0].params=rectangle(46,2);
    await commit(next);
    assert.ok(Math.abs(k.measure('plate').volume-46*28*8)<1e-5);
    const reopened=await decodeProject(encodeProjectV4(doc));
    validateProject(reopened);
    const result=await commit(setFeatureSuppression(reopened,'hole',false));
    const restoredEdge=doc.features[3].params.edgeIds[0];
    assert.notEqual(restoredEdge,edge);
    const bound=result.referenceUpdates.find(row=>row.featureId==='chamfer');
    assert.equal(bound.bindings[0].id,restoredEdge);
    const actual=measureExact(k,k.activeShape('chamfer'));
    assert.ok(actual.valid&&actual.closed&&actual.solidCount===1);
    assert.ok(Math.abs(actual.volume-mass(46))<1e-5);
    const planes=(await k.queryGeometry('chamfer','face',{surfaceType:'plane'})).items;
    assert.equal(planes.filter(p=>Math.abs(p.center[1]-.4)<1e-5&&Math.abs(p.center[2]-7.6)<1e-5).length,1);
    assert.equal(k.active.has('outline'),true,'the sketch remains independently available');
    const read=await reopenStep((await k.export('step',['chamfer'])).data);
    assert.ok(read.valid&&read.closed&&Math.abs(read.volume-actual.volume)<1e-5);
    const invalid=structuredClone(doc);
    invalid.features[0].params=rectangle(5);
    await assert.rejects(commit(invalid),e=>{
      assert.equal(e.featureId,'hole');
      assert.equal(e.featureFailure.operation,'faceHole');
      assert.deepEqual(e.featureFailure.sourceIds,['plate']);
      assert.deepEqual(e.featureFailure.affectedFeatureIds,['chamfer']);
      assert.ok(e.featureFailure.recoverySuggestion.length);
      return true;
    });
    assert.ok(Math.abs(k.measure('chamfer').volume-mass(46))<1e-5);
    console.log({edge,restoredEdge,volume:actual.volume,stepVolume:read.volume,history:doc.timeline.entries.length});
  }finally{k.dispose();}
});
