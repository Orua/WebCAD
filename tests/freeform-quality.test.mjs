import test,{before} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import init from 'replicad-opencascadejs';
import * as cad from 'replicad';
import {sewFaces} from '../src/surface-repair.js';
import {validatePageInput} from '../src/page-input-contracts.js';
import {sideRelation} from '../src/modeling/freeform/seam-side.js';
import {calculateSurfaceAnalysis} from '../src/modeling/freeform/surface-analysis.js';
import {scope,validShape} from '../src/modeling/freeform/exact-input.js';

let oc;
before(async()=>{
  const wasmBinary=await fs.readFile(new URL('../node_modules/replicad-opencascadejs/dist/replicad_single.wasm',import.meta.url));
  oc=await init({wasmBinary});cad.setOC(oc);
});
const inspect=(shape,edgeIds,options={})=>calculateSurfaceAnalysis(shape,{mode:'seams',edgeIds,samples:11,...options},cad);
const near=(value,target)=>assert.ok(Number.isFinite(value)&&Math.abs(value-target)<1e-8,value+' vs '+target);

test('surface input errors point to rejected fields without relaxing alternatives',()=>{
  const context={sessionId:'s',documentId:'d',documentInstanceId:'i'};
  const request=args=>validatePageInput('surfaceAnalysis',{context,bodyId:'part',...args});
  for(const [args,path] of [
    [{mode:'seams',edgeId:2,sideAt:1},'sideAt'],
    [{mode:'seams',edgeIds:[2],sideAt:0},'sideAt'],
    [{mode:'seams',edgeIds:[1],edgeId:2},'edgeId'],
    [{mode:'seams',edgeIds:[-1]},'edgeIds.0'],
    [{mode:'edgeAudit',samples:32},'samples'],
    [{mode:'comb',edgeId:2,samples:100},'samples'],
    [{mode:'thickness',faceIds:[0],grid:1},'grid'],
    [{mode:'other'},'mode'],
  ])assert.throws(()=>request(args),{code:'PARAM_SCHEMA_INVALID',path:'args.'+path});
  request({mode:'seams',edgeId:2,sideAt:.17});
  request({mode:'edgeAudit',samples:4097});
});

test('incoming surface sides distinguish a fold from a flat seam without using face normals',()=>{
  const {hold,close}=scope();
  try{
    assert.equal(sideRelation(null),'unresolved');
    for(const [dy,dz,relation] of [[2,.001,'same'],[-2,0,'opposite']]){
      const first=hold(cad.makePolygon([[0,0,0],[3,0,0],[3,3,0],[0,3,0]]));
      const other=hold(cad.makePolygon([[0,0,0],[3,0,0],[3,dy,dz],[0,dy,dz]]));
      const shell=hold(sewFaces({faces:[first,other],makeSolid:false,tolerance:1e-7},cad));
      const report=inspect(shell,shell.edges.map(hold).map((_,i)=>i));
      const joins=report.edges.filter(e=>e.faceIds.length===2);
      assert.equal(joins.length,1);
      const {sideCheck}=joins[0];
      assert.equal(sideCheck.relation,relation);
      assert.ok(sideCheck.t>0&&sideCheck.t<1);
      assert.ok(sideCheck.inward.every(v=>v&&Math.abs(Math.hypot(...v)-1)<1e-8));
      assert.equal(report.edges.filter(e=>e.sideCheck).length,1);
      const id=joins[0].edgeId;
      const explicit=inspect(shell,[id],{sideAt:.17}).edges[0];
      assert.equal(explicit.sideCheck.t,.17);
      assert.equal(explicit.sideCheck.relation,relation);
      assert.equal(explicit.samples.length,11);
      assert.throws(()=>inspect(shell,[id],{sideAt:1}),{code:'PARAM_SCHEMA_INVALID'});
    }
  }finally{close();}
});

