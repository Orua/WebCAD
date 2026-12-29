import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import init from 'replicad-opencascadejs';
import * as cad from 'replicad';
import {computeExact,convertImage,exactProcessing} from '../src/modeling/exact-geometry.js';
import {preciseVolume} from '../src/modeling/precise-volume.js';
import {verifyLocalFit,sourceConvertLocal,sourceConvertWorkerParams} from '../src/services/relief-pipeline.js';
import {designCase} from './fixtures/relief-services/cases.mjs';

const oc=await init({wasmBinary:fs.readFileSync(new URL('../vendor/replicad-opencascadejs/dist/replicad_single.wasm',import.meta.url))});
cad.setOC(oc);
test('RGBA area average and machining filter reproduce reference height grid',()=>{
 const rgba=Uint8Array.from({length:64*64*4},(_,i)=>i%256);
 const params=sourceConvertWorkerParams({width:64,height:64,settings:{columns:33,rows:33,levels:{black:0,white:1},gamma:1,blurPx:0,invert:false},depthMm:1,machiningPrecisionMm:.05});
 assert.equal(convertImage(oc,rgba,params).grid.sha256,sourceConvertLocal(rgba,params).grid.sha256);
 assert.equal(oc.FS.analyzePath('/webcad/input.rgba').exists,false);
});
test('exact C++ recipes in a single browser heap release auxiliary BReps',()=>{
 for(const [op,params,volume] of [['union',{},1500],['cut',{},500],['deform',{kind:'scaleXYZ',scaleXYZ:[1.2,1,1]},1200],
   ['fillet',{radius:1,selector:{edgesNear:{pointMm:[0,0,5],radiusMm:.2,sharpOnly:true}}},1000-(1-Math.PI/4)*10]]){
   const s=cad.makeBox([0,0,0],[10,10,10]),t=cad.makeBox([5,0,0],[15,10,10]);
   let shape;
   try{
     shape=exactProcessing(oc,cad,[s,t],{op,params});
     assert.ok(Math.abs(cad.measureVolume(shape)-volume)<1e-7,op);
     assert.equal(oc.FS.analyzePath('/webcad/tool-0.brep').exists,false);
   }finally{shape?.delete();s.delete();t.delete();}
 }
});
const golden=JSON.parse(fs.readFileSync(new URL('./fixtures/relief-services/golden-design-33.json',import.meta.url))).cases;
for(const g of golden)test('browser fit, trim and validate '+g.name+' against recorded OCCT 7.8.1',()=>{
 const {params}=designCase(g.name);
 const disc=g.name==='disc',blank=disc?cad.makeCylinder(15,10):cad.makeBox([-15,-15,0],[15,15,20]);
 const tool=disc?cad.makeCylinder(3,12,[8,0,-1]):null;
 const input=disc?blank.cut(tool):blank;
 let output;
 try{
   output=computeExact(oc,cad,input,{operation:'reliefDesign',semanticVersion:'relief.design-fit-brep-1',
     strategy:'masked-bspline-face-replacement',params:{...params,faceIntent:params.faceIntent}});
   const {report}=output;
   assert.equal(report.reliefDesign.fit.controlDeltasSha256,g.controlDeltasSha256);
   assert.equal(verifyLocalFit(params,report).verified,true);
   assert.equal(report.validation.valid,true);
   assert.equal(report.validation.solidCount,1);
   assert.ok(Math.abs(cad.measureVolume(output.shape)-report.validation.volumeMm3)<1e-6);
 }finally{output?.shape.delete();if(disc)input.delete();tool?.delete();blank.delete();}
});

