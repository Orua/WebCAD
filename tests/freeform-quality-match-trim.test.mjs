import assert from 'node:assert/strict';
import test,{before,after} from 'node:test';
import * as cad from 'replicad';
import {createKernel,measureExact,reopenStep} from './freeform-exchange.mjs';
import {buildSurfaceBridge} from '../src/modeling/freeform/surface-bridge.js';
import {calculateSurfaceAnalysis} from '../src/modeling/freeform/surface-analysis.js';
import {array} from '../src/modeling/freeform/construction.js';
import {distance,scope,validShape} from '../src/modeling/freeform/exact-input.js';
import {makeSurface} from '../src/workbench/bspline-solid.js';
import {normalizeOperationParams} from '../src/operation-registry.js';

let kernel,oc;
before(async()=>{kernel=await createKernel();oc=kernel.oc;});
after(()=>kernel.dispose());

function piece(hold,side,{weight=.92,backtrack=false}={}){
  const x0=side?-2:-8,lower=side?.2:.8,fixed=side?1:0;
  const poles=Array.from({length:4},(_,i)=>Array.from({length:4},(_,j)=>{
    const x=x0+10*i/3,y=2*j;
    // Exact cubic Bernstein coefficients for .025*x², not point samples.
    const quadratic=x0*x0+2*x0*10*i/3+100*i*(i-1)/6;
    return [x,y,2+.02*y+(side?.025*quadratic:.05+.12*x)];
  }));
  const surface=hold(makeSurface(cad,{poles,uDegree:3,vDegree:3,
    uKnotUnique:[0,1],vKnotUnique:[0,1],uMult:[4,4],vMult:[4,4]}));
  function edge(points,weights=points.map(()=>1)){
    const n=points.length;
    const spline=hold(new oc.Geom2d_BSplineCurve(
      array(oc.NCollection_Array1_gp_Pnt2d,points.map(p=>hold(new oc.gp_Pnt2d(...p))),hold),
      array(oc.NCollection_Array1_double,weights,hold),array(oc.NCollection_Array1_double,[0,1],hold),
      array(oc.NCollection_Array1_int,[n,n],hold),n-1,false));
    const maker=hold(new oc.BRepBuilderAPI_MakeEdge(spline,surface,0,1));
    assert.ok(maker.IsDone());
    const raw=hold(cad.cast(maker.Edge()));
    assert.ok(oc.BRepLib.BuildCurve3d(raw.wrapped,1e-9,oc.GeomAbs_Shape.GeomAbs_C1,14,512));
    return raw;
  }
  const boundary=backtrack?[[lower,0],[lower+.09,.7],[lower+.04,.3],[lower,1]]:
    [[lower,0],[lower+.08,.5],[lower,1]];
  const rail=edge(boundary,backtrack?[1,1,1,1]:[1,weight,1]);
  const wire=hold(cad.assembleWire([edge([[fixed,0],[lower,0]]),rail,
    edge([[lower,1],[fixed,1]]),edge([[fixed,1],[fixed,0]])]));
  const maker=hold(new oc.BRepBuilderAPI_MakeFace(surface,wire.wrapped,true));
  assert.ok(maker.IsDone());
  const face=hold(cad.cast(maker.Face()));
  assert.ok(validShape(face,oc));
  const edgeId=face.edges.map(hold).findIndex(e=>Math.abs(hold(e.pointAt(.5)).x)<1);
  assert.ok(edgeId>=0);
  return {face,edgeId,surface,ref:{refIndex:side,faceId:0,edgeId,continuity:'G2'}};
}

