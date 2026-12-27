import test from 'node:test';
import assert from 'node:assert/strict';
import * as cad from 'replicad';
import {createKernel} from './freeform-exchange.mjs';
import {resolveRebuildFeature} from '../src/rebuild-references.js';
import {applyReferenceUpdates} from '../src/apply-reference-updates.js';
import {surfaceBridgeReferenceSlots,featureReferencesCover} from '../src/modeling/feature-references/contract.js';

const sheet=(x,first=0)=>{
  const corners=[[x,0],[x+6,0],[x+6,8],[x,8]];
  return new cad.Sketcher('XY').movePointerTo(corners[first])
    .lineTo(corners[(first+1)%4]).lineTo(corners[(first+2)%4])
    .lineTo(corners[(first+3)%4]).close().face();
};
const line=(refIndex,edgeIds)=>({refIndex,edgeIds,faceId:0,continuity:'G1'});
test('ordered bridge sides rebind every edge to its original source and reject altered evidence',async()=>{
  const kernel=await createKernel();
  const a=sheet(0),b=sheet(10),other=sheet(10,2);
  try{
    const feature={id:'span',op:'surfaceBridge',refs:['first','second'],
      params:{a:line(0,[0,1]),b:line(1,[3,2,1]),pairing:'auto'}};
    const updates=[];
    resolveRebuildFeature(feature,new Map([['first',a],['second',b]]),cad,updates,true);
    assert.equal(updates.length,1);
    const current=applyReferenceUpdates({features:[feature]},updates).features[0];
    const record=current.topologyReferences;
    assert.equal(record.bindings.length,7);
    assert.deepEqual(record.bindings.filter(x=>x.selection.kind==='edge').map(x=>x.path),
      [['a','edgeIds',0],['a','edgeIds',1],['b','edgeIds',0],['b','edgeIds',1],['b','edgeIds',2]]);
    const inputs=new Map([['first',a],['second',other]]);
    const changes=[];
    resolveRebuildFeature(current,inputs,cad,changes,false);
    const rebound=applyReferenceUpdates({features:[current]},changes).features[0];
    assert.deepEqual(rebound.params.a,feature.params.a);
    assert.deepEqual(rebound.params.b.edgeIds,[1,0,3]);
    assert.deepEqual(current.params.b.edgeIds,[3,2,1]);
    const stale=structuredClone(current);
    stale.params.b.edgeIds.reverse();
    assert.equal(featureReferencesCover(stale,record),false);
    assert.throws(()=>resolveRebuildFeature(stale,inputs,cad,[],false),{code:'STALE_REFERENCE'});
    assert.equal(surfaceBridgeReferenceSlots({...feature,params:{...feature.params,a:line(0,[1,1])}}),null);
    const forged=structuredClone(changes);
    forged[0].bindings.find(row=>row.path[0]==='b').sourceFeatureId='first';
    assert.throws(()=>applyReferenceUpdates({features:[current]},forged));
    const mixed={...feature,params:{...feature.params,b:{refIndex:1,faceId:0,edgeId:3,continuity:'G0'}}};
    assert.deepEqual(surfaceBridgeReferenceSlots(mixed).map(x=>x.path),
      [['a','faceId'],['a','edgeIds',0],['a','edgeIds',1],['b','faceId'],['b','edgeId']]);
  }finally{a.delete();b.delete();other.delete();kernel.dispose();}
});
