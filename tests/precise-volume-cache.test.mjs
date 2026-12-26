import test, {before} from 'node:test';
import assert from 'node:assert/strict';
import * as cad from 'replicad';
import {CadKernel} from '../src/cad-kernel.js';
import {preciseVolume,signedVolume} from '../src/modeling/precise-volume.js';
import {createKernel,measureExact,reopenStep} from './freeform-exchange.mjs';

let oc;
before(async()=>{
  const kernel=await createKernel();
  oc=kernel.oc;
  kernel.dispose();
});
const box=(id,width,depth,height)=>({id,op:'box',params:{width,depth,height}});
const cylinder=(id,radius,height)=>({id,op:'cylinder',params:{radius,height}});
const headless=(kernel,features)=>kernel.rebuild({version:2,features},{headless:true});

function instrument(t){
  const kernel=new CadKernel(oc),api=oc.BRepGProp,original=api.VolumePropertiesGK;
  const stats={kernel,calls:0};
  // Preserve Embind's overload table. Count the real native integrations.
  api.VolumePropertiesGK=Object.assign(function(...args){
    assert.deepEqual(args.slice(2),[1e-9,true,true,false,false,false]);
    stats.calls++;
    const error=original.apply(this,args);
    return stats.failAt===stats.calls?-1:error;
  },original);
  t.after(()=>{api.VolumePropertiesGK=original;kernel.dispose();});
  return stats;
}

test('intersection, headless metadata and exact body share only the unchanged result',async t=>{
  const stats=instrument(t),{kernel}=stats;
  const features=[box('a',10,8,7),cylinder('b',6,9),{id:'out',op:'intersect',refs:['a','b']}];
  const {bodies:[body]}=await headless(kernel,features);
  const shape=kernel.activeShape('out'),measured=measureExact(kernel,shape);
  assert.equal(body.area,null);
  assert.equal(body.volume,measured.volume);
  assert.ok(measured.valid&&measured.closed&&measured.solidCount===1);
  assert.ok(Math.abs(measured.volume-63*Math.PI)<1e-8);
  assert.ok(Math.abs(measured.area-(84+39*Math.PI))<1e-8);
  assert.equal(kernel.measure('out').area,measured.area);
  assert.equal(stats.calls,3);
  const detached=cad.deserializeShape(kernel.geometrySourceSnapshot(shape));
  try{
    assert.ok(Math.abs(measureExact(kernel,detached).volume-measured.volume)<1e-8);
    assert.equal(stats.calls,4);
  }finally{detached.delete();}
  const bytes=new Uint8Array(await cad.exportSTEP([{shape}]).arrayBuffer());
  const fresh=await reopenStep(bytes);
  assert.ok(fresh.valid&&fresh.closed&&fresh.solidCount===1);
  assert.equal(fresh.faceCount,measured.faceCount);
  assert.ok(Math.abs(fresh.volume-measured.volume)<1e-7);
  assert.ok(Math.abs(fresh.area-measured.area)<1e-7);
});

test('sequential cuts reuse each preceding result and reject an unchanged final cut atomically',async t=>{
  const stats=instrument(t),{kernel}=stats;
  const inputs=[box('a',10,10,10),cylinder('b',2,15),box('c',4,3,4),box('d',5,7,2)];
  const cut={id:'out',op:'cut',refs:['a','b','c','d']};
  const {bodies:[body]}=await headless(kernel,[...inputs,cut]);
  const saved=kernel.activeShape('out');
  assert.equal(kernel.measure('out').volume,body.volume);
  assert.equal(stats.calls,7);
  assert.ok(Math.abs(preciseVolume(saved,oc)-body.volume)<1e-9);
  assert.equal(stats.calls,8);
  const duplicate={...cut,refs:[...cut.refs,'d']};
  await assert.rejects(headless(kernel,[...inputs,duplicate]),{code:'NO_MATERIAL_REMOVED'});
  assert.equal(kernel.activeShape('out'),saved);
  assert.equal(kernel.measure('out').volume,body.volume);
  const revised={...cut,refs:['a','b']};
  await headless(kernel,[...inputs.slice(0,2),revised]);
  assert.ok(Math.abs(kernel.measure('out').volume-(1000-10*Math.PI))<1e-8);
});

