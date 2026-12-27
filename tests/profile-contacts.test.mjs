import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import init from 'replicad-opencascadejs';
import * as cad from 'replicad';
import {inspectProfileModel} from '../src/profile-inspection.js';
import {validateProfile,buildSketchProfile} from '../src/profile-model.js';
import {buildProfileOffset} from '../src/modeling/profiles/profile-offset.js';
import {validShape} from '../src/modeling/freeform/exact-input.js';

const oc=await init({wasmBinary:await readFile(new URL('../node_modules/replicad-opencascadejs/dist/replicad_single.wasm',import.meta.url))});
cad.setOC(oc);
function ring(entities){
  return {profileVersion:1,output:'face',entities,chains:[],
    loops:[{id:'outer',edges:entities.map(({id})=>({entityId:id,reversed:false}))}],
    regions:[{id:'region',outerLoopId:'outer',holeLoopIds:[]}]};
}
const polygon=pts=>ring(pts.map((startMm,i)=>({id:'e'+i,type:'line',startMm,endMm:pts[(i+1)%pts.length]})));
const neck=[[0,0],[10,0],[10,4],[16,4],[16,0],[26,0],[26,10],[16,10],[16,6],[10,6],[10,10],[0,10]];
const near=(a,b)=>assert.ok(Math.abs(a-b)<1e-6,a+' vs '+b);
const offset=(shape,distanceMm,output='face')=>buildProfileOffset(shape,{distanceMm,output,side:'inside',join:'intersection'},cad);

test('closed profiles locate overlap, T junction, shared vertex, zero edge and crossing before OCCT',()=>{
  for(const [kind,points,position] of [
    ['lineOverlap',[[0,0],[20,0],[10,0],[10,10],[0,10]],[15,0]],
    ['tJunction',[[0,0],[20,0],[20,10],[10,0],[0,10]],[10,0]],
    ['endpointTouch',[[0,0],[10,0],[5,5],[10,10],[0,10],[5,5]],[5,5]],
    ['zeroLength',[[0,0],[10,0],[10,0],[0,10]],[10,0]],
    ['selfIntersection',[[0,0],[10,10],[10,0],[0,10]],[5,5]],
  ]){
    const p=polygon(points),before=structuredClone(p);
    const {issues,summary}=inspectProfileModel(p),hit=issues.find(i=>i.kind===kind);
    assert.equal(summary.canMakeFace,false);
    assert.deepEqual(hit?.position,position,kind);
    assert.equal(hit.entityIds.length,kind==='zeroLength'?1:2);
    if(kind==='lineOverlap')near(hit.overlapMm,10);
    assert.throws(()=>validateProfile(p),{code:'PROFILE_INVALID'});
    assert.deepEqual(p,before);
  }
});

test('mixed rings check hole containment and distinguish shared arcs from complementary arcs',()=>{
  const arc={id:'a',type:'arc3',startMm:[5,0],midMm:[0,5],endMm:[-5,0]};
  const other={...arc,id:'b',startMm:arc.endMm,midMm:[0,-5],endMm:arc.startMm};
  const p=ring([arc,other]);
  assert.ok(inspectProfileModel(p).summary.canMakeFace);
  const duplicate=ring([arc,{...other,midMm:[3,4]}]);
  assert.ok(inspectProfileModel(duplicate).issues.some(i=>i.kind==='arcOverlap'));
  const hole={id:'h',type:'circle',diameterMm:2,centerMm:[0,0]};
  p.entities.push(hole);
  p.loops.push({id:'hole',edges:[{entityId:'h',reversed:false}]});
  p.regions[0].holeLoopIds.push('hole');
  assert.ok(inspectProfileModel(p).summary.canMakeFace);
  hole.centerMm=[10,0];
  const issue=inspectProfileModel(p).issues.find(i=>i.kind==='holeOutside');
  assert.deepEqual(issue.entityIds,['h']);assert.deepEqual(issue.position,[10,0]);
});

test('neck collapse and disconnected offsets reject every output without changing source',()=>{
  for(const x of [0,1000]){
    const p=polygon(neck.map(([u,v])=>[x+u,v-x]));
    const source=buildSketchProfile(p,cad),before=source.serialize();
    try{
      near(cad.measureArea(source),212);
      const narrow=offset(source,.999),safe=offset(source,.5);
      near(cad.measureArea(safe),169);
      assert.ok(validShape(narrow,oc));safe.delete();narrow.delete();
      for(const output of ['face','wire','band']){
        for(const [d,pattern] of [[1,/窄颈坍缩/],[1.001,/多片/],[1.2,/多片/]]){
          assert.throws(()=>offset(source,d,output),err=>err.code==='PROFILE_OFFSET_INVALID'&&pattern.test(err.message));
        }
      }
      assert.equal(source.serialize(),before);
    }finally{source.delete();}
  }
});

test('circle and translated filleted rectangle still offset to valid faces',()=>{
  for(const entity of [{id:'c',type:'circle',diameterMm:10,centerMm:[40,-25]},
    {id:'r',type:'roundedRectangle',originMm:[-70,150],widthMm:30,heightMm:20,cornerRadiusMm:4}]){
    const shape=buildSketchProfile(ring([entity]),cad);
    const result=offset(shape,1);
    try{
      assert.ok(validShape(result,oc));
      near(cad.measureArea(result),entity.type==='circle'?16*Math.PI:28*18-9*(4-Math.PI));
    }finally{result.delete();shape.delete();}
  }
});
