import test,{before} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import init from 'replicad-opencascadejs';
import * as cad from 'replicad';
import {scope,validShape} from '../src/modeling/freeform/exact-input.js';
import {faceOf,array} from '../src/modeling/freeform/construction.js';
import {buildSurfaceBridge} from '../src/modeling/freeform/surface-bridge.js';
import {calculateSurfaceAnalysis} from '../src/modeling/freeform/surface-analysis.js';
import {normalizeOperationParams} from '../src/operation-registry.js';

let oc;
before(async()=>{
  const wasmBinary=await fs.readFile(new URL('../node_modules/replicad-opencascadejs/dist/replicad_single.wasm',import.meta.url));
  oc=await init({wasmBinary});cad.setOC(oc);
});

function rationalPatch(hold,x0,x1,z,{u=[1,1.08,.95,1],v=[1,.94,1.02,1],factor=1}={}) {
  const poles=hold(new oc.NCollection_Array2_gp_Pnt(1,4,1,4));
  const weights=hold(new oc.NCollection_Array2_double(1,4,1,4));
  const point=hold(new oc.gp_Pnt());
  for(let i=0;i<4;i++)for(let j=0;j<4;j++){
    const x=x0+(x1-x0)*i/3,y=j*2;
    point.SetCoord(x,y,z(x,y));
    poles.SetValue(i+1,j+1,point);
    weights.SetValue(i+1,j+1,factor*u[i]*v[j]);
  }
  const knots=array(oc.NCollection_Array1_double,[0,1],hold),mult=array(oc.NCollection_Array1_int,[4,4],hold);
  const surface=hold(new oc.Geom_BSplineSurface(poles,weights,knots,knots,mult,mult,3,3,false,false));
  return faceOf(surface,{hold,cad,oc});
}

function edgeAt(face,x,hold) {
  const edgeId=face.edges.map(hold).findIndex(e=>Math.abs(hold(e.startPoint).x-x)<1e-7&&Math.abs(hold(e.endPoint).x-x)<1e-7);
  assert.ok(edgeId>=0);
  return edgeId;
}

function paramsFor(hold,a,b) {
  const seam=(face,refIndex)=>({refIndex,faceId:0,edgeId:edgeAt(face,0,hold),continuity:'G2'});
  return {a:seam(a,0),b:seam(b,1),pairing:'direct',toleranceMm:.001,match:{strength:1,influenceMm:2}};
}

function sewnSeams(hold,faces) {
  const sewing=hold(new oc.BRepBuilderAPI_Sewing(1e-6,true,true,true,false));
  for(const face of faces)sewing.Add(face.wrapped);
  sewing.Perform();
  const joined=hold(cad.cast(sewing.SewedShape()));
  assert.ok(validShape(joined,oc));
  const edgeIds=joined.edges.map(hold).map((_,i)=>i);
  return calculateSurfaceAnalysis(joined,{mode:'seams',edgeIds,samples:23},cad).edges.filter(e=>e.faceIds.length===2);
}

function checkG2(q) {
  assert.ok(q.maxGapMm<1e-8&&q.maxAngleDeg<1e-8&&q.maxCurvatureDeltaPerMm<1e-8,JSON.stringify(q));
}

test('rational boundary matching uses homogeneous jets and verifies G2 on the sewn seam',t=>{
  const {hold,close}=scope();
  try {
    const a=rationalPatch(hold,-8,0,(x,y)=>2.05+.15*x+.02*y);
    const b=rationalPatch(hold,0,8,(x,y)=>2+.03*x*x+.02*y,{v:[1,1.04,.95,1],factor:3});
    const sources=[a,b],saved=sources.map(f=>f.serialize());
    const params=normalizeOperationParams('surfaceBridge',paramsFor(hold,a,b));
    const matched=hold(buildSurfaceBridge(sources,params,cad));
    const {before,after,rational,reached,protectedDriftMm}=matched.freeformReport;
    assert.ok(validShape(matched,oc)&&reached&&rational);
    assert.ok(before.maxGapMm>.05&&before.maxAngleDeg>1&&before.maxCurvatureDeltaPerMm>.01);
    assert.ok(protectedDriftMm<1e-8);
    checkG2(after);
    const seams=sewnSeams(hold,[matched,b]);
    assert.equal(seams.length,1);
    const q=seams[0].continuity;
    assert.equal(q.validSamples,23);
    checkG2(q);
    t.diagnostic(JSON.stringify({before,after,protectedDriftMm,independentCurvatureDeltaPerMm:q.maxCurvatureDeltaPerMm}));
    assert.throws(()=>buildSurfaceBridge(sources,{...params,match:{...params.match,strength:.5}},cad),e=>
      e.code==='FREEFORM_TOLERANCE'&&!e.report.reached&&e.report.after.maxGapMm>params.toleranceMm);
    assert.deepEqual(sources.map(f=>f.serialize()),saved);
  }finally{close();}
});