test('R2 fillets are tangent but have a 0.5/mm curvature jump across the true shared edges',()=>{
  const {hold,close}=scope();
  try {
    const box=hold(cad.makeBox([0,0,0],[12,10,6]));
    const solid=hold(box.fillet(2,finder=>finder.inDirection('Z')));
    assert.ok(validShape(solid,oc));
    near(cad.measureVolume(solid),(120-4*(4-Math.PI))*6);
    const vertical=solid.edges.map(hold).flatMap((edge,id)=>
      Math.abs(hold(edge.startPoint).z-hold(edge.endPoint).z)>5?[id]:[]);
    assert.equal(vertical.length,8);
    const {continuity:c,edges,reviewEdges,diagnostics,samples}=inspect(solid,vertical);
    assert.deepEqual(diagnostics.highlightEdgeIds,vertical);
    assert.equal(diagnostics.regions.length,8);
    assert.equal(diagnostics.worst.code,'G2');
    assert.equal(diagnostics.worst.severity,'review');
    assert.ok(diagnostics.worst.suggestion.includes('曲率'));
    assert.ok(samples.every(s=>s.qualityCode==='G2'&&s.heatColor===diagnostics.worst.heatColor));
    for(const region of diagnostics.regions){
      assert.equal(region.firstIndex,0);
      assert.equal(region.lastIndex,10);
      near(region.endMm-region.startMm,6);
      near(region.boundsMm[0][2],0);near(region.boundsMm[1][2],6);
      assert.deepEqual(region.faceIds,edges.find(edge=>edge.edgeId===region.edgeId).faceIds);
    }
    assert.equal(c.basis,'sampled');
    assert.equal(c.validSamples,88);
    assert.equal(c.coverage,1);
    assert.deepEqual(c.reasons,[]);
    near(c.maxGapMm,0);near(c.maxAngleDeg,0);near(c.maxCurvatureDeltaPerMm,.5);
    assert.deepEqual(c.worst,c.worstCurvature);
    assert.ok(vertical.includes(c.worst.edgeId));
    assert.equal(c.worst.faceIds.length,2);
    assert.ok(c.worst.pointMm.every(Number.isFinite));
    assert.deepEqual(reviewEdges,[]);
    for(const edge of edges)for(const sample of edge.samples){
      near(sample.curvatureDeltaPerMm,.5);
      near(sample.curvatureAPerMm+sample.curvatureBPerMm,-.5);
    }
  }finally{close();}
});

test('periodic cylinder uses opposite pcurves and keeps signed curvature when orientation reverses',()=>{
  const {hold,close}=scope();
  try {
    const cylinder=hold(cad.makeCylinder(4,7));
    for(const [body,sign] of [[cylinder,-1],[hold(cad.cast(cylinder.wrapped.Reversed())),1]]){
      const {edges}=inspect(body,[0,1,2]);
      const seam=edges.find(row=>row.classification==='periodicSeam');
      assert.equal(seam.sideCheck,undefined);
      assert.equal(seam.continuity.coverage,1);
      near(seam.continuity.maxAngleDeg,0);
      for(const s of seam.samples){
        near(s.curvatureAPerMm,sign*.25);near(s.curvatureBPerMm,sign*.25);near(s.curvatureDeltaPerMm,0);
      }
    }
  }finally{close();}
});

test('sharp design edges retain measured G1 values without entering the legacy review list',()=>{
  const box=cad.makeBox([0,0,0],[2,3,4]);
  try {
    const report=inspect(box,[0,1],{intentionalEdgeIds:[0]});
    assert.equal(report.edges[0].sideCheck.relation,'angled');
    assert.deepEqual(report.reviewEdges,[1]);
    assert.deepEqual(report.diagnostics.highlightEdgeIds,[1]);
    assert.equal(report.diagnostics.worst.edgeId,1);
    assert.equal(report.diagnostics.worst.code,'G1');
    assert.equal(report.samples[0].qualityCode,'excluded');
    assert.notEqual(report.samples[0].heatColor,report.diagnostics.worst.heatColor);
    near(report.edges[0].continuity.maxAngleDeg,90);
    near(report.continuity.worst.angleDeg,90);
    assert.deepEqual(JSON.parse(JSON.stringify(report.continuity)),report.continuity);
  }finally{box.delete();}
});

