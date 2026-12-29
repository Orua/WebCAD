import assert from 'node:assert/strict';
import test from 'node:test';
import * as cad from 'replicad';
import {applyReferenceUpdates} from '../src/apply-reference-updates.js';
import {assertHistoryEditSafe} from '../src/history-edit-safety.js';
import {patchDocumentParameters} from '../src/named-parameters.js';
import {inspectReferenceGeometry} from '../src/modeling/feature-references/geometry.js';
import {createKernel,measureExact} from './freeform-exchange.mjs';

const f=(id,op,params,refs=[])=>({id,op,params,refs});
const doc=features=>({version:2,features,imports:{}});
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

const profile=entities=>({profileVersion:1,entities,loops:[{id:'outer',edges:entities.map(e=>({entityId:e.id,reversed:false}))}],regions:[{id:'r1',outerLoopId:'outer',holeLoopIds:[]}],output:'face'});
const circle=(diameterMm,x=0)=>profile([{id:'c1',type:'circle',centerMm:[x,0],diameterMm}]);
const polygon=ps=>profile(ps.map((startMm,i)=>({id:'e'+i,type:'line',startMm,endMm:ps[(i+1)%ps.length]})));
const rect=polygon([[-9,-7],[9,-7],[9,7],[-9,7]]);
const pent=polygon(Array.from({length:5},(_,i)=>[Math.cos(i*2*Math.PI/5),Math.sin(i*2*Math.PI/5)].map(x=>+(14*x).toFixed(4))));
const regions=[{outer:[[-3,-3],[3,-3],[3,3],[-3,3]],holes:[]}];
const machiningIntent={version:1,requestedGeometry:'constantDepthContours',sourceInterpretation:'reviewedVectors',userIntentEvidence:'square regression'};
const draft=(id,angleDeg)=>({faceIds:[id],neutralPoint:[0,0,0],neutralNormal:[0,0,1],pullDirection:[0,0,1],angleDeg});
const spline=[[0,0,0],[10,8,5],[20,-6,12],[30,4,18]],moved=[[0,0,0],[12,10,6],[22,-5,13],[34,6,20]];
const arrayParams={count:4,angle:360,axis:'Z',cx:0,cy:0,cz:0,outputMode:'compound'};
const shift=(id,source,x,y,z=0)=>f(id,'transform',{x,y,z},[source]);
function stockAt(id,width,depth,height,dx=0,dy=0,z=0){
 return [f(id+'-raw','box',{width,depth,height}),shift(id,id+'-raw',dx-width/2,dy-depth/2,z)];
}
const loft=(kind,z=20)=>[f('a','sketchProfile',kind==='pent'?pent:circle(24)),f('b','sketchProfile',kind==='pent'?circle(20):rect),shift('tr','b',0,0,z),f('u','profileLoft',{operation:'newBody',ruled:kind==='ruled'},['a','tr'])];
const pair=(depth=16,height=12)=>[...stockAt('a',20,depth,height),...stockAt('b',20,16,12,20),f('u','union',{},['a','b'])];
const lugs=(w=8,many=true)=>[...stockAt('b',w,8,10,14),...(many?[f('cp','circularPattern',arrayParams,['b'])]:[]),f('hub','cylinder',{radius:16,height:8}),f('u','union',{},['hub',many?'cp':'b'])];

