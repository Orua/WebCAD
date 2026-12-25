import test from 'node:test';
import assert from 'node:assert/strict';
import { normalizeOperationParams } from '../src/operation-registry.js';
import { SUBD_EXAMPLE } from '../src/subd-contract.js';
import { createKernel, measureExact, reopenStep } from './freeform-exchange.mjs';

test('public mirrored brushes reach a measured exact SubD and reject mixed contracts',async()=>{
  const flatten={mode:'flatten',centerMm:[10,-10,9],radiusMm:5,planeNormal:[0,0,1],strength:.4,mirror:{axis:'x'}};
  const pinch={mode:'pinch',centerMm:[9,-10,10],radiusMm:5,strength:.25,mirror:{axis:'x'},protectCreaseVertices:true};
  const params=normalizeOperationParams('subdBody',{...structuredClone(SUBD_EXAMPLE),brushes:[flatten,pinch],conversionMode:'exactRegular'});
  for(const brush of [{...pinch,strength:1.2},{...pinch,planeNormal:[1,0,0]},{...flatten,mode:'move'},{...pinch,mirror:{axis:'wrong'}}])
    assert.throws(()=>normalizeOperationParams('subdBody',{...params,brushes:[brush]}));
  const kernel=await createKernel();
  try{
    const result=await kernel.rebuild({version:2,features:[{id:'edited',op:'subdBody',params,refs:[]}],imports:{}});
    const {brushReport,conversion,finalSurfaceDeviation}=result.bodies[0].subdApproximation;
    assert.deepEqual(brushReport.map(b=>b.affectedControlPoints),[2,2]);
    assert.equal(conversion.fallbackReason,null);
    assert.equal(finalSurfaceDeviation.failedSamples,0);
    const before=measureExact(kernel,kernel.activeShape('edited'));
    const after=await reopenStep((await kernel.export('step')).data);
    assert.ok(after.valid&&after.closed);
    assert.equal(after.solidCount,1);
    assert.deepEqual(after.surfaces,before.surfaces);
    assert.ok(Math.abs(after.volume/before.volume-1)<1e-5);
    for(const side of ['min','max'])assert.ok(after.bounds[side].every((n,i)=>Math.abs(n-before.bounds[side][i])<.01));
  }finally{kernel.dispose();}
});

test('a brushed SubD survives STEP in a fresh OC instance as a closed curved solid', async () => {
  const kernel = await createKernel();
  const start = performance.now();
  try {
    const params = {...structuredClone(SUBD_EXAMPLE), brushes:[
      {mode:'move', centerMm:[10,10,10], radiusMm:6, deltaMm:[1,-0.5,2]}
    ]};
    await kernel.rebuild({version:2, features:[{id:'cage',op:'subdBody',params,refs:[]}], imports:{}});
    const buildMs = performance.now() - start;
    const before = measureExact(kernel, kernel.activeShape('cage'));
    const after = await reopenStep((await kernel.export('step')).data);
    const delta = ['min','max'].flatMap(side => before.bounds[side].map((n,i) => Math.abs(n-after.bounds[side][i])));
    const boundErrorMm = Math.max(...delta);
    const volumeRelativeError = Math.abs(after.volume-before.volume)/before.volume;
    console.log(JSON.stringify({before,after,boundErrorMm,volumeRelativeError,buildMs,rss:process.memoryUsage().rss}));
    for (const result of [before,after]) {
      assert.equal(result.valid,true);
      assert.equal(result.closed,true);
      assert.equal(result.solidCount,1);
      assert.equal(result.shellCount,1);
      assert.equal(result.faceCount,6);
      assert.equal(result.edgeCount,12);
      assert.ok(result.volume > 0 && result.area > 0);
      assert.ok(result.surfaces.every(type => /BSPLINE/.test(type)));
    }
    assert.deepEqual(after.surfaces,before.surfaces);
    assert.ok(boundErrorMm < 0.01);
    assert.ok(volumeRelativeError < 1e-5);
    assert.ok(Math.abs(after.area/before.area-1) < 1e-5);
  } finally {
    kernel.dispose();
  }
});
