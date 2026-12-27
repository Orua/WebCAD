import test from 'node:test';
import assert from 'node:assert/strict';
import {normalizeOperationParams} from '../src/operation-registry.js';
import {prepareCageEdit} from '../src/modeling/freeform-editor/prepare-cage.js';
import {resolveCage} from '../src/subd-templates.js';
import {makeCatmullClarkSampler,validateSubdCage} from '../src/subd-catmark.js';
import {prepareSubdDetail} from '../src/subd-detail.js';
import {sampleDetailBand} from '../src/geometry/freeform-core/detail-protection.js';
import {formatSubdDetailReport} from '../src/ui/subd-detail-fields.js';
import {createKernel,measureExact} from './freeform-exchange.mjs';

const cage={template:'naturalFlower'};
const petal={index:2,liftMm:.5,curlMm:.18,deflectMm:.12,falloff:1};
const protect={centerHole:true,bottom:true,outline:true};
const layer={enabled:true,petals:[petal],protect};
const params=detailLayer=>normalizeOperationParams('subdBody',{cage,detailLayer});
const document=params=>({version:2,imports:{},features:[{id:'f',op:'subdBody',params,refs:[]}]});

test('petal adjustment is ordered, local, reversible, and uses separate rise, curl, deflection and falloff',()=>{
  const base=validateSubdCage(resolveCage(cage));
  const apply=petals=>prepareSubdDetail(base,{...layer,petals},'naturalFlower','exactRegular');
  const second={index:1,liftMm:-.2};
  assert.deepEqual(apply([second,petal]).grid.vertices,apply([petal,second]).grid.vertices);
  const sample=petals=>{
    const sampler=makeCatmullClarkSampler(base,3,apply(petals).grid);
    return (sector,u=1)=>sampler.limitVertex(sector,u,0);
  };
  const original=sample([]),curved=sample([petal]);
  assert.ok(curved(8)[2]-original(8)[2]>.3);
  for(const other of [0,4,12])assert.deepEqual(curved(other),original(other));
  const curl=sample([{index:2,curlMm:.4}]);
  assert.ok(curl(8,.5)[2]<original(8,.5)[2]&&curl(8)[2]>original(8)[2]);
  const deflect=sample([{index:2,deflectMm:.4}]);
  assert.ok(deflect(8,0)[1]<original(8,0)[1]-.2);
  const focused=sample([{...petal,falloff:3}]);
  assert.ok(focused(9)[2]<curved(9)[2]);
  assert.throws(()=>params({...layer,petals:[petal,petal]}),/不同的花瓣/);
  assert.throws(()=>params({...layer,petals:[{index:4}]}));
  assert.throws(()=>params({...layer,protect:{outlineSectors:[1]}}),/外轮廓/);
  assert.throws(()=>normalizeOperationParams('subdBody',{cage:{template:'irregularFrame'},detailLayer:layer}),{code:'STALE_REFERENCE'});
  assert.throws(()=>normalizeOperationParams('subdBody',{cage,detailLayer:layer,conversionMode:'fitted'}));
});

test('incomplete coverage distinguishes unavailable measurements from zero displacement',()=>{
  const band={start:1.75,end:2.25,axes:3,sectors:[8]};
  const partial=sampleDetailBand(band,(_,q,v)=>({distance:q===2&&v===0?NaN:0}));
  assert.deepEqual(partial.firstMissing,{sector:8,q:2,v:0});
  assert.equal(partial.samples,152);
  assert.equal(partial.missingSamples,1);
  assert.equal(partial.maxOffsetMm,0);
  assert.equal(partial.complete,false);
  const missing=sampleDetailBand(band,()=>({distance:null}));
  assert.equal(missing.samples,0);
  assert.equal(missing.missingSamples,153);
  assert.equal(missing.maxOffsetMm,null);
  assert.equal(missing.complete,false);
  const text=formatSubdDetailReport({enabled:true,movedCount:1,protection:{
    samples:152,maxOffsetMm:null,regions:{bottom:partial},remainingUnderside:missing}});
  assert.match(text,/接触带.*152\/153 点，缺样 1 点.*覆盖不足/);
  assert.match(text,/其余下侧.*0\/153 点，缺样 153 点，最大偏移 未测.*未验证整底/);
  const legacy=formatSubdDetailReport({enabled:true,movedCount:1,protection:{
    samples:153,maxOffsetMm:0,regions:{bottom:{samples:153,maxOffsetMm:0}}}});
  assert.match(legacy,/缺样 未知.*其余下侧.*未测/);
});

