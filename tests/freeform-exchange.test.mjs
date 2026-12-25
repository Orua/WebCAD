import test from 'node:test';
import assert from 'node:assert/strict';
import { SUBD_EXAMPLE } from '../src/subd-contract.js';
import { createKernel, measureExact, reopenStep } from './freeform-exchange.mjs';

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