test('deformation contracts preserve the requested shape class and reject incompatible sources',()=>{
 const stock=cad.makeBox([0,0,0],[40,10,4]),sphere=cad.makeSphere(1);
 const run=(source,params)=>exactProcessing(oc,cad,[source],{op:'deform',params});
 const common={axis:'x',rangeMm:[0,40],center:[20,5,2]};
 try{
   for(const kind of ['bend','twist']){
     const shape=run(stock,{kind,...common,angleDeg:15});
     try{assert.ok(Math.abs(cad.measureVolume(shape)/1600-1)<.01);}finally{shape.delete();}
   }
   const taper=run(stock,{kind:'taper',...common,scaleStart:1,scaleEnd:.9});
   try{assert.ok(Math.abs(cad.measureVolume(taper)-1600*(1+.9+.81)/3)<1e-5);}finally{taper.delete();}
   const lattice={dims:[2,2,2],boundsMm:[[0,0,0],[40,10,4]]};
   const ffd=run(stock,{kind:'ffd',lattice,displacements:[{i:1,j:1,k:1,dMm:[0,0,1]}]});
   try{assert.ok(Math.abs(cad.measureVolume(ffd)-1700)<1e-6);}finally{ffd.delete();}
   const params={kind:'ellipsoid',radiiMm:[8,9,11]};
   const ellipsoid=run(sphere,params);
   // OCCT's default quadrature on a rational surface is approximate.
   try{assert.ok(Math.abs(cad.measureVolume(ellipsoid)/(4*Math.PI*8*9*11/3)-1)<.01);}finally{ellipsoid.delete();}
   assert.throws(()=>run(stock,params));
 }finally{stock.delete();sphere.delete();}
});

test('exact deformation preserves cylinder trims and reports analytic scale volumes', () => {
  const cylinder = cad.makeCylinder(5, 40);
  const sphere = cad.makeSphere(1);
  const cases = [
    [cylinder, {kind:'bend', axis:'z', rangeMm:[0,40], angleDeg:30}, 1000*Math.PI, 0.01],
    [cylinder, {kind:'scaleXYZ', scaleXYZ:[2,1,1]}, 2000*Math.PI, 1e-6],
    [sphere, {kind:'scaleXYZ', scaleXYZ:[10,6,4]}, 320*Math.PI, 1e-6],
  ];
  try {
    for (const [source, params, expected, relativeTolerance] of cases) {
      const {shape, report} = computeExact(oc, cad, source, {
        operation:'deform', semanticVersion:'deform.nurbs-1.0', strategy:'nurbs-control-point-map', params,
      });
      try {
        assert.equal(report.validation.valid, true);
        assert.equal(report.validation.solidCount, 1);
        const volume = preciseVolume(shape, oc);
        assert.ok(Math.abs(volume / expected - 1) <= relativeTolerance, params.kind);
        assert.ok(Math.abs(report.validation.volumeMm3 / volume - 1) <= 1e-8, params.kind);
        assert.ok(Math.abs(report.deformation.measuredVolumeMm3 / volume - 1) <= 1e-8, params.kind);
        if (params.kind === 'bend') {
          assert.ok(report.deformation.mapping.trimCurvesReused > 0);
          assert.ok(report.deformation.mapping.maxTrimResidualMm <= 1e-4);
        }
      } finally { shape.delete(); }
    }
    assert.ok(Math.abs(preciseVolume(cylinder, oc) / (1000*Math.PI) - 1) < 1e-8);
  } finally { cylinder.delete(); sphere.delete(); }
});

test('exact deformation retains degenerate poles and keeps strong twist within the trim and volume gates', () => {
  const sphere = cad.makeSphere(5);
  const cylinder = cad.makeCylinder(5,40);
  const cases = [
    [sphere,{kind:'bend',axis:'z',rangeMm:[-5,5],angleDeg:30},true],
    [cylinder,{kind:'twist',axis:'z',rangeMm:[0,40],angleDeg:170},false],
  ];
  try {
    for (const [source,params,hasPole] of cases) {
      const {shape,report}=computeExact(oc,cad,source,{
        operation:'deform',semanticVersion:'deform.nurbs-1.0',strategy:'nurbs-control-point-map',params,
      });
      try {
        assert.equal(report.validation.solidCount,1);
        assert.ok(Math.abs(report.deformation.volumeRatio-1)<=0.01);
        assert.ok(report.deformation.mapping.maxTrimResidualMm<=1e-4);
        if (hasPole) assert.equal(report.deformation.mapping.degenerateTrimsRetained,2);
      } finally { shape.delete(); }
    }
  } finally { sphere.delete(); cylinder.delete(); }
});

