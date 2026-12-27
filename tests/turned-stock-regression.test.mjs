import assert from 'node:assert/strict';
import test from 'node:test';
import * as cad from 'replicad';
import {applyReferenceUpdates} from '../src/apply-reference-updates.js';
import {assertHistoryEditSafe} from '../src/history-edit-safety.js';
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

const rev=(angle=180,width=8,depth=12,offset=15)=>({profile:'rectangle',width,depth,offset,angle,plane:'XZ'});
const sketch=entities=>({profileVersion:1,entities,loops:entities.map(({id},i)=>({id:i?'L_h'+i:'L_out',edges:[{entityId:id,reversed:false}]})),regions:[{id:'r1',outerLoopId:'L_out',holeLoopIds:entities.slice(1).map((_,i)=>'L_h'+(i+1))}],output:'face'});
const rect=(originMm,widthMm,heightMm)=>({id:'outerRect',type:'rectangle',originMm,widthMm,heightMm});
const section=(next=false)=>sketch([next?rect([14,0],12,18):rect([12,0],10,16)]);
const turn=angleDeg=>({operation:'newBody',axisPoint:[0,0,0],axisDirection:[0,1,0],angleDeg});
const hole=(id,x,diameterMm)=>({id,type:'circle',centerMm:[x,0],diameterMm});
const plate=(count,next=false)=>sketch([rect([-20,-15],!count&&next?48:40,30),hole('hole1',count===2?6:0,count===2?(next?11:8):(next?14:10)),hole('hole2',count===2?-10:-12,count===2||next?6:5),{id:'hole3',type:'capsule',originMm:[11,0],widthMm:8,heightMm:4}].slice(0,count+1));
const extrude={operation:'newBody',extent:'distance',distanceMm:12,direction:1};
const planeDraft=(faceIds,z,angleDeg)=>({faceIds,neutralPoint:[0,0,z],neutralNormal:[0,0,1],pullDirection:[0,0,1],angleDeg});
const spin=angleDeg=>({kind:'twist',axis:'z',rangeMm:[-10,10],angleDeg,center:[0,0,0]});
const bend={kind:'bend',axis:'x',rangeMm:[-20,20],angleDeg:10,center:[0,0,0]};
const stock=(width,depth,height)=>f('stock','box',{width,depth,height});
const extrusions=(n,next)=>[f('sk','sketchProfile',plate(n,next)),f('base','profileExtrude',extrude,['sk'])];
const revolutions=(angle=180,next=false)=>[f('sk','sketchProfile',section(next)),f('base','profileRevolve',turn(angle),['sk'])];
const draftStock=(width=30,depth=24,height=18)=>[stock(width,depth,height),f('shift','transform',{x:-width/2,y:-depth/2},['stock'])];
async function drafted(k,angle=5,kind='draftFaces'){
 const fs=draftStock();await commit(k,doc(fs));const faces=geom(k,'shift').faces;
 const sides=faces.filter(f=>Math.abs(f.normal[2])<.2).map(f=>f.id),base=faces.find(f=>f.normal[2]<-.9).id;
 return [...fs,f('base',kind,kind==='draftFaces'?{faceIds:sides,neutralFaceId:base,pullDirection:[0,0,1],angleDeg:angle}:planeDraft(sides,-9,angle),['shift'])];
}
async function twisted(k,angle=12,wall=true){
 const fs=draftStock(40,30,20);await commit(k,doc(fs));
 const id=geom(k,'shift').faces.find(f=>Math.abs(f.normal[0])>.9).id;
 fs.push(f('dr','draftByPlane',planeDraft([id],-10,4),['shift']));
 if(wall){
   await commit(k,doc(fs));
   const base=geom(k,'dr').faces.find(f=>f.normal?.[2]<-.99);
   fs.push(f('wall','shell',{faceIds:[base.id],thickness:1.5},['dr']));
 }
 return [...fs,f('tw','deform',spin(angle),[fs.at(-1).id])];
}

