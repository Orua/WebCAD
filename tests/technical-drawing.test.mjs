import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import init from 'replicad-opencascadejs';
import * as cad from 'replicad';
import {createTechnicalDrawing,layoutDrawing} from '../src/drawing/technical-drawing.js';
import {drawingSVG,drawingPDF,drawingDXF} from '../src/drawing/drawing-export.js';
import {parseDxf} from '../src/vector-import.js';
cad.setOC(await init({wasmBinary:fs.readFileSync(new URL('../node_modules/replicad-opencascadejs/dist/replicad_single.wasm',import.meta.url))}));
test('true HLR views and section retain source and identify dimensions on a plate with two holes',()=>{
 const box=cad.makeBox([0,0,0],[30,20,5]),h1=cad.makeCylinder(3,10,[8,10,-2]),h2=cad.makeCylinder(2,10,[22,10,-2]),s1=box.cut(h1),shape=s1.cut(h2),before=shape.serialize();
 try{const result=createTechnicalDrawing([shape],{sections:[{plane:'XZ',offset:10}]});assert(shape.serialize()===before,'source BREP changed');assert.equal(result.views.length,4);assert(result.views[0].curves.some(c=>c.hidden));assert(result.dimensions.some(d=>d.kind==='diameter'&&Math.abs(d.valueMm-6)<1e-5));assert(result.dimensions.some(d=>Math.abs(d.valueMm-30)<1e-5));
  const scene=layoutDrawing(result,{title:'双孔板 / Plate'}),dxf=drawingDXF(scene),entities=parseDxf(dxf);assert(entities.length>30);assert(entities.some(e=>e.type==='CIRCLE'&&e.radius===3));assert(entities.some(e=>e.type==='CIRCLE'&&e.radius===2));assert(drawingPDF(scene).slice(0,8).toString().length>0);
  fs.mkdirSync('agent/output/quick-workbench-20261002',{recursive:true});for(const [ext,data]of [['svg',drawingSVG(scene)],['pdf',drawingPDF(scene)],['dxf',dxf],['json',JSON.stringify(result,null,2)]])fs.writeFileSync(`agent/output/quick-workbench-20261002/two-hole-plate.${ext}`,data);
 }finally{[shape,s1,h1,h2,box].forEach(s=>s.delete());}
});

test('a visible drawing edge takes precedence over a coincident hidden edge',()=>{
 const box=cad.makeBox([0,0,0],[24,21,16]),sphere=cad.makeSphere(4.5).translate([12,10.5,8]);
 const body=box.cut(sphere),lineKey=({a,b})=>[a,b].map(point=>point.map(v=>Math.round(v*1e6)).join(',')).sort().join('|');
 try{
  const options={projection:'third',sections:[{plane:'YZ',offset:12}]};
  const hidden=createTechnicalDrawing([body],{...options,hiddenLines:true});
  const visible=createTechnicalDrawing([body],{...options,hiddenLines:false});
  for(const [i,view] of hidden.views.entries()){
   const solid=view.curves.filter(curve=>!curve.hidden);
   const outlines=new Set(solid.filter(curve=>curve.kind==='line').map(lineKey));
   assert.deepEqual(solid,visible.views[i].curves);
   assert.equal(view.curves.filter(curve=>curve.hidden&&curve.kind==='line'&&outlines.has(lineKey(curve))).length,0);
  }
  const top=hidden.views.find(view=>view.id==='top');
  assert.ok(top.curves.some(curve=>curve.hidden&&curve.kind==='circle'&&Math.abs(curve.radius-4.5)<1e-6));
 }finally{[body,sphere,box].forEach(shape=>shape.delete());}
});

test('hidden drawing edges retain only the intervals uncovered by visible lines',()=>{
 const foreground=cad.makeBox([0,0,0],[10,3,6]);
 const behind=cad.makeBox([2,5,0],[8,9,8]);
 try{
  const {views}=createTechnicalDrawing([foreground,behind],{hiddenLines:true});
  const front=views.find(view=>view.id==='front').curves,hidden=front.filter(curve=>curve.hidden);
  assert.ok(front.some(({a,b,hidden})=>!hidden&&a[1]===0&&b[1]===0&&a[0]===0&&b[0]===10));
  assert.ok(front.some(({a,b,hidden})=>!hidden&&a[0]===2&&b[0]===2&&a[1]===6&&b[1]===8));
  assert.equal(hidden.some(({a,b})=>a[1]===0&&b[1]===0),false);
  for(const x of [2,8]){
   const onSide=hidden.filter(({a,b})=>a[0]===x&&b[0]===x);
   assert.deepEqual(onSide.map(({a,b})=>[a[1],b[1]].sort((u,v)=>u-v)),[[0,6]]);
  }
 }finally{behind.delete();foreground.delete();}
});
