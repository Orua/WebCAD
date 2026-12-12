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
import {surfaceOps} from '../src/modeling/freeform/surface-ops.js';
import {buildNetworkSurface} from '../src/modeling/freeform/network-surface.js';
const run=(id,s,p)=>construct(id,surfaceOps[id],s,p,cad);
test('split a saddle along its V isocurve and recover one exact face, including its interior',()=>{
  const pt=(x,y)=>[x,y,.03*x*y],edges=[...[0,10].map(y=>cad.makeLine(pt(0,y),pt(16,y))),...[0,16].map(x=>cad.makeLine(pt(x,0),pt(x,10)))];
  const a=buildNetworkSurface(edges,{uEdges:[e(0),e(1)],vEdges:[e(2),e(3)]},cad);
  const split=run('splitSurface',[a],{target:f(0),axis:'V',positions:[.35]});
  assert.equal(split.freeformReport.faceCount,2);
  const joined=run('joinSurfaces',[split],{faces:[f(0,0),f(0,1)]});
  near(cad.measureArea(joined),cad.measureArea(a));
  const surface=oc.BRep_Tool.Surface(joined.wrapped),{UMin,UMax,VMin,VMax}=oc.BRepTools.UVBounds(joined.wrapped);
  for(let i=0;i<=10;i++)for(let j=0;j<=10;j++){
    const p=surface.Value(UMin+(UMax-UMin)*i/10,VMin+(VMax-VMin)*j/10);
    near(p.Z(),.03*p.X()*p.Y());p.delete();
  }
  const curve=run('curveOnSurface',[joined],{target:f(0),uvPoints:[[.1,.1],[.5,.7],[.9,.9]],closed:false});
  assert.ok(validShape(curve,oc)&&curve.length>10);
  dispose(surface,curve,joined,split,a,...edges);
});
test('cylindrical waterlines, missing levels, cylindrical and conical developments',()=>{
  const cylinder=cad.makeCylinder(5,12),faces=cylinder.faces,side=faces.find(x=>x.geomType==='CYLINDRE');
  const water=run('waterlines',[side],{target:f(0),origin:[0,0,0],direction:[0,0,1],offsetsMm:[3,6,9,13]});
  assert.deepEqual(water.freeformReport.levels.map(l=>l.count),[1,1,1,0]);near(water.freeformReport.lengthMm,30*Math.PI);
  const flat=run('flattenFace',[side],{target:f(0)});
  near(cad.measureArea(flat),120*Math.PI);
  const cone=cad.draw().movePointerTo([0,0]).lineTo([5,0]).lineTo([2,4]).lineTo([0,4]).close().sketchOnPlane('XZ').revolve();
  const coneFaces=cone.faces,wall=coneFaces.find(x=>x.geomType!=='PLANE');
  const sector=run('flattenFace',[wall],{target:f(0)});
  near(cad.measureArea(sector),35*Math.PI);
  assert.throws(()=>run('flattenFace',[faces.find(x=>x.geomType==='PLANE')],{target:f(0)}));
  dispose(sector,flat,water,...faces,...coneFaces,cone,cylinder);
});
