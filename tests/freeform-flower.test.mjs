import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import * as cad from 'replicad';
import {createKernel, measureExact, reopenStep, surfaceEvidence} from './freeform-exchange.mjs';
import {createNaturalFlowerCage} from '../src/modeling/freeform-editor/natural-flower.js';
import {normalizeOperationParams} from '../src/operation-registry.js';

test('the four-petal ring is an editable, pierced, smooth STEP solid',async()=>{
  const kernel=await createKernel(),start=performance.now();
  const params=normalizeOperationParams('subdBody',{cage:createNaturalFlowerCage(),sampleDepth:4,conversionMode:'exactRegular'});
  const document={version:2,features:[{id:'flower',op:'subdBody',params,refs:[]}],imports:{}};
  try{
    const {bodies}=await kernel.rebuild(document);
    const buildMs=performance.now()-start;
    const shape=kernel.activeShape('flower'),before=measureExact(kernel,shape);
    const {conversion,finalSurfaceDeviation}=bodies[0].subdApproximation;
    const tool=cad.makeCylinder(1,10,[0,0,-2]);
    let common;
    try{
      common=shape.intersect(tool);
      const vertices=Array.from(cad.iterTopo(common.wrapped,'vertex'));
      try{assert.equal(vertices.length,0,'a diameter 2 mm probe clears the full height');}
      finally{vertices.forEach(v=>v.delete());}
    }finally{tool.delete();common?.delete();}
    before.seams=surfaceEvidence(shape,before.edgeCount);
    const {data}=await kernel.export('step');
    const after=await reopenStep(data,{inspectSeams:true});
    const measured={before,after,conversion,finalSurfaceDeviation,buildMs,rss:process.memoryUsage().rss};
    console.log(JSON.stringify(measured));
    const output=process.env.WEBCAD_FLOWER_OUTPUT;
    if(output){
      fs.writeFileSync(path.join(output,'flower.step'),data,{flag:'wx'});
      fs.writeFileSync(path.join(output,'measurements.json'),JSON.stringify(measured,null,2),{flag:'wx'});
    }
    assert.equal(conversion.exactPatchCount,64);
    assert.equal(conversion.fallbackReason,null);
    assert.equal(finalSurfaceDeviation.failedSamples,0);
    assert.ok(finalSurfaceDeviation.maxDeviation<1e-7);
    for(const result of [before,after]){
      assert.ok(result.closed&&result.valid);
      assert.equal(result.solidCount,1);
      assert.equal(result.shellCount,1);
      assert.equal(result.faceCount,64);
      assert.equal(result.edgeCount,128);
      assert.ok(result.surfaces.every(s=>s==='BSPLINE_SURFACE'));
      assert.equal(result.seams.valid,128*11);
      assert.equal(result.seams.missing,0);
      assert.ok(result.seams.gap<.01&&result.seams.angle<.1&&result.seams.curvature<.001);
      assert.ok(Math.abs(result.bounds.min[2])<.01);
      for(const [i,dimension] of [25,25,5.8].entries())
        assert.ok(Math.abs(result.bounds.max[i]-result.bounds.min[i]-dimension)<.01);
    }
    assert.ok(Math.abs(after.volume/before.volume-1)<1e-5);
    assert.ok(Math.abs(after.area/before.area-1)<1e-5);
  }finally{kernel.dispose();}
});
