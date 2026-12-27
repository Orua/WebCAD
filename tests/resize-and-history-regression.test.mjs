import assert from 'node:assert/strict';
import test from 'node:test';
import * as cad from 'replicad';
import {applyReferenceUpdates} from '../src/apply-reference-updates.js';
import {assertHistoryEditSafe} from '../src/history-edit-safety.js';
import {patchDocumentParameters} from '../src/named-parameters.js';
import {inspectReferenceGeometry} from '../src/modeling/feature-references/geometry.js';
import {createKernel,measureExact} from './freeform-exchange.mjs';

const f=(id,op,params,refs=[])=>({id,op,params,refs});
const box=(width=20,depth=20,height=20)=>f('box','box',{width,depth,height});
const doc=features=>({version:2,features,imports:{}});
const resize=(id='box')=>f('size','transform',{sizeMm:[30,16,24],resizeAnchor:'center'},[id]);
const near=(a,b,t=.0001)=>assert.ok(Math.abs(a-b)<t,a+' vs '+b);
const geom=(k,id)=>inspectReferenceGeometry(k.shapes.get(id),cad);
const top=(k,id)=>geom(k,id).faces.find(face=>face.normal?.[2]>.999);
function volume(k,id){
  const m=measureExact(k,k.activeShape(id));
  assert.ok(m.valid&&m.closed&&m.solidCount===1);
  return m.volume;
}
async function commit(k,d){
  const r=await k.rebuild(d,{captureReferences:true});
  const accepted=applyReferenceUpdates(d,r.referenceUpdates);
  k.adoptHistorySignature(accepted);
  return accepted;
}
async function change(k,start,patch){
  const next=structuredClone(start);
  patch(next.features);
  assertHistoryEditSafe(start,next);
  return commit(k,next);
}
function check(title,run){
  test(title,async()=>{
    const k=await createKernel();
    try{await run(k);}finally{k.dispose();}
  });
}

