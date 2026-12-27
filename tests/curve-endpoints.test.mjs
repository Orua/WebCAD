import test from 'node:test';
import assert from 'node:assert/strict';
import {analyticCurveGeometry,prepareAnalyticProfileEdit,profileIntersections} from '../src/profile-editing.js';

const axis={type:'line',id:'b',startMm:[0,-10],endMm:[0,10],construction:true};
const semi={type:'arc3',id:'a',startMm:[5,0],midMm:[0,5],endMm:[-5,0]};
const profile=(a,b=axis)=>({profileVersion:1,output:'wire',entities:[a,b],loops:[],regions:[],
  chains:[{id:'chain',edges:[{entityId:a.id,reversed:false}]}]});
const edit=(p,mode,i,endpoint='end')=>prepareAnalyticProfileEdit(p,{
  entityId:'a',targetId:'b',mode,candidateId:'intersection-'+i,endpoint
}).profile.entities[0];

test('trim/extend either endpoint of clockwise and CCW arcs without flipping the sweep',()=>{
  for(const sign of [1,-1])for(const endpoint of ['start','end']){
    const p=profile({...semi,midMm:[0,sign*5]}),before=structuredClone(p);
    for(const mode of ['trim','extend']){
      const trim=mode==='trim',arc=edit(p,mode,trim===(sign>0)?2:1,endpoint);
      const {center,radius,sweep}=analyticCurveGeometry(arc);
      assert.ok(Math.hypot(...center)<1e-9&&Math.abs(radius-5)<1e-9);
      assert.ok(Math.abs(radius*sweep-sign*(trim?5:15)*Math.PI/2)<1e-9);
      assert.equal(arc.id,'a');
    }
    assert.deepEqual(p,before);
  }
});

test('tangent across zero, bounded cutters, stale picks and coincident ends',()=>{
  const arc={...semi,startMm:[3,-4],midMm:[5,0],endMm:[3,4]};
  const tangent={...axis,startMm:[5,-1],endMm:[5,1]};
  assert.equal(profileIntersections(arc,tangent).length,1);
  assert.deepEqual(edit(profile(arc,tangent),'trim',1).endMm,[5,0]);
  assert.equal(profileIntersections(arc,{...axis,startMm:[0,6]}).length,0);
  assert.equal(profileIntersections(arc,{...axis,startMm:[6,-1],endMm:[6,1]}).length,0);
  assert.throws(()=>edit(profile(arc,tangent),'extend',1),/延伸/);
  assert.throws(()=>edit(profile(arc,tangent),'trim',2),/失效/);
  assert.throws(()=>edit(profile(arc,{...axis,startMm:[3,-10],endMm:[3,10]}),'trim',2),/重合/);
});

test('driving dimensions may not silently undo an endpoint edit',()=>{
  const p=profile({id:'a',type:'line',startMm:[-10,0],endMm:[10,0]});
  p.constraints=[{id:'length',type:'length',entityId:'a',lengthMm:20}];
  const before=structuredClone(p);
  assert.throws(()=>edit(p,'trim',1),/约束/);
  assert.deepEqual(p,before);
  p.constraints=[{id:'horizontal',type:'horizontal',entityId:'a'}];
  assert.deepEqual(edit(p,'trim',1).endMm,[0,0]);
});
