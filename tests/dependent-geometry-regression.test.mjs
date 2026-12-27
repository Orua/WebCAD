import assert from 'node:assert/strict';
import test from 'node:test';
import * as cad from 'replicad';
import {applyReferenceUpdates} from '../src/apply-reference-updates.js';
import {assertHistoryEditSafe} from '../src/history-edit-safety.js';
import {effectiveDocument,setFeatureSuppression} from '../src/feature-suppression.js';
import {runWorkbenchScript} from '../src/workbench/runtime.js';
import {inspectReferenceGeometry} from '../src/modeling/feature-references/geometry.js';
import {createKernel,measureExact} from './freeform-exchange.mjs';

const f=(id,op,params,refs=[])=>({id,op,params,refs});
const box=(width,depth,height)=>f('box','box',{width,depth,height});
const doc=features=>({version:2,features,imports:{}});
const near=(actual,expected,tol=.0001)=>assert.ok(Math.abs(actual-expected)<tol,actual+' vs '+expected);
async function commit(kernel,document) {
  const r=await kernel.rebuild(document,{captureReferences:true});
  const updated=applyReferenceUpdates(document,r.referenceUpdates);
  kernel.adoptHistorySignature(updated);
  return updated;
}
function volume(k,id){
  const m=measureExact(k,k.activeShape(id));
  assert.ok(m.valid&&m.closed&&m.solidCount===1);
  return m.volume;
}

test('partial edge treatments follow the source corners through a deformation',async()=>{
  const k=await createKernel();
  try{
    for (const p of [{kind:'twist',angleDeg:25,center:[0,0,4]},
      {kind:'bend',angleDeg:20,center:[0,0,0]},{kind:'taper',scaleStart:1,scaleEnd:.75,center:[0,0,0]}]){
      const edgeIds=[0,1,2,3];
      for(const op of p.kind==='twist'?['chamfer','fillet']:['chamfer']){
        const start=await commit(k,doc([box(40,12,8),f('shift','transform',{x:-20,y:-6},['box']),
          f('mapped','deform',{axis:'x',rangeMm:[-20,20],...p},['shift']),
          f('finish',op,op==='fillet'?{radius:.4,edgeIds}:{distance:.4,edgeIds},['mapped'])]));
        const before=volume(k,'finish'), next=structuredClone(start);
        next.features[0].params={width:46,depth:14,height:8};
        assertHistoryEditSafe(start,next);
        const after=await commit(k,next);
        assert.ok(volume(k,'finish')>before);
        assert.deepEqual(after.features.at(-1).topologyReferences.bindings.map(b=>b.selection.anchors[0].role),
          start.features.at(-1).topologyReferences.bindings.map(b=>b.selection.anchors[0].role));
      }
    }
  }finally{k.dispose();}
});

test('suppression restores the groove on a workbench result regardless of input retention',async()=>{
  const k=await createKernel();
  try{
    for(const replace of [false,true]){
      const source=`defineWorkbench({apiVersion:1,fields(v,ui){return [ui.body('base')]},build(v,cad){
        const sphere=cad.model('sphericalPatch',{center:[20,12,10],axis:[0,0,1],xDirection:[1,0,0],
          radius:4,latitudeMinDeg:-90,latitudeMaxDeg:90});
        const dome=cad.model('sewFaces',{makeSolid:true},[sphere]);
        cad.output({key:'out',shape:cad.model('union',{},[cad.input(v.base),dome]),replaceInputs:${replace?'[v.base]':'[]'}});
      }});`;
      const program=(await runWorkbenchScript({type:'build',source,values:{base:'box'}})).outputs[0].program;
      const features=[box(40,24,10),f('dome','jsWorkbenchSolid',{workbenchId:'wb',outputKey:'out',program},['box'])];
      await commit(k,doc(features));
      const bottom=inspectReferenceGeometry(k.activeShape('dome'),cad).faces.find(face=>face.normal?.[2]<-.99);
      const d=await commit(k,doc([...features,f('slot','faceGroove',{faceId:bottom.id,lengthMm:14,widthMm:4,depthMm:2},['dome'])]));
      const initial=volume(k,'slot');
      near(initial,9622.04128655);
      const hidden=setFeatureSuppression(d,'slot',true);
      await commit(k,effectiveDocument(hidden));
      near(volume(k,'dome'),initial+112);
      await commit(k,setFeatureSuppression(hidden,'slot',false));
      near(volume(k,'slot'),initial,1e-8);
      assert.equal(k.active.has('box'),!replace);
    }
  }finally{k.dispose();}
});

