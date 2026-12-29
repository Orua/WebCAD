import test from 'node:test';
import assert from 'node:assert/strict';
import {createKernel} from './freeform-exchange.mjs';
import {createCommandService} from '../src/command-service.js';

test('read-only FFD and tap queries bind results to the original revision and face',async()=>{
  const kernel=await createKernel();
  const identity={sessionId:'s',documentId:'d',documentInstanceId:'i'};
  const bodyId='stock';
  const context={...identity,expectedRevision:1};
  const doc={version:4,imports:{},features:[{id:bodyId,op:'box',refs:[],params:{width:40,depth:30,height:10}}]};
  try{
    const {bodies}=await kernel.rebuild(doc);
    let revision=1,changeDuringRead=false;
    const api=createCommandService({
      snapshot:()=>({...identity,revision,kernelReady:true,bodies,features:doc.features}),
      query:async({bodyId,kind,filter})=>{
        const result=await kernel.queryGeometry(bodyId,kind,filter);
        if(changeDuringRead)revision++;
        return result;
      },
      execute:()=>assert.fail('read must not commit'),
    });
    const query=(kind,options={})=>api.queryGeometry({context,bodyId,kind,...options});
    const cage=await query('ffdControlEnvelope');
    assert.equal(cage.status,'read',JSON.stringify(cage));
    assert.ok(cage.pointCount>0 && cage.boundsMm[1][2]>=10);
    assert.equal((await query('ffdControlEnvelope',{limit:1})).error.code,'PARAM_SCHEMA_INVALID');
    const face=await query('face',{filter:{surfaceType:'plane',normal:{direction:[0,0,1]}},requireUnique:true});
    assert.equal(face.matchCount,1,JSON.stringify(face));
    const filter={selectionToken:face.selectionToken,threadSize:'M3',depthMm:4,point:[20,15,10]};
    const tap=await query('tapSchematic',{filter});
    assert.equal(tap.status,'read',JSON.stringify(tap));
    assert.equal(tap.materialChecked,false);
    assert.equal(tap.inward[2],-1);
    assert.equal(tap.pitchMm,.5);
    assert.equal(tap.boreDiameterMm,2.46);
    for(const [threadSize,pitch] of [['M2',.4],['M2.5',.45]]){
      const supported=await query('tapSchematic',{filter:{...filter,threadSize}});
      assert.equal(supported.pitchMm,pitch);
      assert.equal(supported.materialChecked,false);
    }
    for(const threadSize of ['M1.6','M4','M5','M6','M8','M10']){
      const unsupported=await query('tapSchematic',{filter:{...filter,threadSize}});
      assert.equal(unsupported.error.code,'PARAM_SCHEMA_INVALID');
      assert.equal(unsupported.error.path,'filter.threadSize');
      assert.match(unsupported.error.message,/M2、M2\.5、M3/);
    }
    assert.equal(revision,1);
    assert.equal((await query('tapSchematic',{filter:{...filter,depthMm:0}})).error.path,'filter.depthMm');
    assert.equal((await query('tapSchematic',{filter:{...filter,selectionToken:'expired'}})).error.code,'STALE_REFERENCE');
    changeDuringRead=true;
    const stale=await query('ffdControlEnvelope');
    assert.ok(stale.error&&!stale.boundsMm);
    assert.equal(doc.features.length,1);
  }finally{kernel.dispose();}
});