test('cylinder bend and twist follow the analytic trajectory between axial stations', () => {
  const source = cad.makeCylinder(5,40);
  try {
    for (const [kind,angleDeg] of [['bend',90],['twist',170]]) {
      const {shape,report} = computeExact(oc,cad,source,{
        operation:'deform',semanticVersion:'deform.nurbs-1.0',strategy:'nurbs-control-point-map',
        params:{kind,axis:'z',rangeMm:[0,40],angleDeg},
      });
      const edges = shape.edges;
      try {
        assert.equal(report.validation.solidCount,1);
        assert.ok(Math.abs(preciseVolume(shape,oc)/(1000*Math.PI)-1) < 1e-6);
        assert.ok(report.deformation.mapping.maxTrimResidualMm <= 1e-4);
        const seam = edges.find(edge => oc.BRep_Tool.IsClosed(edge.wrapped) === false);
        assert.ok(seam);
        const curve = new oc.BRepAdaptor_Curve(seam.wrapped);
        const point = new oc.gp_Pnt();
        try {
          const angle = Math.PI*angleDeg/180;
          for (const t of [0,0.21,0.5,0.79,1]) {
            curve.D0(curve.FirstParameter() + t*(curve.LastParameter()-curve.FirstParameter()),point);
            const theta = angle*t;
            const radius = 40/angle;
            const expected = kind==='twist' ? [5*Math.cos(theta),5*Math.sin(theta),40*t] :
              [radius-(radius-5)*Math.cos(theta),0,(radius-5)*Math.sin(theta)];
            assert.ok(Math.hypot(point.X()-expected[0],point.Y()-expected[1],point.Z()-expected[2]) < 1e-6, kind);
          }
        } finally { point.delete(); curve.delete(); }
      } finally { edges.forEach(edge => edge.delete()); shape.delete(); }
    }
  } finally { source.delete(); }
});

test('bending a drilled solid retains a valid circular trim within the existing tolerance', () => {
  const blank = cad.makeBox([-20,-10,0],[20,10,10]);
  const cutter = cad.makeCylinder(3,12,[0,0,-1]);
  const source = blank.cut(cutter);
  try {
    const {shape,report} = computeExact(oc,cad,source,{
      operation:'deform',semanticVersion:'deform.nurbs-1.0',strategy:'nurbs-control-point-map',
      params:{kind:'bend',axis:'x',rangeMm:[-20,20],angleDeg:20},
    });
    try {
      assert.equal(report.validation.solidCount,1);
      assert.equal(report.deformation.mapping.facesMapped,7);
      assert.ok(report.deformation.mapping.maxTrimResidualMm<=1e-4);
      assert.ok(Math.abs(report.deformation.volumeRatio-1)<=0.01);
      assert.ok(Math.abs(preciseVolume(source,oc)-(8000-90*Math.PI))<=1e-6);
    } finally { shape.delete(); }
  } finally { source.delete(); cutter.delete(); blank.delete(); }
});