test('open boundaries and degenerate pole edges count as missing, not zero deviation',()=>{
  const {hold,close}=scope();
  try {
    const face=hold(cad.makePolygon([[0,0,0],[3,0,0],[0,2,0]]));
    const open=inspect(face,[0,1]).continuity;
    assert.equal(open.coverage,0);
    assert.equal(open.worst,null);
    assert.deepEqual(open.reasons,[{reason:'openBoundary',count:22}]);
    assert.equal(open.maxCurvatureDeltaPerMm,null);
    const sphere=hold(cad.makeSphere(3));
    const {edges,continuity,diagnostics}=inspect(sphere,[0,1,2]);
    assert.equal(diagnostics.regions.length,4);
    assert.ok(diagnostics.regions.every(region=>region.severity==='unknown'));
    assert.equal(diagnostics.regions.filter(region=>region.boundsMm===null).length,2);
    const singular=diagnostics.regions.filter(region=>region.boundsMm);
    assert.deepEqual(singular.map(r=>r.firstIndex),[0,10]);
    assert.ok(singular.every(r=>r.worst.reason==='singular-sphere-pole'));
    const poles=edges.filter(row=>row.classification==='degenerate');
    assert.equal(poles.length,2);
    assert.ok(poles.every(row=>row.continuity.coverage===0));
    assert.equal(continuity.requestedSamples,33);
    assert.equal(continuity.normalSamples,11);
    assert.equal(continuity.validSamples,9);
    assert.equal(continuity.missingSamples,24);
    assert.equal(continuity.reasons.reduce((n,r)=>n+r.count,0),24);
    near(continuity.coverage,9/33);
  }finally{close();}
});

test('a sewn non-manifold edge cannot be reduced to an arbitrary pair of supports',()=>{
  const {hold,close}=scope();
  try {
    const sewing=hold(new oc.BRepBuilderAPI_Sewing(1e-6,true,true,true,true));
    for(const tip of [[0,1,0],[0,-1,0],[0,0,1]])
      sewing.Add(hold(cad.makePolygon([[0,0,0],[2,0,0],tip])).wrapped);
    sewing.Perform();
    const shape=hold(cad.cast(sewing.SewedShape()));
    const {edges,continuity}=inspect(shape,shape.edges.map(hold).map((_,id)=>id));
    const joint=edges.find(e=>e.classification==='nonManifold');
    assert.equal(joint.faceIds.length,3);
    assert.deepEqual(joint.continuity.reasons,[{reason:'nonManifold',count:11}]);
    assert.equal(continuity.coverage,0);
  }finally{close();}
});

import {CadKernel} from '../src/cad-kernel.js';
import {signedVolume} from '../src/modeling/precise-volume.js';
import {readFairingOptions} from '../src/modeling/freeform/quality/fairing-audit.js';

