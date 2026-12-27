import test from 'node:test';
import assert from 'node:assert/strict';
import {normalizeOperationParams} from '../src/operation-registry.js';
import {SUBD_EXAMPLE} from '../src/subd-contract.js';
import {prepareSubdDetail} from '../src/subd-detail.js';
import {makeCatmullClarkSampler,validateSubdCage} from '../src/subd-catmark.js';
import {prepareCageEdit} from '../src/modeling/freeform-editor/prepare-cage.js';
import {resolveCage} from '../src/subd-templates.js';
import {createKernel,measureExact,surfaceEvidence} from './freeform-exchange.mjs';

const offset = (parent,u=.5,v=.5,z=.5) => ({parent,u,v,deltaMm:[0,0,z]});
const layer = (...offsets) => ({enabled:true,offsets});
const normalize = params => normalizeOperationParams('subdBody',params);
const document = params => ({version:2,features:[{op:'subdBody',id:'body',params,refs:[]}],imports:{}});
const distance = (a,b) => Math.hypot(...a.map((v,k)=>v-b[k]));

test('one shared edge handle on a small closed cage, independent of face list order',()=>{
  const cage=validateSubdCage(SUBD_EXAMPLE.cage);
  const top=offset('4:5:6:7',.5,0),front=offset('0:1:5:4',.5,1);
  const source=structuredClone(cage);
  assert.equal(prepareSubdDetail(cage,layer(offset(top.parent,.5,0,0))).grid,undefined);
  const {grid,moved}=prepareSubdDetail(cage,layer(top));
  assert.equal(moved.size,1);
  assert.deepEqual(prepareSubdDetail(cage,layer(front)).grid,grid);
  assert.equal(grid.faces.length,24);
  assert.ok(grid.faces.every(face=>face.length===4));
  assert.ok([...grid.edgeFaces.values()].every(faces=>faces.length===2));
  const sampler=makeCatmullClarkSampler(cage,4,grid);
  const original=makeCatmullClarkSampler(cage,4);
  for(let i=0;i<=32;i++){
    const x=i/32;
    assert.ok(distance(sampler.limitVertex(1,x,0),sampler.limitVertex(2,x,1))<1e-12);
    assert.ok(distance(sampler.limitVertex(0,x,.5),original.limitVertex(0,x,.5))<1e-12);
  }
  assert.ok(sampler.limitVertex(1,.5,0)[2]-original.limitVertex(1,.5,0)[2]>.2);
  const reordered=validateSubdCage({...SUBD_EXAMPLE.cage,faces:SUBD_EXAMPLE.cage.faces.toReversed()});
  const replay=makeCatmullClarkSampler(reordered,4,prepareSubdDetail(reordered,layer(top)).grid);
  assert.ok(distance(replay.limitVertex(4,.5,0),sampler.limitVertex(1,.5,0))<1e-12);
  assert.throws(()=>normalize({...SUBD_EXAMPLE,detailLayer:layer(front,top)}),/共享控制点/);
  assert.throws(()=>normalize({...SUBD_EXAMPLE,detailLayer:layer(offset('4:5:6:8'))}),{code:'STALE_REFERENCE'});
  assert.throws(()=>normalize({...SUBD_EXAMPLE,detailLayer:layer({...top,u:.25})}));
  assert.throws(()=>normalize({...SUBD_EXAMPLE,detailLayer:layer(...Array(257).fill(top))}));
  assert.throws(()=>normalize({cage:{...SUBD_EXAMPLE.cage,faces:Array(65).fill([0,1,2,3])}}));
  assert.throws(()=>normalize({cage:{...SUBD_EXAMPLE.cage,vertices:Array(257).fill([0,0,0])}}));
  assert.deepEqual(cage,source);
});

test('base gestures preserve sparse detail, validate references and honor pins before brushes',()=>{
  const detailLayer=layer(offset('0:16:17:1'));
  const params=normalize({cage:{template:'naturalFlower'},detailLayer});
  const state=document(params);
  state.bodies=[];
  const original=structuredClone(state);
  const result=prepareCageEdit(state,{featureId:'body',pinnedVertexIds:[1],selection:{vertexIds:[0]},
    edit:{kind:'move',deltaMm:[0,0,.1],soft:{radiusMm:20}}});
  assert.deepEqual(result.detailLayer,detailLayer);
  assert.equal(result.weights[1],0);
  assert.deepEqual(result.patch.cage.vertices[1],resolveCage(params.cage).vertices[1]);
  assert.deepEqual(normalize({...params,...result.patch}).detailLayer,detailLayer);
  const stroke={mode:'move',deltaMm:[0,0,.1],centerMm:[0,0,0],radiusMm:30};
  const brush=prepareCageEdit(state,{featureId:'body',pinnedVertexIds:[1],edit:{kind:'brush',stroke}});
  assert.deepEqual(brush.detailLayer,detailLayer);
  assert.equal(brush.brushReport.protectedInRange,1);
  assert.deepEqual(state,original);
});

test('real B-spline solids use local spans on full 64-face cages, disable exactly, reject excess depth atomically',async()=>{
  const kernel=await createKernel();
  try {
    for(const template of ['naturalFlower','irregularFrame']){
      const base=normalize({cage:{template}});
      const build=async(detailLayer)=>{
        const params=detailLayer?normalize({...base,detailLayer}):base;
        const {bodies:[{subdApproximation:report}]}=await kernel.rebuild(document(params));
        const shape=kernel.activeShape('body'),exact=measureExact(kernel,shape);
        assert.ok(exact.closed&&exact.valid&&exact.solidCount===1&&exact.volume>0);
        assert.deepEqual(report.conversionSummary,{actualMode:'exactRegular',exactPatchCount:64,fittedPatchCount:0});
        assert.equal(report.finalSurfaceDeviation.failedSamples,0);
        assert.ok(report.finalSurfaceDeviation.maxDeviation<1e-7);
        return {exact,report};
      };
      const initial=await build();
      const zero=await build(layer(offset('0:16:17:1',.5,.5,0)));
      assert.deepEqual(zero.exact,initial.exact);
      const detailLayer=layer(offset('0:16:17:1'));
      const active=await build(detailLayer);
      assert.equal(active.report.detailLayer.movedCount,1);
      assert.equal(active.report.detailLayer.controlCount,256);
      assert.ok(active.exact.volume>initial.exact.volume);
      const shape=kernel.activeShape('body');
      const seams=surfaceEvidence(shape,active.exact.edgeCount);
      assert.equal(seams.valid,1408);
      assert.equal(seams.missing,0);
      assert.ok(seams.gap<.001&&seams.angle<.1&&seams.curvature<.001);
      await assert.rejects(kernel.rebuild(document({...base,detailLayer,sampleDepth:5})),/200000/);
      assert.equal(kernel.activeShape('body'),shape);
      await assert.rejects(kernel.rebuild(document({...base,detailLayer:layer(offset('0:1:2:3'))})),/引用已失效/);
      assert.equal(kernel.activeShape('body'),shape);
      const disabled=await build({...detailLayer,enabled:false});
      assert.deepEqual(disabled.exact,initial.exact);
      console.log(JSON.stringify({template,seams,volumes:[initial,zero,active,disabled].map(b=>b.exact.volume),
        detail:active.report.detailLayer,deviation:active.report.finalSurfaceDeviation.maxDeviation}));
    }
  }finally{kernel.dispose();}
});
