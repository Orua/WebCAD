import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import init from 'replicad-opencascadejs';
import {CadKernel} from '../src/cad-kernel.js';

test('point-direction thickness follows the first continuous material interval',async()=>{
  const oc=await init({wasmBinary:fs.readFileSync(new URL('../node_modules/replicad-opencascadejs/dist/replicad_single.wasm',import.meta.url))}),kernel=new CadKernel(oc);
  try{
    await kernel.rebuild({version:2,features:[{id:'box',op:'box',params:{width:10,depth:10,height:6},refs:[]}],imports:{}});
    const result=kernel.inspectThickness({bodyId:'box',point:[5,5,0],direction:[0,0,1]});
    assert.ok(Math.abs(result.thicknessMm-6)<1e-7);assert.deepEqual(result.exitPoint,[5,5,6]);
    const faces=(await kernel.queryGeometry('box','face',{})).items,bottom=faces.find(face=>Math.abs(face.center[2])<1e-8),top=faces.find(face=>Math.abs(face.center[2]-6)<1e-8);
    const between=kernel.inspectThickness({bodyId:'box',mode:'faces',faceAId:bottom.faceId,faceBId:top.faceId,point:[5,5,0]});
    assert.ok(Math.abs(between.thicknessMm-6)<1e-7);
    assert.throws(()=>kernel.inspectThickness({bodyId:'box',point:[5,5,0],direction:[0,0,-1]}),/未进入/);
    assert.throws(()=>kernel.inspectThickness({bodyId:'box',point:[5,5,-1],direction:[0,0,1]}),/真实边界/);
  }finally{kernel.dispose();}
});

test('two-face wall thickness accepts geometrically planar spline walls only when parallel',async()=>{
  const oc=await init({wasmBinary:fs.readFileSync(new URL('../node_modules/replicad-opencascadejs/dist/replicad_single.wasm',import.meta.url))});
  const kernel=new CadKernel(oc),rectangle=(x,y)=>[[-x,-y],[x,-y],[x,y],[-x,y]];
  try{
    await kernel.rebuild({version:2,features:[{id:'plug',op:'advancedLoft',refs:[],params:{
      ruled:true,sections:[{z:0,points:rectangle(3,1.4)},{z:18,points:rectangle(3,1.1)}],
    }}],imports:{}},{headless:true});
    const {items}=await kernel.queryGeometry('plug','face',{});
    const walls=items.filter(face=>face.geomType==='BSPLINE_SURFACE'&&Math.abs(face.normal?.[0])>.999999);
    const [left,right]=walls.sort((a,b)=>a.center[0]-b.center[0]);
    assert.equal(walls.length,2);
    const leftToRight={bodyId:'plug',mode:'faces',faceAId:left.faceId,faceBId:right.faceId,point:[-3,0,9]};
    const read=kernel.inspectThickness(leftToRight);
    assert.ok(Math.abs(read.thicknessMm-6)<1e-7);
    assert.ok(Math.hypot(...read.exitPoint.map((v,i)=>v-[3,0,9][i]))<1e-7);
    const tapered=items.find(face=>face.normal?.[1]>.999);
    assert.throws(()=>kernel.inspectThickness({...leftToRight,faceBId:tapered.faceId}),/两面不平行/);
  }finally{kernel.dispose();}
});
