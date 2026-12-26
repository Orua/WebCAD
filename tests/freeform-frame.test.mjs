import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import * as cad from 'replicad';
import {createKernel,measureExact,reopenStep,surfaceEvidence} from './freeform-exchange.mjs';
import {normalizeOperationParams} from '../src/operation-registry.js';

test('35 x 25 frame keeps its smooth section through STEP and accepts a cross bore',async()=>{
  const kernel=await createKernel(),start=performance.now();
  try{
    const params=normalizeOperationParams('subdBody',{cage:{template:'irregularFrame'}});
    const {bodies}=await kernel.rebuild({version:2,features:[{id:'frame',op:'subdBody',params,refs:[]}],imports:{}});
    const buildMs=performance.now()-start;
    const frame=kernel.activeShape('frame'),before=measureExact(kernel,frame);
    const {conversion,finalSurfaceDeviation}=bodies[0].subdApproximation;
    assert.equal(conversion.exactPatchCount,64);
    assert.equal(conversion.fallbackReason,null);
    assert.equal(finalSurfaceDeviation.failedSamples,0);
    assert.ok(finalSurfaceDeviation.maxDeviation<1e-7);
    before.seams=surfaceEvidence(frame,before.edgeCount);
    const {data}=await kernel.export('step');
    const after=await reopenStep(data,{inspectSeams:true});
    for(const body of [before,after]){
      assert.ok(body.closed&&body.valid);
      assert.equal(body.solidCount,1);
      assert.equal(body.shellCount,1);
      assert.equal(body.faceCount,64);
      assert.equal(body.edgeCount,128);
      assert.ok(body.surfaces.every(t=>t==='BSPLINE_SURFACE'));
      assert.equal(body.seams.valid,1408);
      assert.equal(body.seams.missing,0);
      assert.ok(body.seams.gap<.01&&body.seams.angle<.1&&body.seams.curvature<.001);
      for(const [i,width] of [35,25].entries())assert.ok(Math.abs(body.bounds.max[i]-body.bounds.min[i]-width)<.01);
    }
    assert.ok(Math.abs(after.volume/before.volume-1)<1e-5);
    const drill=cad.makeCylinder(.6,10,[0,10.5,-2]);
    let cut;
    try{
      cut=frame.cut(drill);
      const bored=measureExact(kernel,cut);
      assert.ok(bored.valid&&bored.closed&&bored.solidCount===1);
      assert.ok(before.volume-bored.volume>2);
      assert.ok(bored.surfaces.includes('CYLINDRE'));
      const output=process.env.WEBCAD_FRAME_OUTPUT;
      if(output){
        fs.writeFileSync(path.join(output,'frame.step'),data,{flag:'wx'});
        fs.writeFileSync(path.join(output,'measurements.json'),JSON.stringify({before,after,bored,conversion,finalSurfaceDeviation,buildMs},null,2),{flag:'wx'});
      }
      console.log({buildMs,volume:before.volume,step:after.volume,cut:bored.volume,afterSeams:after.seams});
    }finally{cut?.delete();drill.delete();}
  }finally{kernel.dispose();}
});

test('the thick irregular frame sews in fitted mode with exact shared boundaries',async()=>{
  const kernel=await createKernel();
  const thick={template:'irregularFrame',widthMm:40,lengthMm:30,thicknessMm:10,sectionWidthMm:8};
  const thin={template:'irregularFrame',widthMm:35,lengthMm:25,thicknessMm:4,sectionWidthMm:4};
  async function build(cage,conversionMode){
    const params=normalizeOperationParams('subdBody',{cage,conversionMode,sampleDepth:3});
    const {bodies:[body]}=await kernel.rebuild({version:2,features:[{id:'frame',op:'subdBody',params,refs:[]}],imports:{}});
    const shape=kernel.activeShape('frame'),metrics=measureExact(kernel,shape);
    assert.ok(metrics.valid&&metrics.closed);
    assert.equal(metrics.solidCount,1);
    assert.equal(metrics.faceCount,64);
    assert.equal(metrics.edgeCount,128);
    return {metrics,report:body.subdApproximation};
  }
  try{
    for(const mode of ['fitted','exactRegular','adaptive']){
      const {metrics,report}=await build(thick,mode);
      assert.ok(Math.abs(metrics.volume-5198.7625)<.001,mode);
      assert.equal(report.finalSurfaceDeviation.failedSamples,0);
      assert.ok(report.finalSurfaceDeviation.maxDeviation<=report.fittingTolerance);
      if(mode==='fitted'){
        assert.equal(report.conversion.exactPatchCount,0);
        assert.equal(report.conversion.fittedPatchCount,64);
        assert.ok(report.conversion.initialSewing.freeEdges>0);
        assert.ok(report.conversion.seams.maxGapMm<1e-8);
        const after=await reopenStep((await kernel.export('step')).data,{inspectSeams:true});
        assert.ok(after.valid&&after.closed&&after.solidCount===1);
        assert.ok(Math.abs(after.volume-metrics.volume)<.001);
        assert.equal(after.seams.missing,0);
      }
    }
    const {metrics,report}=await build(thin,'fitted');
    assert.equal(report.conversion,undefined);
    assert.ok(Math.abs(metrics.volume-1015.207155)<.001);
    await build(thin,'adaptive');
  }finally{kernel.dispose();}
});
