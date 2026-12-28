import assert from 'node:assert/strict';
import {test} from 'node:test';
import {upgradeCases} from '../webcad-skills/benchmark/input/upgrade-cases.mjs';
import {deliveryGeometryComparison,deliveryOraclePassed} from '../webcad-skills/benchmark/upgrade-run.mjs';
import accepted from '../contracts/accepted-capabilities.json' with {type:'json'};

test('the frozen five-task suite declares units, controls, tool requirements and source versions',()=>{
  assert.deepEqual(upgradeCases.map(item=>item.id),['flower','moon','frame','rectangle','fair']);
  for(const item of upgradeCases){
    assert.equal(item.version,1);
    assert.equal(item.units,'mm');
    assert.match(item.prompt,/[\u4e00-\u9fff]/);
    assert.ok(item.forbidden.length>=3);
    assert.ok(item.tools.every(tool=>accepted.tools.includes(tool)),item.id);
    if(item.source)assert.match(item.source.sha256,/^[a-f0-9]{64}$/);
  }
  const [flower,moon,frame,rectangle,fair]=upgradeCases.map(item=>item.target);
  assert.equal(flower.liftedPetal,2);
  assert.equal(moon.seamSamplesPerEdge,51);
  assert.equal(frame.hole.diameterMm,1.2);
  assert.deepEqual([rectangle.originalWidthMm,rectangle.sizeMm[0],rectangle.bevelMm],[40,46,.8]);
  assert.equal(fair.solidCount,0);
  assert.equal(fair.holes,2);
});

test('independent STEP comparison rejects size, translation, and relative volume changes',()=>{
  const page={bounds:{min:[0,0,0],max:[10,20,30]},volume:100};
  const shape={exact:{bounds:{minX:0,minY:0,minZ:0,maxX:10,maxY:20,maxZ:30},volumeMm3:100}};
  assert.equal(deliveryGeometryComparison(upgradeCases[0],page,shape).pass,true);
  const translated={...page,bounds:{...page.bounds,min:[0,.012,0],max:[10,20.012,30]}};
  assert.equal(deliveryGeometryComparison(upgradeCases[0],translated,shape).pass,false);
  assert.equal(deliveryGeometryComparison(upgradeCases[0],{...page,volume:100.002},shape).pass,false);
  assert.equal(deliveryGeometryComparison(upgradeCases[4],{...page,volume:null},{exact:{...shape.exact,volumeMm3:null}}).pass,true);
});


test('a PASS label cannot substitute for versioned frame measurements or their checks',()=>{
  const checkKeys=['frameEnvelope','frameWidth','frameThickness','holeDiameter','holeAxis',
    'holeCenter','holeThrough','holeSurroundingMaterial'];
  const checks=Object.fromEntries(['valid','closed','solidCount','envelope','throughHole',
    'oneBore','originalOpening',...checkKeys].map(key=>[key,true]));
  const sample={target:4,actual:4,unit:'mm',maxDeviation:0,tolerance:.05,positions:[[1,2]],pass:true};
  const measurements=Object.fromEntries(checkKeys.map(key=>[key,{...sample}]));
  const oracle={status:'PASS',checks,exact:{deliveryDimensions:{version:2,measurements}}};
  assert.equal(deliveryOraclePassed('frame',oracle),true);
  oracle.exact.deliveryDimensions.measurements.frameWidth.actual=null;
  assert.equal(deliveryOraclePassed('frame',oracle),false);
  delete oracle.exact.deliveryDimensions.measurements.frameWidth;
  assert.equal(deliveryOraclePassed('frame',oracle),false);
});