test('whole-face fairing preserves a protected region and reports the actual BRep and optical changes',async t=>{
  const kernel=new CadKernel(oc),{hold,close}=scope();
  try {
    const points=Array.from({length:9},(_,i)=>Array.from({length:9},(_,j)=>
      [i*2,j*2,.35*Math.exp(-((i-4)**2+(j-4)**2))]));
    const features=[{id:'surface',op:'fittedSurface',params:{points,tolerance:.001},refs:[]},
      {id:'wall',op:'thickenFace',params:{faceId:0,thickness:1},refs:['surface']}];
    const run=()=>kernel.rebuild({version:2,imports:{},features});
    await run();
    const source=kernel.shapes.get('wall'),faces=source.faces.map(hold);
    const faceId=faces.findIndex(face=>face.geomType==='BSPLINE_SURFACE');
    assert.ok(faceId>=0);
    const at=(face,u,v)=>hold(face.pointOnSurface(u,v)).toTuple();
    const center=at(faces[faceId],.5,.5),lock=at(faces[faceId],.25,.26),nearLock=at(faces[faceId],.26,.27);
    const before=signedVolume(source,oc);
    const fairing={iterations:4,strength:.55,wholeFace:true,lockRings:2};
    const params={strategy:'fair',faceId,scope:{kind:'point',pointMm:center},direction:{kind:'normal'},
      influenceMm:4,amountMm:.02,lockPointsMm:[lock],fairing};
    features.push({id:'fair',op:'surfaceSculpt',refs:['wall'],params});
    const {bodies}=await run();
    const shape=kernel.shapes.get('fair'),report=bodies.find(b=>b.id==='fair').surfaceSculptReport;
    const current=shape.faces.map(hold)[faceId],q=report.quality;
    assert.ok(validShape(shape,oc));
    assert.equal(shape.solids.map(hold).length,1);
    assert.deepEqual(report.fairing,fairing);
    assert.ok(report.changedControlPoints>0&&report.maxControlShiftMm<=.02000001);
    near(report.maxBoundaryDriftMm,0);
    near(report.maxBoundaryNormalDriftDeg,0);
    near(q.before.volumeMm3,before);
    near(q.after.volumeMm3,signedVolume(shape,oc));
    near(q.volumeChangeMm3,q.after.volumeMm3-before);
    assert.equal(q.coverage,1);
    assert.ok(q.maxDeviationMm>0&&q.maxDeviationMm<=.02000001);
    assert.ok(q.rmsDeviationMm>0&&q.rmsDeviationMm<=q.maxDeviationMm);
    assert.ok(q.maxReflectionChangeDeg>0&&q.maxNormalChangeDeg>0);
    t.diagnostic(JSON.stringify(q));
    assert.ok(q.after.maxAbsCurvaturePerMm<q.before.maxAbsCurvaturePerMm);
    assert.ok(q.after.rmsCurvaturePerMm<q.before.rmsCurvaturePerMm);
    for(const [point,u,v] of [[lock,.25,.26],[nearLock,.26,.27]])
      at(current,u,v).forEach((x,i)=>near(x,point[i]));

    const {amountMm,...auto}=params;
    const measureFairing=async args=>{
      features.at(-1).params=args;
      const {bodies}=await run();
      return bodies.find(body=>body.id==='fair').surfaceSculptReport;
    };
    const omitted=await measureFairing(auto);
    const zero=await measureFairing({...auto,amountMm:0});
    assert.ok(omitted.changedControlPoints>0&&omitted.quality.maxDeviationMm>0);
    near(omitted.maxControlShiftMm,zero.maxControlShiftMm,1e-9);
    near(omitted.quality.maxDeviationMm,zero.quality.maxDeviationMm,1e-9);
  }finally{close();kernel.dispose();}
});

test('legacy sculpting has no extra settings and invalid fairing combinations fail explicitly',()=>{
  const input={strategy:'fair',scope:{kind:'point'}};
  assert.equal(readFairingOptions(input),null);
  const defaults={strength:.65,iterations:12,wholeFace:false,lockRings:0};
  assert.deepEqual(readFairingOptions({...input,fairing:{}}),defaults);
  assert.throws(()=>readFairingOptions({...input,fairing:{iterations:0}}),{code:'PARAM_RANGE_INVALID'});
  assert.throws(()=>readFairingOptions({...input,fairing:{lockRings:1}}),{code:'PARAM_SCHEMA_INVALID'});
  assert.throws(()=>readFairingOptions({...input,strategy:'displace',fairing:{}}),{code:'PARAM_SCHEMA_INVALID'});
  assert.throws(()=>readFairingOptions({...input,scope:{kind:'region'},fairing:{wholeFace:true}}),{code:'PARAM_SCHEMA_INVALID'});
});

import {closePlanarBack} from '../src/modeling/freeform/shared-edge-bridge.js';
import {buildSurfaceBridge} from '../src/modeling/freeform/surface-bridge.js';
import {transitionOps} from '../src/modeling/freeform/solid-transition.js';
import {construct,faceOf} from '../src/modeling/freeform/construction.js';
import {makeSurface} from '../src/workbench/bspline-solid.js';

function patch(hold,x0,x1,z,reverse=false) {
  const poles=Array.from({length:4},(_,i)=>Array.from({length:4},(_,j)=>{
    const x=x0+(x1-x0)*i/3,y=2*(reverse?3-j:j);
    return [x,y,z(x,y,i)];
  }));
  const surface=hold(makeSurface(cad,{poles,uDegree:3,vDegree:3,
    uKnotUnique:[0,1],uMult:[4,4],vKnotUnique:[0,1],vMult:[4,4]}));
  return faceOf(surface,{hold,cad,oc});
}

