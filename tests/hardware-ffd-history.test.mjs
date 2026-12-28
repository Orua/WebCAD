import {CadKernel} from '../src/cad-kernel.js';
import {newFeaturePlacement,resolvePlacement,createReferenceSystem} from '../src/work-frame.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {createKernel,measureExact} from './freeform-exchange.mjs';
import {recordTimeline,validateTimeline,restoreTimeline} from '../src/document-timeline.js';
import {encodeProjectV4,decodeProject} from '../src/project-container.js';
import {createRecoverySaveQueue} from '../src/recovery-save-queue.js';
import {planAdjustableHardware} from '../docs/examples/adjustable-hardware.js';

const states=[[50,1],[60,1],[60,2]];
function design(width,dz){
  const {steps}=planAdjustableHardware('four-hole-plate',{width,depth:30,height:5,holeDiameter:4,margin:5});
  const system=createReferenceSystem();
  const features=steps.filter(s=>s.method==='add').map(({id,args})=>({
    id,op:args.op,params:args.params,placementExplicit:true,
    placement:resolvePlacement(newFeaturePlacement(args.placement,system,args.op),system,args.op,args.params),
    refs:args.refs.map(r=>r.$ref.split('.')[0])
  }));
  features.push({id:'stock',op:'box',params:{width:30,depth:20,height:4},refs:[]},
    {id:'moved',op:'deform',refs:['stock'],params:{kind:'ffd',
      lattice:{dims:[2,2,2],boundsMm:[[0,0,0],[30,20,4]]},
      displacements:[{i:1,j:1,k:1,dMm:[0,0,dz]}]}});
  return {version:4,documentId:'hardware-history',name:'hardware',features,imports:{}};
}

const near=(a,b)=>assert.ok(Math.abs(a-b)<=1e-4,`${a} vs ${b}`);
async function check(kernel,doc,[width,dz]){
  const built=await kernel.rebuild(doc);
  assert.equal(built.bodies.length,2);
  const plate=measureExact(kernel,kernel.activeShape('plate'));
  const moved=measureExact(kernel,kernel.activeShape('moved'));
  for(const m of [plate,moved]){
    assert.equal(m.solidCount,1);
    assert.ok(m.closed && m.valid);
  }
  near(plate.volume,(width*30-16*Math.PI)*5);
  near(plate.bounds.max[0],width);
  assert.equal(plate.surfaces.filter(s=>s==='CYLINDRE').length,4);
  near(moved.volume,2400+150*dz);
  near(moved.bounds.max[2],4+dz);
  return [plate,moved].map(({bounds,volume,faceCount})=>({bounds,volume,faceCount}));
}

async function readBack(bytes){
  const loaded=await decodeProject(bytes);
  validateTimeline(loaded);
  const ids=[loaded.timeline.baseId,...loaded.timeline.entries.map(entry=>entry.id)];
  assert.equal(ids.length,3);
  const kernel=await createKernel();
  try{
    for(const i of [2,0,1,2]){
      const doc=restoreTimeline(loaded,ids[i]);
      const fresh=design(...states[i]);
      assert.deepEqual(doc.features,fresh.features);
      const result=await check(kernel,doc,states[i]);
      // Replicad binds one OCCT module per process. Use an empty feature cache in that heap.
      const cold=new CadKernel(kernel.oc);
      try{assert.deepEqual(result,await check(cold,fresh,states[i]));}
      finally{cold.dispose();}
    }
    assert.throws(()=>restoreTimeline(loaded,'missing'));
  }finally{kernel.dispose();}
}

if(process.argv[2]==='--read-hardware-history'){
  const chunks=[];
  for await(const chunk of process.stdin)chunks.push(chunk);
  await readBack(new Uint8Array(Buffer.concat(chunks)));
}else test('autosaved recipe and FFD changes survive cold V4 timeline replay',async()=>{
  const kernel=await createKernel();
  let committed,bytes;
  const queue=createRecoverySaveQueue({capture:()=>committed,write:doc=>{bytes=encodeProjectV4(doc);}});
  try{
    for(const state of states){
      const next=design(...state);
      await check(kernel,next,state);
      if(committed)recordTimeline(committed,next);
      committed=next;
      queue.request();
    }
    await queue.flush();
  }finally{kernel.dispose();}
  assert.ok(bytes?.byteLength);
  const child=spawnSync(process.execPath,[fileURLToPath(import.meta.url),'--read-hardware-history'],
    {input:bytes,encoding:'utf8',timeout:90000});
  assert.equal(child.status,0,child.error?.message||child.stderr||child.stdout);
});
