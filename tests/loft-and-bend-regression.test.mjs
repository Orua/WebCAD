import test from 'node:test';
import assert from 'node:assert/strict';
import * as cad from 'replicad';
import {createKernel,measureExact} from './freeform-exchange.mjs';
import {applyReferenceUpdates} from '../src/apply-reference-updates.js';
import {inspectReferenceGeometry} from '../src/modeling/feature-references/geometry.js';
import {assertHistoryEditSafe} from '../src/history-edit-safety.js';

const f=(id,op,params,refs=[])=>({id,op,params,refs});
const docs=features=>({version:2,features,imports:{}});
const near=(a,b,tol=1e-4)=>assert.ok(Math.abs(a-b)<tol,a+' vs '+b);
const inspect=(k,id)=>inspectReferenceGeometry(k.shapes.get(id),cad);
async function commit(k,d){
  const built=await k.rebuild(d,{captureReferences:true});
  const accepted=applyReferenceUpdates(d,built.referenceUpdates);
  k.adoptHistorySignature(accepted);
  return accepted;
}
function volume(k,id){
  const m=measureExact(k,k.activeShape(id));
  assert.ok(m.valid&&m.closed&&m.solidCount===1);
  return m.volume;
}
function section(z,r){
  return {z,points:[[-r,-r],[r,-r],[r,r],[-r,r]]};
}
for(const ruled of [false,true])test('loft bottom opening after a top blend, ruled='+ruled,async()=>{
  const k=await createKernel();
  try{
    const loft=f('loft','advancedLoft',{sections:[section(0,10),section(10,7),section(20,9)],ruled,output:'solid'});
    await commit(k,docs([loft]));
    const rim=(await k.queryGeometry('loft','edge',{})).items.find(e=>Math.abs(e.midpoint[2]-20)<1e-6);
    const blend=f('blend','fillet',{radius:.8,edgeIds:[rim.edgeId]},['loft']);
    const doc=await commit(k,docs([loft,blend]));
    const bottom=inspect(k,'blend').faces.find(v=>v.normal?.[2]<-.999);
    await commit(k,docs([...doc.features,f('wall','shell',{faceIds:[bottom.id],thickness:1.2},['blend'])]));
    near(volume(k,'wall'),ruled?1789.619338:1705.654119);
    if(!ruled){
      const next=structuredClone(doc);
      next.features[0].params.sections[2].z=24;
      assertHistoryEditSafe(doc,next);
      await commit(k,next);
      near(volume(k,'blend'),5818.85338);
      next.features[0].params.sections[2]=section(24,11);
      await assert.rejects(commit(k,next),{code:'STALE_REFERENCE'});
    }
  }finally{k.dispose();}
});

test('transverse bending keeps a full cylinder rim on its cap and preserves the intersect case',async()=>{
  const k=await createKernel();
  try{
    for(const common of [false,true]){
      const fs=common?[f('stock','box',{width:26,depth:26,height:14}),f('blank','transform',{x:-13,y:-13},['stock']),
        f('disk','cylinder',{radius:16,height:18}),f('moved','transform',{z:-2},['disk']),
        f('base','intersect',{},['blank','moved'])]:[f('base','cylinder',{radius:16,height:14})];
      fs.push(f('bent','deform',{kind:'bend',axis:'x',rangeMm:[-13,13],angleDeg:20,center:[0,0,7]},['base']));
      await commit(k,docs(fs));
      const m=k.activeShape('bent').deformationReport;
      assert.ok(m.mapping.maxTrimResidualMm<=1e-4);
      near(volume(k,'bent')/(common?9127.5254:Math.PI*16**2*14),1,1e-4);
    }
  }finally{k.dispose();}
});

test('edited width changes the first moment about the specified neutral axis',async()=>{
  const k=await createKernel();
  try{
    const field=(kind,angleDeg)=>({kind,axis:'z',rangeMm:[0,30],center:[0,0,0],
      ...(kind==='taper'?{scaleStart:1,scaleEnd:.7}:{angleDeg})});
    for(const taper of [true,false]){
      const initial=await commit(k,docs([f('box','box',{width:16,depth:16,height:30}),
        f('base','transform',{x:-8,y:-8},['box']),f('one','deform',taper?field('taper'):field('bend',20),['base']),
        f('two','deform',field(taper?'bend':'twist',25),['one'])]));
      const edited=structuredClone(initial);
      edited.features[0].params.width=18;
      await commit(k,edited);
      const bend=k.shapes.get(taper?'two':'one').deformationReport;
      const centroid=taper?((1-.7**4)/4)/((1-.7**3)/3):1;
      near(bend.mapping.expectedVolumeRatio,1-centroid*(taper?25:20)*Math.PI/180/30,1e-6);
      near(bend.volumeRatio/bend.mapping.expectedVolumeRatio,1,.01);
      if(!taper)near(k.activeShape('two').deformationReport.volumeRatio,1,.01);
      assert.ok(volume(k,'two')>0);
    }
  }finally{k.dispose();}
});

test('groove at a torus seam keeps the ring, not an inverted fragment',async()=>{
  const k=await createKernel();
  try{
    for(const [r,z,expected] of [[21,0,7892.83535],[16,5,7893.49836]]){
      const pointsMm=[-.15,.15].map(t=>[r*Math.cos(t),r*Math.sin(t),z]);
      await commit(k,docs([f('t','torus',{majorRadius:16,minorRadius:5}),
        f('groove','projectedGroove',{faceId:0,pointsMm,widthMm:1.2,depthMm:.5},['t'])]));
      near(volume(k,'groove'),expected);
    }
  }finally{k.dispose();}
});

test('a single curved face retains the surface coordinates of the engraving',async()=>{
  const k=await createKernel();
  try{
    for(const [op,params,point,patch,expected] of [
      ['cone',{radius1:12,radius2:6,height:20},[9,0,10],{height:24},[9,0,12]],
      ['sphere',{radius:12},[12,0,0],{radius:14},[14,0,0]]]){
      const base=f('base',op,params);
      await commit(k,docs([base]));
      const faceId=inspect(k,'base').faces.find(face=>face.type!=='PLANE').id;
      const initial=await commit(k,docs([base,f('stamp','curvedLogo',{faceId,point,depth:.3,mode:'engrave',angle:0,scale:1,draftAngle:0,
        regions:[{outer:[[-1.5,-1.5],[1.5,-1.5],[1.5,1.5],[-1.5,1.5]]}],
        machiningIntent:{version:1,requestedGeometry:'constantDepthContours',sourceInterpretation:'reviewedVectors',userIntentEvidence:'rectangle'}},['base'])]));
      const next=structuredClone(initial);
      Object.assign(next.features[0].params,patch);
      const result=await commit(k,next);
      result.features[1].params.point.forEach((value,i)=>near(value,expected[i]));
      assert.ok(volume(k,'stamp')>0);
    }
  }finally{k.dispose();}
});
