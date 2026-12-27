import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile,writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import init from 'replicad-opencascadejs';
import * as cad from 'replicad';
import {construct} from '../src/modeling/freeform/construction.js';
import {curveOps} from '../src/modeling/freeform/curve-ops.js';
import {validShape} from '../src/modeling/freeform/exact-input.js';
import {buildProfileSweep} from '../src/modeling/profiles/profile-solid-features.js';
import {constructionSummary} from '../src/ui/forms/construction-fields.js';

const oc=await init({wasmBinary:await readFile(new URL('../node_modules/replicad-opencascadejs/dist/replicad_single.wasm',import.meta.url))});
cad.setOC(oc);
const e=(refIndex,edgeId=0)=>({refIndex,edgeId});
const run=(op,edges,params)=>construct(op,curveOps[op],edges,params,cad);
const line=(x,y)=>cad.makeLine([x,0,0],[y,0,0]);
const split=(a,b,check='strict')=>run('splitCurve',[a,b],{source:e(0),cutters:[e(1)],positions:[],unit:'mm',check});
const combine=(a,b,check='strict')=>run('joinCurves',[a,b],{curves:[e(0),e(1)],check});
const near=(a,b,t=1e-6)=>assert.ok(Math.abs(a-b)<t,a+' vs '+b);

test('strict split distinguishes shared intervals, crossing, tangent, double hit and skew',t=>{
  const a=line(-10,10),part=line(5,-5),full=line(10,-10);
  const across=cad.makeLine([0,-5,0],[0,5,0]),skew=cad.makeLine([0,-5,1],[0,5,1]);
  const circle=cad.makeCircle(5,[0,0,0],[0,0,1]),tangent=cad.makeCircle(5,[0,5,0],[0,0,1]);
  const all=[a,part,full,across,skew,circle,tangent];
  t.after(()=>all.forEach(s=>s.delete()));
  assert.throws(()=>split(a,part),/区间重叠/);
  assert.throws(()=>split(a,full),/完全重合/);
  assert.throws(()=>split(a,skew),/未与目标曲线相交/);
  for(const [edge,kinds] of [[across,['crossing']],[circle,['crossing','crossing']],[tangent,['tangent']]]){
    const result=split(a,edge);all.push(result);
    const report=result.freeformReport;
    assert.deepEqual(report.intersections.map(hit=>hit.kind),kinds);
    near(report.lengthMm,20);
    assert.equal(report.edgeCount,kinds.length+1);
    assert.match(constructionSummary(report),/相切|横交/);
  }
  const old=run('splitCurve',[a,part],{source:e(0),cutters:[e(1)]});all.push(old);
  assert.deepEqual(old.freeformReport.lengthsMm,[5,10,5]);
});

test('join reports oriented joints and retains explicit corners and old recipes',t=>{
  const a=line(0,20),back=line(20,3),right=cad.makeLine([20,10,0],[20,0,0]),gap=line(20.000002,30);
  const all=[a,back,right,gap];t.after(()=>all.forEach(s=>s.delete()));
  const old=run('joinCurves',[a,back],{curves:[e(0),e(1)]});all.push(old);near(old.length,37);
  const warned=combine(a,back,'report'),corner=combine(a,right);all.push(warned,corner);
  const [joint]=warned.freeformReport.junctions;
  near(joint.angleDeg,180);near(joint.overlapMm,17);assert.ok(joint.foldback);
  assert.match(constructionSummary(warned.freeformReport),/折返.*重叠/);
  assert.throws(()=>combine(a,back),/重叠/);
  assert.throws(()=>combine(a,gap),/没有依次相接/);
  const [j]=corner.freeformReport.junctions;
  near(j.angleDeg,90);near(j.gapMm,0);near(j.curvatureDeltaPerMm,0);
  assert.equal(j.continuity,'G0');
  const arc=cad.makeThreePointArc([20,0,0],[24,2,0],[25,5,0]);
  const spline=cad.makeBezierCurve([[25,5,0],[25,7,0],[23,10,0]]);
  const mixed=run('joinCurves',[a,arc,spline],{curves:[e(0),e(1),e(2)],check:'strict'});
  all.push(arc,spline,mixed);
  assert.equal(mixed.freeformReport.junctions.length,2);
  const reverse=cad.makeBezierCurve([[20,0,0],[17,0,0],[16,3,0]]);
  all.push(reverse);
  assert.throws(()=>combine(a,reverse),/折返/);
  const [g1]=mixed.freeformReport.junctions;
  assert.equal(g1.continuity,'G1');near(g1.curvatureDeltaPerMm,.2);
});

test('split, rejoin, sweep and STEP readback preserve length, validity and volume',async t=>{
  const a=line(0,20);
  const pieces=run('splitCurve',[a],{source:e(0),positions:[5,15],unit:'mm',check:'strict'});
  const path=run('joinCurves',[pieces],{curves:[e(0,0),e(0,1),e(0,2)],check:'strict'});
  const section=cad.assembleWire([cad.makeCircle(.5,[0,0,0],[1,0,0])]);
  const body=buildProfileSweep([section,path],{alignProfileToPath:true},cad);
  const all=[a,pieces,path,section,body];t.after(()=>all.forEach(s=>s.delete()));
  near(path.length,20);
  assert.deepEqual(path.freeformReport.junctions.map(j=>j.continuity),['G2','G2']);
  const blob=await cad.exportSTEP([{shape:body}]);
  if(process.env.WEBCAD_CURVE_EVIDENCE)await writeFile(join(process.env.WEBCAD_CURVE_EVIDENCE,'sweep.step'),new Uint8Array(await blob.arrayBuffer()));
  const roundTrip=await cad.importSTEP(blob);all.push(roundTrip);
  for(const shape of [body,roundTrip]){
    assert.ok(validShape(shape,oc));
    const solids=shape.solids;assert.equal(solids.length,1);solids.forEach(s=>s.delete());
    near(cad.measureVolume(shape),5*Math.PI,1e-4);
  }
});