test('solid bridge reports both actual blend seams and their measured transverse curvature',()=>{
  const {hold,close}=scope();
  try {
    const a=hold(cad.makeCylinder(3,4)),b=hold(cad.makeCylinder(2,4,[0,0,10]));
    const cap=(body,z)=>body.faces.map(hold).findIndex(f=>Math.abs(hold(f.center).z-z)<1e-7);
    const params={a:{refIndex:0,faceId:cap(a,4)},b:{refIndex:1,faceId:cap(b,10)},tensionA:.8,tensionB:1};
    const solid=hold(construct('blendSolid',transitionOps.blendSolid,[a,b],params,cad));
    assert.ok(validShape(solid,oc));
    const q=solid.freeformReport.seamQuality;
    assert.equal(q.validSamples,66);
    assert.equal(q.coverage,1);
    assert.equal(new Set(q.edgeIds).size,2);
    near(q.maxCurvatureDeltaPerMm,0);
    near(q.maxGapMm,0);
    near(q.maxAngleDeg,0);
  }finally{close();}
});

test('G1 shared edge setback exposes the G2 jump of the finished flat-back solid',()=>{
  const {hold,close}=scope();
  try {
    const front=[patch(hold,-8,0,x=>2+x*.1),patch(hold,0,8,x=>2-x*.1)];
    const body=hold(closePlanarBack(front,0,cad,oc,hold));
    const edges=body.edges.map(hold);
    const edgeId=edges.findIndex(e=>Math.abs(hold(e.pointAt(.5)).z-2)<1e-7);
    const {faceIds}=inspect(body,[edgeId]).edges[0];
    const side=faceId=>({refIndex:0,edgeId,faceId,continuity:'G1'});
    const shape=hold(buildSurfaceBridge([body],{a:side(faceIds[0]),b:side(faceIds[1]),
      pairing:'direct',sharedTrim:{beforeMm:.65,afterMm:.9}},cad));
    assert.ok(validShape(shape,oc));
    assert.equal(shape.solids.map(hold).length,1);
    const q=shape.freeformReport.seamQuality;
    assert.equal(q.coverage,1);
    assert.equal(q.validSamples,166);
    assert.ok(q.maxGapMm<1e-6&&q.maxAngleDeg<.3);
    assert.ok(q.maxCurvatureDeltaPerMm>.01);
    const measured=inspect(shape,q.edgeIds).continuity;
    near(q.maxCurvatureDeltaPerMm,measured.maxCurvatureDeltaPerMm);
  }finally{close();}
});

function matchParams(hold,faces,continuity){
  const [a,b]=faces.map((face,refIndex)=>{
    const edgeId=face.edges.map(hold).findIndex(edge=>Math.abs(hold(edge.pointAt(.5)).x)<1e-7);
    assert.ok(edgeId>=0);
    return {refIndex,edgeId,faceId:0,continuity};
  });
  return {a,b,pairing:'direct',toleranceMm:.001,match:{influenceMm:2,strength:1}};
}

test('single-sided matching preserves both inputs and keeps the inactive band fixed for G0, G1 and G2',()=>{
  const {hold,close}=scope();
  try{
    const a=patch(hold,-8,0,x=>2.05+.15*x),b=patch(hold,0,8,x=>2+.03*x*x);
    const sources=[a,b],saved=sources.map(f=>f.serialize());
    for(const continuity of ['G0','G1','G2']){
      const result=hold(buildSurfaceBridge(sources,matchParams(hold,sources,continuity),cad));
      const {before,after,reached,protectedDriftMm}=result.freeformReport;
      assert.ok(validShape(result,oc)&&reached);
      near(before.maxGapMm,.05);
      assert.ok(before.maxAngleDeg>1&&before.maxCurvatureDeltaPerMm>.01);
      near(after.maxGapMm,0);
      if(continuity==='G0')near(after.maxAngleDeg,before.maxAngleDeg);
      else near(after.maxAngleDeg,0);
      if(continuity==='G2')near(after.maxCurvatureDeltaPerMm,0);
      near(protectedDriftMm,0);
      const previous=hold(a.pointOnSurface(.5,.25)).toTuple();
      hold(result.pointOnSurface(.5,.25)).toTuple().forEach((v,i)=>near(v,previous[i]));
      assert.deepEqual(sources.map(f=>f.serialize()),saved);
    }
  }finally{close();}
});

