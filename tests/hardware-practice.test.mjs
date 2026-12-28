import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import init from 'replicad-opencascadejs';
import {createPageAPI} from '../src/page-api.js';
import {createCommandService} from '../src/command-service.js';
import {CadKernel} from '../src/cad-kernel.js';
import {createReferenceSystem} from '../src/work-frame.js';
import {runHardwarePractice} from '../docs/examples/hardware-practice.js';

test('complete practice batches pass the public API with exact kernel geometry and explicit source visibility',async()=>{
  const oc=await init({wasmBinary:fs.readFileSync(new URL('../node_modules/replicad-opencascadejs/dist/replicad_single.wasm',import.meta.url))});
  const kernel=new CadKernel(oc);kernel.quality='draft';
  const identity={sessionId:'practice-session',documentId:'practice-document',documentInstanceId:'practice-instance'};
  let document={version:2,features:[],imports:{},referenceSystem:createReferenceSystem()},bodies=[],revision=0,view;
  const hidden=new Set();
  // A minimal in-memory document host exercises the real page/batch/command
  // validators and BREP kernel. It intentionally has no renderer or disk save.
  const service=createCommandService({allowAdvisory:true,
    snapshot:()=>({...identity,revision,documentName:'Hardware practice',features:structuredClone(document.features),bodies:structuredClone(bodies),
      selectedIds:[],selectedTopology:null,busy:false,kernelReady:true,dirty:revision>0,preview:false,referenceSystem:document.referenceSystem}),
    execute:async(command,args)=>{
      if(command==='add_feature'){
        const feature={id:'practice-'+(document.features.length+1),...args};
        const next={...document,features:[...document.features,feature]},result=await kernel.rebuild(next);
        document=next;bodies=result.bodies.map(body=>({id:body.id,name:body.name,bounds:body.bounds,volume:body.volume,solidCount:body.solidCount,
          faceCount:body.faceGroups.length,edgeCount:body.edges.length,hidden:hidden.has(body.id)}));
      }else{
        assert.equal(command,'editor_action');assert.equal(args.action,'body.visibility');
        for(const id of args.values.bodyIds){if(args.values.visible)hidden.delete(id);else hidden.add(id);}
        bodies=bodies.map(body=>({...body,hidden:hidden.has(body.id)}));
      }
      revision++;
    },
  });
  const api=createPageAPI({buildId:'test',state:()=>service.getState({sessionId:identity.sessionId,include:['summary','features','bodies']}),
    display:()=>({status:'not_rendered'}),execute:input=>service.execute(input),measure:input=>input.kind==='region'?kernel.measureRegion(input.bodyId,input.minMm,input.maxMm):kernel.measure(input.bodyId,input.kind,input.topologyId),
    view:async input=>{view=input;},files:()=>{throw new Error('Practice must not export files');},confirmSaved:()=>{throw new Error('Practice must not claim a save');}});
  try{
    const result=await runHardwarePractice(api);
    assert.equal(result.status,'completed',JSON.stringify(result));
    assert.equal(result.saved,false);assert.equal(revision,10);assert.equal(document.features.length,8);
    assert.deepEqual(result.receipts.map(r=>r.results.length),[5,8]);
    assert(result.receipts.every(r=>r.displayMatchesContext===false),'headless geometry does not establish rendering');
    assert.equal(hidden.size,4);assert.equal(view.direction,'iso');
    const visible=bodies.filter(body=>!body.hidden);assert.equal(visible.length,2);
    assert(visible.every(body=>body.solidCount===1&&body.volume>0));
    const measured=result.receipts.map(r=>r.results.find(step=>step.id.endsWith('Measure')).result);
    const near=(a,b)=>assert(Math.abs(a-b)<1e-5,`${a} != ${b}`);
    near(measured[0].bounds.max[0]-measured[0].bounds.min[0],32);near(measured[0].bounds.max[1]-measured[0].bounds.min[1],18);
    near(measured[0].volume,9855.13426640911);near(measured[1].volume,12458.66250666191);
    near(measured[1].bounds.max[2]-measured[1].bounds.min[2],32);
  }finally{kernel.dispose();}
});