test('brushed base and soft move replay petal edits, protected surface violations roll back',async()=>{
  const kernel=await createKernel();
  try {
    const initial=params(layer);
    const edit=(current,input)=>prepareCageEdit({...document(current),bodies:[]},{featureId:'f',pinnedVertexIds:[1],...input});
    const soft=edit(initial,{selection:{vertexIds:[0]},edit:{kind:'move',deltaMm:[0,0,.01],soft:{radiusMm:5}}});
    const moved={...initial,...soft.patch};
    const brush=edit(moved,{edit:{kind:'brush',stroke:{mode:'move',deltaMm:[0,0,.01],centerMm:[0,0,0],radiusMm:35}}});
    const combined={...moved,...brush.patch};
    const result=await kernel.rebuild(document(combined));
    const {detailLayer:receipt,brushReport}=result.bodies[0].subdApproximation;
    assert.equal(brushReport[0].protectedInRange,1);
    assert.equal(receipt.protection.samples,8432);
    assert.ok(receipt.protection.maxOffsetMm<=.02);
    const {regions,remainingUnderside:rest,expectedSamples,missingSamples}=receipt.protection;
    assert.equal(receipt.protection.wholeUndersideVerified,false);
    assert.equal(expectedSamples,8432);
    assert.equal(missingSamples,0);
    assert.deepEqual(regions.bottom.range,[1.75,2.25]);
    assert.equal(regions.bottom.scope,'contact-band');
    assert.equal(regions.bottom.samples,2448);
    assert.ok(regions.bottom.complete&&regions.bottom.envelopeOffsetMm<=.02);
    assert.deepEqual(rest.range,[1,3]);
    assert.deepEqual(rest.excludedRange,regions.bottom.range);
    assert.equal(rest.samples,6528);
    assert.equal(rest.missingSamples,0);
    assert.equal(rest.scope,'diagnostic-only');
    assert.ok(rest.complete&&rest.maxOffsetMm>.02);
    assert.ok(rest.worst.q<1.75||rest.worst.q>2.25);
    assert.match(formatSubdDetailReport(receipt),/底面接触带.*2448\/2448.*其余下侧.*6528\/6528.*未验证整底/);
    assert.deepEqual(receipt.selectedPetals,[2]);
    const prior=kernel.activeShape('f'),before=measureExact(kernel,prior);
    assert.ok(before.valid&&before.closed&&before.solidCount===1);
    const violations=[];
    for(const [parent,deltaMm,key] of [
      // A bottom offset also reaches the inner guard with weight 1/9.
      // Isolate the bottom failure while keeping all three guards active.
      ['48:0:1:49',[0,0,.4],'中心孔'],['32:48:49:33',[0,0,.15],'底面接触带'],['16:32:33:17',[.4,0,0],'外轮廓']]){
      const detailLayer={enabled:true,protect:{...protect,outlineSectors:[0]},offsets:[{parent,u:0,v:0,deltaMm}]};
      await assert.rejects(kernel.rebuild(document(params(detailLayer))),error=>{
        violations.push(error.message);
        return error.message.includes(key)&&error.message.includes('0.02');
      });
      assert.equal(kernel.activeShape('f'),prior);
    }
    await assert.rejects(kernel.rebuild(document({...combined,cage:{template:'irregularFrame'}})),/花瓣引用已失效/);
    assert.equal(kernel.activeShape('f'),prior);
    assert.deepEqual(measureExact(kernel,prior),before);
    console.log(JSON.stringify({violations,protection:receipt.protection,brushReport}));
  }finally{kernel.dispose();}
});
