import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import init from 'replicad-opencascadejs';
import * as cad from 'replicad';
import {buildBSplineSolid} from '../src/workbench/bspline-solid.js';
import {runWorkbenchScript} from '../src/workbench/runtime.js';
import {validateFlatBack} from '../src/workbench/flat-back.js';
import {WORKBENCH_RUNTIME_EXTENSIONS} from '../src/workbench/contracts.js';
cad.setOC(await init({wasmBinary:fs.readFileSync(new URL('../node_modules/replicad-opencascadejs/dist/replicad_single.wasm',import.meta.url))}));

const grid=()=>Array.from({length:7},(_,i)=>Array.from({length:5},(_,j)=>[i,j,3+i*j/8]));
const plan=(points,baseZ=0)=>runWorkbenchScript({type:'build',source:`
defineWorkbench({apiVersion:1,fields(){return []},build(v,cad){
  cad.output({key:'part',shape:cad.makeFlatBackSolid({points:${JSON.stringify(points)},baseZ:${baseZ}})});
}});`});

test('flat back is discoverable and survives JSON replay as one solid with one planar back',async()=>{
  assert.ok(WORKBENCH_RUNTIME_EXTENSIONS.some(x=>x.id==='cad.makeFlatBackSolid'));
  for(const points of [grid(),grid().reverse()]){
    const {outputs:[{net}]}=await plan(points,1);
    const body=buildBSplineSolid(cad,JSON.parse(JSON.stringify(net)));
    const faces=body.faces;
    try {
      assert.ok(body instanceof cad.Solid);
      assert.equal(faces.length,6);
      assert.equal(faces.filter(f=>f.geomType==='PLANE').length,1);
      assert.ok(Math.abs(cad.measureVolume(body)-66)<1e-6);
      const vertex=cad.makeVertex([1.5,2.5,3+1.5*2.5/8]);
      try{assert.ok(cad.measureDistanceBetween(body,vertex)<1e-6);}finally{vertex.delete();}
    } finally { faces.forEach(f=>f.delete());body.delete(); }
  }
});

test('bad grids fail before any geometry is made in the script or replay',async()=>{
  for(const mutate of [p=>p.pop()&&p.pop()&&p.pop()&&p.pop(),p=>p[0].pop(),p=>p[2][3][2]=0,
    p=>p[1][3]=p[0][2],p=>p[0][0][0]=Infinity,p=>p[2][1][0]=-2,p=>p.push(...Array(80).fill(p[0]))]){
    const points=grid();mutate(points);
    assert.throws(()=>validateFlatBack({points}),{code:'PARAM_SCHEMA_INVALID'});
    await assert.rejects(plan(points),{code:'PARAM_SCHEMA_INVALID'});
  }
});

test('valid input cells are rejected if spline interpolation folds between them',async()=>{
  const points=[0,1,1.01,2].map(x=>[0,1,2,3].map(y=>[x,y,3]));
  const {outputs:[{net}]}=await plan(points);
  assert.throws(()=>buildBSplineSolid(cad,net),error=>
    error.code==='PARAM_SCHEMA_INVALID' && /^points\[\d+\]\[\d+\]$/.test(error.path));
});

test('one smooth radial seam, a planar bottom and a closed curved side',async()=>{
  const rings=Array.from({length:10},(_,i)=>Array.from({length:36},(_,j)=>{
    const t=j*Math.PI/18;
    return [(i+1)*Math.cos(t),(i+1)*Math.sin(t),4-i*i/40];
  }));
  const source=pts=>"defineWorkbench({apiVersion:1,fields(){return []},build(v,cad){cad.output({key:'disk',shape:cad.makeRadialSolid({center:[0,0,4],rings:"+JSON.stringify(pts)+"})})}})";
  const {outputs:[{net}]}=await runWorkbenchScript({type:'build',source:source(rings)});
  const body=buildBSplineSolid(cad,net);
  const faces=body.faces;
  try{
    assert.equal(faces.length,3);
    assert.equal(faces.filter(f=>f.geomType==='PLANE').length,1);
    assert.ok(cad.measureVolume(body)>800);
    assert.ok(body instanceof cad.Solid);
  }finally{faces.forEach(f=>f.delete());body.delete();}
  await assert.rejects(runWorkbenchScript({type:'build',source:source(rings.map(r=>[...r,r[0]]))}),{code:'PARAM_SCHEMA_INVALID'});
  await assert.rejects(runWorkbenchScript({type:'build',source:source([...rings,rings[1]])}),{code:'PARAM_SCHEMA_INVALID'});
  rings[0][0][2]=3;
  await assert.rejects(runWorkbenchScript({type:'build',source:source(rings)}),{code:'PARAM_SCHEMA_INVALID'});
});