test('reversed B-spline edge pairs pass an independent G2 check after sewing, partial strength fails with evidence',()=>{
  const {hold,close}=scope();
  try{
    const a=patch(hold,-8,0,x=>2.05+.15*x),b=patch(hold,0,8,x=>2+.03*x*x,true);
    const sources=[a,b],saved=sources.map(f=>f.serialize());
    const params={...matchParams(hold,sources,'G2'),pairing:'reverse'};
    assert.throws(()=>buildSurfaceBridge(sources,{...params,match:{...params.match,strength:.5}},cad),error=>{
      assert.equal(error.code,'FREEFORM_TOLERANCE');
      assert.equal(error.report.reached,false);
      near(error.report.after.maxGapMm,.025);
      return true;
    });
    assert.deepEqual(sources.map(f=>f.serialize()),saved);
    const result=hold(buildSurfaceBridge(sources,params,cad));
    const sewing=hold(new oc.BRepBuilderAPI_Sewing(1e-6,true,true,true,false));
    for(const face of [result,b])sewing.Add(face.wrapped);
    sewing.Perform();
    const joined=hold(cad.cast(sewing.SewedShape()));
    assert.ok(validShape(joined,oc));
    const joint=inspect(joined,joined.edges.map(hold).map((_,i)=>i)).edges.filter(e=>e.faceIds.length===2);
    assert.equal(joint.length,1);
    const q=joint[0].continuity;
    assert.equal(q.coverage,1);
    near(q.maxGapMm,0);near(q.maxAngleDeg,0);near(q.maxCurvatureDeltaPerMm,0);
  }finally{close();}
});

import {normalizeOperationParams} from '../src/operation-registry.js';
test('surfaceBridge match runs through normalized feature history on fitted B-spline faces',async()=>{
  const kernel=new CadKernel(oc),{hold,close}=scope();
  try{
    const features=[-1,1].map((side,index)=>({id:'face'+index,op:'fittedSurface',refs:[],params:{
      points:Array.from({length:5},(_,i)=>Array.from({length:5},(_,j)=>{
        const x=2*i+(side===1?0:-8);
        return [x,2*j,(side===1?.01*x*x:.03+.08*x)+.001*j*j];
      })),tolerance:.001}}));
    const run=()=>kernel.rebuild({version:2,imports:{},features});
    await run();
    const refs=features.map(f=>f.id),sources=refs.map(id=>kernel.shapes.get(id));
    const input=matchParams(hold,sources,'G2');
    const params=normalizeOperationParams('surfaceBridge',input);
    features.push({id:'matched',op:'surfaceBridge',params,refs});
    const {bodies}=await run();
    const report=bodies.find(b=>b.id==='matched').freeformReport;
    assert.ok(report.reached);
    assert.equal(report.after.validSamples,41);
    near(report.after.maxGapMm,0);
    near(report.after.maxAngleDeg,0);
    near(report.after.maxCurvatureDeltaPerMm,0);
    near(report.protectedDriftMm,0);
    const previous=kernel.shapes.get('matched').serialize();
    const rejected=structuredClone(features);
    rejected.at(-1).params.match.strength=.5;
    await assert.rejects(kernel.rebuild({version:2,imports:{},features:rejected}),error=>{
      assert.equal(error.code,'FREEFORM_TOLERANCE');
      assert.equal(error.report.reached,false);
      assert.ok(error.report.after.maxGapMm>params.toleranceMm);
      return true;
    });
    assert.equal(kernel.shapes.get('matched').serialize(),previous);
  }finally{close();kernel.dispose();}
});
