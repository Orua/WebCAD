import test from 'node:test';
import * as cad from 'replicad';
import {queryShapeGeometry} from '../src/geometry-query.js';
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

test('two unequal inner boundaries retain their perimeter and position through STEP', async () => {
  const kernel = await createKernel();
  const owned = [];
  const hold = item => (owned.push(item), item);
  try {
    const wire = (drawing, origin) => hold(hold(drawing).sketchOnPlane('XY', origin)).wire;
    const outer = wire(cad.drawRectangle(30, 20), [0, 0, 0]);
    const a = hold(wire(cad.drawCircle(2), [-7, 2, 0]).clone().flipOrientation());
    const b = hold(wire(cad.drawCircle(3), [5, -1, 0]).clone().flipOrientation());
    const face = hold(cad.makeFace(outer, [a,b]));
    const query = queryShapeGeometry(face, kernel.oc, 'face').items[0];
    assert.equal(query.wireCount, 3);
    assert.equal(query.innerLoopCount, 2);
    const rim = queryShapeGeometry(face, kernel.oc, 'edge', {onFaceId:0,loopIndex:query.outerLoopIndex});
    assert.equal(rim.matchCount, 4);
    assert.ok(rim.items.every(edge => edge.curveType === 'line'));
    const bytes = new Uint8Array(await cad.exportSTEP([{shape:face}]).arrayBuffer());
    const reopened = await reopenStep(bytes, {inspectLoops:true});
    assert.ok(reopened.valid && Math.abs(reopened.area - (600-13*Math.PI)) < 1e-6);
    assert.equal(reopened.faceLoops.length, 1);
    const loops = reopened.faceLoops[0];
    assert.ok(loops.every(loop => loop.closed));
    assert.equal(loops.filter(loop => loop.outer).length, 1);
    const holes = loops.filter(loop => !loop.outer).sort((l,r) => l.lengthMm-r.lengthMm);
    assert.equal(holes.length, 2);
    for (const [i,x,y,radius] of [[0,-7,2,2],[1,5,-1,3]]) {
      const {lengthMm,bounds:[min,max]} = holes[i];
      assert.ok(Math.abs(lengthMm - 2*Math.PI*radius) < 1e-6);
      assert.ok(Math.abs((min[0]+max[0])/2-x)<1e-6 && Math.abs((min[1]+max[1])/2-y)<1e-6);
    }
  } finally {
    owned.reverse().forEach(item => item.delete?.());
    kernel.dispose();
  }
});