test('non-destructive fusion retains per-source material checks and measures blended outputs anew',async t=>{
  const stats=instrument(t),{kernel}=stats;
  const fusion={id:'out',op:'union',refs:['a','b','c'],params:{fuzzyMm:0,verifyMaterial:true}};
  await headless(kernel,[box('a',10,10,10),cylinder('b',2,15),box('c',12,3,4),fusion]);
  const {materialCoverage,volumeBefore,volumeAfter}=kernel.activeShape('out').booleanReport;
  assert.equal(materialCoverage.status,'verified');
  assert.deepEqual(materialCoverage.checks.map(check=>check.sourceVolumeMm3),volumeBefore);
  assert.deepEqual(materialCoverage.checks.map(check=>check.missingVolumeMm3),[0,0,0]);
  assert.equal(kernel.measure('out').volume,volumeAfter);
  assert.equal(stats.calls,4);
  // The post-blend wrapper deliberately retains the pre-blend Boolean report.
  const blend={...fusion,refs:['a','b'],params:{blendRadiusMm:.2}};
  const {bodies:[body]}=await headless(kernel,[cylinder('a',3,5),cylinder('b',2,10),blend]);
  const result=kernel.activeShape('out');
  assert.equal(result.blendRadiusReport.status,'applied');
  assert.ok(Math.abs(body.volume-result.booleanReport.volumeAfter)>.1);
  assert.equal(body.volume,preciseVolume(result,oc));
});

test('mutable inputs and direct operations never retain an integration between calls',async t=>{
  const stats=instrument(t),{kernel}=stats;
  const a=cad.makeCylinder(3,5),b=cad.makeCylinder(2,10);
  try{
    const before=signedVolume(a,oc);
    a.wrapped.Reverse();
    assert.ok(Math.abs(signedVolume(a,oc)+before)<1e-8);
    a.wrapped.Reverse();
    assert.equal(kernel.exactMassProperties(a,1).volume,before);
    assert.equal(kernel.exactMassProperties(a,1).volume,before);
    assert.equal(stats.calls,4);
    const feature={op:'union',refs:['a','b'],params:{fuzzyMm:0,verifyMaterial:true}};
    for(let i=1;i<=2;i++){
      const result=await kernel.operation(feature,new Map([['a',a],['b',b]]),{});
      try{assert.equal(stats.calls,4+3*i);}
      finally{result.delete();}
    }
  }finally{a.delete();b.delete();}
});

test('failed GK integration rolls back and the same feature ID recomputes on retry',async t=>{
  const stats=instrument(t),{kernel}=stats;
  await headless(kernel,[box('a',2,3,4)]);
  const saved=kernel.activeShape('a');
  assert.equal(stats.calls,1);
  stats.failAt=2;
  const revised=[box('a',4,3,4)];
  await assert.rejects(headless(kernel,revised),/实体体积自适应积分失败/);
  assert.equal(kernel.activeShape('a'),saved);
  assert.ok(Math.abs(kernel.measure('a').volume-24)<1e-9);
  assert.equal(stats.calls,2);
  await headless(kernel,revised);
  assert.ok(Math.abs(kernel.measure('a').volume-48)<1e-9);
  assert.equal(stats.calls,3);
});

