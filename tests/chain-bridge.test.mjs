import test,{before,after} from 'node:test';
import assert from 'node:assert/strict';
import * as cad from 'replicad';
import {scope,validShape} from '../src/modeling/freeform/exact-input.js';
import {buildSurfaceBridge} from '../src/modeling/freeform/surface-bridge.js';
import {normalizeOperationParams} from '../src/operation-registry.js';
import {applyReferenceUpdates} from '../src/apply-reference-updates.js';
import {encodeProjectV4,decodeProject} from '../src/project-container.js';
import {validateProject} from '../src/document-validation.js';
import {createKernel} from './freeform-exchange.mjs';
import {roundTrip,sheet,profile,saveEvidence} from './chain-bridge-helpers.mjs';

let kernel;
before(async()=>{kernel=await createKernel();});
after(()=>kernel.dispose());
function params(a,b,continuity='G1',pairing='auto'){
  const side=(refIndex,ids)=>({refIndex,faceId:0,continuity,...(Array.isArray(ids)?{edgeIds:ids}:{edgeId:ids})});
  return normalizeOperationParams('surfaceBridge',{a:side(0,a),b:side(1,b),pairing});
}

for(const level of ['G0','G1'])for(const mixed of [true,false]){
  const name=(mixed?'open-1-2-':'open-2-3-')+level;
  test(name+' maps unequal spans, measures every cut and reopens the sewn sheet',async t=>{
    const {hold,close}=scope();
    try{
      const a=sheet(mixed?[0,12]:[0,4,12],0,0,-4,hold);
      const b=sheet(mixed?[0,3,12]:[12,9,2,0],8,1,4,hold);
      const sources=[a,b],saved=sources.map(s=>s.serialize());
      const p=mixed?params(0,[0,1],level):params([0,1],[0,1,2],level);
      const result=hold(buildSurfaceBridge(sources,p,cad)),report=result.freeformReport,q=report.seamQuality;
      assert.deepEqual(saved,sources.map(s=>s.serialize()));
      assert.ok(validShape(result,kernel.oc)&&q.reached);
      assert.equal(report.pairing,mixed?'direct':'reverse');
      const expected=mixed?[3,12]:[2,4,9,12];
      assert.equal(report.segmentCount,expected.length);
      assert.ok(report.segments.every(({end},i)=>Math.abs(end*12-expected[i])<1e-8));
      assert.equal(q.validSamples,(3*expected.length-1)*51);
      assert.equal(q.missingSamples,0);
      assert.equal(q.maxCurvatureDeltaPerMm,null);
      if(level==='G0')assert.equal(q.maxAngleDeg,null);
      else assert.ok(q.maxAngleDeg<1e-8);
      await roundTrip(t,name,kernel,sources,result,level,hold);
    }finally{close();}
  });
}

test('uneven Bezier speed is inverted by physical length, even on a straight line',()=>{
  const {hold,close}=scope();
  try{
    const a=sheet([0,12],0,0,-3,hold,true),b=sheet([0,3,12],8,1,4,hold);
    assert.ok(Math.abs(hold(a.edges.map(hold)[0].pointAt(.5)).x-6)>1);
    const output=hold(buildSurfaceBridge([a,b],params([0],[0,1]),cad));
    assert.ok(output.freeformReport.seamQuality.reached);
    const crossSections=output.edges.map(hold).filter(e=>Math.abs(hold(e.startPoint).y-hold(e.endPoint).y)>7);
    assert.equal(crossSections.length,3);
    assert.ok(crossSections.every(e=>Math.abs(hold(e.startPoint).x-hold(e.endPoint).x)<1e-8));
  }finally{close();}
});

