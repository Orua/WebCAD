import {encodeProjectV4,decodeProject} from '../src/project-container.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import init from 'replicad-opencascadejs';
import * as cad from 'replicad';
import {CadKernel} from '../src/cad-kernel.js';

test('tap creates real blind threads on top, side and oblique faces; invalid cuts preserve source',async()=>{
 const oc=await init({wasmBinary:fs.readFileSync(new URL('../node_modules/replicad-opencascadejs/dist/replicad_single.wasm',import.meta.url))}),kernel=new CadKernel(oc);
 const base={version:2,features:[{id:'box',op:'box',params:{width:12,depth:12,height:10},refs:[]}],imports:{}};
 const dispose=x=>{try{x?.delete?.();}catch{}};
 const findFace=(shape,point)=>{const faces=shape.faces,vertex=cad.makeVertex(point);try{return faces.findIndex(face=>face.geomType==='PLANE'&&cad.measureDistanceBetween(face,vertex)<1e-6);}finally{faces.forEach(dispose);dispose(vertex);}};
 try{
  for(const [threadSize,point,pitch] of [['M2',[6,6,10],.4],['M2.5',[12,6,5],.45],['M3',[6,6,0],.5]]){
   await kernel.rebuild(base);const faceId=findFace(kernel.activeShape('box'),point);assert.ok(faceId>=0);
   const doc={...base,features:[...base.features,{id:'tap',op:'tap',params:{faceId,point,threadSize,depthMm:2},refs:['box']}]};
   await kernel.rebuild(doc);const shape=kernel.activeShape('tap'),r=shape.threadReport,volume=kernel.measure('tap').volume;
   assert.equal(r.nominalMetricSize,threadSize);assert.equal(r.pitchMm,pitch);assert.equal(r.tappingDepthMm,2);
   const diameter=Number(threadSize.slice(1)),pilot=Math.PI*(diameter/2-.54*pitch)**2*2,major=Math.PI*(diameter/2)**2*2;
   assert.ok(1440-volume>pilot+1e-3,'helical groove removes more than plain pilot bore');assert.ok(1440-volume<major,'thread teeth remain');
   const check=new oc.BRepCheck_Analyzer(shape.wrapped,true,false,false);assert.ok(check.IsValid());check.delete();
   if(threadSize==='M3'){
    const baked=kernel.bakeProject(doc,{thresholdMs:0,recordHistory:false});
    assert.ok(baked.baked.includes('tap'));
    const opened=await decodeProject(encodeProjectV4(baked.document));
    const cold=new CadKernel(oc);
    try{
     const {bodies}=await cold.rebuild(opened);
     const {faceId,entryFaceId,...dimensions}=r;
     // Shape-local indices cannot survive a BRep reload.
     assert.deepEqual(bodies.find(b=>b.id==='tap').threadReport,JSON.parse(JSON.stringify(dimensions)));
     assert.ok(Math.abs(cold.measure('tap').volume-volume)<1e-6);
    }finally{cold.dispose();}
   }
   // JSON roundtrip models save/open, and changed depth models history edit.
   await kernel.rebuild(JSON.parse(JSON.stringify(doc)));assert.ok(Math.abs(kernel.measure('tap').volume-volume)<1e-6);
   doc.features[1].params.depthMm=3;await kernel.rebuild(doc);assert.ok(kernel.measure('tap').volume<volume);
   if(threadSize==='M2'){
    const tapped=kernel.activeShape('tap'),probeRadius=.008,probeVolume=4*Math.PI*probeRadius**3/3;
    // Probe both sides of turn boundaries. A per-turn axial clip loses the
    // overlapping caps and would leave material in these nominal V grooves.
    for(const z of [.375,.425,.775,.825,2.975])for(const tooth of [false,true]){
     const angle=2*Math.PI*z/pitch+(tooth?Math.PI:0),probe=cad.makeSphere(probeRadius).translate([6+.92*Math.cos(angle),6-.92*Math.sin(angle),10-z]);
     let common;try{common=tapped.intersect(probe);const material=cad.measureVolume(common);assert.ok(tooth?Math.abs(material-probeVolume)<probeVolume*.01:material<probeVolume*.01,`continuous thread material at depth ${z}, tooth=${tooth}`);}finally{dispose(common);dispose(probe);}
    }
    const bottom=cad.makeSphere(probeRadius).translate([6.92,6,6.975]);let common;
    try{common=tapped.intersect(bottom);assert.ok(Math.abs(cad.measureVolume(common)-probeVolume)<probeVolume*.01,'material past requested blind depth is preserved');}finally{dispose(common);dispose(bottom);}
   }

  }
  const rotated={...base,features:[...base.features,{id:'rot',op:'transform',params:{ry:30},refs:['box']}]};
  await kernel.rebuild(rotated);const point=[6*Math.cos(Math.PI/6)+10*Math.sin(Math.PI/6),6,-6*Math.sin(Math.PI/6)+10*Math.cos(Math.PI/6)],faceId=findFace(kernel.activeShape('rot'),point);
  await kernel.rebuild({...rotated,features:[...rotated.features,{id:'tap',op:'tap',params:{faceId,point,threadSize:'M3',depthMm:2},refs:['rot']}]});
  assert.ok(Math.abs(kernel.activeShape('tap').threadReport.axisDirection[0]+.5)<1e-6);
  await kernel.rebuild(base);const top=findFace(kernel.activeShape('box'),[6,6,10]);
  for(const params of [{point:[6,6,10],depthMm:11},{point:[.2,6,10],depthMm:2},{point:[6,6,11],depthMm:2}]){
   await assert.rejects(kernel.rebuild({...base,features:[...base.features,{id:'tap',op:'tap',params:{faceId:top,threadSize:'M3',...params},refs:['box']}]}),/攻牙/);
   await kernel.rebuild(base);assert.ok(Math.abs(kernel.measure('box').volume-1440)<1e-6);
  }
 }finally{kernel.dispose();}
});

