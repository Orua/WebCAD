import test from 'node:test';
import assert from 'node:assert/strict';
import * as cad from 'replicad';
import {createKernel} from './freeform-exchange.mjs';
import {copyFaceOrigins,initializeFaceOrigins,orderedFuseWithFaceOrigins,originSignatures,restoreFaceOrigins} from '../src/modeling/face-origins.js';

function label(shape){
  initializeFaceOrigins(shape,{id:'base'});
  shape.faceOrigins.forEach((row,i)=>row.featureId+='-'+i);
  return shape;
}

function countExactBoxes(oc,run){
  // Preserve the Embind overload table when wrapping the OCCT entry point.
  const add=oc.BRepBndLib.AddOptimal;
  let calls=0;
  oc.BRepBndLib.AddOptimal=Object.assign(function(...args){calls++;return add.apply(this,args);},add);
  try{run();return calls;}finally{oc.BRepBndLib.AddOptimal=add;}
}

test('topology-identical clone keeps semantic origins and rejects coincident face keys',async()=>{
  const kernel=await createKernel(),owned=[],keep=value=>(owned.push(value),value);
  try{
    const source=keep(label(cad.makeCompound([cad.makeSphere(2),cad.makeSphere(1).translate([7,0,0])]))),copy=keep(source.clone());
    const expected=originSignatures(source);
    assert.equal(countExactBoxes(kernel.oc,()=>copyFaceOrigins(source,copy)),0);
    assert.deepEqual(originSignatures(copy),expected);
    assert.notEqual(copy.faceOrigins,source.faceOrigins);

    const box=keep(label(cad.makeBox([0,0,0],[4,4,4]))),sameArea=keep(box.clone());
    assert.equal(countExactBoxes(kernel.oc,()=>copyFaceOrigins(box,sameArea)),6);
    assert.deepEqual(sameArea.faceOrigins,box.faceOrigins);
    const duplicate=keep(label(cad.makeCompound([box.clone(),cad.deserializeShape(box.serialize())])));
    const twin=keep(duplicate.clone());
    copyFaceOrigins(duplicate,twin);
    assert.equal(twin.faceOrigins.length,12);
    assert.ok(twin.faceOrigins.every(row=>row===null));
    assert.ok(duplicate.faceOrigins.every(Boolean));

    const moved=keep(box.clone().translate([31,0,0]));
    copyFaceOrigins(box,moved);
    assert.deepEqual(moved.faceOrigins,Array(6).fill(null));
  }finally{owned.reverse().forEach(v=>v.delete());kernel.dispose();}
});

test('deferred origins are matched and exported in one pass, never by saved face ordinal',async()=>{
  const kernel=await createKernel();
  const source=label(cad.makeBox([0,0,0],[4,5,6])),target=cad.deserializeShape(source.serialize());
  try{
    const expected=originSignatures(source);
    const saved=expected.map(({key,origin})=>({origin,key:JSON.stringify(JSON.parse(key).map(x=>typeof x==='number'?x+1e-7:x))})).reverse();
    restoreFaceOrigins(target,saved,{defer:true});
    assert.equal(target.faceOrigins,undefined);
    let exported;
    assert.equal(countExactBoxes(kernel.oc,()=>{exported=originSignatures(target);}),6);
    assert.deepEqual(exported,expected);
    target.faceOrigins[1]={featureId:'new-id',role:'cap'};
    assert.equal(originSignatures(target)[1].origin.featureId,'new-id');
  }finally{source.delete();target.delete();kernel.dispose();}
});

test('ordered fusion reuses a clean OCCT construction and retains the explicit build for warnings',async()=>{
  const kernel=await createKernel(),proto=kernel.oc.BRepAlgoAPI_Fuse.prototype;
  const build=proto.Build;
  const a=label(cad.makeBox([0,0,0],[10,10,10]));
  const b=label(cad.makeBox([7,1,1],[12,6,6]));
  b.faceOrigins.forEach(row=>row.featureId='tool-'+row.featureId);
  let clean,repeated,calls=0;
  try{
    // Instrument the JS entry point. The two-operand native constructor still
    // builds a real fuse, including its generated / modified face histories.
    proto.Build=Object.assign(function(...args){calls++;return build.apply(this,args);},build);
    clean=orderedFuseWithFaceOrigins(a,b);
    assert.equal(calls,0);
    proto.HasWarnings=()=>true;
    repeated=orderedFuseWithFaceOrigins(a,b);
    assert.equal(calls,1);
    assert.equal(clean.serialize(),repeated.serialize());
    assert.deepEqual(clean.faceOrigins,repeated.faceOrigins);
    assert.ok(clean.faceOrigins.some(row=>row?.featureId?.startsWith('tool-')));
  }finally{
    delete proto.Build;
    delete proto.HasWarnings;
    repeated?.delete();clean?.delete();a.delete();b.delete();kernel.dispose();
  }
});