test('positive offsets retain a lug crossing the cylindrical seam at both elevations',async()=>{
  const k=await createKernel();
  try{
    for(const z of [0,2])for(const join of ['round','intersection']){
      await commit(k,doc([f('c','cylinder',{radius:16,height:14}),box(8,6,5),
        f('lug','transform',{x:13,y:-3,z},['box']),f('joined','union',{},['c','lug']),
        f('offset','offsetSolid',{distanceMm:.5,join},['joined'])]));
      near(volume(k,'offset'),join==='intersection'?13044.71162108:z?13031.20301298:13031.55699237);
    }
  }finally{k.dispose();}
});

test('schema v2 planar logo without placement metadata retains the selected bottom',async()=>{
  const k=await createKernel();
  try{
    const start=await commit(k,doc([box(46,30,10),f('stamp','logo',{faceId:4,point:[23,15,0],
      mode:'engrave',depthMm:.4,schemaVersion:2,draftAngle:7,regions:[{outer:[[-4,-2],[4,-2],[4,2],[-4,2]],holes:[]}],
      machiningIntent:{version:1,requestedGeometry:'constantDepthContours',sourceInterpretation:'reviewedVectors',
        userIntentEvidence:'rectangle'}},['box'])]));
    const v=volume(k,'stamp'),next=structuredClone(start);
    next.features[0].params.width=52;
    assertHistoryEditSafe(start,next);
    await commit(k,next);
    near(volume(k,'stamp')-v,1800);
  }finally{k.dispose();}
});

test('cylindrical grooves keep their stations and angles, with the seam as the first point',async()=>{
  const k=await createKernel();
  try{
    const c=f('shaft','cylinder',{radius:10,height:20});
    await commit(k,doc([c]));
    const faceId=0,pointsMm=[[10,0,10],[7.0711,7.0711,10],[0,10,10]];
    const targetSupport=k.grooveSupport('shaft',faceId,pointsMm);
    assert.equal(targetSupport?.samples.length,3);
    const targetFaceSignature=(await k.logoTarget('shaft',faceId)).stableFaceSignature;
    const groove=f('groove','projectedGroove',{faceId,pointsMm,widthMm:2,depthMm:.6,targetSupport,targetFaceSignature},['shaft']);
    const start=await commit(k,doc([c,groove]));
    near(volume(k,'groove'),6268.7568);
    for(const [radius,height] of [[10,24],[10.5,20],[12,20]]){
      const next=structuredClone(start);
      next.features[0].params={radius,height};
      assertHistoryEditSafe(start,next);
      await commit(k,next);
      const cut=volume(k,'groove');
      const explicit=structuredClone(next);
      explicit.features[1].params={faceIds:[0],widthMm:2,depthMm:.6,
        pointsMm:[[radius,0,10],[radius/Math.SQRT2,radius/Math.SQRT2,10],[0,radius,10]]};
      await commit(k,explicit);
      near(cut,volume(k,'groove'));
    }
    const short=structuredClone(start);
    short.features[0].params.height=6;
    await assert.rejects(commit(k,short));
  }finally{k.dispose();}
});

test('the circular boss and its round offset keep valid trims after bending',async()=>{
  const k=await createKernel();
  try{
    const features=[box(44,18,10),f('base','transform',{x:-22,y:-9},['box']),
      f('boss','cylinder',{radius:5,height:14}),f('joined','union',{},['base','boss']),
      f('offset','offsetSolid',{distanceMm:.6,join:'round'},['joined']),
      f('bent','deform',{kind:'bend',axis:'x',rangeMm:[-22,22],angleDeg:18,center:[0,0,0]},['offset'])];
    await commit(k,doc(features));
    const m=k.activeShape('bent').deformationReport.mapping;
    assert.ok(m.maxTrimResidualMm<=.0001);
    near(volume(k,'bent'),10088.1629584,.01);
  }finally{k.dispose();}
});
