import test from 'node:test';
import assert from 'node:assert/strict';
import {assertHistoryEditSafe} from '../src/history-edit-safety.js';
import {applyReferenceUpdates} from '../src/apply-reference-updates.js';
import {listOperations} from '../src/operation-registry.js';
import {createKernel} from './freeform-exchange.mjs';

const stock = {id:'a',op:'box',refs:[],params:{width:20,depth:10,height:8}};
const doc = (...features) => ({version:2,imports:{},features:[structuredClone(stock),...features]});
const child = (op,params) => ({id:'child',op,params,refs:['a']});
function checkGuard(before) {
  const after=structuredClone(before);
  after.features[0].params.width++;
  assert.throws(()=>assertHistoryEditSafe(before,after),{code:'UNSAFE_LEGACY_REFERENCE',affectedFeatureIds:['child']});
}

test('every registered BRep index name triggers the legacy guard even at index zero',()=>{
  const keys=new Set();
  for(const operation of listOperations()) {
    JSON.stringify(operation.inputSchema,(key,value)=>{
      if(/(face|edge|shell|solid)([AB]?Ids?|Index)$/i.test(key)) keys.add(key);
      return value;
    });
  }
  assert.ok(keys.has('supportFaceId')&&keys.has('solidIndex'));
  for(const key of keys) checkGuard(doc(child('legacy',{scope:{[key]:key.endsWith('Ids')?[0]:0}})));
});

test('a single signed groove stays editable and an empty exclusion selects nothing',()=>{
  const before=doc(child('projectedGroove',{faceId:0,targetFaceSignature:'signed'}),
    {id:'finish',op:'rounding',refs:['a'],params:{scope:{kind:'body',excludeEdgeIds:[]}}});
  const after=structuredClone(before);
  after.features[0].params.width++;
  assert.doesNotThrow(()=>assertHistoryEditSafe(before,after));
});

for (const scope of [{kind:'body',excludeEdgeIds:[0]},{kind:'shared-faces',faceAIds:[0],faceBIds:[1]}]) {
  test('legacy rounding protects '+scope.kind,()=>checkGuard(doc(child('rounding',{
    specVersion:1,mode:'constant',radiusMm:0.3,propagation:'selected-only',scope,
    boundaryRequirement:'standard',endpoints:{defaultMode:'natural'},
  }))));
}

for (const [op,params] of [['extractSolid',{solidIndex:0}],['extractShell',{shellIndex:0}]]) {
  test(op+' ordinal changes physical target after group reorder',async()=>{
    const kernel=await createKernel();
    try {
      const before=doc({id:'b',op:'copy',refs:['a'],params:{x:30}},
        {id:'group',op:'group',refs:['a','b'],params:{}},{...child(op,params),refs:['group']});
      const after=structuredClone(before);
      after.features[2].refs.reverse();
      const x=async document=>(await kernel.rebuild(document)).bodies.find(b=>b.id==='child').bounds.min[0];
      assert.ok(Math.abs(await x(before)-await x(after))>29);
      assert.throws(()=>assertHistoryEditSafe(before,after),{code:'UNSAFE_LEGACY_REFERENCE'});
    } finally { kernel.dispose(); }
  });
}

function selection(kind,id) {
  return {version:1,sourceFeatureId:'a',kind,anchors:[{id,exact:'original'}]};
}
test('an edge binding alone cannot prove the asymmetric chamfer support face',()=>{
  const f=child('chamfer',{mode:'twoDistances',distance:1,distance2:2,edgeIds:[0],referenceFaceId:0});
  f.topologyReferences={version:1,sourceFeatureId:'a',bindings:[{path:['edgeIds',0],selection:selection('edge',0)}]};
  checkGuard(doc(f));
});
test('polygon edge evidence does not cover a separate support face',()=>{
  const f=child('patchOpening',{mode:'polygon',boundary:[{sourceIndex:0,edgeId:0,supportFaceId:1}]});
  f.topologyReferences={version:2,sourceFeatureIds:['a'],bindings:[{path:['boundary',0,'edgeId'],selection:selection('edge',0)}]};
  checkGuard(doc(f));
});
test('a face signature cannot authorize a separate list of faces',()=>{
  checkGuard(doc(child('projectedGroove',{faceId:1,faceIds:[1,2],targetFaceSignature:'signed'})));
});
test('a moved bore commits the exact supported point atomically',async()=>{
  const kernel=await createKernel();
  try {
    const initial=doc();
    await kernel.rebuild(initial);
    const faces=await kernel.queryGeometry('a','face',{});
    const faceId=faces.items.find(f=>Math.abs(f.center[2]-8)<1e-6).faceId;
    initial.features.push(child('faceHole',{faceId,point:[7,5,8],followFace:true,radius:1,through:true}));
    const next=applyReferenceUpdates(initial,(await kernel.rebuild(initial,{captureReferences:true})).referenceUpdates);
    next.features[0].params.height=10;
    const updates=(await kernel.rebuild(next,{captureReferences:true})).referenceUpdates;
    assert.deepEqual(applyReferenceUpdates(next,updates).features[1].params.point,[7,5,10]);
    const row=updates.find(r=>r.featureId==='child');
    for(const holePoint of [[9,5,10],new Array(3)]) {
      assert.throws(()=>applyReferenceUpdates(next,[{...row,holePoint}]));
    }
    assert.deepEqual(next.features[1].params.point,[7,5,8]);
  } finally { kernel.dispose(); }
});
