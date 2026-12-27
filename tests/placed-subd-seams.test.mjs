import assert from 'node:assert/strict';
import test from 'node:test';
import * as cad from 'replicad';
import {createKernel} from './freeform-exchange.mjs';
import {measureDenseSeams} from '../src/geometry/freeform-core/dense-seams.js';
import {normalizeOperationParams} from '../src/operation-registry.js';

test('dense worst stations on a placed moon coincide with the current world-space BRep',async()=>{
  const kernel=await createKernel();
  try {
    const params=normalizeOperationParams('subdBody',{cage:{template:'crescentMoon'},conversionMode:'adaptiveStrict'});
    const placement={version:1,frameSnapshot:{origin:[75,-40,50],quaternion:[Math.SQRT1_2,0,0,Math.SQRT1_2]},
      sourcePoint:[1,2,3],sourceAnchor:{kind:'point',point:[1,2,3]}};
    const feature={id:'moon',op:'subdBody',refs:[],params,placement};
    const {bodies:[body]}=await kernel.rebuild({version:2,features:[feature],imports:{}});
    const {seams,adaptive}=body.subdApproximation.conversion;
    const shape=kernel.activeShape('moon');
    assert.equal(adaptive.status,'accepted');
    const {edgeId,t,pointMm}=seams.dense.worstAngle;
    const {smooth}=measureDenseSeams(shape,cad,{edgeIds:[edgeId],continuity:'G1'});
    assert.ok(smooth.measurementComplete);
    assert.ok(Math.abs(smooth.worstAngle.t-t)<1e-7);
    assert.ok(Math.hypot(...pointMm.map((v,i)=>v-smooth.worstAngle.pointMm[i]))<1e-6);
    for(const group of [seams.dense,adaptive.before.dense,adaptive.after.dense]){
      assert.equal(group.coordinateSystem,'world');
      for(const key of ['worst','worstGap','worstAngle']){
        group[key].pointMm.forEach((value,i)=>{
          assert.ok(value>=body.bounds.min[i]-.02&&value<=body.bounds.max[i]+.02);
        });
      }
    }
  }finally{kernel.dispose();}
});
