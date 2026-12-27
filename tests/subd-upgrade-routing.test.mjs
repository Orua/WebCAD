import test from 'node:test';
import assert from 'node:assert/strict';
import {createKernel, measureExact, surfaceEvidence} from './freeform-exchange.mjs';
import {advancedFields} from '../src/advanced-tool-fields.js';
import {normalizeOperationParams, normalizeOperationPatch} from '../src/operation-registry.js';
import {subdEditValue} from '../src/ui/subd-template-fields.js';
import {resolveCage} from '../src/subd-templates.js';
import {SUBD_EXAMPLE} from '../src/subd-contract.js';
import {prepareCageEdit} from '../src/modeling/freeform-editor/prepare-cage.js';

const defaults = Object.fromEntries(advancedFields.subdBody.map(([name,,value])=>[name,value]));
const normalize = params => normalizeOperationParams('subdBody',params);
const flower = {template:'naturalFlower',shapeVersion:2};

test('creation defaults survive template materialization without changing old API and property values',()=>{
  assert.equal(defaults.conversionMode,'exactRegular');
  assert.equal(defaults.sampleDepth,4);
  const legacy = normalize({cage:SUBD_EXAMPLE.cage});
  assert.ok(!Object.hasOwn(legacy,'conversionMode')&&!Object.hasOwn(legacy,'sampleDepth'));
  assert.equal(subdEditValue(legacy,'conversionMode'),'fitted');
  assert.equal(subdEditValue(legacy,'sampleDepth'),5);
  assert.equal(subdEditValue(legacy,'fittingTolerance'),.02);
  assert.equal(subdEditValue(legacy,'sewingTolerance'),.02);
  const original = normalize({cage:{...flower,shapeVersion:1}});
  assert.equal(subdEditValue(original,'cage').shapeVersion,1);
  assert.notDeepEqual(resolveCage(original.cage),resolveCage(flower));
  assert.equal(original.conversionMode,'exactRegular');
  assert.equal(original.sampleDepth,4);
  for(const conversionMode of ['exactRegular','fitted','adaptive']){
    const params=normalize({...original,conversionMode,sampleDepth:3});
    const {patch}=prepareCageEdit({features:[{op:'subdBody',id:'f',params}],bodies:[]},
      {featureId:'f',selection:{vertexIds:[0]},edit:{kind:'move',deltaMm:[0,0,.01]}});
    const edited=normalizeOperationPatch('subdBody',params,patch);
    assert.equal(edited.conversionMode,conversionMode);
    assert.equal(edited.sampleDepth,3);
    assert.equal(edited.cage.faces.length,64);
    assert.equal(edited.cage.template,undefined);
  }
});

test('replaying one 64-face flower cage keeps the historic fitted seams and converts a new smooth cage exactly',async()=>{
  const kernel=await createKernel();
  const build=async params=>{
    const {bodies:[body]}=await kernel.rebuild({version:2,features:[{id:'f',op:'subdBody',params,refs:[]}],imports:{}});
    const shape=kernel.activeShape('f'),exact=measureExact(kernel,shape);
    assert.ok(exact.valid&&exact.closed&&exact.solidCount===1);
    const seams=surfaceEvidence(shape,exact.edgeCount);
    assert.equal(seams.valid,1408);
    assert.equal(seams.missing,0);
    return {seams,volume:exact.volume,summary:body.subdApproximation.conversionSummary};
  };
  try{
    const params=normalize({cage:resolveCage(flower),sampleDepth:defaults.sampleDepth,
      fittingTolerance:.02,sewingTolerance:.02,fitGrid:9});
    const legacy=await build(params);
    const fresh=await build({...params,conversionMode:defaults.conversionMode});
    const replay=await build({...params,conversionMode:'fitted'});
    assert.deepEqual(legacy,replay);
    assert.ok(Math.abs(legacy.seams.angle-15.71)<.01);
    assert.ok(fresh.seams.angle<.001);
    assert.deepEqual(legacy.summary,{actualMode:'fitted',exactPatchCount:0,fittedPatchCount:64});
    assert.deepEqual(fresh.summary,{actualMode:'exactRegular',exactPatchCount:64,fittedPatchCount:0});
    console.log({legacy,fresh});
    await assert.rejects(build({...params,sampleDepth:5}),/200000/);
  }finally{kernel.dispose();}
});

test('persistent creases retain the same fitted geometry under the new default',async()=>{
  const kernel=await createKernel();
  const cage={...SUBD_EXAMPLE.cage,creases:SUBD_EXAMPLE.cage.faces.flatMap(f=>f.flatMap((v,i)=>{
    const w=f[(i+1)%4];
    return v<w?[{edge:[v,w],sharpness:1}]:[];
  }))};
  try{
    const results=[];
    for(const conversionMode of ['fitted',defaults.conversionMode]){
      const params=normalize({...SUBD_EXAMPLE,cage,conversionMode});
      const {bodies:[body]}=await kernel.rebuild({version:2,features:[{id:'f',op:'subdBody',params,refs:[]}],imports:{}});
      const {conversion,conversionSummary}=body.subdApproximation;
      assert.equal(conversionSummary.actualMode,'fitted');
      if(conversionMode!=='fitted')assert.equal(conversion.fallbackReason,'persistent-crease');
      results.push(measureExact(kernel,kernel.activeShape('f')));
    }
    assert.deepEqual(results[0],results[1]);
  }finally{kernel.dispose();}
});
