// This suite needs a real native worker. It is independent of optional STEP
// output in the worker: the browser must be able to consume its BRep directly.
import test from 'node:test';
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {mkdirSync,mkdtempSync,readFileSync,writeFileSync} from 'node:fs';
import {join} from 'node:path';
import * as cad from 'replicad';
import {createKernel,measureExact,reopenStepProcess} from './freeform-exchange.mjs';
import {designCase} from './fixtures/relief-services/cases.mjs';
import {RELIEF_SERVICES_OPERATIONS} from '../src/services/relief-pipeline.js';
import {scope} from '../src/modeling/freeform/exact-input.js';

const golden=JSON.parse(readFileSync(new URL('./fixtures/relief-services/golden-design-33.json',import.meta.url)));
const worker=process.env.WEBCAD_NATIVE_WORKER;
const root=process.env.WEBCAD_NATIVE_TEST_ROOT;

for(const name of ['box','disc'])test('native relief retains the true '+name+' trim at the original edge parameters',async()=>{
  assert.ok(worker&&root,'Provide the native worker and a dedicated native test directory');
  mkdirSync(root,{recursive:true});
  const kernel=await createKernel(),{oc}=kernel,{hold,close}=scope();
  try{
    const shape=name==='box'?hold(cad.makeBox([-15,-15,0],[15,15,20])):
      hold(hold(cad.makeCylinder(15,10)).cut(hold(cad.makeCylinder(3,12,[8,0,-1]))));
    const dir=mkdtempSync(join(root,'relief-trim-')),params=designCase(name).params;
    const request={...RELIEF_SERVICES_OPERATIONS.designFitBrep,params:{...params,faceIntent:params.faceIntent},
      inputFingerprint:'bounds',featureId:'relief',expectedRevision:1,
      sourcePath:join(dir,'source.brep'),outputPath:join(dir,'result.brep'),reportPath:join(dir,'report.json')};
    writeFileSync(request.sourcePath,shape.serialize());
    const file=join(dir,'request.json');writeFileSync(file,JSON.stringify(request));
    execFileSync(worker,[file],{windowsHide:true,cwd:dir,timeout:60000});
    const report=JSON.parse(readFileSync(request.reportPath));
    assert.ok(report.ok,report.message);
    assert.equal(report.reliefDesign.fit.controlDeltasSha256,golden.cases.find(row=>row.name===name).controlDeltasSha256);
    const result=hold(cad.deserializeShape(readFileSync(request.outputPath,'utf8')));
    const exact=measureExact(kernel,result);
    assert.ok(exact.valid&&exact.closed&&exact.solidCount===1);
    for(const v of cad.iterTopo(result.wrapped,'vertex')){
      assert.ok(oc.BRep_Tool.Tolerance(hold(v))<1e-6,'unbounded vertex tolerance');
    }
    const top=result.faces.map(hold).filter(f=>f.geomType==='BSPLINE_SURFACE');
    assert.equal(top.length,1);
    const surface=hold(new oc.BRepAdaptor_Surface(top[0].wrapped,false));
    const uv=hold(new oc.gp_Pnt2d()),p=hold(new oc.gp_Pnt()),q=hold(new oc.gp_Pnt());
    const edges=top[0].edges.map(hold);
    assert.equal(edges.length,name==='box'?4:2);
    let peak=0;
    for(const edge of edges){
      const curve=hold(new oc.BRepAdaptor_Curve(edge.wrapped));
      const pc=hold(new oc.BRepAdaptor_Curve2d(edge.wrapped,top[0].wrapped));
      const tolerance=oc.BRep_Tool.Tolerance(edge.wrapped);
      assert.ok(tolerance<1e-6);
      for(let i=0;i<=2048;i++){
        const t=curve.FirstParameter()+(curve.LastParameter()-curve.FirstParameter())*i/2048;
        curve.D0(t,p);pc.D0(t,uv);surface.D0(uv.X(),uv.Y(),q);
        peak=Math.max(peak,p.Distance(q));
        assert.ok(p.Distance(q)<=tolerance,'edge and face differ at identical parameters');
      }
    }
    const bytes=new Uint8Array(await cad.exportSTEP([{shape:result}]).arrayBuffer());
    writeFileSync(join(dir,'browser.step'),bytes);
    const roundTrip=await reopenStepProcess(bytes,{inspectLoops:true});
    assert.ok(roundTrip.valid&&roundTrip.closed&&roundTrip.solidCount===1);
    assert.ok(Math.abs(roundTrip.volume/exact.volume-1)<1e-5);
    for(const end of ['min','max'])roundTrip.bounds[end].forEach((v,i)=>assert.ok(Math.abs(v-exact.bounds[end][i])<.01));
    if(name==='disc')assert.ok(roundTrip.faceLoops.some(w=>w.length===2&&w.every(loop=>loop.closed)));
    console.log(JSON.stringify({name,peak,volume:exact.volume,step:roundTrip.volume}));
  }finally{close();kernel.dispose();}
});