check('strength and degree-valued fields use scalar bindings and reject new mm bindings',async()=>{
  for(const [op,params,name,value] of [
    ['rounding',{specVersion:3,strength:.2,expand:'none',scope:{kind:'edges',edgeIds:[0]}},'strength',.5],
    ['draftByPlane',draft(1,5),'angleDeg',8],
    ['draftFaces',{faceIds:[0,1,2,3],neutralFaceId:4,pullDirection:[0,0,1],angleDeg:5},'angleDeg',8],
    ['profileRevolve',{operation:'newBody',axisPoint:[0,0,0],axisDirection:[0,1,0],angleDeg:180},'angleDeg',220],
    ['deform',{kind:'twist',axis:'z',rangeMm:[0,24],angleDeg:20},'angleDeg',45]
  ]){
    const bind=unit=>({parameters:{D:{unit,value}},bindings:{target:{[name]:'D'}}});
    const base=doc([f('target',op,params,['stock'])]);
    const updated=patchDocumentParameters(base,bind('scalar'));
    near(updated.features[0].params[name],value);
    assert.throws(()=>patchDocumentParameters(base,bind('mm')),{code:'PARAM_UNIT_MISMATCH'});
    assert.throws(()=>patchDocumentParameters(updated,bind('mm')),{code:'PARAM_UNIT_MISMATCH'});
    if(op!=='deform'){
      const legacy={...updated,parameters:bind('mm').parameters};
      near(patchDocumentParameters(legacy,{}).features[0].params[name],value);
    }
  }
});
check('cylindrical engraving follows radius without sliding along the axis',async k=>{
  for(const notch of [false,true]){
    const fs=[f('c','cylinder',{radius:14,height:24})];
    if(notch)fs.push(...stockAt('cutout',6,10,8,-12,0,12),f('body','cut',{},['c','cutout']));
    await commit(k,doc(fs));
    const id=fs.at(-1).id,faceId=geom(k,id).faces.find(f=>f.type==='CYLINDRE').id;
    const d=await commit(k,doc([...fs,f('mark','curvedLogo',{faceId,point:[14,0,12],depth:.6,regions,mode:'engrave',machiningIntent},[id])]));
    const tall=await change(k,d,rows=>rows[0].params.height=28);
    near(tall.features.at(-1).params.point[2],12);
    const before=volume(k,'mark');
    const wider=await change(k,tall,rows=>rows[0].params.radius=15);
    wider.features.at(-1).params.point.forEach((v,i)=>near(v,[15,0,12][i]));
    assert.ok(volume(k,'mark')>before);
  }
});
check('profile loft connectors follow height on smooth and ruled sections',async k=>{
  for(const kind of ['rect','ruled','pent']){
    const d=await commit(k,doc([...loft(kind),f('round','fillet',{radius:.8,edgeIds:[0,1]},['u'])]));
    const before=volume(k,'round');
    await change(k,d,fs=>fs[2].params.z=25);
    assert.ok(volume(k,'round')>before);
  }
});
check('pentagon to circle inward shell removes the core and opens the top',async k=>{
  const base=await commit(k,doc(loft('pent')));
  const before=volume(k,'u');
  await commit(k,doc([...base.features,f('wall','shell',{faceIds:[top(k,'u').id],thickness:1.2},['u'])]));
  const after=volume(k,'wall');
  assert.ok(after>1000&&after<before/2);
  assert.equal(top(k,'wall').wireCount,2);
});
check('strict and legacy splits track the only spline after moving controls',async k=>{
  for(const mode of ['strict','legacy']){
    const start=await commit(k,doc([f('a','spatialSpline',{points:spline,closed:false,method:'interpolate'}),
      f('s','splitCurve',{source:{refIndex:0,edgeId:0},unit:'fraction',positions:[.5],check:mode},['a'])]));
    const len=()=>cad.measureLength(k.shapes.get('s')),before=len();
    await change(k,start,fs=>fs[0].params.points=moved);
    assert.ok(Math.abs(len()-before)>1);
  }
});
check('four treated end edges stay on the same end when the opposite box gains steps',async k=>{
  for(const changed of [pair(18),pair(16,14)]){
    const round=f('round','fillet',{radius:1,edgeIds:[0,1,2,3]},['u']);
    const d=await commit(k,doc([...pair(),round]));
    const before=volume(k,'round');
    const edited=await change(k,d,fs=>fs.splice(0,changed.length,...changed));
    assert.ok(volume(k,'round')>before);
    const edges=k.shapes.get('u').edges;
    try{
      for(const id of edited.features.at(-1).params.edgeIds){
        const p=edges[id].pointAt(.5);
        try{near(p.toTuple()[0],-10);}finally{p.delete();}
      }
    }finally{edges.forEach(e=>e.delete());}
  }
});
check('single and patterned lug fillets track their own hub endpoints',async k=>{
  for(const many of [false,true]){
    const round=f('round','fillet',{radius:.6,edgeIds:[0]},['u']);
    const d=await commit(k,doc([...lugs(8,many),round]));
    const before=volume(k,'round'),next=lugs(9,many);
    const edited=await change(k,d,fs=>fs.splice(0,next.length,...next));
    assert.ok(volume(k,'round')>before);
    const edges=k.shapes.get('u').edges;
    try{
      const edge=edges[edited.features.at(-1).params.edgeIds[0]];
      const point=edge.pointAt(.5);
      try{const [x,y,z]=point.toTuple();near(x,(Math.sqrt(240)+18.5)/2);near(y,4);near(z,0);}
      finally{point.delete();}
    }finally{edges.forEach(e=>e.delete());}
    if(many){
      // Move a different station into exactly the same location.
      const original=k.activeShape('round');
      await assert.rejects(change(k,edited,fs=>{
        Object.assign(fs[1].params,{x:-18.5});
      }),{code:'STALE_REFERENCE'});
      assert.equal(k.activeShape('round'),original);
    }
  }
});
check('engraved and embossed marks keep height as the selected draft rotates',async k=>{
  for(const mode of ['engrave','emboss']){
    const fs=stockAt('b',36,28,18);
    await commit(k,doc(fs));
    const side=geom(k,'b').faces.find(f=>f.normal?.[0]>.99);
    fs.push(f('dr','draftByPlane',draft(side.id,15),['b']));
    await commit(k,doc(fs));
    const face=geom(k,'dr').faces.find(f=>f.normal?.[0]>.8&&Math.abs(f.normal[2])>.1);
    const mark=f('mark','logo',{faceId:face.id,point:face.center,placementVersion:2,schemaVersion:2,targetSurfaceType:'plane',
      targetFaceCenter:face.center,projectionMode:'singleFace',mode,depthMm:.6,regions,source:{reviewed:true,name:'square'},machiningIntent},['dr']);
    const d=await commit(k,doc([...fs,mark]));
    const edited=await change(k,d,rows=>rows[2].params.angleDeg=18);
    const [x,y,z]=edited.features.at(-1).params.point;
    near(z,9);near(y,0);near(x,18-z*Math.tan(Math.PI/10));
    const delta=volume(k,'mark')-cad.measureVolume(k.shapes.get('dr'));
    near(delta,mode==='engrave'?-21.6:21.6,.001);
  }
});