function treatment(op,id=0){
  return f('finish',op,op==='shell'?{thickness:1.5,faceIds:[id]}:{radius:1,edgeIds:[id]},['base']);
}
const selected=d=>d.features.at(-1).topologyReferences.bindings[0].selection.anchors[0];
check('partial and full annular stock retain inner and outer circular fillets',async k=>{
  for(const [angle,next] of [[180,240],[180,180],[360,360]]){
    for(const edge of [0,1]){
      const d=await commit(k,doc([f('base','revolve',rev(angle)),treatment('fillet',edge)]));
      const before=volume(k,'finish');
      const after=await change(k,d,fs=>fs[0].params=rev(next,next===angle?10:8));
      assert.equal(selected(after).role,selected(d).role);
      assert.ok(volume(k,'finish')>before);
      const wall=k.shapes.get('base').edges;
      try{
        const pt=wall[selected(after).id].pointAt(.5);
        try{const [x,y]=pt.toTuple();near(Math.hypot(x,y),15+(edge?1:-1)*(next===angle?5:4));}
        finally{pt.delete();}
      }finally{wall.forEach(e=>e.delete());}
    }
  }
});
check('a shell follows the annular end through a sweep past a half turn',async k=>{
  const d=await commit(k,doc([f('base','revolve',rev(270,10,14,16)),treatment('shell')]));
  const before=volume(k,'finish');
  await change(k,d,fs=>fs[0].params.angle=180);
  assert.ok(volume(k,'finish')<before);
});
check('profile revolutions preserve rim and cap identity on angle and rectangle edits',async k=>{
  for(const op of ['fillet','shell']){
    const d=await commit(k,doc([...revolutions(),treatment(op)]));
    const before=volume(k,'finish');
    const after=await change(k,d,fs=>fs[1].params.angleDeg=250);
    assert.ok(volume(k,'finish')>before);
    assert.equal(selected(after).role,selected(d).role);
    if(op==='fillet'){
      const rect=await change(k,d,fs=>fs[0].params=section(true));
      assert.equal(selected(rect).role,selected(d).role);
      assert.ok(volume(k,'finish')>before);
    }
  }
});
check('an extruded bore keeps the selected semicircle while other openings also change',async k=>{
  for(const count of [1,2,3]){
    const fs=extrusions(count,false);
    const d=await commit(k,doc([...fs,treatment('fillet',15)]));
    const before=volume(k,'finish');
    const next=await change(k,d,rows=>rows[0].params=plate(count,true));
    assert.equal(selected(d).role,selected(next).role);
    assert.ok(volume(k,'finish')<before);
    const edges=k.shapes.get('base').edges;
    try{
      const pt=edges[selected(next).id].pointAt(.5);
      try{const [x,y,z]=pt.toTuple();near(x,count===2?6:0);near(y,count===2?5.5:7);near(z,12);}
      finally{pt.delete();}
    }finally{edges.forEach(e=>e.delete());}
  }
});
check('an altered draft keeps the selected corner and the upper shell opening',async k=>{
  for(const [kind,op] of [['draftFaces','fillet'],['draftFaces','shell'],['draftByPlane','shell']]){
    const fs=await drafted(k,5,kind);
    await commit(k,doc(fs));
    const d=await commit(k,doc([...fs,treatment(op,op==='fillet'?0:top(k,'base').id)]));
    const before=volume(k,'finish');
    const edited=await change(k,d,rows=>rows[2].params.angleDeg=8);
    assert.equal(selected(edited).role,selected(d).role);
    assert.ok(volume(k,'finish')<before);
    if(op==='shell')assert.equal(top(k,'finish').wireCount,2);
  }
});
check('full spherical faces thicken in either direction, including a translated extracted face',async k=>{
  for(const [thickness,sheet] of [[2,false],[-2,false],[2,true]]){
    const fs=[f('sphere','sphere',{radius:10}),f('placed','transform',{x:7,y:3,z:-4},['sphere'])];
    if(sheet)fs.push(f('sheet','extractFaces',{faceIds:[0]},['placed']));
    await commit(k,doc([...fs,f('wall','thickenFace',{faceId:0,thickness},[fs.at(-1).id])]));
    near(volume(k,'wall'),4*Math.PI/3*Math.abs((10+thickness)**3-1000));
    const bounds=k.shapes.get('wall').boundingBox;
    try{[7,3,-4].forEach((x,i)=>near(bounds.bounds[1][i],x+10+Math.max(thickness,0)));}
    finally{bounds.delete();}
  }
  await assert.rejects(commit(k,doc([f('s','sphere',{radius:10}),f('wall','thickenFace',{faceId:0,thickness:-10},['s'])])));
});
check('small positive and negative twists preserve drafted and shelled solids at the trim tolerance',async k=>{
  for(const [a,wall] of [[12,true],[5,true],[12,false],[-12,true]]){
    const fs=await twisted(k,a,wall);
    await commit(k,doc(fs.slice(0,-1)));
    const before=volume(k,fs.at(-2).id);
    await commit(k,doc(fs));
    const after=volume(k,'tw');
    assert.ok(Math.abs(after/before-1)<.01);
    const {mapping}=k.activeShape('tw').deformationReport;
    assert.equal(mapping.trimToleranceMm,.0001);
    assert.ok(mapping.maxTrimResidualMm<=.0001);
  }
});
