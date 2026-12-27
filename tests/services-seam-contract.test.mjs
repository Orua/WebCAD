import {validBlendExecution} from '../src/modeling/blend-radius-contract.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import {assertCompilableFeature,compiledSemanticVersion} from '../src/services/geometry-exchange.js';
test('remote seam contracts exclude unsupported laws and browser topology IDs',()=>{
 assert.equal(compiledSemanticVersion({op:'union'}),'boolean.union-seam-1.0');
 const union={op:'union',refs:['a','b'],params:{blendRadiusMm:.35}};assertCompilableFeature(union);
 for(const patch of [{refs:['a','a']},{params:{blendLaw:{startRadiusMm:.2,endRadiusMm:.3}}},{params:{blendRadiusMm:-1}}])assert.throws(()=>assertCompilableFeature({...union,...patch}));
 const spatial={op:'smoothTransition',refs:['a'],params:{radius:.2,selector:{edgesNear:{pointMm:[0,0,1],radiusMm:.1}}}};assertCompilableFeature(spatial);
 for(const params of [{radius:.2,edgeIds:[0]},{radius:{maxMm:.1,minMm:.2},selector:spatial.params.selector},{radius:.2,selector:{seamBetween:{a:'a',b:'b'}}}])assert.throws(()=>assertCompilableFeature({...spatial,params}));
});