test('curved rational trims on two independent patches match on the actual common boundary',async t=>{
  const {hold,close}=scope();
  try{
    const a=piece(hold,0),b=piece(hold,1),sources=[a.face,b.face],saved=sources.map(f=>f.serialize());
    const params=normalizeOperationParams('surfaceBridge',{a:a.ref,b:b.ref,pairing:'direct',toleranceMm:.001,
      match:{strength:1,influenceMm:2}});
    const matched=hold(buildSurfaceBridge(sources,params,cad));
    assert.ok(validShape(matched,oc));
    const {trim,before,after,reached,protectedDriftMm}=matched.freeformReport;
    assert.ok(reached&&before.maxGapMm>.04&&before.maxAngleDeg>2&&before.maxCurvatureDeltaPerMm>.01);
    for(const chart of [trim.sourceChart,trim.referenceChart]){
      assert.equal(chart.method,'bernstein-composition');
      assert.equal(chart.profileDegree,2);
      assert.equal(chart.vDegree,12);
      assert.equal(chart.sampleCount,369);
      assert.ok(chart.maxDeviationMm<1e-8&&chart.maxEdgeGapMm<1e-6);
    }
    assert.ok(protectedDriftMm<1e-8);
    assert.equal(after.validSamples,41);
    assert.ok(after.maxGapMm<1e-8&&after.maxAngleDeg<1e-8&&after.maxCurvatureDeltaPerMm<1e-8);
    // Directly compare an interior point well beyond the edited band.
    const original=hold(a.surface.Value(.25*(.8+.92*.88)/1.92,.5));
    assert.ok(distance(hold(matched.pointOnSurface(.25,.5)).toTuple(),
      [original.X(),original.Y(),original.Z()])<1e-8);
    const sewing=hold(new oc.BRepBuilderAPI_Sewing(1e-6,true,true,true,false));
    for(const face of [matched,b.face])sewing.Add(face.wrapped);
    sewing.Perform();
    const joined=hold(cad.cast(sewing.SewedShape()));
    const edgeIds=joined.edges.map(hold).map((_,id)=>id);
    const joint=calculateSurfaceAnalysis(joined,{mode:'seams',edgeIds,samples:23},cad).edges.filter(e=>e.faceIds.length===2);
    assert.equal(joint.length,1);
    const actual=joint[0].continuity;
    assert.equal(actual.validSamples,23);
    assert.ok(actual.maxGapMm<1e-6&&actual.maxAngleDeg<1e-5&&actual.maxCurvatureDeltaPerMm<1e-6);
    const built=measureExact(kernel,joined);
    const bytes=new Uint8Array(await cad.exportSTEP([{shape:joined}]).arrayBuffer());
    const reopened=await reopenStep(bytes,{inspectSeams:true});
    t.diagnostic(JSON.stringify({trim,before,after,protectedDriftMm,actualGap:actual.maxGapMm,
      actualAngle:actual.maxAngleDeg,actualD2:actual.maxCurvatureDeltaPerMm,built,reopened,bytes:bytes.length}));
    for(const body of [built,reopened]){
      assert.ok(body.valid&&!body.closed);
      assert.equal(body.solidCount,0);
      assert.equal(body.shellCount,1);
      assert.equal(body.faceCount,2);
      assert.equal(body.edgeCount,7);
      assert.deepEqual(body.surfaces,['BSPLINE_SURFACE','BSPLINE_SURFACE']);
    }
    assert.ok(Math.abs(reopened.area-built.area)<1e-4);
    for(const side of ['min','max'])assert.ok(distance(reopened.bounds[side],built.bounds[side])<.01);
    assert.equal(reopened.seams.valid,11);
    assert.ok(reopened.seams.gap<1e-6&&reopened.seams.angle<1e-5&&reopened.seams.curvature<1e-6);
    assert.throws(()=>buildSurfaceBridge(sources,{...params,match:{...params.match,strength:.5}},cad),
      error=>error.code==='FREEFORM_TOLERANCE'&&error.report.after.maxGapMm>.01&&!error.report.reached);
    assert.deepEqual(sources.map(f=>f.serialize()),saved);
  }finally{close();}
});

test('nonmonotone parameter control polygons are rejected before the existing match solver',()=>{
  const {hold,close}=scope();
  try{
    const a=piece(hold,0,{backtrack:true}),b=piece(hold,1);
    const sources=[a.face,b.face],saved=sources.map(f=>f.serialize());
    assert.throws(()=>buildSurfaceBridge(sources,{a:a.ref,b:b.ref,pairing:'direct',
      match:{strength:1,influenceMm:2}},cad),e=>e.code==='FREEFORM_BRIDGE'&&e.message.includes('单调'));
    assert.deepEqual(sources.map(f=>f.serialize()),saved);
  }finally{close();}
});

test('native STEP inputs retain their rational trimming curves through query and match history',async()=>{
  const {hold,close}=scope();
  try{
    const imports={},features=[],refs=['source','support'];
    for(const [i,key] of refs.entries()){
      const {face}=piece(hold,i),blob=cad.exportSTEP([{shape:face}]);
      imports[key]={format:'step',data:Buffer.from(await blob.arrayBuffer()).toString('base64')};
      features.push({op:'import',id:key,params:{key},refs:[]});
    }
    const run=()=>kernel.rebuild({version:2,imports,features});
    await run();
    const edges=[];
    for(const id of refs){
      const {items}=await kernel.queryGeometry(id,'edge');
      const rails=items.filter(e=>Math.abs(e.startPoint[0])<1e-6&&Math.abs(e.endPoint[0])<1e-6);
      assert.equal(rails.length,1);
      assert.ok(rails[0].lengthMidpoint[0]>.35);
      edges.push(rails[0]);
    }
    const side=i=>({refIndex:i,faceId:0,edgeId:edges[i].edgeId,continuity:'G2'});
    const ascending=edges.map(e=>e.startPoint[1]<e.endPoint[1]);
    const params=normalizeOperationParams('surfaceBridge',{a:side(0),b:side(1),
      pairing:ascending[0]===ascending[1]?'direct':'reverse',toleranceMm:.001,match:{strength:1,influenceMm:2}});
    features.push({id:'finished',op:'surfaceBridge',refs,params});
    const {bodies}=await run();
    const report=bodies.find(b=>b.id==='finished').freeformReport;
    assert.ok(report.reached&&report.rational);
    assert.equal(report.after.validSamples,41);
    assert.ok(report.after.maxGapMm<1e-8&&report.after.maxAngleDeg<1e-8&&report.after.maxCurvatureDeltaPerMm<1e-8);
    const saved=kernel.activeShape('finished').serialize();
    features[2]={...features[2],params:{...params,match:{...params.match,strength:.5}}};
    await assert.rejects(run(),e=>e.code==='FREEFORM_TOLERANCE'&&!e.report.reached);
    assert.equal(kernel.activeShape('finished').serialize(),saved);
  }finally{close();}
});
