import test,{before} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import init from 'replicad-opencascadejs';
import * as cad from 'replicad';
import {scope,validShape} from '../src/modeling/freeform/exact-input.js';
import {buildSurfaceBridge} from '../src/modeling/freeform/surface-bridge.js';
import {construct} from '../src/modeling/freeform/construction.js';
import {transitionOps} from '../src/modeling/freeform/solid-transition.js';

let oc;
before(async()=>{
  const wasmBinary=await fs.readFile(new URL('../node_modules/replicad-opencascadejs/dist/replicad_single.wasm',import.meta.url));
  oc=await init({wasmBinary});cad.setOC(oc);
});
const near=(x,y,tolerance=1e-8)=>assert.ok(Number.isFinite(x)&&Math.abs(x-y)<=tolerance,x+' vs '+y);
const run=(op,sources,p)=>construct(op,transitionOps[op],sources,p,cad);
function rail(face,refIndex,y,hold){
  const edgeId=face.edges.map(hold).findIndex(e=>Math.abs(hold(e.startPoint).y-y)<1e-7&&Math.abs(hold(e.endPoint).y-y)<1e-7);
  assert.ok(edgeId>=0);
  return {refIndex,edgeId};
}
function inputs(hold){
  const a=hold(cad.makePolygon([[0,-4,0],[12,-4,0],[12,0,0],[0,0,0]]));
  const b=hold(cad.makePolygon([[0,8,1],[12,8,1],[12,12,1],[0,12,1]]));
  return {sources:[a,b],params:{edgeA:rail(a,0,0,hold),faceA:{refIndex:0,faceId:0},
    edgeB:rail(b,1,8,hold),faceB:{refIndex:1,faceId:0},orderA:'G2',orderB:'G2',
    reverse:true,tensionsA:[.45,1.4,.45],tensionsB:[.8],optimize:'manual',toleranceMm:.001}};
}

test('independent filled bridge reports all four actual boundary endpoints',t=>{
  const {hold,close}=scope();
  try{
    const {sources,params}=inputs(hold);
    const result=hold(buildSurfaceBridge(sources,{a:{...params.edgeA,faceId:0,continuity:'G2'},
      b:{...params.edgeB,faceId:0,continuity:'G2'},pairing:'reverse'},cad));
    const q=result.freeformReport.seamQuality;
    assert.ok(validShape(result,oc));
    assert.equal(q.method,'final-trim-pcurves');
    assert.equal(q.validSamples,82);
    assert.notEqual(q.edges[0].edgeId,q.edges[1].edgeId);
    for(const [i,edge] of q.edges.entries()){
      assert.equal(edge.source.refIndex,i);
      assert.deepEqual(edge.endpoints.map(s=>s.t),[0,1]);
      assert.ok(edge.endpoints.every(s=>s.pointMm.every(Number.isFinite)&&s.positionGapMm<.01));
    }
    t.diagnostic(JSON.stringify({gap:q.maxGapMm,angle:q.maxAngleDeg,curvature:q.maxCurvatureDeltaPerMm,reached:q.reached}));
  }finally{close();}
});

test('G1 variable bridge retains a measured 1/R jump where an R4 cylinder meets its tangent plane',()=>{
  const {hold,close}=scope();
  try{
    const body=hold(cad.makeCylinder(4,12));
    const wall=body.faces.map(hold).find(f=>f.geomType==='CYLINDRE');
    const raw=hold(oc.BRep_Tool.Surface(wall.wrapped));
    const bounded=hold(new oc.BRepBuilderAPI_MakeFace(raw,1.5*Math.PI,2*Math.PI,0,12,1e-7));
    const a=hold(cad.cast(bounded.Face()));
    const b=hold(cad.makePolygon([[4,8,0],[4,8,12],[4,12,12],[4,12,0]]));
    const params={edgeA:rail(a,0,0,hold),faceA:{refIndex:0,faceId:0},edgeB:rail(b,1,8,hold),
      faceB:{refIndex:1,faceId:0},orderA:'G1',orderB:'G1',reverse:false,tensionsA:[1],tensionsB:[1],optimize:'manual',toleranceMm:.001};
    const sources=[a,b],saved=sources.map(s=>s.serialize());
    const shape=hold(run('variableBridge',sources,params));
    const q=shape.freeformReport.seamQuality;
    assert.equal(q.validSamples,258);
    assert.ok(q.reached&&validShape(shape,oc));
    near(q.maxAngleDeg,0);near(q.maxGapMm,0);
    near(q.maxCurvatureDeltaPerMm,.25);
    for(const edge of q.edges)for(const end of edge.endpoints)
      near(end.curvatureDeltaPerMm,edge.source.refIndex===0?.25:0);
    assert.deepEqual(sources.map(s=>s.serialize()),saved);
  }finally{close();}
});