test('disconnected, duplicated, wrong-face, twisted, crossed and mismatched chains leave both originals intact',()=>{
  const {hold,close}=scope();
  try{
    const a=sheet([0,4,12],0,0,-3,hold),b=sheet([12,8,0],8,1,4,hold);
    const saved=[a,b].map(s=>s.serialize());
    const build=p=>buildSurfaceBridge([a,b],p,cad);
    assert.throws(()=>build(params([0,2],[0,1])),/断开/);
    assert.throws(()=>build(params([0,0],[0,1])),/重复/);
    assert.throws(()=>build(params([0,1],[0,1],'G1','direct')),/扭转/);
    assert.throws(()=>build(params([0,1,2],[0,1])),/折角/);
    assert.throws(()=>build(params([0,1,2,3,4],[0,1])),/闭环/);
    assert.throws(()=>build({...params([0,1],[0,1]),match:{}}),/不能同时/);
    assert.throws(()=>build(params([0,1],[0,88])),{code:'FREEFORM_REFERENCE'});
    const solid=hold(cad.makeBox([0,0,0],[12,8,3]));
    const foreign=solid.edges.map(hold).findIndex(e=>!solid.faces.map(hold)[0].edges.map(hold).some(f=>f.isSame(e)));
    assert.throws(()=>buildSurfaceBridge([solid,b],params([foreign],[0,1]),cad),/不属于/);
    const cross=hold(cad.makePolygon([[3,-1,0],[3,1,0],[4,1,0],[4,-1,0]]));
    assert.throws(()=>buildSurfaceBridge([a,cross],params([0,1],[0]),cad),/相交/);
    const ambiguous=hold(cad.makePolygon([[6,-5,3],[6,5,3],[7,5,3],[7,-5,3]]));
    assert.throws(()=>buildSurfaceBridge([a,ambiguous],params([0,1],[0]),cad),/歧义/);
    const fork=hold(cad.makePolygon([[0,0,1],[1,1,1],[0,2,1],[-1,1,1],[0,0,1],[1,-1,1],[0,-2,1],[-1,-1,1]]));
    assert.throws(()=>buildSurfaceBridge([fork,b],params([0,1,2,3,4],[0,1]),cad),/分叉/);
    assert.deepEqual([a,b].map(s=>s.serialize()),saved);
    assert.ok(hold(build(params([0,1],[0,1],'G1','reverse'))).freeformReport.seamQuality.reached);
  }finally{close();}
});

test('editable project captures every chain segment and rebinds after profile reordering',async()=>{
  const a=[[0,0],[4,0],[12,0],[12,-3],[0,-3]],b=[[0,8],[3,8],[7,8],[12,8],[12,12],[0,12]];
  const initial={version:4,documentId:'chain-replay',imports:{},binaryAssets:{},features:[
    {id:'left',op:'sketchProfile',params:profile(a),refs:[]},{id:'right',op:'sketchProfile',params:profile(b),refs:[]},
    {id:'span',op:'surfaceBridge',params:params([0,1],[0,1,2]),refs:['left','right']}]};
  const first=await kernel.rebuild(initial,{captureReferences:true});
  const doc=applyReferenceUpdates(initial,first.referenceUpdates);
  assert.equal(doc.features[2].topologyReferences.bindings.length,7);
  const bytes=encodeProjectV4(doc);
  const reopened=await decodeProject(bytes);
  saveEvidence('open-editable.webcad',new Uint8Array(bytes));
  validateProject(reopened);
  const fresh=await createKernel();
  try{
    await fresh.rebuild(reopened);
    assert.ok(Math.abs(cad.measureArea(fresh.activeShape('span'))-96)<1e-6);
    const edited=structuredClone(reopened);
    edited.features[1].params=profile(b,2);
    const updates=await fresh.rebuild(edited,{captureReferences:true});
    const next=applyReferenceUpdates(edited,updates.referenceUpdates);
    assert.notDeepEqual(next.features[2].params.b.edgeIds,[0,1,2]);
    assert.ok(Math.abs(cad.measureArea(fresh.activeShape('span'))-96)<1e-6);
    const source=fresh.activeShape('span').serialize();
    const stale=structuredClone(next);
    stale.features[2].params.b.edgeIds.reverse();
    await assert.rejects(fresh.rebuild(stale),{code:'STALE_REFERENCE'});
    assert.equal(fresh.activeShape('span').serialize(),source);
  }finally{fresh.dispose();cad.setOC(kernel.oc);}
});
