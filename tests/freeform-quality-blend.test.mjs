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
