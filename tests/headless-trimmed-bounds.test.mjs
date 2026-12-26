import test from 'node:test';
import assert from 'node:assert/strict';
import * as cad from 'replicad';
import {makeSurface} from '../src/workbench/bspline-solid.js';
import {createKernel} from './freeform-exchange.mjs';

function archDocument(cad,oc) {
  // x=12u, y=12v, z=24u(1-u). The restricted patch reaches its peak
  // inside the face, well below the middle row of control points.
  const owned=[],keep=item=>(owned.push(item),item);
  try {
    const surface=keep(makeSurface(cad,{
      poles:[0,12,0].map((z,i)=>[[6*i,0,z],[6*i,12,z]]),
      uDegree:2,vDegree:1,uKnots:[0,0,0,1,1,1],vKnots:[0,0,1,1]
    }));
    const builder=keep(new oc.BRepBuilderAPI_MakeFace(surface,.25,.75,.25,.75,1e-7));
    assert.ok(builder.IsDone());
    const sheet=keep(cad.cast(builder.Face()));
    const solid=keep(cad.basicFaceExtrusion(sheet,keep(new cad.Vector([0,0,2]))));
    const doc={version:2,name:'Arch',documentId:'arch',hidden:[],imports:{},features:[]};
    for(const [id,shape] of Object.entries({sheet,solid})) {
      doc.imports[id]={format:'brep',data:Buffer.from(shape.serialize()).toString('base64')};
      doc.features.push({id,op:'import',params:{key:id},refs:[]});
    }
    return doc;
  } finally { for(const item of owned.reverse())item.delete(); }
}

test('headless bounds use trimmed geometry for open sheets and solids across preview and cache changes',async()=>{
  const kernel=await createKernel();
  try {
    const doc=archDocument(cad,kernel.oc);
    const hidden={...doc,hidden:['sheet','solid']};
    const preview=await kernel.rebuild(hidden);
    for(const body of preview.bodies){
      assert.equal(body.displayDeferred,true);
      assert.equal(body.boundsSource,'conservative-display-box');
      assert.equal(body.indices.length,0);
      assert.equal(body.volume,null);
    }
    const result=await kernel.rebuild(hidden,{headless:true});
    assert.equal(result.stats.solids,1);
    assert.equal(result.bodies.length,2);
    for(const body of result.bodies){
      const sheet=body.id==='sheet';
      const {min,max}=body.bounds;
      const expected=[3,3,4.5,9,9,sheet?6:8];
      [...min,...max].forEach((x,i)=>assert.ok(Math.abs(x-expected[i])<1e-6,
        body.id+' bound '+i+' was '+x+' (expected '+expected[i]+')'));
      assert.equal(body.boundsSource,'exact-brep');
      assert.deepEqual(body.bounds,kernel.measure(body.id).bounds);
      assert.equal(body.indices.length,0);
      assert.equal(body.solidCount,sheet?0:1);
      assert.equal(body.shellCount,sheet?0:1);
      if(sheet)assert.equal(body.volume,null);
      else assert.ok(Math.abs(body.volume-72)<1e-7);
    }
    const cached=await kernel.rebuild(hidden,{headless:true});
    assert.equal(cached.cacheHit,'incremental-prefix');
    assert.deepEqual(cached.bodies,result.bodies);
    const visible=await kernel.rebuild(doc);
    for(const body of visible.bodies){
      assert.ok(body.indices.length>0);
      assert.deepEqual(body.bounds,kernel.measure(body.id).bounds);
    }
  } finally { kernel.dispose(); }
});
