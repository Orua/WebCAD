import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import init from 'replicad-opencascadejs';
import * as cad from 'replicad';
import {CadKernel} from '../src/cad-kernel.js';
import {displayMetadata,displayEdges,refineExactDisplay} from '../src/modeling/io/adaptive-display.js';
import {requestedFaceTolerance} from '../src/viewport/exact-display-policy.js';
import * as THREE from 'three';
import {ExactDisplayDetail} from '../src/viewport/exact-detail.js';

test('pixel budget refines zoomed views at the selected display quality',()=>{
  assert.equal(requestedFaceTolerance(.1),.06);
  assert.equal(requestedFaceTolerance(.01),.0075);
  assert.equal(requestedFaceTolerance(.04,'draft'),.06);
  assert.equal(requestedFaceTolerance(.04,'fine'),.015);
  assert.equal(requestedFaceTolerance(.04,'ultra'),.005);
  assert.equal(requestedFaceTolerance(.025,'ultra'),.003);
});
for(const batched of [true,false]){
  test(`orbit retains refined surfaces in ${batched?'batched':'per-face'} display`,async()=>{
    const camera=new THREE.PerspectiveCamera(35,1,.1,100);
    camera.position.set(0,0,10);camera.lookAt(0,0,0);camera.updateMatrixWorld();
    const positions=new Float32Array([0,0,0,1,0,0,0,1,1,1,1,0]);
    const indices=new Uint32Array([0,1,2,1,3,2]);
    const geometry=new THREE.BufferGeometry();
    geometry.setAttribute('position',new THREE.BufferAttribute(positions,3));
    geometry.setIndex(new THREE.BufferAttribute(indices,1));
    geometry.computeVertexNormals();
    if(!batched)geometry.addGroup(0,indices.length,0);
    const entry={
      root:new THREE.Group(),mesh:new THREE.Mesh(geometry,new THREE.MeshBasicMaterial()),edges:new THREE.Group(),
      body:{id:'test',renderVersion:'first',indices,adaptiveDisplay:{requestedQuality:'fine'},
        faceGroups:[{start:0,count:3,faceId:0},{start:3,count:3,faceId:1,exactPolygon:true}]},
    };
    const refinedIndices=new Uint32Array([0,1,2,1,3,2,0,2,3]);
    let requests=0;
    const viewport={camera,host:{clientHeight:500},objects:new Map([['test',entry]]),mode:'solid',callbacks:{
      onRefineDisplay:async request=>{
        requests++;
        assert.deepEqual(request.faceIds,[0]);
        return {...request,patches:[{faceId:0,positions,normals:geometry.attributes.normal.array,indices:refinedIndices}]};
      },
    }};
    const detail=new ExactDisplayDetail(viewport);
    try{
      detail.attach(entry);
      assert.equal(detail.update(false).previewTriangles,2);
      await new Promise(setImmediate);
      assert.equal(detail.update(false).previewTriangles,4);
      const {patches,coarse}=entry.exactDisplay, refined=patches[0].fine;
      const indexVersion=coarse?.geometry.index.version;
      camera.position.x=1;camera.lookAt(0,0,0);camera.updateMatrixWorld();
      const moving=detail.update(true);
      assert.equal(moving.previewTriangles,4);
      assert.equal(moving.refinedTriangles,3);
      assert.equal(moving.screenErrorBudgetPx,.5);
      assert.equal(patches[0].piece.geometry,refined);
      assert.equal(patches[0].piece.visible,true);
      if(coarse){
        assert.equal(coarse.geometry.index.version,indexVersion);
        assert.equal(coarse.geometry.drawRange.count,3);
        assert.deepEqual(coarse.geometry.index.array.subarray(0,3),indices.subarray(3));
      }
      assert.equal(requests,1);
    }finally{
      detail.release(entry);
      entry.exactDisplay?.coarse?.geometry.dispose();
      geometry.dispose();
      entry.mesh.material.dispose();
    }
  });
}
test('exact display readback counts base faces and reports the selected quality budget',()=>{
  const camera=new THREE.PerspectiveCamera(35,1,.1,100);camera.position.set(0,0,10);camera.lookAt(0,0,0);camera.updateMatrixWorld();
  const geometry=new THREE.BufferGeometry();geometry.setAttribute('position',new THREE.Float32BufferAttribute([0,0,0,1,0,0,0,1,0],3));geometry.computeVertexNormals();
  const entry={root:new THREE.Group(),mesh:new THREE.Mesh(geometry,new THREE.MeshBasicMaterial()),edges:new THREE.Group(),body:{id:'test',indices:new Uint32Array([0,1,2]),faceGroups:[{start:0,count:3,faceId:0,exactPolygon:true}],adaptiveDisplay:{requestedQuality:'draft'}}};
  const v={camera,host:{clientHeight:500},objects:new Map([['test',entry]]),mode:'solid',callbacks:{}};
  const detail=new ExactDisplayDetail(v);detail.attach(entry);const state=detail.update(false);
  assert.equal(state.fullTriangles,1);assert.equal(state.patchCount,1);assert.equal(state.screenErrorBudgetPx,2);assert.equal(state.visibleFaces,1);detail.release(entry);geometry.dispose();
});
test('display metadata and face refinement preserve exact geometry and reject stale topology',async()=>{
  const oc=await init({wasmBinary:fs.readFileSync(new URL('../node_modules/replicad-opencascadejs/dist/replicad_single.wasm',import.meta.url))});
  const kernel=new CadKernel(oc);
  try{
    await kernel.rebuild({version:2,features:[{id:'body',op:'box',params:{width:10,depth:8,height:6},refs:[]}],imports:{}});
    const shape=kernel.shapes.get('body'),faces=shape.faces,edges=shape.edges;
    try{
      const meta=displayMetadata(shape,faces,edges,oc);assert.equal(meta.volume,null);assert.equal(meta.metricsDeferred,true);
      assert(meta.bounds.min[0]<=0&&meta.bounds.max[0]>=10);
      const lines=displayEdges(edges,.12,oc);assert.equal(lines.length,12);assert(lines.every(e=>e.positions.length>=6));
    }finally{[...faces,...edges].forEach(s=>s.delete());}
    const cylinder=cad.makeCylinder(.65,5),roundEdges=cylinder.edges;
    try{
      const before=cylinder.serialize(),stats={},limited={};
      const lines=displayEdges(roundEdges,.08,oc,.15,stats);
      const high=displayEdges(roundEdges,.003,oc,.035,limited);
      assert.equal(stats.limitedCount,0);
      assert.ok(stats.maxHalfTurnRad<=.075);
      assert.ok(stats.maxMidpointErrorMm<.001);
      assert.equal(limited.limitedCount,2);
      for(const [i,edge] of roundEdges.entries()){
        assert.equal(lines[i].edgeId,i);
        if(edge.geomType==='LINE')assert.equal(lines[i].positions.length,6);
        else{
          assert.equal(lines[i].positions.length,64*6);
          assert.equal(high[i].positions.length,128*6);
          assert.ok(limited.limitedEdgeIds.includes(i));
          assert.deepEqual(high[i].positions.slice(0,3),lines[i].positions.slice(0,3));
          assert.deepEqual(high[i].positions.slice(-3),lines[i].positions.slice(-3));
        }
      }
      assert.equal(cylinder.serialize(),before);
    }finally{[...roundEdges,cylinder].forEach(s=>s.delete());}
    const volume=kernel.measure('body').volume;
    const body=kernel.renderCache.get('body').body;body.adaptiveDisplay={initialTolerance:.12};
    assert.throws(()=>refineExactDisplay(kernel,{bodyId:'body',renderVersion:'stale',faceIds:[0],tolerance:.03}),{code:'STALE_DISPLAY'});
    const refined=refineExactDisplay(kernel,{bodyId:'body',renderVersion:body.renderVersion,faceIds:[0],tolerance:.03});
    assert(refined.patches[0].indices.length>=3);assert.equal(kernel.measure('body').volume,volume);
    assert.throws(()=>refineExactDisplay(kernel,{bodyId:'body',renderVersion:body.renderVersion,faceIds:[0,1,2],tolerance:.03}));
  }finally{kernel.dispose();}
});


test('ultra detail forwards both chord and normal-angle tolerances to the mesher',()=>{
  let parameters;
  const face={wrapped:{},delete(){},mesh(settings){
    parameters=settings;
    return {triangles:[0,1,2],vertices:[0,0,0,1,0,0,0,1,0],normals:Array(9).fill(0)};
  }};
  const adaptiveDisplay={requestedQuality:'ultra'};
  const engine={
    shapes:new Map([['body',{faces:[face]}]]),
    renderCache:new Map([['body',{body:{adaptiveDisplay,renderVersion:1}}]]),
    oc:{BRepTools:{Clean(){}}},
  };
  const request={bodyId:'body',renderVersion:1,faceIds:[0],tolerance:.003};
  assert.equal(refineExactDisplay(engine,request).patches[0].indices.length,3);
  assert.deepEqual(parameters,{tolerance:.003,angularTolerance:.035});
  refineExactDisplay(engine,{...request,tolerance:.015});
  assert.deepEqual(parameters,{tolerance:.015,angularTolerance:.15});
  adaptiveDisplay.requestedQuality='standard';
  assert.throws(()=>refineExactDisplay(engine,request),/Invalid display refinement/);
});
