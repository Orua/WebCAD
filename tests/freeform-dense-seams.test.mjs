import test from 'node:test';
import assert from 'node:assert/strict';
import * as cad from 'replicad';
import {createKernel} from './freeform-exchange.mjs';
import {difficult,verifyTemplate} from './freeform-dense-exchange.mjs';
import {measureDenseSeams} from '../src/geometry/freeform-core/dense-seams.js';

test('requested orders, designed creases, open boundaries and invalid edge subsets remain distinct',async()=>{
  const kernel=await createKernel(),box=cad.makeBox([0,0,0],[3,4,5]),faces=box.faces;
  try{
    const report=measureDenseSeams(box,cad,{intentionalEdgeIds:[0,3]});
    assert.equal(report.all.validSamples,12*51);
    assert.equal(report.creases.validSamples,102);
    assert.equal(report.creases.maxAngleDeg,null);
    assert.equal(report.creases.maxCurvatureDeltaPerMm,null);
    assert.equal(report.smooth.validSamples,510);
    assert.equal(report.smooth.maxAngleDeg,90);
    const position=measureDenseSeams(box,cad,{continuity:'G0',edgeIds:[2]}).all;
    assert.ok(position.measurementComplete&&position.maxGapMm<1e-9);
    assert.equal(position.maxAngleDeg,null);
    assert.equal(position.maxCurvatureDeltaPerMm,null);
    const normals=measureDenseSeams(box,cad,{continuity:'G1',edgeIds:[2]}).all;
    assert.equal(normals.maxAngleDeg,90);
    assert.equal(normals.maxCurvatureDeltaPerMm,null);
    const sheet=measureDenseSeams(faces[0],cad);
    assert.equal(sheet.all.missingSamples,4*51);
    assert.equal(sheet.all.measurementComplete,false);
    assert.equal(sheet.all.maxGapMm,null);
    for(const opts of [{edgeIds:[]},{edgeIds:[0,0]},{edgeIds:[0],intentionalEdgeIds:[1]},{samples:7},{continuity:'G3'}])
      assert.throws(()=>measureDenseSeams(box,cad,opts),RangeError);
  }finally{faces.forEach(f=>f.delete());box.delete();kernel.dispose();}
});

test('non-finite D2 cannot certify curvature or discard the available G1 witnesses',async()=>{
  const kernel=await createKernel(),box=cad.makeBox([0,0,0],[3,4,5]);
  const runtime=Object.create(kernel.oc);
  runtime.BRepAdaptor_Surface=function(...args){
    const surface=new kernel.oc.BRepAdaptor_Surface(...args);
    const d2=surface.D2.bind(surface);
    surface.D2=(...params)=>{
      d2(...params);
      params[5].SetX(Infinity);
    };
    return surface;
  };
  try{
    const probe={...cad,getOC:()=>runtime};
    const report=measureDenseSeams(box,probe,{edgeIds:[0]}).all;
    assert.equal(report.normalSamples,51);
    assert.equal(report.missingSamples,51);
    assert.equal(report.maxCurvatureDeltaPerMm,null);
    assert.equal(report.measurementComplete,false);
    assert.equal(report.maxAngleDeg,90);
    assert.ok(measureDenseSeams(box,probe,{edgeIds:[0],continuity:'G1'}).all.measurementComplete);
  }finally{box.delete();kernel.dispose();}
});

for(const template of difficult)test(template+' 51-point sewn and fresh STEP process measurements',async()=>{
  const coarse=await verifyTemplate(template,'exactRegular',9);
  const dense=await verifyTemplate(template,'exactRegular',17);
  for(const stage of ['before','after']){
    assert.ok(coarse[stage].denseSeams.all.maxAngleDeg>.3);
    assert.ok(dense[stage].denseSeams.all.maxAngleDeg<=.3);
  }
});
