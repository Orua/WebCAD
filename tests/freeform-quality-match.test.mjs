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

test('two rational boundary bands match simultaneously and preserve the middle of the source face',t=>{
  const {hold,close}=scope();
  try{
    const a=rationalPatch(hold,-8,0,(x,y)=>2.05+.01*x+.02*y);
    const b=rationalPatch(hold,0,8,(x,y)=>2+.03*x*x+.02*y,{v:[1,1.04,.95,1],factor:3});
    const c=rationalPatch(hold,-16,-8,(x,y)=>2+.018*(x+8)**2+.02*y,{u:[1,1.07,1.09,1],factor:.8});
    const sources=[a,b,c],saved=sources.map(f=>f.serialize());
    const input=paramsFor(hold,a,b);
    input.match.opposite={edgeId:edgeAt(a,-8,hold),pairing:'direct',
      target:{refIndex:2,faceId:0,edgeId:edgeAt(c,-8,hold),continuity:'G2'}};
    const params=normalizeOperationParams('surfaceBridge',input);
    const matched=hold(buildSurfaceBridge(sources,params,cad));
    const {boundaries,before,after,protectedDriftMm}=matched.freeformReport;
    assert.ok(validShape(matched,oc));
    assert.equal(boundaries.length,2);
    assert.equal(after.validSamples,82);
    assert.ok(boundaries.every(row=>row.reached&&row.before.maxGapMm>.02&&row.before.maxAngleDeg>1));
    checkG2(after);
    assert.ok(protectedDriftMm<1e-8);
    const mid=hold(a.pointOnSurface(.5,.23)).toTuple();
    hold(matched.pointOnSurface(.5,.23)).toTuple().forEach((x,i)=>assert.ok(Math.abs(x-mid[i])<1e-8));
    const seams=sewnSeams(hold,[b,matched,c]);
    assert.equal(seams.length,2);
    for(const {continuity:q} of seams){assert.equal(q.validSamples,23);checkG2(q);}
    t.diagnostic(JSON.stringify({before,after,protectedDriftMm}));
    assert.throws(()=>buildSurfaceBridge(sources,{...params,match:{...params.match,influenceMm:6}},cad),
      e=>e.code==='FREEFORM_BRIDGE'&&e.message.includes('重叠'));
    const adjacent=a.edges.map(hold).findIndex(e=>Math.abs(hold(e.startPoint).x-hold(e.endPoint).x)>1);
    const invalid=structuredClone(params);
    invalid.match.opposite.edgeId=adjacent;
    assert.throws(()=>buildSurfaceBridge(sources,invalid,cad),e=>e.code==='FREEFORM_BRIDGE'&&e.message.includes('相对'));
    assert.deepEqual(sources.map(f=>f.serialize()),saved);
  }finally{close();}
});

function withHole(face,hold){
  const surface=hold(oc.BRep_Tool.Surface(face.wrapped));
  const axis=hold(new oc.gp_Ax2d(hold(new oc.gp_Pnt2d(.5,.5)),hold(new oc.gp_Dir2d(1,0))));
  const circle=hold(new oc.Geom2d_Circle(axis,.07,false));
  const edge=hold(new oc.BRepBuilderAPI_MakeEdge(circle,surface,0,2*Math.PI));
  assert.ok(edge.IsDone());
  const raw=hold(cad.cast(edge.Edge()));
  assert.ok(oc.BRepLib.BuildCurve3d(raw.wrapped,1e-9,oc.GeomAbs_Shape.GeomAbs_C1,14,512));
  const wire=hold(cad.assembleWire([raw]));
  const builder=hold(new oc.BRepBuilderAPI_MakeFace(surface,1e-7));
  builder.Add(wire.wrapped);
  assert.ok(builder.IsDone());
  const out=hold(cad.cast(builder.Face()));
  assert.ok(validShape(out,oc));
  assert.equal(out.wires.map(hold).length,2);
  return out;
}

test('protected hole survives a rational boundary match and an intersecting band is rejected',t=>{
  const {hold,close}=scope();
  try{
    const full=rationalPatch(hold,-8,0,(x,y)=>2.05+.15*x+.02*y);
    const a=withHole(full,hold),b=withHole(rationalPatch(hold,0,8,(x,y)=>2+.03*x*x+.02*y,{factor:2}),hold);
    const sources=[a,b],saved=sources.map(f=>f.serialize());
    const params=paramsFor(hold,a,b);
    const output=hold(buildSurfaceBridge(sources,params,cad));
    const {trim,after}=output.freeformReport;
    checkG2(after);
    assert.ok(validShape(output,oc));
    assert.equal(trim.sourceHoleCount,1);
    assert.equal(trim.trimmedReferenceCount,1);
    assert.equal(trim.holeEdgeCount,1);
    assert.ok(trim.maxHoleDriftMm<1e-6);
    assert.equal(output.wires.map(hold).length,2);
    const center=hold(cad.makeVertex(hold(full.pointOnSurface(.5,.5)).toTuple()));
    const clearance=cad.measureDistanceBetween(a,center);
    assert.ok(clearance>.3);
    assert.ok(Math.abs(clearance-cad.measureDistanceBetween(output,center))<1e-6);
    const seams=sewnSeams(hold,[output,b]);
    assert.equal(seams.length,1);
    checkG2(seams[0].continuity);
    t.diagnostic(JSON.stringify({trim,after,clearance}));
    assert.throws(()=>buildSurfaceBridge(sources,{...params,match:{...params.match,influenceMm:6}},cad),
      e=>e.code==='FREEFORM_BRIDGE'&&e.message.includes('孔圈的控制范围'));
    assert.deepEqual(sources.map(f=>f.serialize()),saved);
  }finally{close();}
});
