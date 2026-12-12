import test,{before} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import init from 'replicad-opencascadejs';
import * as cad from 'replicad';
import {CadKernel} from '../src/cad-kernel.js';
import {getTool} from '../src/page-api-docs.js';
import {buildNetworkSurface} from '../src/modeling/freeform/network-surface.js';
import {buildSpatialSpline} from '../src/modeling/freeform/spatial-spline.js';
import {buildMixedCurve} from '../src/modeling/freeform/mixed-curve.js';
import {extractIsoCurve,wrapCurveOnFace} from '../src/modeling/freeform/face-curves.js';
import {validShape} from '../src/modeling/freeform/exact-input.js';
import {buildProfileSweep} from '../src/modeling/profiles/profile-solid-features.js';

let oc;
before(async()=>{
  const wasmBinary=await fs.readFile(new URL('../node_modules/replicad-opencascadejs/dist/replicad_single.wasm',import.meta.url));
  oc=await init({wasmBinary});cad.setOC(oc);
});
const dispose=items=>items.forEach(x=>x?.delete());
const ref=(refIndex,edgeId=0)=>({refIndex,edgeId});
const target={refIndex:0,faceId:0};
const mix={a:ref(0),b:ref(1),directionA:[0,0,1],directionB:[0,1,0]};
const wrap={target,curves:[ref(1)],plane:'XY',uvBox:[.15,.2,.85,.8]};
const circle=r=>cad.assembleWire([cad.makeCircle(r,[0,0,0],[0,0,1])]);

test('two drawing views produce a spatial B-spline usable by profile sweep',()=>{
  const a=cad.makeBezierCurve([[0,0,0],[20/3,6,0],[40/3,-6,0],[20,0,0]]);
  const b=cad.makeBezierCurve([[0,0,0],[10,0,8],[20,0,2]]);
  const edge=buildMixedCurve([a,b],mix,cad),section=circle(.75);
  let solid;
  try{
    assert.equal(edge.geomType,'BSPLINE_CURVE');
    assert.ok(edge.freeformReport.projectionDeviationMm.every(d=>d<1e-5));
    for(let i=0;i<=100;i++){
      const p=edge.pointAt(i/100),t=p.x/20;
      assert.ok(Math.abs(p.y-18*t*(1-t)*(1-2*t))<1e-5);
      assert.ok(Math.abs(p.z-16*t+14*t*t)<1e-5);
      p.delete();
    }
    solid=buildProfileSweep([section,edge],{alignProfileToPath:true},cad);
    assert.ok(solid instanceof cad.Solid&&validShape(solid,oc));
    assert.ok(Math.abs(cad.measureVolume(solid)-Math.PI*.75**2*edge.length)<1e-4);
  }finally{dispose([a,b,edge,section,solid]);}
});

test('multiple intersection edges are selectable and bad view directions fail explicitly',()=>{
  const a=cad.makeBezierCurve([[0,-5,0],[40,0,0],[0,5,0]]);
  const b=cad.makeBezierCurve([[3,0,0],[9,0,5],[15,0,1]]);
  const run=options=>buildMixedCurve([a,b],{...mix,...options},cad);
  const all=run({}),one=run({branch:1}),two=run({branch:2});
  try{
    assert.equal(all.freeformReport.edgeCount,2);
    assert.ok(one.freeformReport.branches[0].midMm[1]<0);
    const p=one.pointAt(.5),q=two.pointAt(.5);
    assert.ok(p.y<0&&q.y>0);dispose([p,q]);
    for(const bad of [{branch:3},{directionA:[0,1,0]},{directionB:[0,0,0]}])
      assert.throws(()=>run(bad),{code:'FREEFORM_PROJECTION'});
  }finally{dispose([a,b,all,one,two]);}
});

test('coincident projection faces do not turn the boundary of their common area into a path',()=>{
  const a=cad.makeLine([0,-6,0],[0,6,0]),b=cad.makeLine([0,0,-2],[0,0,5]);
  try{assert.throws(()=>buildMixedCurve([a,b],mix,cad),/重合/);}
  finally{dispose([a,b]);}
});

test('oblique projection reaches the true intersection beyond the original bounds',()=>{
  const a=cad.makeLine([0,0,0],[1,0,0]),b=cad.makeLine([0,1,0],[1,1,0]);
  const edge=buildMixedCurve([a,b],{...mix,directionB:[0,1,10]},cad);
  try{
    const p=edge.pointAt(.5);
    assert.ok(Math.abs(p.z+10)<1e-6);
    p.delete();
  }finally{dispose([edge,a,b]);}
});

const point=(x,y)=>[x,y,.016*x*x+.009*x*y-.007*y*y];
const quadratic=(p,m,q)=>cad.makeBezierCurve([p,m.map((v,i)=>2*v-(p[i]+q[i])/2),q]);
function saddle(xs){
  const u=[0,6,12].map(y=>quadratic(point(0,y),point(10,y),point(20,y)));
  const v=xs.map(x=>{
    const [a,b]=Array.isArray(x)?x:[x,x];
    return quadratic(point(a,0),point((a+b)/2,6),point(b,12));
  });
  const params={uEdges:[ref(2),ref(0),ref(1)],vEdges:xs.map((_,i)=>ref(3+i)),strategy:'adaptive',toleranceMm:.01};
  return {sources:[...u,...v],params};
}
const networks=[[0,9,20],[0,4,20],[0,2,20],[0,1,20],[0,2,4,18,20],[0,[4,10],20],[0,[4,16],20]];

