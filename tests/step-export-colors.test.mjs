import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import init from 'replicad-opencascadejs';
import {CadKernel} from '../src/cad-kernel.js';
import * as cad from 'replicad';
import {exportColoredSTEP,stabilizeSphereLoops} from '../src/modeling/io/step-export.js';
import {upgradeSphereSelections} from '../src/modeling/io/step-history.js';
import {readStepBytes} from '../src/modeling/io/step-reader.js';

test('STEP cleanup survives failed reads and retained shapes stay independent of later transfers', async()=>{
  const oc=await init({wasmBinary:fs.readFileSync(new URL('../node_modules/replicad-opencascadejs/dist/replicad_single.wasm',import.meta.url))});
  cad.setOC(oc);
  const original=cad.makeBox([0,0,0],[20,10,5]);
  let first;
  try{
    const config={shape:original,name:'验收零件',color:'#347abc'};
    const bytes=exportColoredSTEP([config],oc);
    const baseline=bytes.slice();
    assert.equal(stabilizeSphereLoops(bytes),bytes);
    first=readStepBytes(bytes);
    assert.throws(()=>readStepBytes(new TextEncoder().encode('invalid STEP')),/STEP/);
    for(let i=0;i<8;i++){
      const next=readStepBytes(exportColoredSTEP([{...config,shape:first}],oc));
      try{assert.ok(Math.abs(cad.measureVolume(next)-1000)<1e-7);}
      finally{next.delete();}
      for(const path of ['/webcad-read.step','/webcad-export.step'])assert.ok(!oc.FS.analyzePath(path).exists);
    }
    assert.deepEqual(bytes,baseline);
    assert.ok(Math.abs(cad.measureVolume(first)-1000)<1e-7);
  }finally{first?.delete();original.delete();}
});

const colorsIn = bytes => [...new TextDecoder().decode(bytes).matchAll(/COLOUR_RGB\('[^']*',([^)]*)\)/g)]
  .map(match => match[1].split(',').map(Number).map(value => Math.round(value * 255)));

test('STEP stores selected body colors and uses fresh appearance without rebuilding geometry', async () => {
  const oc = await init({wasmBinary:fs.readFileSync(new URL('../node_modules/replicad-opencascadejs/dist/replicad_single.wasm', import.meta.url))});
  const kernel = new CadKernel(oc);
  try {
    await kernel.rebuild({version:2, imports:{}, features:[
      {id:'casting', name:'Casting', op:'box', params:{width:2, depth:2, height:2}, refs:[]},
      {id:'infill', name:'Epoxy', op:'box', params:{width:1, depth:1, height:1}, refs:[]},
    ]});
    const appearance = {colors:{casting:'#cbb675', infill:'#ba1919'}, defaultColor:'#aac4d9'};
    const first = await kernel.export('step', ['casting', 'infill'], appearance);
    assert.deepEqual(colorsIn(first.data), [[203,182,117],[186,25,25]]);
    appearance.colors.infill = '#f0eee0';
    const next = await kernel.export('step', ['infill'], appearance);
    assert.deepEqual(colorsIn(next.data), [[240,238,224]]);
    assert.deepEqual(colorsIn((await kernel.export('step', ['casting'])).data), [[170,196,217]]);
    assert.deepEqual(colorsIn((await kernel.export('step', ['casting'], {colors:{},defaultColor:'#112233'})).data), [[17,34,51]]);
    await kernel.rebuild({version:2,imports:{},features:[
      {id:'casting',op:'box',params:{width:2,depth:2,height:2},refs:[]},
      {id:'identical',op:'copy',params:{},refs:['casting']},
    ]});
    assert.deepEqual(colorsIn((await kernel.export('step',['casting','identical'],{colors:{casting:'#cbb675',identical:'#ba1919'}})).data).sort((a,b)=>a[0]-b[0]),[[186,25,25],[203,182,117]]);
  } finally { kernel.dispose(); }
});

test('two pole seams survive STEP import, machining, re-export and legacy edge replay', async () => {
  const oc = await init({wasmBinary:fs.readFileSync(new URL('../node_modules/replicad-opencascadejs/dist/replicad_single.wasm',import.meta.url))});
  const kernel = new CadKernel(oc);
  const held = [], hold = obj => { held.push(obj); return obj; };
  try {
    let shape = hold(hold(cad.makeBox([-9,-5,0],[9,5,3])).fuse(hold(cad.makeBox([8,1,0],[11,5,3]))));
    for (const [x,y] of [[-.9,4.3],[.9,4.3],[0,2.8],[0,5.3]])
      shape = hold(shape.fuse(hold(cad.makeSphere(1.46).translate([x,y,3.08]))));
    shape = hold(shape.simplify());
    const volume = cad.measureVolume(shape);
    const config = {shape,name:'曲面',color:'#112233'};
    const raw = new Uint8Array(await cad.exportSTEP([config]).arrayBuffer());
    const copy = raw.slice(), fixed = stabilizeSphereLoops(raw);
    assert.notEqual(fixed,raw);
    assert.deepEqual(raw,copy);
    assert.equal(stabilizeSphereLoops(fixed),fixed);
    assert.ok(Buffer.from(fixed).includes('曲面'));
    const first = exportColoredSTEP([config],oc);
    assert.deepEqual(colorsIn(first),[[17,34,51]]);
    const imports = {k:{format:'step',data:Buffer.from(raw).toString('base64')}};
    const part = hold(await kernel.loadImport(imports,'k','source'));
    const second = exportColoredSTEP([{...config,shape:part}],oc);
    for (const model of [part,hold(await cad.importSTEP(new Blob([first]))),hold(await cad.importSTEP(new Blob([second])))]) {
      assert.ok(Math.abs(cad.measureVolume(model)-volume)<1e-5);
      assert.ok(Math.abs(hold(model.boundingBox).bounds[1][1]-6.76)<1e-6);
    }
    const old = hold(await cad.importSTEP(new Blob([raw])));
    const edges = old.edges;
    held.push(...edges);
    const edgeId = edges.findIndex(e => e.length > 17 && hold(e.pointAt(.5)).toTuple()[2] === 3);
    assert.ok(edgeId >= 0);
    const doc = {version:2,imports,features:[
      {id:'source',op:'import',params:{key:'k'},refs:[]},
      {id:'round',op:'fillet',refs:['source'],params:{edgeIds:[edgeId],radius:.8,radiusFallback:'none',cornerClosure:false}},
    ]};
    const unsafe = structuredClone(doc);
    unsafe.features[1].params = {faceIds:[1],radius:.8};
    await assert.rejects(upgradeSphereSelections(unsafe),{code:'UNSAFE_LEGACY_REFERENCE'});
    await upgradeSphereSelections(doc);
    const updated = structuredClone(doc);
    assert.deepEqual(await upgradeSphereSelections(doc),updated);
    const selected = part.edges;
    held.push(...selected);
    assert.deepEqual(hold(selected[doc.features[1].params.edgeIds[0]].pointAt(.5)).toTuple(),[0,-5,3]);
    await kernel.rebuild(doc,{headless:true});
    const out = await kernel.export('step',['round']);
    const reopened = hold(await cad.importSTEP(new Blob([out.data])));
    assert.ok(Math.abs(cad.measureVolume(reopened)-(volume-18*.8**2*(1-Math.PI/4)))<1e-5);
  } finally {
    held.reverse().forEach(item => item.delete());
    kernel.dispose();
  }
});