check('nonuniform box resize retains drill planes and all three anchors',async k=>{
  for(const [resizeAnchor,z] of [['min',24],['center',22],['max',20]]){
    const tr=resize();
    tr.params.resizeAnchor=resizeAnchor;
    const d=await commit(k,doc([box(),tr]));
    assert.deepEqual(geom(k,'size').faces.map(face=>face.type),Array(6).fill('PLANE'));
    const face=top(k,'size');
    near(face.center[2],z);
    await commit(k,doc([...d.features,f('hole','faceHole',{faceId:face.id,point:face.center,radius:3,depth:6},['size'])]));
    near(volume(k,'hole'),30*16*24-54*Math.PI);
  }
});
check('a partial fillet follows a resized or rotated box through a quarter turn',async k=>{
  for(const [from,to] of [[{rz:30},{rz:45}],[{rz:0},{rz:90}],[resize().params,{sizeMm:[34,16,24]}]]){
    const d=await commit(k,doc([box(),f('tr','transform',from,['box']),f('round','fillet',{edgeIds:[0],radius:1.5},['tr'])]));
    const role=d=>d.features[2].topologyReferences.bindings[0].selection.anchors[0].role;
    assert.ok(role(d));
    const before=volume(k,'round'),edited=await change(k,d,fs=>fs[1].params=to);
    assert.equal(role(edited),role(d));
    if(!from.sizeMm)near(volume(k,'round'),before);
    else assert.ok(volume(k,'round')>before);
  }
});
check('a saved spline-box fillet migrates by exact samples only, then follows the analytic edge',async k=>{
  const round=f('r','fillet',{radius:1.5,edgeIds:[0]},['size']);
  // Fingerprints from the original affine box, before support preservation.
  const selection={version:1,sourceFeatureId:'size',kind:'edge',
    anchors:[{id:0,role:null,exact:'sha256:0a7b23d190b09f91311ea3808696dca484fdb2a4abc114b2703b02d6ec5e7d3e'}],
    topologyGuard:'sha256:c95b822e89cda454d566229180fc5e834c130416934e6d363416904de3949a3c'};
  round.topologyReferences={version:1,sourceFeatureId:'size',bindings:[{path:['edgeIds',0],selection}]};
  const saved=doc([box(),resize(),round]);
  const moved=structuredClone(saved);
  moved.features[1].params.sizeMm[0]=34;
  await assert.rejects(commit(k,moved),{code:'STALE_REFERENCE'});
  const reopened=await commit(k,saved);
  assert.ok(reopened.features[2].topologyReferences.bindings[0].selection.anchors[0].role);
  const before=volume(k,'r');
  await change(k,reopened,fs=>fs[1].params.sizeMm[0]=34);
  assert.ok(volume(k,'r')>before);
});
check('torus sizes meet all requested extents and the affine determinant',async k=>{
  for(const sizeMm of [[36,24,12],[40,40,10]]){
    const {bodies:[b]}=await k.rebuild(doc([f('t','torus',{majorRadius:12,minorRadius:4}),f('r','transform',{sizeMm},['t'])]));
    sizeMm.forEach((v,i)=>near(b.bounds.max[i]-b.bounds.min[i],v));
    near(volume(k,'r'),2*Math.PI**2*12*16*sizeMm[0]*sizeMm[1]*sizeMm[2]/(32*32*8),.001);
  }
});
check('a resized cylinder has planar caps and a real inward elliptical shell',async k=>{
  const d=await commit(k,doc([f('c','cylinder',{radius:10,height:20}),resize('c')]));
  near(volume(k,'size'),Math.PI*15*8*24);
  await commit(k,doc([...d.features,f('wall','shell',{faceIds:[top(k,'size').id],thickness:1.5},['size'])]));
  near(volume(k,'wall'),2901.911467,.01);
});
check('asymmetric chamfers bind both the edge and its support, including exact legacy replay',async k=>{
  for(const more of [{mode:'twoDistances',distance2:3},{mode:'distanceAngle',angleDeg:30}]){
    await commit(k,doc([box(24,20,14)]));
    const face=top(k,'box'),edge=geom(k,'box').edges.find(e=>e.adjacentFaceIds.includes(face.id));
    const d=await commit(k,doc([box(24,20,14),f('cut','chamfer',{...more,distance:1.5,edgeIds:[edge.id],referenceFaceId:face.id},['box'])]));
    const bindings=d.features[1].topologyReferences.bindings;
    assert.deepEqual(bindings.map(b=>b.selection.kind).sort(),['edge','face']);
    const before=volume(k,'cut');
    await change(k,d,fs=>fs[0].params.width=28);
    assert.ok(volume(k,'cut')>before);
    d.features[1].topologyReferences.bindings=bindings.filter(b=>b.selection.kind==='edge');
    await assert.rejects(change(k,d,fs=>fs[0].params.width=28),{code:'UNSAFE_LEGACY_REFERENCE'});
    const reopened=await commit(k,d);
    assert.equal(reopened.features[1].topologyReferences.bindings.length,2);
    near(volume(k,'cut'),before);
  }
});
check('concave prism outward shell retains its opening and the full offset volume',async k=>{
  const d=await commit(k,doc([box(24,12,14),f('b','box',{width:12,depth:24,height:14}),
    f('a1','transform',{x:-12,y:-6},['box']),f('b1','transform',{x:-6,y:-12},['b']),
    f('cross','union',{},['a1','b1'])]));
  const area=volume(k,'cross')/14;
  near(area,432);
  await commit(k,doc([...d.features,f('wall','shell',{faceIds:[top(k,'cross').id],thickness:-1.5},['cross'])]));
  near(volume(k,'wall'),(area+96*1.5+4*1.5**2)*15.5-area*14);
});
check('a single helix supports G2 extension after a radius change',async k=>{
  const d=await commit(k,doc([f('h','helix',{radiusMm:10,pitchMm:6,turns:2,leftHanded:false}),
    f('e','extendCurve',{source:{refIndex:0,edgeId:0},end:'end',mode:'G2',lengthMm:5,output:'joined'},['h'])]));
  const length=()=>cad.measureLength(k.shapes.get('e')),before=length();
  await change(k,d,fs=>fs[0].params.radiusMm=12);
  assert.ok(length()>before+20);
});
check('strict join of two splines and a G2 bridge retains all three source bindings',async k=>{
  const curve=(id,points)=>f(id,'spatialSpline',{points,closed:false,method:'interpolate'});
  const curves=[0,1,2].map(refIndex=>({refIndex,edgeId:0}));
  const d=await commit(k,doc([curve('a',[[0,0,0],[10,4,2],[20,0,5]]),curve('b',[[30,2,5],[40,8,2],[50,4,0]]),
    f('bridge','blendCurve',{a:curves[0],b:curves[1],endA:'end',endB:'start',orderA:'G2',orderB:'G2',scaleA:1,scaleB:1},['a','b']),
    f('join','joinCurves',{curves,check:'strict'},['a','bridge','b'])]));
  const length=()=>cad.measureLength(k.shapes.get('join')),before=length();
  const after=await change(k,d,fs=>fs[0].params.points[1][1]=5);
  assert.deepEqual(after.features[3].topologyReferences.bindings.map(b=>b.selection.sourceFeatureId),['a','bridge','b']);
  assert.ok(Math.abs(length()-before)>.01);
});
check('a single smooth filled sheet can be thickened again after a support edit',async k=>{
  const fill=f('s','surfaceFill',{boundary:{kind:'points',curve:'smooth',points:[[0,0,0],[20,0,3],[20,20,0],[0,20,3]]},points:[[10,10,5]],output:{kind:'surface'}});
  const d=await commit(k,doc([fill,f('wall','thickenFace',{faceId:0,thickness:2},['s'])]));
  near(volume(k,'wall'),1456.950974,.01);
  await change(k,d,fs=>fs[0].params.points[0][2]=6);
  near(volume(k,'wall'),1522.18713,.01);
});
check('a named fillet radius uses the numeric length branch and still rejects negative lengths',async k=>{
  const d=await commit(k,doc([box(40,24,12),f('r','fillet',{radius:2,edgeIds:[0]},['box'])]));
  const named=patchDocumentParameters(d,{parameters:{W:{value:40,unit:'mm'}},bindings:{r:{radius:'W*0.05'}}});
  const updated=patchDocumentParameters(named,{parameters:{W:{value:52,unit:'mm'}}});
  near(updated.features[1].params.radius,2.6);
  const before=volume(k,'r');
  await commit(k,updated);
  assert.ok(volume(k,'r')<before);
  assert.throws(()=>patchDocumentParameters(named,{bindings:{r:{radius:'W * -1'}}}));
});
