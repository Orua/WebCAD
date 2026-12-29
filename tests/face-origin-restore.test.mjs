import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import init from 'replicad-opencascadejs';
import * as cad from 'replicad';
import {initializeFaceOrigins,originSignatures,restoreFaceOrigins} from '../src/modeling/face-origins.js';

test('array cuts through a spline skin and its offset refine both trims and keep tool labels',async()=>{
  const {createKernel,measureExact}=await import('./freeform-exchange.mjs');
  const k=await createKernel(),oc=k.oc;
  const f=(id,op,params,refs=[])=>({id,op,params,refs});
  const pattern=(id,ref)=>f(id,'circularPattern',{count:4,angle:360,axis:'Z',cx:0,cy:0,cz:0,outputMode:'compound'},[ref]);
  const us=[0,.2,.61,1],vs=[0,.22,.72,1];
  const points=us.map(u=>vs.map(v=>[8+8*u,5*(v-.5),1.1*Math.sin(Math.PI*u)*Math.sin(Math.PI*v)+.4*u*v]));
  const features=[
    f('form','fittedSurface',{points,interpolation:'parameterCubic',uParameters:us,vParameters:vs,tolerance:.001}),
    f('bore','cylinder',{radius:.85,height:8}),f('shift','transform',{x:11,y:0,z:-3},['bore']),
    f('trim','surfaceTrim',{faceId:0,mode:'cut'},['form','shift']),
    f('wall','thickenFace',{faceId:0,thickness:.29},['trim']),pattern('petals','wall'),
    f('drill','cylinder',{radius:.42,height:8}),f('place','transform',{x:14.2,y:.84,z:-3},['drill']),
    pattern('tools','place'),f('finish','cut',{},['petals','tools'])];
  const [hold,release]=cad.localGC();
  try{
    await k.rebuild({version:2,imports:{},features},{headless:true});
    const shape=k.activeShape('finish'),metrics=measureExact(k,shape);
    assert.ok(metrics.closed&&metrics.valid);
    assert.equal(metrics.solidCount,4);
    assert.ok(hold(new oc.BRepCheck_Analyzer(shape.wrapped,true,false,true)).IsValid());
    const faces=shape.faces.map(hold),edges=shape.edges.map(hold);
    const tools=faces.filter((_,i)=>shape.faceOrigins[i]?.featureId==='tools');
    assert.equal(tools.length,4);
    assert.ok(tools.every(face=>face.geomType==='CYLINDRE'));
    const boundaries=faces.map(face=>face.edges.map(hold));
    const rims=shape.booleanReport.rimRefinement.rims;
    assert.equal(rims.length,8);
    const xyz=hold(new oc.gp_Pnt()),point=hold(new oc.gp_Pnt()),uv=hold(new oc.gp_Pnt2d());
    for(const {edgeId,edgeToleranceMm,beforeGapMm} of rims){
      const edge=edges[edgeId],curve=hold(new oc.BRepAdaptor_Curve(edge.wrapped));
      const adjacent=faces.filter((_,i)=>boundaries[i].some(e=>e.isSame(edge)));
      assert.equal(adjacent.length,2);
      assert.ok(adjacent.some(face=>tools.includes(face)));
      assert.ok(beforeGapMm>edgeToleranceMm);
      assert.equal(oc.BRep_Tool.Tolerance(edge.wrapped),edgeToleranceMm);
      for(const face of adjacent){
        const trim=hold(new oc.BRepAdaptor_Curve2d(edge.wrapped,face.wrapped));
        const surface=hold(new oc.BRepAdaptor_Surface(face.wrapped,false));
        const a=curve.FirstParameter(),b=curve.LastParameter();
        let gap=0;
        for(let i=0;i<=2400;i++){
          const t=a+(b-a)*i/2400;
          curve.D0(t,xyz);trim.D0(t,uv);surface.D0(uv.X(),uv.Y(),point);
          gap=Math.max(gap,xyz.Distance(point));
        }
        assert.ok(gap<=edgeToleranceMm);
      }
    }
  }finally{release();k.dispose();}
});
test('geometry labels survive serialization rounding and reject ambiguous matches',async()=>{
  cad.setOC(await init({wasmBinary:fs.readFileSync(new URL('../node_modules/replicad-opencascadejs/dist/replicad_single.wasm',import.meta.url))}));
  const source=cad.makeBox([0,0,0],[10,8,6]),target=cad.deserializeShape(source.serialize());
  try{
    initializeFaceOrigins(source,{id:'base'});const signatures=originSignatures(source).map(row=>({...row,key:JSON.stringify(JSON.parse(row.key).map(v=>typeof v==='number'?v+1e-7:v))}));
    restoreFaceOrigins(target,signatures);assert.equal(target.faceOrigins.filter(row=>row?.featureId==='base').length,6);
    restoreFaceOrigins(target,[...signatures,{...signatures[0],origin:{featureId:'ambiguous'}}]);assert.equal(target.faceOrigins[0],null);
  }finally{source.delete();target.delete();}
});

test('intersection and push-pull own their result labels without changing retained inputs', async () => {
  const {createKernel, measureExact} = await import('./freeform-exchange.mjs');
  const kernel = await createKernel();
  const features = [
    {id:'block',op:'box',refs:[],params:{width:10,depth:8,height:5}},
    {id:'tool',op:'box',refs:[],params:{width:8,depth:9,height:4}},
    {id:'common',op:'intersect',refs:['block','tool'],params:{keepTools:true}}
  ];
  const run = () => kernel.rebuild({version:2,features,imports:{}},{headless:true});
  try {
    await run();
    const common = kernel.activeShape('common');
    const tool = kernel.activeShape('tool');
    assert.ok(tool.faceOrigins.every(row => row.featureId === 'tool'));
    assert.ok(common.faceOrigins.every(row => row.featureId === 'common'));
    const top = (await kernel.queryGeometry('common','face')).items.find(f => f.normal[2] > .99);
    features.push({id:'push',op:'faceExtrude',refs:['common'],params:{faceId:top.faceId,height:1}});
    await run();
    const push = kernel.activeShape('push');
    const metrics = measureExact(kernel,push);
    assert.ok(metrics.valid && metrics.closed && Math.abs(metrics.volume-320)<1e-7);
    assert.ok(push.faceOrigins.every(row => row.featureId === 'push'));
    assert.ok(kernel.activeShape('tool').faceOrigins.every(row => row.featureId === 'tool'));
    const saved = push.serialize();
    features[3].params.height = 0;
    await assert.rejects(run);
    assert.equal(kernel.activeShape('push').serialize(),saved);
  } finally { kernel.dispose(); }
});
