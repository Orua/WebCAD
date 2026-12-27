import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {classifyComplexity,EXECUTION_POLICY} from '../src/services/execution-router.js';
import {patternComplexity} from '../src/services/execution-context.js';
import {listOperations} from '../src/operation-registry.js';
import {operationRoutingClass} from '../src/operation-contracts.js';
const ring=n=>Array.from({length:n},(_,i)=>[i,0]);
const matrix=(n,m)=>Array.from({length:n},()=>Array(m).fill(0));
test('every registered operation belongs to one browser policy, including large inputs',()=>{
 assert.equal(EXECUTION_POLICY.executor,'browser-worker');
 assert.equal(EXECUTION_POLICY.geometryUploads,false);
 assert.ok(Object.isFrozen(EXECUTION_POLICY.thresholds));
 for(const card of listOperations()){
   assert.ok(['bounded-mesh','local-only'].includes(operationRoutingClass(card.id)),card.id);
   const load=classifyComplexity({operation:card.id,source:{faces:5000,bytes:256*1024*1024}});
   assert.equal(load.executor,undefined);
 }
});
test('no server scheduler or request path in modeling entry points',()=>{
 for(const path of ['main.js','cad-kernel.js','cad-worker.js','page-api.js','services/relief-pipeline.js','modeling/exact-geometry.js']){
  const source=fs.readFileSync(new URL('../src/'+path,import.meta.url),'utf8');
  assert.doesNotMatch(source,/compileRemoteFeature|servicesClient|chooseExecutor|compute\/jobs|cadservices|recoverServicesJob|allowGeometryUploads/);
 }
});
test('patternComplexity aggregates actual layers, holes, stroke vertices and sculpt lattices',()=>{
 const params={layers:[
  {regions:[{outer:ring(4),holes:[ring(3)]}],strokes:[{points:ring(5)}],values:matrix(4,4),sculpt:{deltaMm:matrix(4,4)}},
  {regions:[{outer:ring(6),holes:[]}],strokes:[{points:ring(4)}],localPatches:[{deltaMm:matrix(7,7)}]}
 ]};
 assert.deepEqual(patternComplexity({params}),{regions:2,holes:1,layers:2,vertices:22,strokes:2,gridPoints:65});
 assert.deepEqual(patternComplexity(),{regions:0,holes:0,layers:0,vertices:0,strokes:0,gridPoints:0});
 assert.deepEqual(patternComplexity({params:{regions:[{outer:ring(3),holes:[ring(3)]}],strokes:[{points:ring(2)}],values:matrix(4,5)}}),
  {regions:1,holes:1,layers:0,vertices:8,strokes:1,gridPoints:20});
 const layered={layers:Array.from({length:3},()=>({regions:[{outer:ring(43)}]}))};
 const classified=classifyComplexity({operation:'relief',params:layered,pattern:{regions:0,vertices:0}});
 assert.equal(classified.input.contourVertices,129);assert.ok(classified.reasons.includes('relief-layered-contours'));
 assert.equal(classifyComplexity({operation:'relief',params:{sculpt:{deltaMm:matrix(32,32)}}}).complex,true);
});
