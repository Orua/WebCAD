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
import {curveOps} from '../src/modeling/freeform/curve-ops.js';
import {buildProfileSweep} from '../src/modeling/profiles/profile-solid-features.js';
const run=(id,s,p)=>construct(id,curveOps[id],s,p,cad);
const blend={a:e(0),b:e(1),endA:'end',endB:'start',orderA:'G2',orderB:'G2',scaleA:.85,scaleB:1};
test('G2 connector joins two 3D rails and produces a sweep path with preserved length',()=>{
  const a=cad.makeLine([-6,0,0],[0,0,0]),b=cad.makeLine([8,3,2],[14,3,2]);
  const c=run('blendCurve',[a,b],blend);
  assert.ok(c.freeformReport.curvatureErrorsPerMm.every(x=>x<1e-6));
  const j=run('joinCurves',[a,c,b],{curves:[e(0),e(1),e(2)]});
  near(j.length,12+c.length,1e-4);
  const circle=cad.assembleWire([cad.makeCircle(.3,[0,0,0],[0,0,1])]);
  const body=buildProfileSweep([circle,j],{alignProfileToPath:true},cad);
  assert.ok(body instanceof cad.Solid&&validShape(body,oc));
  const props=new oc.GProp_GProps();
  const error=oc.BRepGProp.VolumePropertiesGK(body.wrapped,props,1e-9,true,true,false,false,false);
  assert.ok(error>=0);near(props.Mass(),Math.PI*.09*j.length,.002);props.delete();
  const parts=run('splitCurve',[j],{source:e(0),unit:'mm',positions:[3,10]});
  near(parts.freeformReport.lengthsMm[1],7);near(parts.freeformReport.lengthMm,j.length,1e-4);
  assert.throws(()=>run('joinCurves',[a,b],{curves:[e(0),e(1)]}),/没有依次相接/);
  dispose(a,b,c,j,circle,body,parts);
});
test('G2 circular extension, reversed joins and exact intersection split',()=>{
  const a=cad.makeThreePointArc([5,0,0],[3,4,0],[0,5,0]);
  const more=run('extendCurve',[a],{source:e(0),mode:'G2',end:'start',output:'joined',lengthMm:2});
  near(more.length,a.length+2,1e-4);
  const b=cad.makeLine([3,-1,0],[3,6,0]);
  const parts=run('splitCurve',[a,b],{source:e(0),unit:'fraction',positions:[.25],cutters:[e(1)]});
  near(parts.freeformReport.lengthsMm[0],a.length*.25);
  assert.equal(parts.freeformReport.edgeCount,3);
  assert.throws(()=>run('splitCurve',[a],{source:e(0),positions:[.5,.5],unit:'fraction'}),/重复/);
  dispose(a,b,parts,more);
});

test('G2 joined extensions may close a full circle but cannot overlap the source arc',()=>{
  const radius=3,circumference=2*Math.PI*radius;
  const point=deg=>[radius*Math.cos(deg*Math.PI/180),radius*Math.sin(deg*Math.PI/180),0];
  for(const [angle,end,overlap] of [[110,'end',.3],[165,'start',.02]]){
    const source=cad.makeThreePointArc(point(0),point(angle/2),point(angle)),saved=source.serialize();
    const params={source:e(0),mode:'G2',end,output:'joined'},rest=circumference-source.length;
    try{
      assert.throws(()=>run('extendCurve',[source],{...params,lengthMm:rest+overlap}),
        {code:'FREEFORM_CURVE',message:/重叠/});
      const closed=run('extendCurve',[source],{...params,lengthMm:rest});
      const segment=run('extendCurve',[source],{...params,lengthMm:rest+overlap,output:'extension'});
      try{
        assert.ok(closed.isClosed);
        near(closed.length,circumference);
        near(segment.length,rest+overlap);
        assert.equal(source.serialize(),saved);
      }finally{dispose(closed,segment);}
    }finally{dispose(source);}
  }
});

test('strict joining rejects a shared interval between non-neighboring source edges',()=>{
  const points=[[0,0,0],[10,0,0],[10,2,0],[2,0,0],[7,0,0]];
  const edges=points.slice(1).map((point,index)=>cad.makeLine(points[index],point));
  const separated=cad.makeLine(points[3],[7,-2,0]);
  const curves=edges.map((_,i)=>e(i));
  try{
    const report=run('joinCurves',edges,{curves,check:'report'});
    try{assert.ok(report.freeformReport.junctions.every(joint=>joint.overlapMm===0));}
    finally{dispose(report);}
    assert.throws(()=>run('joinCurves',edges,{curves,check:'strict'}),
      {code:'FREEFORM_CURVE',message:/第 1 条.*第 4 条.*重叠 5/});
    const crossing=run('joinCurves',[...edges.slice(0,3),separated],{curves,check:'strict'});
    try{assert.ok(crossing.length>0);}finally{dispose(crossing);}
  }finally{dispose(...edges,separated);}
});
