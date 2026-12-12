import test,{before} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import init from 'replicad-opencascadejs';
import * as cad from 'replicad';
import {zipSync} from 'three/addons/libs/fflate.module.js';
import {signedVolume} from '../src/modeling/precise-volume.js';
import {CadKernel} from '../src/cad-kernel.js';
import {binaryHash} from '../src/contracts/operation-schema.js';
import {getOperation,normalizeOperationParams} from '../src/operation-registry.js';
import {build as span} from '../src/modeling/details/raisedSpan.js';
import {build as trim} from '../src/modeling/details/boundedFillet.js';
import {build as cut} from '../src/modeling/details/groupedCut.js';
import {build as patch} from '../src/modeling/details/patchOpening.js';
import {reviewStages} from '../src/stage-review.js';
let oc;
before(async()=>{
  oc=await init({wasmBinary:fs.readFileSync(new URL('../node_modules/replicad-opencascadejs/dist/replicad_single.wasm',import.meta.url))});
  cad.setOC(oc);
});
function owned(run){
  const held=[];
  try{return run(x=>{held.push(x);return x;});}
  finally{held.reverse().forEach(x=>x.delete());}
}
test('detail tools require bounded parameters and local execution',()=>{
  for(const op of ['raisedSpan','groupedCut','boundedFillet','patchOpening']){
    const card=getOperation(op);
    assert.equal(card.contract.routing.class,'local-only');
    normalizeOperationParams(op,card.minimalExample.params);
    assert.throws(()=>normalizeOperationParams(op,{...card.minimalExample.params,extra:true}));
  }
  assert.throws(()=>normalizeOperationParams('groupedCut',{trimAirFraction:.3}));
});
test('layout checks distinguish flat material overlap, pointwise front order and missed probes',()=>owned(hold=>{
  const kernel=new CadKernel(oc);
  const a=hold(cad.makeBox([0,0,0],[6,4,1])),b=hold(cad.makeBox([5,0,0],[8,4,2])),c=hold(cad.makeBox([0,0,3],[2,2,4]));
  kernel.activeShape=id=>({a,b,c})[id];
  const check=(u,v,expectation,probeXY)=>kernel.inspectFit(u,v,1e-5,1e-6,{expectation,probeXY});
  assert.equal(check('a','b','clearance').passes,false);
  assert.ok(Math.abs(check('a','b','allowOverlap').baseOverlapMm2-4)<1e-6);
  assert.equal(check('a','c','inFront',[1,1]).passes,false);
  assert.equal(check('c','a','inFront',[1,1]).passes,true);
  assert.equal(check('c','a','inFront',[4,3]).passes,null);
  kernel.dispose();
}));
test('suspended loft verifies shoulder area, cover and protected projection',()=>owned(hold=>{
  const root=hold(cad.makeSphere(1.5).translate([-5,0,1.6])),target=hold(cad.makeSphere(2.5).translate([0,0,2]));
  const p={stations:[[-5,0,2.6,1.2,1],[-4.05,.32,3.6,1.38,1.03],[-3,.7,4.45,1.55,1.1],[-2.1,.7,5,1.5,1.05],[-1.3,.72,5.2,1.32,.9]]
    .map(a=>({centerMm:a.slice(0,3),widthMm:a[3],thicknessMm:a[4]})),rootLengthMm:.68,tipLengthMm:.68,
    root:{sourceIndex:0,zone:{minMm:[-6.4,-1.3,1.4],maxMm:[-3.7,1.7,3.55]},minOverlapMm3:.15,maxOverlapMm3:6},
    coverage:[{sourceIndex:1,xyMm:[-1.55,.65],minGapMm:.1,maxGapMm:2.2}]};
  const result=hold(span([root,target],p,cad,oc));
  assert.equal(result.detailReport.volumeMm3,signedVolume(result,oc));
  assert.ok(result.detailReport.coverage[0].gapMm>.1);
  p.protectedXY=[{minMm:[-2,0],maxMm:[0,1]}];
  assert.throws(()=>span([root,target],p,cad,oc));
}));
test('local fillet stays on a single edge and refuses an excessive radius',()=>owned(hold=>{
  const base=hold(cad.makeBox([0,0,0],[12,8,4])),edges=base.edges.map(hold);
  const id=edges.findIndex(e=>[0,1].every(t=>{const [x,,z]=hold(e.pointAt(t)).toTuple();return x===12&&z===4;}));
  const next=hold(trim([base],{edgeIds:[id],radius:.6},cad,oc));
  assert.deepEqual(next.detailReport.expandedEdgeIds,[]);
  const [support]=next.detailReport.edges[0].supportFaceIds;
  assert.throws(()=>trim([base],{edgeIds:[id],radius:.6,protectedFaceIds:[support]},cad,oc),{code:'PROTECTED_FACE_CHANGED'});
  assert.ok(Math.abs(next.detailReport.removedVolumeMm3-8*.36*(1-Math.PI/4))<1e-6);
  assert.throws(()=>trim([base],{edgeIds:[id],radius:10},cad,oc));
}));
test('grouped cut accounts for each tool and refuses an empty or cancelled step',()=>owned(hold=>{
  const block=hold(cad.makeBox([0,0,0],[20,10,4])),a=hold(cad.makeCylinder(1,6,[3,3,-1])),b=hold(cad.makeCylinder(1,6,[15,4,-1]));
  const before=block.serialize();
  const result=hold(cut([block,a,b],{},cad,oc));
  assert.equal(result.detailReport.groups.length,2);
  assert.ok(Math.abs(result.detailReport.removedVolumeMm3-8*Math.PI)<1e-6);
  assert.throws(()=>cut([block,a,a],{},cad,oc),{code:'NO_MATERIAL_REMOVED'});
  assert.throws(()=>cut([block,a,b],{},cad,oc,phase=>{if(phase==='group-verified')throw Object.assign(Error('cancelled'),{code:'CANCELLED'});}),{code:'CANCELLED'});
  assert.equal(before,block.serialize());
}));
test('two independent loops can be bridged and sealed without moving the protected surface',()=>owned(hold=>{
  const ring=(r,center)=>hold(cad.assembleWire([hold(cad.makeCircle(r,center))]));
  const top=hold(cad.addHolesInFace(hold(cad.makeFace(ring(8,[0,0,4]))),[ring(3.4,[1,-.2,4])]));
  const inner=hold(cad.makeFace(ring(2,[1.5,.3,2.4])));
  const p={mode:'bridge',baseZ:0,edges:[1,0],reverseSecond:false,minGapMm:.5,maxGapMm:3,preserveMm:[[-5,0,4],[1.5,.3,2.4]]};
  const result=hold(patch([top,inner],p,cad,oc));
  assert.equal(result.detailReport.volumeMm3,signedVolume(result,oc));
  assert.equal(result.detailReport.freeEdges,0);
  assert.ok(result.detailReport.maxWitnessDriftMm<1e-5);
  assert.throws(()=>patch([top,inner],{...p,preserveMm:[[20,20,20]]},cad,oc));
}));
test('review rejects substituted artifacts and cannot approve screenshots or an incomplete chain',()=>{
  const files={},hash=bytes=>binaryHash(bytes).slice(7),artifacts={};
  for(const [kind,name,value] of [['image','view.png',Uint8Array.of(137,80,78,71,13,10,26,10)],['project','model.webcad',Buffer.from('project')],['step','model.step',Buffer.from('DATA;geometry')]]){
    files[name]=value;artifacts[kind]={sha256:hash(value),bytes:value.length};
  }
  assert.throws(()=>reviewStages(zipSync({'view.png':files['view.png']})));
  files['receipt.json']=Buffer.from(JSON.stringify({schema:2,sequence:1,stage:'parts',parentSha256:null,revision:1,caseId:'case',runId:'a',instanceFingerprint:'b',artifacts,
    snapshot:{bodies:[{solidCount:1},{solidCount:1}],operations:[{}]},geometryHash:artifacts.step.sha256,outcome:'verified',
    cold:{verified:true,projectSha256:artifacts.project.sha256},findings:{verified:true,stepSha256:artifacts.step.sha256,sections:[1],protections:[2],unresolved:[]}}));
  assert.equal(reviewStages(zipSync(files),{decision:'accept',note:'checked'}).disposition,'incomplete');
  assert.throws(()=>reviewStages(zipSync(files),{expectedChainHash:'0'.repeat(64)}),{code:'STALE_REFERENCE'});
  files['model.step']=Buffer.from('DATA;other');assert.throws(()=>reviewStages(zipSync(files)));
});