test('bridges trim only the facing ends and match both tangent planes',async()=>{
  const {bridgeGrids,validateBridge}=await import('../src/workbench/grid-bridge.js');
  const make=x=>Array.from({length:11},(_,i)=>Array.from({length:6},(_,j)=>[x+i,j,5+Math.abs(x+i-10)*.2+j*.1]));
  const grids=[make(0),make(10),make(20)],joins=[{before:.2,after:.15},{before:.28,after:.3}];
  const input={grids,joins};
  validateBridge(input,validateFlatBack);
  const pieces=bridgeGrids(input,validateFlatBack);
  assert.equal(pieces.length,5);
  assert.ok(Math.abs(pieces[0].poles.at(-1)[0][0]-8)<1e-8);
  assert.ok(Math.abs(pieces[2].poles[0][0][0]-11.5)<1e-8);
  for(let i=1;i<pieces.length;i++){
    const a=pieces[i-1].poles,b=pieces[i].poles;
    assert.deepEqual(a.at(-1),b[0]);
    for(let j=0;j<b[0].length;j++){
      const slope=(p,q)=>(p[2]-q[2])/(p[0]-q[0]);
      assert.ok(Math.abs(slope(a.at(-1)[j],a.at(-2)[j])-slope(b[1][j],b[0][j]))<1e-8);
    }
  }
  const source="defineWorkbench({apiVersion:1,fields(){return []},build(v,cad){cad.output({key:'ribbon',shape:cad.makeBridgedSolid("+JSON.stringify(input)+")})}})";
  const {outputs:[{net}]}=await runWorkbenchScript({type:'build',source});
  const body=buildBSplineSolid(cad,net),faces=body.faces;
  try{
    assert.equal(faces.length,18);
    assert.ok(body instanceof cad.Solid);
    assert.equal(faces.filter(f=>f.geomType==='PLANE').length,1);
  } finally {faces.forEach(f=>f.delete());body.delete();}
  assert.throws(()=>validateBridge({grids,joins:[]},validateFlatBack),{code:'PARAM_SCHEMA_INVALID'});
  grids[1][0][2][2]+=.5;
  assert.throws(()=>validateBridge(input,validateFlatBack),{code:'PARAM_SCHEMA_INVALID'});
});

test('radial attachments are separate for dry fit, and leave one bottom on assembly',async()=>{
 const ring=r=>Array.from({length:36},(_,i)=>[r*Math.cos(Math.PI*i/18),r*Math.sin(Math.PI*i/18),r<=2?4:3]);
 const input={center:[0,0,4],rings:[1,2,3,4].map(ring),attachments:[3,20].map(start=>({
   start,rows:[5,6,7,8,9,10].map(r=>ring(r).slice(start,start+7)),
 }))};
 const source=data=>"defineWorkbench({apiVersion:1,fields(){return []},build(v,cad){cad.output({key:'leaf',shape:cad.makeRimSolid("+JSON.stringify(data)+")})}})";
 for(const part of [0,1,2,undefined]){
   const {outputs:[{net}]}=await runWorkbenchScript({type:'build',source:source({...input,part})});
   const body=buildBSplineSolid(cad,net);
   const faces=body.faces;
   try{assert.ok(body instanceof cad.Solid);assert.equal(faces.filter(f=>f.geomType==='PLANE').length,1);}
   finally{faces.forEach(f=>f.delete());body.delete();}
 }
 input.attachments[1].start=4;
 await assert.rejects(runWorkbenchScript({type:'build',source:source(input)}),{code:'PARAM_SCHEMA_INVALID'});
});