test('adaptive network orders shuffled inputs and resolves nonuniform and skewed stations',()=>{
  for(const xs of networks){
    const {sources,params}=saddle(xs);
    let face;
    try{
      face=buildNetworkSurface(sources,params,cad);
      assert.ok(validShape(face,oc));
      const r=face.freeformReport;
      assert.deepEqual(r.uOrder,[0,2,1]);
      assert.ok(Math.max(r.uDeviationMm,r.vDeviationMm)<=.01);
      if(Array.isArray(xs[1]))assert.deepEqual(r.grid,[25,25]);
      assert.throws(()=>buildNetworkSurface(sources,{...params,strategy:'ordered'},cad),{code:'FREEFORM_NETWORK'});
    }finally{dispose([...sources,face]);}
  }
});

test('open spline constrains endpoint tangents, without changing legacy fitting',()=>{
  const params={points:[[0,0,0],[4,3,2],[8,0,0]],method:'interpolate',closed:false,endpointTangents:[[1,0,0],[1,0,-1]]};
  const curve=buildSpatialSpline([],params,cad);
  try{
    assert.ok(curve.freeformReport.tangentAnglesDeg.every(a=>a<1e-4));
    for(const bad of [{closed:true},{method:'fit'},{endpointTangents:[[0,0,0],[1,0,1]]}])
      assert.throws(()=>buildSpatialSpline([],{...params,...bad},cad),{code:'FREEFORM_CURVE'});
  }finally{curve.delete();}
});

test('a trimmed annulus splits isocurves at its hole and rejects a wrap crossing it',()=>{
  const outer=circle(5),inner=circle(2).flipOrientation(),face=cad.makeFace(outer,[inner]);
  const line=cad.makeLine([-1,0,0],[1,0,0]);
  const iso=extractIsoCurve([face],{target,axis:'U',positions:[.5]},cad);
  try{
    assert.deepEqual(iso.freeformReport.segments,[2]);
    assert.ok(Math.abs(iso.freeformReport.lengthMm-6)<1e-5);
    assert.throws(()=>wrapCurveOnFace([face,line],wrap,cad),{code:'FREEFORM_PROJECTION'});
    assert.throws(()=>extractIsoCurve([face],{target,axis:'U',positions:[.5,.5]},cad),{code:'FREEFORM_PROJECTION'});
  }finally{dispose([iso,line,face,inner,outer]);}
});

test('wrap planar edges onto a translated cylinder, measure distortion and bound UV error',()=>{
  const body=cad.makeCylinder(5,10).translate([12,-4,3]),faces=body.faces;
  const face=faces.find(f=>f.geomType==='CYLINDRE');
  const line=cad.makeLine([0,0,0],[10,4,0]),ring=cad.makeCircle(2,[0,0,0],[0,0,1]);
  const iso=extractIsoCurve([face],{target,axis:'V',positions:[.25,.5]},cad);
  const mapped=wrapCurveOnFace([face,line],wrap,cad);
  const reversed=wrapCurveOnFace([face,line],{...wrap,reverseU:true,reverseV:true},cad);
  const round=wrapCurveOnFace([face,ring],{...wrap,swapUV:true},cad);
  try{
    assert.ok(Math.abs(iso.freeformReport.lengthMm-20*Math.PI)<1e-5);
    assert.ok(Math.abs(mapped.length-Math.hypot(7*Math.PI,6))<1e-4);
    const a=mapped.startPoint,b=reversed.endPoint;
    assert.ok(a.sub(b).Length<1e-5);dispose([a,b]);
    for(const edge of [mapped,reversed,round]){
      assert.ok(edge.freeformReport.mappingDeviationMm<1e-5);
      assert.ok(edge.freeformReport.faceDeviationMm<1e-5);
      assert.ok(edge.freeformReport.lengths[0].ratio>1);
    }
    assert.throws(()=>wrapCurveOnFace([face,line],{...wrap,plane:'XZ'},cad),{code:'FREEFORM_PROJECTION'});
  }finally{dispose([body,...faces,line,ring,iso,mapped,reversed,round]);}
});

test('tools are discoverable and a saved mixed curve rebuilds from referenced profiles',async()=>{
  for(const id of ['mixedCurve','isoCurve','wrapCurveOnFace','networkSurface','spatialSpline']){
    assert.ok(getTool({id}).inputSchema);
  }
  const kernel=new CadKernel(oc);
  const spline=(id,points)=>({id,op:'spatialSpline',refs:[],params:{points,closed:false,method:'interpolate'}});
  const doc={version:2,imports:{},features:[spline('top',[[0,0,0],[5,2,0],[10,0,0]]),
    spline('front',[[0,0,0],[5,0,3],[10,0,0]]),{id:'path',op:'mixedCurve',refs:['top','front'],params:mix}]};
  await kernel.rebuild(JSON.parse(JSON.stringify(doc)));
  const edge=kernel.shapes.get('path');
  assert.ok(validShape(edge,oc)&&edge.length>10);
  const length=edge.length;
  doc.features[1].params.points[1][2]=5;
  await kernel.rebuild(doc);
  assert.ok(kernel.shapes.get('path').length>length);
});
