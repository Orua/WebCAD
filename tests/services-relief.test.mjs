import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import init from 'replicad-opencascadejs';
import * as cad from 'replicad';
import {CadKernel} from '../src/cad-kernel.js';
import {exactProcessing} from '../src/modeling/exact-geometry.js';
import {prepareReliefSculpt} from '../src/relief-sculpt.js';
import {decodeProject,encodeProjectV3} from '../src/project-container.js';

test('local OCCT reconstructs layered cylinder contours, hole masks, sculpt and strokes',async()=>{
 const oc=await init({wasmBinary:await fs.readFile(new URL('../node_modules/replicad-opencascadejs/dist/replicad_single.wasm',import.meta.url))});
 const engine=new CadKernel(oc);
  const rectangle=(a,b,c,d)=>[[a,b],[c,b],[c,d],[a,d]],holes=[rectangle(-.28,-.1,-.16,.1)],params={faceId:0,point:[0,0,0],widthMm:6,heightMm:6,depthMm:.8,baseMm:.005,curveToleranceMm:.005,curvePolicy:'preserveTopology',compileLayers:'groupCompatible',layers:[{name:'support left',heightMm:.3,regions:[{outer:rectangle(-.4,-.4,0,.4),holes}]},{name:'support right',heightMm:.3,regions:[{outer:rectangle(.1,-.4,.4,.4)}]},{name:'detail',heightMm:.8,startHeightMm:.29,regions:[{outer:rectangle(-.35,-.3,-.05,.3),holes}]}]},context={documentId:'relief-service-test',documentInstanceId:'relief-service-instance',expectedRevision:3},base=[{id:'cylinder',op:'cylinder',params:{radius:20,height:10},refs:[]},{id:'source',op:'transform',params:{rx:-90,y:-5,z:-20},refs:['cylinder']}];
   const strokeParams={faceId:0,point:[0,0,0],widthMm:6,heightMm:6,depthMm:.3,baseMm:.005,curveToleranceMm:.005,curvePolicy:'preserveTopology',maskStrategy:'faceWithHolesExtrude',layers:[{name:'deep source stroke',heightMm:.3,mode:'engrave',strokes:[{points:[[-.2,0],[.2,0]],widthMm:.12}]},{name:'shallow branch',heightMm:.18,mode:'engrave',strokes:[{points:[[0,-.2],[0,.2]],widthMm:.12},{points:[[0,0],[.1,.1]],widthMm:.12}]}]};
 try{
   const doc={version:2,documentId:context.documentId,imports:{},features:base};
   const stock=await engine.rebuild(doc),volume=stock.bodies[0].volume;
   const cases=['faceWithHolesExtrude','cutHoleSolids'].map(maskStrategy=>({...params,maskStrategy}));
   for(const mode of ['raise','lower']){
   const originalParams={...params,layers:[{name:'uniform editable support',heightMm:.5,regions:[{outer:rectangle(-.4,-.4,.4,.4),holes}]}],maskStrategy:'faceWithHolesExtrude'},patch={id:'local-detail',domainMm:[-.5,-.5,.5,.5],samples:17,protectionMm:.03};
    const edit=prepareReliefSculpt(originalParams,[{mode,radiusMm:.15,amountMm:.1,points:[[0,0]]}],{layerIndex:0,patch});
    cases.push({...originalParams,...edit.params});
   }
   cases.push(strokeParams);
   const volumes=[];
   for(const p of cases){
     const feature={op:'relief',id:'relief',params:p,refs:['source']};
     const input=engine.activeShape('source'),before=input.serialize();
     const shape=exactProcessing(oc,cad,[input],feature);
     try{
       const result=cad.measureVolume(shape);
       assert.ok(p===strokeParams?result<volume:result>volume);
       assert.equal(before,input.serialize());
       volumes.push(result);
       assert.ok(shape.reliefReport.stages.some(s=>s.stage==='support-binding'));
     }finally{shape.delete();}
     assert.deepEqual(oc.FS.readdir('/webcad').sort(),['.','..']);
   }
   assert.ok(Math.abs(volumes[0]-volumes[1])<1e-5);
   assert.ok(volumes[2]>volumes[3]);
   const replay={...doc,version:3,features:[...base,{op:'relief',id:'relief',refs:['source'],params:cases[0],exactRecipe:'relief.compiled-contours-1.0'}]};
   const reopened=await engine.rebuild(await decodeProject(encodeProjectV3(replay)));
   assert.equal(reopened.bodies.length,1);
   assert.ok(Math.abs(reopened.bodies[0].volume-volumes[0])<1e-3);
 }finally{engine.dispose();}
});