test('FFD auto envelope covers transformed NURBS inputs before trim reconstruction',async()=>{
 const {CadKernel}=await import('../src/cad-kernel.js');
 const {normalizeOperationParams}=await import('../src/operation-registry.js');
 const {measureExact}=await import('./freeform-exchange.mjs');
 const {decodeProject,encodeProjectV4}=await import('../src/project-container.js');
 const kernel=new CadKernel(oc);
 const cases=[
  ['box','box',{width:30,depth:20,height:4}],
  ['cylinder','cylinder',{radius:10,height:20}],
  ['sphere','sphere',{radius:4}],
  ['flower','subdBody',normalizeOperationParams('subdBody',{cage:{template:'naturalFlower'}})],
  ['located','cylinder',{radius:10,height:20}]
 ];
 try{
  for(const [name,op,params] of cases){
   const features=[{id:'stock',op,params,refs:[]}];
   if(name==='located')features.push({id:'located',op:'transform',params:{x:18,y:-24,z:11,ry:37},refs:['stock']});
   const id=features.at(-1).id;
   const doc={version:4,features,imports:{},binaryAssets:{}};
   const initial=await kernel.rebuild(doc);
   const bounds=initial.bodies[0].bounds;
   const original=kernel.serializeFeatureShape(id).data;
   const envelope=await kernel.queryGeometry(id,'ffdControlEnvelope');
   assert.equal(envelope.frame,'world');
   assert.ok(envelope.pointCount>0);
   assert.deepEqual(kernel.serializeFeatureShape(id).data,original);
   const [lo,hi]=envelope.boundsMm,[rawLo,rawHi]=envelope.rawBoundsMm;
   assert.ok(lo.every((v,i)=>v<rawLo[i]&&hi[i]>rawHi[i]));
   const oldOvershootMm=Math.max(0,...rawLo.map((v,i)=>bounds.min[i]-v),...rawHi.map((v,i)=>v-bounds.max[i]));
   if(name==='box')assert.ok(oldOvershootMm<1e-9);
   else assert.ok(oldOvershootMm>0);
   const deformation={id:'deformed',op:'deform',refs:[id],params:{kind:'ffd',lattice:{dims:[2,2,2],boundsMm:envelope.boundsMm},
      displacements:[{i:1,j:1,k:1,dMm:[0,0,1]}]}};
   const changed={...doc,features:[...features,deformation]};
   const row={name,oldBounds:bounds,oldOvershootMm,envelope};
   if(name==='cylinder'){
    // Even after refinement a large displacement may exceed the trim gate.
    const excessive=structuredClone(changed);
    excessive.features.at(-1).params.displacements[0].dMm[2]=10;
    await assert.rejects(kernel.rebuild(excessive),error=>{
     assert.equal(error.code,'GEOMETRY_INVALID');
     const diagnostic=error.details?.diagnostic??error.message;
     assert.match(diagnostic,/stage=verify-residual/);
     assert.ok(Number(/maxResidualMm=([0-9.e+-]+)/i.exec(diagnostic)?.[1])>0.0001);
     assert.match(error.message,/0\.0001 mm.*减小控制点位移/);
     return true;
    });
    assert.deepEqual(kernel.serializeFeatureShape(id).data,original);
   }
   await kernel.rebuild(changed);
   const exact=measureExact(kernel,kernel.activeShape('deformed'));
   assert.equal(exact.solidCount,1);assert.equal(exact.valid,true);assert.equal(exact.closed,true);
   if(name==='box')assert.ok(Math.abs(exact.volume-2550)<1e-4);
   const report=kernel.activeShape('deformed').deformationReport;
   assert.equal(report.mapping.trimToleranceMm,0.0001);
   assert.ok(report.mapping.maxTrimResidualMm<=0.0001);
   const reopened=new CadKernel(oc);
   try{
    const decoded=await decodeProject(encodeProjectV4(changed));
    await reopened.rebuild(decoded);
    const after=measureExact(reopened,reopened.activeShape('deformed'));
    assert.equal(after.valid,true);assert.equal(after.closed,true);
    assert.deepEqual(after.bounds,exact.bounds);
    assert.ok(Math.abs(after.volume-exact.volume)<1e-7);
   }finally{reopened.dispose();}
   console.log('ffd-envelope',JSON.stringify({...row,rebuild:'passed',reopen:'passed',exact,report}));
  }
 }finally{kernel.dispose();}
});

