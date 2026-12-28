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


test('frame witness v2 requires complete, consistent physical dimensions',()=>{
  const witness=(target,actual,positions,unit='mm',tolerance=.05,maxDeviation=0)=>
    ({target,actual,unit,tolerance,maxDeviation,positions,pass:true});
  const stations=[{planeAxis:'Y',offsetMm:0,side:-1},{planeAxis:'Y',offsetMm:0,side:1},
    {planeAxis:'X',offsetMm:0,side:-1},{planeAxis:'X',offsetMm:1.5,side:1}];
  const axis=[{axisOriginXY:[0,10.5],axisDirection:[0,0,1]}];
  const circle=radius=>Array.from({length:8},(_,i)=>[
    radius*Math.cos(i*Math.PI/4),10.5+radius*Math.sin(i*Math.PI/4),
  ]);
  const measurements={
    frameEnvelope:witness([35,25],[35,25],['X','Y']),
    frameWidth:witness(4,[4,4,4,4],stations),
    frameThickness:witness(4,[4,4,4,4],stations),
    holeDiameter:witness(1.2,1.2,axis,'mm',2e-5),
    holeAxis:witness(0,0,axis,'deg',.001),
    holeCenter:witness([0,10.5],[0,10.5],axis),
    holeThrough:witness(0,Array(9).fill(0),[[0,10.5],...circle(.599)],'intersections',0),
    holeSurroundingMaterial:witness(1,Array(8).fill(1),circle(.85),'occupied',0),
  };
  const checks=Object.fromEntries(['valid','closed','solidCount','envelope','throughHole',
    'oneBore','originalOpening',...Object.keys(measurements)].map(key=>[key,true]));
  const oracle={status:'PASS',checks,exact:{deliveryDimensions:{version:2,measurements}}};
  assert.equal(deliveryOraclePassed('frame',oracle),true);
  for (const actual of [null,[null],[],[4,4],[4,4,4,8],[4,4,4,NaN],[4,4,4,4.01]]) {
    const report=structuredClone(oracle);
    report.exact.deliveryDimensions.measurements.frameWidth.actual=actual;
    assert.equal(deliveryOraclePassed('frame',report),false,JSON.stringify(actual));
  }
  for (const [key,patch] of [
    ['frameThickness',{tolerance:1}],
    ['frameWidth',{actual:[4,4,4,8],maxDeviation:4,tolerance:4}],
    ['holeCenter',{target:[.2,10.5],actual:[.2,10.5]}],
    ['holeAxis',{actual:1,maxDeviation:1}],
    ['holeDiameter',{actual:1.20003,maxDeviation:.00003}],
    ['holeThrough',{positions:circle(.599)}],
    ['holeSurroundingMaterial',{actual:[1,1,1,1,1,1,1,0],maxDeviation:1}],
  ]) {
    const report=structuredClone(oracle);
    Object.assign(report.exact.deliveryDimensions.measurements[key],patch);
    assert.equal(deliveryOraclePassed('frame',report),false,key);
  }
  for (const key of Object.keys(measurements)) {
    const report=structuredClone(oracle);
    delete report.exact.deliveryDimensions.measurements[key];
    assert.equal(deliveryOraclePassed('frame',report),false,key);
  }
  oracle.exact.deliveryDimensions.measurements.frameWidth.actual[0]=4.01;
  oracle.exact.deliveryDimensions.measurements.frameWidth.maxDeviation=.01;
  assert.equal(deliveryOraclePassed('frame',oracle),true);
});