// A quarter of a conical frustum. Its rational periodic U domain spans
// four quarter arcs. The selected quarter straddles the parameter seam.
function sector(oc,cad,sewFaces){
  const owned=[],keep=value=>{owned.push(value);return value;};
  const array=(Type,values)=>{
    const result=keep(new Type(1,values.length));
    values.forEach((value,i)=>result.SetValue(i+1,value));
    return result;
  };
  try{
    const poles=keep(new oc.NCollection_Array2_gp_Pnt(1,8,1,2));
    const weights=keep(new oc.NCollection_Array2_double(1,8,1,2));
    const circle=[[1,0],[1,1],[0,1],[-1,1],[-1,0],[-1,-1],[0,-1],[1,-1]];
    for(const [i,[x,y]] of circle.entries())for(const [j,r] of [3,1].entries()){
      poles.SetValue(i+1,j+1,keep(new oc.gp_Pnt(x*r,y*r,2*j)));
      weights.SetValue(i+1,j+1,i%2?Math.SQRT1_2:1);
    }
    const s=keep(new oc.Geom_BSplineSurface(poles,weights,
      array(oc.NCollection_Array1_double,[0,1,2,3,4]),array(oc.NCollection_Array1_double,[0,1]),
      array(oc.NCollection_Array1_int,[2,2,2,2,2]),array(oc.NCollection_Array1_int,[2,2]),2,1,true,false));
    const a=3.5,b=4.5;
    const maker=keep(new oc.BRepBuilderAPI_MakeFace(s,a,b,0,1,1e-7));
    const faces=[keep(cad.cast(maker.Face()))];
    const coords=(u,v)=>{const p=keep(s.Value(u,v));return [p.X(),p.Y(),p.Z()];};
    const line=(a,b)=>keep(cad.makeLine(a,b));
    const plane=edges=>faces.push(keep(cad.makeFace(keep(cad.assembleWire(edges)))));
    for(const v of [0,1]){
      const arc=keep(cad.cast(keep(new oc.BRepBuilderAPI_MakeEdge(keep(s.VIso(v)),a,b)).Edge()));
      const o=[0,0,v*2];
      plane([arc,line(coords(b,v),o),line(o,coords(a,v))]);
    }
    for(const u of [a,b]){
      const loop=[[0,0,0],coords(u,0),coords(u,1),[0,0,2]];
      plane(loop.map((p,i)=>line(p,loop[(i+1)%4])));
    }
    return sewFaces({faces,makeSolid:true},cad);
  }finally{owned.reverse().forEach(x=>x.delete());}
}

test('a trimmed periodic frustum keeps its analytic volume and pcurves across both seam charts',async()=>{
  const {sewFaces}=await import('../src/surface-repair.js');
  const kernel=new CadKernel(oc);
  const body=sector(oc,cad,sewFaces);
  const faces=body.faces,face=faces.find(f=>f.geomType==='BSPLINE_SURFACE');
  try{
    for(const turn of [0,-1,1]){
      if(turn){
        const shift=new oc.gp_Vec2d(4*turn,0);
        for(const e of face.edges){
          const c=new oc.BRepAdaptor_Curve2d(e.wrapped,face.wrapped);
          const curve=c.Curve();
          try{curve.Translate(shift);}finally{curve.delete();c.delete();e.delete();}
        }
        shift.delete();
      }
      const before=body.serialize();
      const {volume,volumeCheck}=kernel.exactMassProperties(body,1);
      assert.equal(volumeCheck.status,'converged');
      assert.equal(volumeCheck.faces.length,1);
      assert.ok(Math.abs(volumeCheck.faces[0].fluxMm3-5*Math.PI/3)<1e-9);
      assert.ok(Math.abs(volume-13*Math.PI/6)<1e-9);
      assert.equal(body.serialize(),before);
    }
    const block=cad.makeBox([0,0,0],[8,7,6]),tool=cad.makeCylinder(1,9,[4,3,-1]);
    const drilled=block.cut(tool);
    try{
      const result=kernel.exactMassProperties(drilled,1);
      assert.equal(result.volumeCheck,undefined);
      assert.ok(Math.abs(result.volume-(336-6*Math.PI))<1e-9);
    }finally{drilled.delete();tool.delete();block.delete();}
  }finally{faces.forEach(f=>f.delete());body.delete();kernel.dispose();}
});

test('chart detection distinguishes endpoint roundoff from actual periodic extension',async()=>{
  const {outsidePeriodicDomain}=await import('../src/modeling/periodic-volume.js');
  for(const [a,b] of [[0,57],[-8,2],[0,.0001]]){
    const fuzz=(b-a)*Number.EPSILON*160;
    assert.equal(outsidePeriodicDomain(a-fuzz,b+fuzz,a,b),false);
    assert.equal(outsidePeriodicDomain(a-1e-9*(b-a),b,a,b),true);
    assert.equal(outsidePeriodicDomain(a,b+1e-9*(b-a),a,b),true);
    assert.equal(outsidePeriodicDomain(a-.1*(b-a),a+.3*(b-a),a,b),true);
  }
});
