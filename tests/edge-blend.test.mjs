import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import init from 'replicad-opencascadejs';
import * as cad from 'replicad';
import {buildEdgeBlend,blendTargets} from '../src/edge-blend.js';
import {topologyDetails} from '../src/smooth-transition.js';
import {adaptUISelection} from '../src/ui-selection-adapter.js';
import {normalizeOperationParams,normalizeOperationPatch} from '../src/operation-registry.js';
import {boundedDiagnosticReport} from '../src/modeling/diagnostic-report.js';
const oc=await init({wasmBinary:fs.readFileSync(new URL('../node_modules/replicad-opencascadejs/dist/replicad_single.wasm',import.meta.url))});cad.setOC(oc);

test('large failure diagnostics keep an explicit bounded summary',()=>{
 const report={operation:'fillet',stage:'construction',attemptCount:1,confirmedFailedEdgeIds:Array.from({length:3000},(_,i)=>i)};
 const bounded=boundedDiagnosticReport(report);
 assert.equal(bounded.truncated,true);assert.equal(bounded.operation,'fillet');assert.equal(bounded.attemptCount,1);assert.ok(JSON.stringify(bounded).length<=4096);assert.equal(report.confirmedFailedEdgeIds.length,3000);
 const shape=cad.makeBox([0,0,0],[1,1,1]);try{assert.throws(()=>buildEdgeBlend(shape,'fillet',{radius:.1,edgeIds:[]}),e=>e.report.stage==='selection'&&e.report.attemptCount===0);}finally{shape.delete();}
});

test('UI multi-face scope selects common edge; old face-boundary recipes remain explicit',()=>{
  for(const op of ['fillet','chamfer']){
    const p=op==='fillet'?{radius:.2}:{distance:.2};
    assert.deepEqual(adaptUISelection(op,p,['b'],{bodyId:'b',type:'face',ids:[0,2]}),{...p,faceIds:[0,2],sharedFaces:true});
    assert.deepEqual(normalizeOperationParams(op,{...p,faceIds:[0,2]}),{...p,faceIds:[0,2]});
    assert.throws(()=>normalizeOperationParams(op,{...p,faceIds:[0],sharedFaces:true}));
    assert.deepEqual(normalizeOperationPatch(op,{...p,faceIds:[0,2],sharedFaces:true},{edgeIds:[0]}),{...p,edgeIds:[0]});
  }
});

test('two adjacent faces produce the same fillet/chamfer as their common edge',()=>{
  const s=cad.makeBox([0,0,0],[10,8,4]);
  try{
    const row=topologyDetails(s)[0],scope={faceIds:row.adjacentFaceIds,sharedFaces:true};
    assert.deepEqual(blendTargets(s,scope).targets.map(r=>r.edgeId),[0]);
    assert(blendTargets(s,{faceIds:row.adjacentFaceIds}).targets.length>1);
    for(const op of ['fillet','chamfer']){
      const amount=op==='fillet'?{radius:.2}:{distance:.2};let a,b;
      try{a=buildEdgeBlend(s,op,{...amount,...scope});b=buildEdgeBlend(s,op,{...amount,edgeIds:[0]});
        assert(Math.abs(cad.measureVolume(a)-cad.measureVolume(b))<1e-8);
        assert(cad.measureVolume(a)<320);assert.equal(a.blendReport.scope,'shared-faces');
      }finally{a?.delete();b?.delete();}
    }
  }finally{s.delete();}
});

test('whole-cylinder fillet and chamfer skip periodic seam, retain both sharp rims',()=>{
  for(const op of ['fillet','chamfer']){
    const s=cad.makeCylinder(5,3);let r;
    try{r=buildEdgeBlend(s,op,{allEdges:true,...(op==='fillet'?{radius:.2}:{distance:.2})});
      assert.equal(r.blendReport.processedEdgeIds.length,2);assert.equal(r.blendReport.skippedTangentEdgeIds.length,1);
      assert(cad.measureVolume(r)<Math.PI*25*3);
      const seam=topologyDetails(s).find(e=>e.periodicSeam);
      assert.throws(()=>buildEdgeBlend(s,op,{edgeIds:[seam.edgeId],radius:.2,distance:.2}),/没有锐边/);
    }finally{r?.delete();s.delete();}
  }
});

test('normals use BRep p-curves even when 3D surface projection is unavailable',()=>{
  const s=cad.makeCylinder(3,4),faces=s.faces,prototype=Object.getPrototypeOf(faces[0]),original=prototype.normalAt;
  try{prototype.normalAt=()=>{throw new Error('projection failed');};
    const rows=topologyDetails(s);assert(rows.every(e=>e.sharp!==null));assert.equal(rows.filter(e=>e.sharp).length,2);
  }finally{prototype.normalAt=original;faces.forEach(face=>face.delete());s.delete();}
});

test('oversized single-edge fillet is rejected and leaves the source unchanged',()=>{
  const s=cad.makeBox([0,0,0],[10,10,10]);
  try{
    const before=s.serialize();
    assert.throws(()=>buildEdgeBlend(s,'fillet',{radius:20,edgeIds:[0]}),error=>error.code==='GEOMETRY_INVALID');
    assert.throws(()=>buildEdgeBlend(s,'fillet',{radius:50,edgeIds:[0]}),error=>error.code==='GEOMETRY_INVALID');
    assert.equal(s.serialize(),before);
    assert.ok(Math.abs(cad.measureVolume(s)-1000)<1e-6);
  }finally{s.delete();}
});
test('a feasible single-edge fillet stays valid inside the original bounds',()=>{
  const s=cad.makeBox([0,0,0],[10,4,1]);
  try{
    const edge=topologyDetails(s).find(e=>Math.abs(e.startPoint[0]-e.endPoint[0])>9);
    assert(edge);
    const before=cad.measureVolume(s);
    const result=buildEdgeBlend(s,'fillet',{radius:.2,edgeIds:[edge.edgeId]});
    try{
      assert.equal(result.blendReport.requestedAmountMm,.2);
      assert(cad.measureVolume(result)>0&&cad.measureVolume(result)<before);
      const check=new oc.BRepCheck_Analyzer(result.wrapped,true,false,false);
      try{assert(check.IsValid());}finally{check.delete();}
      const box=result.boundingBox;
      try{const [lo,hi]=box.bounds;assert(hi[0]-lo[0]<=10+1e-6&&hi[1]-lo[1]<=4+1e-6&&hi[2]-lo[2]<=1+1e-6);}finally{box.delete();}
    }finally{result.delete();}
    assert.equal(cad.measureVolume(s),before);
  }finally{s.delete();}
});

test('vertical root radii stay paired with explicit edges during edits',()=>{
  const params={radius:.35,edgeIds:[7,2],wallRadiiMm:[.35,.18]};
  const saved=normalizeOperationParams('fillet',params);
  const changed=normalizeOperationPatch('fillet',saved,{radius:.27});
  assert.deepEqual(changed.wallRadiiMm,[.27,.18]);
  assert.deepEqual(saved.wallRadiiMm,[.35,.18]);
  for(const patch of [{edgeIds:[2,7]},{allEdges:true},{wallRadiiMm:[.35]},{radiusFallback:'maxFeasible'}]){
    assert.throws(()=>normalizeOperationPatch('fillet',saved,patch),{code:'SELECTION_CONFLICT'});
  }
});
