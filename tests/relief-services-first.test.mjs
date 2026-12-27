import test from 'node:test';
import assert from 'node:assert/strict';
import {provisionalServicesFit} from '../src/relief-design-fit.js';
import {designCase} from './fixtures/relief-services/cases.mjs';

test('local high precision preparation: no browser fit, locked controls are zero, never claims fit metrics',()=>{
 for(const name of ['box','disc']){
  const c=designCase(name),r=provisionalServicesFit(c.draft,c.solved,{mode:'emboss',controlColumns:9,controlRows:9,controlMaxMm:1.5,acceptanceToleranceMm:.1});
  assert.equal(r.provisional,true);assert.equal(r.fit.report.status,'services-first-provisional');
  assert.equal(r.fit.controlDeltasMm.length,33*33);
  r.fit.lockedControlMask.forEach((l,k)=>{if(l)assert.equal(r.fit.controlDeltasMm[k],0);});
  assert.ok(r.fit.lockedControlMask.some(Boolean)&&r.fit.controlDeltasMm.some(v=>v>0));
  assert.ok(r.fit.controlDeltasMm.every(v=>v>=0&&v<=1.5));
 }
});
