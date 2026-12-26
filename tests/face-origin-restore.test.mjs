import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import init from 'replicad-opencascadejs';
import * as cad from 'replicad';
import {initializeFaceOrigins,originSignatures,restoreFaceOrigins} from '../src/modeling/face-origins.js';
test('geometry labels survive serialization rounding and reject ambiguous matches',async()=>{
  cad.setOC(await init({wasmBinary:fs.readFileSync(new URL('../node_modules/replicad-opencascadejs/dist/replicad_single.wasm',import.meta.url))}));
  const source=cad.makeBox([0,0,0],[10,8,6]),target=cad.deserializeShape(source.serialize());
  try{
    initializeFaceOrigins(source,{id:'base'});const signatures=originSignatures(source).map(row=>({...row,key:JSON.stringify(JSON.parse(row.key).map(v=>typeof v==='number'?v+1e-7:v))}));
    restoreFaceOrigins(target,signatures);assert.equal(target.faceOrigins.filter(row=>row?.featureId==='base').length,6);
    restoreFaceOrigins(target,[...signatures,{...signatures[0],origin:{featureId:'ambiguous'}}]);assert.equal(target.faceOrigins[0],null);
  }finally{source.delete();target.delete();}
});

test('intersection and push-pull own their result labels without changing retained inputs', async () => {
  const {createKernel, measureExact} = await import('./freeform-exchange.mjs');
  const kernel = await createKernel();
  const features = [
    {id:'block',op:'box',refs:[],params:{width:10,depth:8,height:5}},
    {id:'tool',op:'box',refs:[],params:{width:8,depth:9,height:4}},
    {id:'common',op:'intersect',refs:['block','tool'],params:{keepTools:true}}
  ];
  const run = () => kernel.rebuild({version:2,features,imports:{}},{headless:true});
  try {
    await run();
    const common = kernel.activeShape('common');
    const tool = kernel.activeShape('tool');
    assert.ok(tool.faceOrigins.every(row => row.featureId === 'tool'));
    assert.ok(common.faceOrigins.every(row => row.featureId === 'common'));
    const top = (await kernel.queryGeometry('common','face')).items.find(f => f.normal[2] > .99);
    features.push({id:'push',op:'faceExtrude',refs:['common'],params:{faceId:top.faceId,height:1}});
    await run();
    const push = kernel.activeShape('push');
    const metrics = measureExact(kernel,push);
    assert.ok(metrics.valid && metrics.closed && Math.abs(metrics.volume-320)<1e-7);
    assert.ok(push.faceOrigins.every(row => row.featureId === 'push'));
    assert.ok(kernel.activeShape('tool').faceOrigins.every(row => row.featureId === 'tool'));
    const saved = push.serialize();
    features[3].params.height = 0;
    await assert.rejects(run);
    assert.equal(kernel.activeShape('push').serialize(),saved);
  } finally { kernel.dispose(); }
});