import {exerciseAdjustableHardware} from './adjustable-hardware-cases.mjs';

test('seven adjustable hardware chains rebuild, reopen, export and restore', async()=>{
  const oc=await init({wasmBinary:fs.readFileSync(new URL('../node_modules/replicad-opencascadejs/dist/replicad_single.wasm',import.meta.url))});
  await exerciseAdjustableHardware(oc);
});

import {adjustableHardware} from '../docs/examples/adjustable-hardware.js';
import {findRecipeRecovery,selectAdjustableHardware} from '../docs/examples/adjustable-hardware-guide.js';
import {KNOWLEDGE_ROUTES} from '../src/agent-knowledge.js';
import {readDocs} from '../src/page-api-docs.js';

test('adjustable hardware recipe discovery, semantic selection and stop conditions',()=>{
  const questions=[
    ['板上四角钻四个通孔，边距相同','矩形底板的四个角孔'],
    ['衬套同轴两档，顶端平底沉孔','轴套带一个台阶孔和中央通孔'],
    ['圆盘的节圆均布六个通孔','圆法兰按 PCD 定位八孔'],
    ['圆角铭牌开长圆通槽','板子四角圆角，做腰形通孔'],
    ['等壁开口盒底部做泄水孔','方盆要底部中心排水'],
    ['圆线 D扣 上半圆，下方用直杆','圆截面半圆框，底边用直弦相交'],
    ['闭合环的线径从东侧到西侧渐粗','整圈圆环粗细变化，线径两侧对称'],
  ];
  const negatives=[
    ['四角有四个盲孔的板',0],['轴套顶部锥形埋头孔',1],
    ['圆法兰均布孔',2],['圆角牌上开竖直槽',3],
    ['开口盒做侧排水',4],['圆线 D 扣用直弦与半圆相切',5],['闭合等径圆线环',6],
  ];
  const records=[];
  const recipes=Object.entries(adjustableHardware);
  for(const [index,[id,recipe]] of recipes.entries()){
    const route=KNOWLEDGE_ROUTES.find(r=>r.id=== 'modeling.recipe.'+id);
    assert.equal(route.readFirst,'recipes.'+id);
    assert.match(JSON.stringify(readDocs({docId:route.readFirst})),/runAdjustableHardware/);
    for(const query of questions[index]){
      const result=selectAdjustableHardware(query,recipe.params);
      assert.equal(result.status,'ready',query);
      assert.equal(result.id,id,query);
      assert(result.steps.some(step=>step.method==='add'));
      records.push({query,id,status:result.status});
    }
  }
  for(const [query,index] of negatives){
    const result=selectAdjustableHardware(query,index===2?{}:recipes[index][1].params);
    assert(['unmatched','needs-input'].includes(result.status),query);
    assert.equal(result.steps,undefined);
    records.push({query,status:result.status});
  }
  const failures=[
    [{code:'PROFILE_CONSTRAINT_UNSUPPORTED'},'constrained-rounding'],
    [{code:'STALE_REFERENCE'},'stale-support'],
    [{code:'GEOMETRY_INVALID',recipe:'straight-chord-d-buckle',step:'crown'},'d-sweep'],
    [{recipe:'variable-wire-ring',diameterSpread:0,targetSpread:2},'constant-ring'],
    [{code:'NO_MATERIAL_REMOVED'},'empty-drill'],
    [{code:'PROFILE_INVALID',message:'环的相邻端点未闭合'},'open-section'],
  ];
  for(const [failure,id] of failures){
    const recovery=findRecipeRecovery(failure);
    assert.equal(recovery.id,id);
    assert(recovery.keep&&recovery.repair&&recovery.verify&&recovery.stop);
    assert.match(JSON.stringify(readDocs({docId:'api.modeling.problems.recipe-recovery'})),new RegExp(id));
    records.push({failure,id,stop:recovery.stop});
  }
  if(process.env.WEBCAD_HARDWARE_EVIDENCE){
    fs.writeFileSync(process.env.WEBCAD_HARDWARE_EVIDENCE+'/routing.json',JSON.stringify(records,null,2));
  }
});