test('schematic uses the exact pilot dimensions and rejects invalid inputs',async()=>{
 const {tapDimensions}=await import('../src/modeling/manufacturing/tap-tool.js');
 const p={point:[20,15,10],depthMm:4};
 for(const [threadSize,diameter,pitch] of [['M2',2,.4],['M2.5',2.5,.45],['M3',3,.5]]){
  const d=tapDimensions({...p,threadSize});
  assert.equal(d.pitchMm,pitch);
  assert.equal(d.diameterMm,diameter);
  assert.equal(d.radius,diameter/2-.54*pitch);
 }
 for(const depthMm of [0,-1,50.01])assert.throws(()=>tapDimensions({...p,threadSize:'M3',depthMm}),{code:'TAP_DEPTH_INVALID'});
 assert.throws(()=>tapDimensions({...p,threadSize:'M99'}));
 assert.throws(()=>tapDimensions({...p,threadSize:'M3',point:[]}),{code:'TAP_POINT_INVALID'});
});

test('tapping uses the same geometric plane as the schematic on a loft wall',async()=>{
 const oc=await init({wasmBinary:fs.readFileSync(new URL('../node_modules/replicad-opencascadejs/dist/replicad_single.wasm',import.meta.url))});
 const kernel=new CadKernel(oc),rectangle=(x,y)=>[[-x,-y],[x,-y],[x,y],[-x,y]];
 const plug={id:'plug',op:'advancedLoft',refs:[],params:{
  ruled:true,sections:[{z:0,points:rectangle(3,1.4)},{z:18,points:rectangle(3,1.1)}],
 }};
 const doc=(...features)=>({version:2,features,imports:{}});
 try{
  await kernel.rebuild(doc(plug),{headless:true});
  const before=kernel.measure('plug').volume,{items}=await kernel.queryGeometry('plug','face',{});
  const face=items.find(item=>item.geomType==='BSPLINE_SURFACE'&&item.normal?.[0]>.999999);
  assert.ok(face);
  const tap={id:'thread',op:'tap',params:{faceId:face.faceId,point:[3,0,9],threadSize:'M2',depthMm:2},refs:['plug']};
  const result=await kernel.rebuild(doc(plug,tap),{headless:true});
  assert.equal(result.stats.solids,1);
  assert.ok(before-kernel.measure('thread').volume>Math.PI*.784**2*2);
  const report=kernel.activeShape('thread').threadReport;
  assert.equal(report.nominalMetricSize,'M2');
  assert.equal(report.pitchMm,.4);
  assert.ok(Math.abs(report.axisDirection[0]+1)<1e-7);
  await kernel.rebuild(doc(plug),{headless:true});
  assert.deepEqual(kernel.faceInfo('plug',face.faceId,{allowPlanarSpline:true}).normal,face.normal);
  const angle=Math.PI/12,twistedTop=rectangle(3,1.1).map(([x,y])=>[
   x*Math.cos(angle)-y*Math.sin(angle),x*Math.sin(angle)+y*Math.cos(angle),
  ]);
  const twisted={...plug,params:{...plug.params,sections:[plug.params.sections[0],{z:18,points:twistedTop}]}};
  await kernel.rebuild(doc(twisted),{headless:true});
  const curved=(await kernel.queryGeometry('plug','face',{})).items.find(item=>!item.planar);
  assert.ok(curved);
  await assert.rejects(kernel.rebuild(doc(twisted,{...tap,params:{...tap.params,faceId:curved.faceId}}),{headless:true}),/真实平面/);
 }finally{kernel.dispose();}
});
