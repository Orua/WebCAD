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
