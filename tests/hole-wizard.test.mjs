import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import init from 'replicad-opencascadejs';
import {CadKernel} from '../src/cad-kernel.js';
import * as cad from 'replicad';

const base={version:2,features:[{id:'box',op:'box',params:{width:30,depth:30,height:10},refs:[]}],imports:{}};
const common={diameterMm:4,depthMm:6,through:false,x:15,y:15,z:10,axis:'Z',direction:-1};

const wedge=[
  {id:'section',op:'sketchProfile',refs:[],params:{profileVersion:1,output:'face',
    entities:[{id:'p',type:'rectangle',originMm:[0,0],widthMm:38,heightMm:26}],
    loops:[{id:'loop',edges:[{entityId:'p',reversed:false}]}],
    regions:[{id:'stock',outerLoopId:'loop',holeLoopIds:[]}]}},
  {id:'stock',op:'profileExtrude',refs:['section'],params:{operation:'newBody',extent:'toPlane',
    direction:1,planePoint:[0,0,8],planeNormal:[-.9,0,1],allowanceMm:0}},
];
const drillOnSlope=params=>({...base,features:[...wedge,
  {id:'bore',op:'holeWizard',refs:['stock'],params:{...common,x:20,y:8,z:0,direction:1,kind:'plain',diameterMm:6,...params}}]});

test('blind hole and recess must retain material over the complete tool on a sloped exit',async()=>{
  const oc=await init({wasmBinary:fs.readFileSync(new URL('../node_modules/replicad-opencascadejs/dist/replicad_single.wasm',import.meta.url))}),k=new CadKernel(oc);
  try{
    const drill=p=>k.rebuild(drillOnSlope(p),{headless:true});
    // Center depth 26, first flat-end contact at 26 - 3 * .9 = 23.3.
    await drill({depthMm:23});
    const good=k.activeShape('bore'),saved=good.serialize();
    assert.ok(Math.abs(k.measure('bore').volume-(38*26*25.1-9*Math.PI*23))<1e-5);
    for(const depthMm of [23.3,25]){
      await assert.rejects(drill({depthMm}),/盲孔深度/);
      assert.equal(k.activeShape('bore'),good);
      assert.equal(good.serialize(),saved);
    }
    await assert.rejects(drill({kind:'counterbore',depthMm:23,recessDepthMm:22,recessDiameterMm:10}),/沉孔/);
    // A cone can safely extend past the flat end's contact depth.
    await drill({depthMm:23,drillPoint:'angled',drillPointAngleDeg:118});
    await assert.rejects(drill({depthMm:23.4,drillPoint:'angled',drillPointAngleDeg:118}),/盲孔深度/);
  }finally{k.dispose();}
});

test('through depth reaches the high lip of a sloped exit while preserving the adjacent wall',async()=>{
  const oc=await init({wasmBinary:fs.readFileSync(new URL('../node_modules/replicad-opencascadejs/dist/replicad_single.wasm',import.meta.url))}),k=new CadKernel(oc);
  const [hold,release]=cad.localGC();
  try{
    await k.rebuild(drillOnSlope({through:true}),{headless:true});
    const bore=k.activeShape('bore');
    const material=x=>{
      const probe=hold(cad.makeLine([x,8,-1],[x,8,50]));
      return hold(bore.intersect(probe)).edges.map(hold).map(edge=>cad.measureLength(edge));
    };
    assert.deepEqual(material(22.5),[]);
    assert.deepEqual(material(22.99),[]);
    assert.deepEqual(material(17.01),[]);
    assert.ok(Math.abs(material(23.01)[0]-(8+.9*23.01))<1e-6);
    // Integrating a linear roof over a disk gives its area times the center height.
    assert.ok(Math.abs(k.measure('bore').volume-(38*26*25.1-9*Math.PI*26))<1e-5);
  }finally{release();k.dispose();}
});

test('hole wizard cuts one exact blind or through feature and rejects accidental breakthrough',async()=>{
  const oc=await init({wasmBinary:fs.readFileSync(new URL('../node_modules/replicad-opencascadejs/dist/replicad_single.wasm',import.meta.url))}),kernel=new CadKernel(oc);
  const run=async params=>{
    await kernel.rebuild({...base,features:[...base.features,{id:'hole',op:'holeWizard',params:{...common,...params},refs:['box']}]});
    return kernel.activeShape('hole');
  };
  try{
    await run({kind:'plain'});
    assert.ok(Math.abs(kernel.measure('hole').volume-(9000-24*Math.PI))<1e-5);
    await run({kind:'counterbore',recessDiameterMm:7,recessDepthMm:2});
    assert.ok(Math.abs(kernel.measure('hole').volume-(9000-24*Math.PI-2*Math.PI*(3.5**2-2**2)))<1e-5);
    await run({kind:'countersink',recessDiameterMm:7,includedAngleDeg:90});
    assert.ok(Math.abs(kernel.measure('hole').volume-(9000-24*Math.PI-Math.PI*1.5*(3.5**2+3.5*2+2**2)/3+Math.PI*2**2*1.5))<1e-5);
    await run({kind:'plain',through:true});
    assert.ok(Math.abs(kernel.measure('hole').volume-(9000-40*Math.PI))<1e-5);
    await assert.rejects(run({kind:'plain',depthMm:10}),/盲孔深度/);
    await assert.rejects(run({kind:'counterbore',recessDiameterMm:4,recessDepthMm:2}),/大直径/);
    await run({kind:'countersink',recessDiameterMm:8,includedAngleDeg:90});
    assert.ok(Math.abs(kernel.measure('hole').volume-(9000-24*Math.PI-32*Math.PI/3))<1e-5,'J8 includes a 2 mm deep countersink at 90 degrees included angle');
    const cavity={id:'cavity',op:'box',params:{width:20,depth:20,height:6},refs:[]};
    const moved={id:'moved',op:'transform',params:{x:5,y:5,z:2},refs:['cavity']};
    const hollow={id:'hollow',op:'cut',params:{},refs:['box','moved']};
    await kernel.rebuild({...base,features:[...base.features,cavity,moved,hollow,{id:'hole',op:'holeWizard',params:{...common,kind:'plain',through:true},refs:['hollow']}]});
    assert.ok(Math.abs(kernel.measure('hole').volume-(6600-16*Math.PI))<1e-5,'through mode cuts both walls across the cavity');
  }finally{kernel.dispose();}
});