test('closed blend report identifies both periodic end stations without counting two different vertices',()=>{
  const {hold,close}=scope();
  try {
    const a=hold(cad.makeCylinder(3,4)),b=hold(cad.makeCylinder(2,4,[0,0,10]));
    const cap=(body,z)=>body.faces.map(hold).findIndex(f=>Math.abs(hold(f.center).z-z)<1e-7);
    const params={a:{refIndex:0,faceId:cap(a,4)},b:{refIndex:1,faceId:cap(b,10)},tensionA:.8,tensionB:1};
    const solid=hold(run('blendSolid',[a,b],params));
    const {edges}=solid.freeformReport.seamQuality;
    assert.equal(edges.length,2);
    for(const edge of edges){
      assert.ok(edge.closed);
      const [start,end]=edge.endpoints;
      near(start.t,0);near(end.t,1);
      start.pointMm.forEach((x,i)=>near(x,end.pointMm[i]));
    }
  }finally{close();}
});

import {normalizeOperationParams} from '../src/operation-registry.js';
import {constructionSummary} from '../src/ui/forms/construction-fields.js';

test('local tension weights and two independent midpoint guides preserve the real G2 rails',t=>{
  const {hold,close}=scope();
  try{
    const {sources,params}=inputs(hold);
    params.tensionsA=[.8];
    const saved=sources.map(f=>f.serialize());
    const original=hold(run('variableBridge',sources,params));
    const point=(shape,u,v)=>hold(shape.pointOnSurface(u,v)).toTuple();
    const startGuideMm=point(original,0,.5),endGuideMm=point(original,1,.5);
    startGuideMm[2]+=.25;endGuideMm[2]-=.25;
    const settings=normalizeOperationParams('variableBridge',{...params,localWeights:[[.5,.25,1.4,.8]],startGuideMm,endGuideMm});
    const result=hold(run('variableBridge',sources,settings)),report=result.freeformReport;
    assert.ok(validShape(result,oc));
    assert.equal(report.seamQuality.validSamples,258);
    assert.ok(report.seamQuality.reached);
    near(report.seamQuality.maxCurvatureDeltaPerMm,0);
    near(report.seamQuality.maxAngleDeg,0);
    near(report.seamQuality.maxGapMm,0);
    assert.equal(report.controls.guides.length,2);
    for(const [u,expected] of [[0,startGuideMm],[1,endGuideMm]]){
      point(result,u,.5).forEach((v,i)=>near(v,expected[i]));
      near(report.controls.guides[u].errorMm,0);
    }
    for(const v of [0,1])for(let i=0;i<=32;i++){
      const old=point(original,i/32,v);
      point(result,i/32,v).forEach((x,k)=>near(x,old[k]));
    }
    const midShiftMm=point(result,.5,.5)[1]-point(original,.5,.5)[1];
    assert.ok(midShiftMm>.1);
    assert.match(constructionSummary(report),/实面采样 258\/258.*终点截面定位误差/);
    t.diagnostic(JSON.stringify({controls:report.controls,midShiftMm}));
    const folded={...settings,startGuideMm:[startGuideMm[0],-1,.3]};
    assert.throws(()=>run('variableBridge',sources,folded),e=>
      e.code==='FREEFORM_TOLERANCE'&&e.report.controls.minProgress<0);
    assert.throws(()=>run('variableBridge',sources,{...params,localWeights:[[.5,.25,1,3]]}),/局部倍率/);
    assert.deepEqual(sources.map(f=>f.serialize()),saved);
  }finally{close();}
});

test('section blend spans exact supports, retains both and rejects an incompatible depth axis',async()=>{
  const {makeSurface}=await import('../src/workbench/bspline-solid.js');
  const {hold,close}=scope();
  try{
    const panel=point=>{
      const poles=Array.from({length:4},(_,i)=>Array.from({length:4},(_,j)=>point(i/3,j/3)));
      const s=hold(makeSurface(cad,{poles,uDegree:3,vDegree:3,uKnotUnique:[0,1],vKnotUnique:[0,1],uMult:[4,4],vMult:[4,4]}));
      return hold(cad.cast(hold(new oc.BRepBuilderAPI_MakeFace(s,1e-7)).Face()));
    };
    const first=panel((u,v)=>[0,u-1,10*v]),second=panel((u,v)=>[1+u,1,10*v]);
    const sources=[first,second],before=sources.map(f=>f.serialize());
    const a={...rail(first,0,0,hold),faceId:0,continuity:'G2'};
    const edgeId=second.edges.map(hold).findIndex(e=>Math.abs(hold(e.startPoint).x-1)<1e-7&&Math.abs(hold(e.endPoint).x-1)<1e-7);
    const b={refIndex:1,edgeId,faceId:0,continuity:'G2'};
    const options={axis:'Y',entry:.3,exit:.3,carry:1};
    const build=sectionBlend=>buildSurfaceBridge(sources,{a,b,pairing:'direct',sectionBlend},cad);
    const bridge=hold(build(options)),report=bridge.freeformReport;
    assert.equal(report.negativeSamples,0);
    assert.ok(report.seams.every(s=>s.gapMm<1e-8&&s.angleDeg<1e-6));
    assert.deepEqual(sources.map(f=>f.serialize()),before);
    assert.throws(()=>build({...options,axis:'X'}),{code:'FREEFORM_BRIDGE'});
  }finally{close();}
});