test('FFD preserves both trims on a rounded rectangular frame under bilinear lift', async () => {
 const {CadKernel}=await import('../src/cad-kernel.js');
 const {measureExact}=await import('./freeform-exchange.mjs');
 const kernel=new CadKernel(oc);
 const outside={id:'outside',type:'roundedRectangle',originMm:[-14,-10],widthMm:28,heightMm:20,cornerRadiusMm:4};
 const inside={id:'inside',type:'roundedRectangle',originMm:[-8.9,-7.8],widthMm:20,heightMm:14,cornerRadiusMm:2.2};
 const profile={profileVersion:1,output:'face',entities:[outside,inside],
  loops:[{id:'outer',edges:[{entityId:'outside',reversed:false}]},{id:'inner',edges:[{entityId:'inside',reversed:false}]}],
  regions:[{id:'frame',outerLoopId:'outer',holeLoopIds:['inner']}]};
 const features=[
  {id:'outline',op:'sketchProfile',params:profile,refs:[]},
  {id:'stock',op:'profileExtrude',params:{operation:'newBody',extent:'distance',direction:1,distanceMm:2.4},refs:['outline']},
 ];
 const doc={version:4,features,imports:{},binaryAssets:{}};
 try {
  await kernel.rebuild(doc);
  const original=kernel.serializeFeatureShape('stock').data;
  const envelope=await kernel.queryGeometry('stock','ffdControlEnvelope');
  const displacements=[];
  for(const i of [1,2])for(const j of [1,2])for(const k of [0,1])
   displacements.push({i,j,k,dMm:[0,0,1.1*i*j/4]});
  await kernel.rebuild({...doc,features:[...features,
   {id:'raised',op:'deform',params:{kind:'ffd',lattice:{dims:[3,3,2],boundsMm:envelope.boundsMm},displacements},refs:['stock']},
   {id:'section',op:'planeSection',params:{plane:'YZ',offset:0,result:'edges'},refs:['raised']},
  ]});
  const shape=kernel.activeShape('raised');
  const {mapping}=shape.deformationReport;
  const exact=measureExact(kernel,shape);
  const volume=2.4*(28*20-20*14-(4-Math.PI)*(4**2-2.2**2));
  assert.equal(exact.valid,true);
  assert.equal(exact.closed,true);
  assert.equal(exact.solidCount,1);
  assert.ok(Math.abs(exact.volume-volume)<1e-4,`Measured volume ${exact.volume}, expected ${volume}`);
  assert.equal(mapping.trimToleranceMm,1e-4);
  assert.ok(mapping.maxTrimResidualMm<=1e-4);
  assert.ok(mapping.refinementDivisions>4);
  assert.deepEqual(kernel.serializeFeatureShape('stock').data,original);

  const section=await kernel.queryGeometry('section','edge');
  const endpoints=section.items.flatMap(edge=>[edge.startPoint,edge.endPoint]);
  // In the central YZ plane the bilinear lift is 1.1 * 0.5 * (y + 10) / 20.
  // Both thickness layers have the same lift at each wall of the frame.
  for(const y of [-10,-7.8,6.2,10]){
   for(const z of [0,2.4]){
    const lifted=z+1.1*.5*(y+10)/20;
    assert.ok(endpoints.some(p=>Math.hypot(p[0],p[1]-y,p[2]-lifted)<1e-4),
      `Missing section endpoint near [0, ${y}, ${lifted}]`);
   }
  }
 }finally{kernel.dispose();}
});

test('FFD control cage preflight preserves explicit bounds and rejects invalid drafts',async()=>{
 const {readFfdDraft}=await import('../src/ui/forms/deform.js');
 const draft={lattice:{dims:[2,2,2],boundsMm:[[0,0,0],[30,20,4]]},displacements:[{i:1,j:1,k:1,dMm:[0,0,1]}]};
 assert.deepEqual(readFfdDraft(JSON.stringify(draft)),draft);
 assert.throws(()=>readFfdDraft('{'),/JSON/);
 for(const [change,error] of [
  [d=>{d.lattice.boundsMm[1][0]=0;},/上界/],
  [d=>{d.displacements.push(d.displacements[0]);},/重复/],
  [d=>{d.displacements[0].k=2;},/越界/]
 ]){
  const bad=structuredClone(draft);change(bad);
  assert.throws(()=>readFfdDraft(JSON.stringify(bad)),error);
 }
});
