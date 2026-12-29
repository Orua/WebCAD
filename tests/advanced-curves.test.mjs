import test,{before} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import init from 'replicad-opencascadejs';
import * as cad from 'replicad';
import {validShape} from '../src/modeling/freeform/exact-input.js';
let oc;
before(async()=>{
  const wasmBinary=await fs.readFile(new URL('../node_modules/replicad-opencascadejs/dist/replicad_single.wasm',import.meta.url));
  oc=await init({wasmBinary});cad.setOC(oc);
});
const e=(refIndex,edgeId=0)=>({refIndex,edgeId});
const f=(refIndex,faceId=0)=>({refIndex,faceId});
const dispose=(...items)=>items.forEach(v=>v?.delete());
const near=(a,b,tol=1e-5)=>assert.ok(Math.abs(a-b)<=tol,a+' vs '+b);
import {construct} from '../src/modeling/freeform/construction.js';
import {advancedOps} from '../src/modeling/freeform/rotation-sweep.js';
import {buildSpatialSpline} from '../src/modeling/freeform/spatial-spline.js';
import {combAt,cubicSpans} from '../src/modeling/freeform/controlled-spline.js';
const run=(id,s,p)=>construct(id,advancedOps[id],s,p,cad);
test('single and double closed Gordon networks interpolate all rational circle sections',()=>{
  const angles=[0,1,2,3].map(i=>i*Math.PI/2);
  for(const closedV of [false,true]){
    const rings=closedV?angles.map(v=>cad.makeCircle(8+2*Math.cos(v),[0,0,2*Math.sin(v)],[0,0,1])):
      [0,4,9].map(z=>cad.makeCircle(5,[0,0,z],[0,0,1]));
    const ribs=angles.map(u=>closedV?cad.makeCircle(2,[8*Math.cos(u),8*Math.sin(u),0],[-Math.sin(u),Math.cos(u),0]):
      cad.makeLine([5*Math.cos(u),5*Math.sin(u),0],[5*Math.cos(u),5*Math.sin(u),9]));
    const p={uEdges:rings.map((_,i)=>e(i)),vEdges:ribs.map((_,i)=>e(i+rings.length)),closedU:true,closedV,toleranceMm:.001};
    const face=run('gordonSurface',[...rings,...ribs],p);
    const r=face.freeformReport;
    assert.equal(r.closedU,true);assert.equal(r.closedV,closedV);assert.ok(r.maxDeviationMm<1e-6);
    if(!closedV)near(cad.measureArea(face),90*Math.PI,.001);
    assert.ok(validShape(face,oc));dispose(...rings,...ribs,face);
  }
});
test('nonuniform open Gordon network synchronizes curve degrees and rejects wrong closure',()=>{
  const point=(x,y)=>[x,y,.03*x*y];
  const curves=[...[0,4,10].map(y=>cad.makeLine(point(0,y),point(20,y))),...[0,2,20].map(x=>cad.makeBezierCurve([point(x,0),point(x,5),point(x,10)]))];
  const p={uEdges:[e(0),e(1),e(2)],vEdges:[e(3),e(4),e(5)],closedU:false,closedV:false,toleranceMm:.001};
  const face=run('gordonSurface',curves,p);
  assert.ok(face.freeformReport.maxDeviationMm<1e-6);
  assert.throws(()=>run('gordonSurface',curves,{...p,closedU:true}));
  dispose(...curves,face);
});
test('rotating frame sweeps a section and honors a second end profile',()=>{
  const path=cad.makeThreePointArc([5,0,0],[3,4,0],[0,5,0]),a=cad.makeLine([5,0,0],[5,0,3]),b=cad.makeLine([0,5,0],[0,5,5]);
  const p={path:e(0),profiles:[e(1)],pivot:[0,0,0],axis:[0,0,1],radialScale:true,toleranceMm:.001};
  const fixed=run('rotationSweep',[path,a],p),variable=run('rotationSweep',[path,a,b],{...p,profiles:[e(1),e(2)]});
  near(cad.measureArea(fixed),7.5*Math.PI,.001);near(cad.measureArea(variable),10*Math.PI,.002);
  assert.throws(()=>run('rotationSweep',[path,a],{...p,pivot:[5,0,0]}));
  dispose(path,a,b,fixed,variable);
});

test('rotation sweep checks exact axis contact before fitting either radial mode',()=>{
  const cases=[
    {path:cad.makeLine([-7,0,0],[11,0,0]),profile:cad.makeLine([-7,0,0],[-9,0,1.5])},
    {path:cad.makeThreePointArc([-1,1,5],[0,0,5],[.8,.4,5]),profile:cad.makeLine([-1,1,5],[-2,2,6.5])},
  ];
  const p={path:e(0),profiles:[e(1)],pivot:[0,0,0],axis:[0,0,1],toleranceMm:.1};
  try{
    for(const {path,profile} of cases)for(const radialScale of [true,false])
      assert.throws(()=>run('rotationSweep',[path,profile],{...p,radialScale}),
        {code:'FREEFORM_CURVE',message:/路径触及旋转中心或轴线/});
  }finally{for(const {path,profile} of cases)dispose(path,profile);}
  const path=cad.makeLine([-7,1.2,0],[11,1.2,0]),profile=cad.makeLine([-7,1.2,0],[-9,1.2,1.5]);
  let face;
  try{
    for(const radialScale of [true,false]){
      face=run('rotationSweep',[path,profile],{...p,radialScale,toleranceMm:.001});
      assert.ok(validShape(face,oc));
      assert.ok(face.freeformReport.maxDeviationMm<=.001);
      dispose(face);face=null;
    }
  }finally{dispose(path,profile,face);}
});
test('controlled spline comb matches rational kernel positions and local straight segment',()=>{
  const points=[[0,0,0],[4,0,0],[8,3,2],[10,0,0]],p={points,closed:false,method:'controlled',linearSegments:[0],pointTangents:[[2,1,0,0]],weights:[1,2,.75,1]};
  const edge=buildSpatialSpline([],p,cad),spans=cubicSpans(points,p),curve=new oc.BRepAdaptor_Curve(edge.wrapped);
  for(const [i,span] of spans.entries())for(const t of [.1,.3,.5,.9]){
    const {pos,curvature}=combAt(span,t),v=curve.Value(i+t);
    near(Math.hypot(...pos.map((x,k)=>x-[v.X(),v.Y(),v.Z()][k])),0,1e-7);
    if(i===0)near(Math.hypot(...curvature),0);
    v.delete();
  }
  assert.throws(()=>buildSpatialSpline([],{...p,pointTangents:[[1,0,0,1]]},cad));
  const face=cad.makePolygon([[0,0,0],[8,0,0],[8,6,0],[0,6,0]]);
  const line=cad.makeLine([0,0,4],[4,0,4]);
  const bound=buildSpatialSpline([line,face],{method:'interpolate',closed:false,points:[{...e(0),parameter:.25},{...f(1),uv:[.5,.5]}]},cad);
  near(bound.startPoint.x,1);near(bound.endPoint.z,0);
  dispose(line,face,bound,curve,edge);
});
