import test,{before} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import init from 'replicad-opencascadejs';
import * as cad from 'replicad';
import {construct} from '../src/modeling/freeform/construction.js';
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
import {transitionOps} from '../src/modeling/freeform/solid-transition.js';
const run=(id,s,p)=>construct(id,transitionOps[id],s,p,cad);
function cap(body,z){
  const faces=body.faces,id=faces.findIndex(face=>Math.abs(face.center.z-z)<1e-7);dispose(...faces);return id;
}
for(const kind of ['box','cylinder'])test('closed '+kind+' transition retains the original parts and verifies both seams',()=>{
  const box=kind==='box',a=box?cad.makeBox([-3,-3,0],[3,3,4]):cad.makeCylinder(3,4);
  const b=box?cad.makeBox([-2,-2,10],[2,2,14]):cad.makeCylinder(2,4).translate([0,0,10]);
  const p={a:f(0,cap(a,4)),b:f(1,cap(b,10)),tensionA:.8,tensionB:1};
  const result=run('blendSolid',[a,b],p),r=result.freeformReport;
  assert.equal(r.solidCount,1);assert.equal(r.seamCount,box?8:2);
  assert.ok(r.maxAngleDeg<.001&&r.addedMm3>0&&r.maxGapMm<1e-5);
  near(cad.measureVolume(a),(box?36:9*Math.PI)*4);
  assert.throws(()=>run('blendSolid',[a,b],{...p,b:f(1,cap(b,14))}));
  dispose(result,a,b);
});
test('variable bridge changes interior position while retaining the two G2 support jets',()=>{
  const a=cad.makePolygon([[0,-4,0],[12,-4,0],[12,0,0],[0,0,0]]);
  const b=cad.makePolygon([[0,8,2],[12,8,2],[12,12,2],[0,12,2]]);
  function atY(face,y){const edges=face.edges,i=edges.findIndex(edge=>[edge.startPoint,edge.endPoint].every(p=>Math.abs(p.y-y)<1e-6));dispose(...edges);return i;}
  const p={faceA:f(0),edgeA:e(0,atY(a,0)),faceB:f(1),edgeB:e(1,atY(b,8)),orderA:'G2',orderB:'G2',
    reverse:true,tensionsA:[.45,1.4,.45],tensionsB:[.8],optimize:'manual',toleranceMm:.001};
  const face=run('variableBridge',[a,b],p),surface=oc.BRep_Tool.Surface(face.wrapped);
  assert.ok(Math.abs(surface.Value(0,.5).Y()-surface.Value(.5,.5).Y())>.6);
  assert.ok(face.freeformReport.curvatureErrorPerMm<1e-5);
  const auto=run('variableBridge',[a,b],{...p,optimize:'curvature'});
  assert.equal(auto.freeformReport.scores.length,3);
  assert.ok(auto.freeformReport.maxGapMm<1e-5);
  dispose(a,b,face,surface,auto);
});
test('visible reflection outlines remain in the original 3D frame',()=>{
  const cyl=cad.makeCylinder(5,10).translate([14,-7,3]);
  const lines=run('reflectLines',[cyl],{target:f(0),direction:[.5,1,.1],scope:'body'});
  near(lines.freeformReport.lengthMm,20);assert.equal(lines.freeformReport.edgeCount,2);
  dispose(cyl,lines);
});

test('orthographic outline keeps all four box edges through a closed cavity or extracted shell',()=>{
  const box=cad.makeBox([40,-10,-8],[64,11,8]);
  const sphere=cad.makeSphere(4.5).translate([52,0,0]),cavity=box.cut(sphere);
  const shells=Array.from(cad.iterTopo(cavity.wrapped,'shell'),raw=>cad.cast(raw));
  try{
    const outer=shells.find(shell=>{const faces=shell.faces;try{return faces.length===6;}finally{dispose(...faces);}});
    assert.ok(outer);
    for(const dir of [1,-1])for(const shape of [box,cavity,outer]){
      const wire=run('reflectLines',[shape],{target:f(0),direction:[0,0,dir],scope:'body'}),edges=wire.edges;
      try{
        assert.equal(wire.freeformReport.edgeCount,4);
        near(wire.freeformReport.lengthMm,90);
        assert.deepEqual(edges.map(edge=>Math.round(edge.length)).sort((a,b)=>a-b),[21,21,24,24]);
        for(const edge of edges){const point=edge.startPoint;try{near(point.z,8*dir);}finally{dispose(point);}}
      }finally{dispose(...edges,wire);}
    }
    for(const shape of [box,cavity,outer]){
      const wire=run('reflectLines',[shape],{target:f(0),direction:[1,2,3],scope:'body'});
      try{assert.equal(wire.freeformReport.edgeCount,6);near(wire.freeformReport.lengthMm,122);}
      finally{dispose(wire);}
    }
  }finally{dispose(...shells,cavity,sphere,box);}
});

import {calculateSurfaceAnalysis} from '../src/modeling/freeform/surface-analysis.js';
test('signed draft probes distinguish the two sides and the parting line on a true cylinder',()=>{
  const cylinder=cad.makeCylinder(5,10),faces=cylinder.faces;
  const faceId=faces.findIndex(face=>face.geomType==='CYLINDRE');
  const probe=(mode,pointMm)=>calculateSurfaceAnalysis(cylinder,{mode,direction:[0,1,0],thresholdDeg:2,probe:{faceId,pointMm}},cad).probe;
  near(probe('draft',[0,5,3]).draftDeg,90);
  near(probe('rainbow',[0,-5,3]).draftDeg,-90);
  assert.equal(probe('isophote',[-5,0,7]).zone,'critical');
  assert.throws(()=>probe('draft',[0,8,3]),{code:'FREEFORM_INSPECTION'});
  dispose(cylinder,...faces);
});
