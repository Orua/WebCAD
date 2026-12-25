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
