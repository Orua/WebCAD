import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import init from 'replicad-opencascadejs';
import * as cad from 'replicad';
import {computeExact,convertImage,exactProcessing} from '../src/modeling/exact-geometry.js';
import {verifyLocalFit,sourceConvertLocal,sourceConvertWorkerParams} from '../src/services/relief-pipeline.js';
import {designCase} from './fixtures/relief-services/cases.mjs';

const oc=await init({wasmBinary:fs.readFileSync(new URL('../vendor/replicad-opencascadejs/dist/replicad_single.wasm',import.meta.url))});
cad.setOC(oc);
test('RGBA area average and machining filter reproduce reference height grid',()=>{
 const rgba=Uint8Array.from({length:64*64*4},(_,i)=>i%256);
 const params=sourceConvertWorkerParams({width:64,height:64,settings:{columns:33,rows:33,levels:{black:0,white:1},gamma:1,blurPx:0,invert:false},depthMm:1,machiningPrecisionMm:.05});
 assert.equal(convertImage(oc,rgba,params).grid.sha256,sourceConvertLocal(rgba,params).grid.sha256);
 assert.equal(oc.FS.analyzePath('/webcad/input.rgba').exists,false);
});
test('exact C++ recipes in a single browser heap release auxiliary BReps',()=>{
 for(const [op,params,volume] of [['union',{},1500],['cut',{},500],['deform',{kind:'scaleXYZ',scaleXYZ:[1.2,1,1]},1200],
   ['fillet',{radius:1,selector:{edgesNear:{pointMm:[0,0,5],radiusMm:.2,sharpOnly:true}}},1000-(1-Math.PI/4)*10]]){
   const s=cad.makeBox([0,0,0],[10,10,10]),t=cad.makeBox([5,0,0],[15,10,10]);
   let shape;
   try{
     shape=exactProcessing(oc,cad,[s,t],{op,params});
     assert.ok(Math.abs(cad.measureVolume(shape)-volume)<1e-7,op);
     assert.equal(oc.FS.analyzePath('/webcad/tool-0.brep').exists,false);
   }finally{shape?.delete();s.delete();t.delete();}
 }
});
const golden=JSON.parse(fs.readFileSync(new URL('./fixtures/relief-services/golden-design-33.json',import.meta.url))).cases;
for(const g of golden)test('browser fit, trim and validate '+g.name+' against recorded OCCT 7.8.1',()=>{
 const {params}=designCase(g.name);
 const disc=g.name==='disc',blank=disc?cad.makeCylinder(15,10):cad.makeBox([-15,-15,0],[15,15,20]);
 const tool=disc?cad.makeCylinder(3,12,[8,0,-1]):null;
 const input=disc?blank.cut(tool):blank;
 let output;
 try{
   output=computeExact(oc,cad,input,{operation:'reliefDesign',semanticVersion:'relief.design-fit-brep-1',
     strategy:'masked-bspline-face-replacement',params:{...params,faceIntent:params.faceIntent}});
   const {report}=output;
   assert.equal(report.reliefDesign.fit.controlDeltasSha256,g.controlDeltasSha256);
   assert.equal(verifyLocalFit(params,report).verified,true);
   assert.equal(report.validation.valid,true);
   assert.equal(report.validation.solidCount,1);
   assert.ok(Math.abs(cad.measureVolume(output.shape)-report.validation.volumeMm3)<1e-6);
 }finally{output?.shape.delete();if(disc)input.delete();tool?.delete();blank.delete();}
});
