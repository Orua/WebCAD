import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import init from 'replicad-opencascadejs';
import {CadKernel} from '../src/cad-kernel.js';
import {summarizeSectionChains,orderRayHits,RELATION_MODES} from '../src/modeling/inspection/relation-measure.js';
import {loftEnvelopeWarning,stationEnvelope} from '../src/section-curve-loft.js';
import {normalizeExtrudeHoles,holeTopologyOk} from '../src/extrude-holes.js';
import {operationCatalog} from '../src/operation-catalog.js';
import {readFileSync} from 'node:fs';

test('R8-001 pure helpers: section summary in plane axes and ordered ray hits',()=>{
  assert.ok(RELATION_MODES.includes('planeSample')&&RELATION_MODES.includes('rayHits'));
  const square={closed:true,lengthMm:40,points:[[0,0,5],[10,0,5],[10,10,5],[0,10,5]]};
  const r=summarizeSectionChains([square],'XY');
  assert.equal(r.loopCount,1);assert.equal(r.areaMm2,100);assert.deepEqual(r.extentsMm,[10,10]);assert.deepEqual(r.planeAxes,['X','Y']);assert.equal(r.loops[0].points,undefined);
  assert.ok(summarizeSectionChains([square],'XY',{includePoints:true}).loops[0].points);
  const hits=orderRayHits([[5,0,0],[1,0,0],[1,0,0],[-3,0,0]],[0,0,0],[2,0,0]);
  assert.deepEqual(hits.map(h=>h.distanceMm),[1,5]);
});

test('R7-011 envelope warning only fires beyond tolerance; default degree stays 8',()=>{
  const st={centerMm:[0,0,0],normal:[0,0,1],widthDirection:[1,0,0]};
  const env=stationEnvelope([st],[[[-5,-5],[5,-5],[5,5],[-5,5]]]);
  assert.deepEqual(env.min,[-5,-5,0]);
  assert.equal(loftEnvelopeWarning(env,[[-5.1,-5,0],[5,5,0]],8),null);
  const w=loftEnvelopeWarning(env,[[-8,-5,0],[5,5,0]],8);
  assert.equal(w.code,'LOFT_ENVELOPE_EXCEEDED');assert.equal(w.maxOvershootMm,3);assert.match(w.suggestion,/loftDegree:2/);
  const schema=JSON.stringify(readFileSync(new URL('../src/advanced-operation-catalog.js',import.meta.url),'utf8'));
  assert.match(schema,/loftDegree:\{type:'integer',minimum:2,maximum:8,default:8/);
  assert.match(readFileSync(new URL('../src/body-state.js',import.meta.url),'utf8'),/envelopeWarning/);
});

test('R7-015 extrude holes schema and normalization',()=>{
  const props=operationCatalog.operations.extrude.paramsSchema.properties;
  assert.equal(props.holes.type,'array');
  assert.deepEqual(normalizeExtrudeHoles([{radius:2}])[0],{radius:2,profile:'circle',center:[0,0]});
  assert.equal(normalizeExtrudeHoles(undefined).length,0);
  assert.throws(()=>normalizeExtrudeHoles([{profile:'arc'}]),e=>e.code==='EXTRUDE_HOLE_INVALID');
  assert.throws(()=>normalizeExtrudeHoles([{profile:'polygon',center:[1,1],points:[[0,0],[1,0],[0,1]]}]),e=>e.code==='EXTRUDE_HOLE_INVALID');
  assert.equal(holeTopologyOk(null,0),true);
});

test('kernel: extrude holes, planeSample and rayHits on exact B-Rep',async()=>{
  const oc=await init({wasmBinary:fs.readFileSync(new URL('../node_modules/replicad-opencascadejs/dist/replicad_single.wasm',import.meta.url))}),kernel=new CadKernel(oc);
  try{
    await kernel.rebuild({version:2,features:[
      {id:'plate',op:'extrude',params:{profile:'rectangle',width:40,depth:20,height:5,holes:[{radius:3,center:[-10,0]},{profile:'rectangle',width:4,depth:4,center:[10,0]}]},refs:[]},
      {id:'b',op:'box',params:{width:10,depth:10,height:10},refs:[]}
    ]});
    const plate=kernel.bodies?.find?.(b=>b.id==='plate')??null;
    const vol=kernel.measureRelation({mode:'planeSample',first:{bodyId:'plate',kind:'body'},plane:'XY',offset:2.5,samples:128});
    assert.equal(vol.intersects,true);assert.equal(vol.loopCount,3);
    const expected=40*20-Math.PI*9-16,outer=vol.loops.reduce((m,l)=>Math.max(m,l.areaMm2),0),innerSum=vol.loops.reduce((n,l)=>n+l.areaMm2,0)-outer;
    assert.ok(Math.abs(outer-innerSum-expected)<1,`${outer} ${innerSum}`);
    assert.ok(Math.abs(vol.extentsMm[0]-40)<1e-6&&Math.abs(vol.extentsMm[1]-20)<1e-6);
    const miss=kernel.measureRelation({mode:'planeSample',first:{bodyId:'plate',kind:'body'},plane:'XY',offset:50});
    assert.equal(miss.intersects,false);assert.equal(miss.loopCount,0);
    const section={mode:'sectionCompare',first:{bodyId:'plate',kind:'body'},second:{bodyId:'b',kind:'body'},
      plane:'XZ',offset:1,startMm:1,endMm:3,samples:13,includePoints:true};
    const compare=kernel.measureRelation(section);
    assert.equal(compare.complete,true);
    assert.equal(compare.stations.length,13);
    assert.ok(compare.stations.every(s=>Math.abs(s.deltaMm-5)<1e-7));
    const reverse=kernel.measureRelation({...section,first:section.second,second:section.first,includePoints:false});
    assert.ok(Math.abs(reverse.worst.deltaMm+5)<1e-7);
    assert.equal(reverse.stations,undefined);
    const missing=kernel.measureRelation({...section,startMm:-25,endMm:25,side:'min'});
    assert.ok(!missing.complete&&missing.missing>0&&missing.compared>0);
    assert.equal(missing.stations[0].deltaMm,null);
    assert.throws(()=>kernel.measureRelation({...section,startMm:3}),{code:'PARAM_SCHEMA_INVALID'});
    const arcs=kernel.measureRelation({mode:'outlineRadius',first:section.first,plane:'XY',offset:5});
    assert.equal(arcs.groups.length,1);
    assert.ok(arcs.groups[0].complete&&Math.abs(arcs.groups[0].radiusMm-3)<1e-8);
    assert.ok(arcs.groups[0].maxSupportDeviationMm<1e-7);
    const ray=kernel.measureRelation({mode:'rayHits',first:{bodyId:'b',kind:'body'},pointWorld:[-20,0,5],direction:[1,0,0]});
    assert.equal(ray.hitCount,2);assert.ok(Math.abs(ray.hits[1].distanceMm-ray.firstHit.distanceMm-10)<1e-6,JSON.stringify(ray.hits));
    await assert.rejects(()=>kernel.rebuild({version:2,features:[{id:'bad',op:'extrude',params:{profile:'rectangle',width:10,depth:10,height:2,holes:[{radius:4,center:[4,0]}]},refs:[]}]}),e=>/EXTRUDE_HOLE_INVALID|孔轮廓/.test(`${e.code} ${e.message}`));
  }finally{kernel.dispose();}
});

test('section comparison reports import frame offsets and rejects a self comparison',async()=>{
  const {compareImportFrames,sectionOptions}=await import('../src/modeling/inspection/section-compare.js');
  const item=(id,z,q)=>({id,op:'import',placement:{frameSnapshot:{origin:[0,0,z],quaternion:q}}});
  const features=[item('a',0,[0,0,0,1]),item('b',9.05,[0,0,0,-1]),item('c',0,[0,1,0,0])];
  assert.deepEqual(compareImportFrames(features,'a','b'),{deltaMm:[0,0,9.05],different:true,rotationDiffers:false});
  assert.equal(compareImportFrames(features,'a','c').rotationDiffers,true);
  assert.equal(compareImportFrames(features,'a','other'),null);
  const first={bodyId:'a',kind:'body'};
  assert.throws(()=>sectionOptions({first,second:first,plane:'YZ',startMm:1,endMm:2}),{path:'second'});
});

test('peak and valley comparison rejects flattened relief and returns review for gaps or clipped extremes',async()=>{
  const {reliefDecision,reliefOptions,summarizeRelief}=await import('../src/modeling/inspection/section-compare.js');
  const query={plane:'YZ',peakRangeMm:[0,2],valleyRangeMm:[3,5],samples:11,first:{bodyId:'a',kind:'body'}};
  const options=reliefOptions(query);
  const points=[1,2,4,3,2,1,1,0,-1,0,1].map((z,i)=>[0,i/2,z]);
  const result=summarizeRelief(points,options);
  assert.equal(result.reliefMm,5);
  assert.equal(result.peak.stationMm,1);
  assert.equal(result.valley.stationMm,4);
  const reverse=summarizeRelief(points.map(([x,y,z])=>[x,y,-z]),{...options,side:'min'});
  assert.equal(reverse.reliefMm,5);
  assert.equal(summarizeRelief(points,{...options,peakRangeMm:[1,2]}).peak.atBoundary,true);
  const evaluate=modified=>reliefDecision(query,{...options,maxLossMm:.1},result,summarizeRelief(modified,options));
  assert.equal(evaluate(points.with(2,null)).decision,'review');
  assert.equal(evaluate(points.with(2,[0,1,3.6])).decision,'outside');
  assert.equal(evaluate(points.with(2,[0,1,3.95])).decision,'inside');
  assert.throws(()=>reliefOptions({...query,maxLossMm:.1}),{path:'second'});
  assert.throws(()=>reliefOptions({...query,peakRangeMm:[1,0]}),{path:'peakRangeMm'});
});

test('body sections resample after edits and undo, and evict the least recently used section',async()=>{
  const oc=await init({wasmBinary:fs.readFileSync(new URL('../node_modules/replicad-opencascadejs/dist/replicad_single.wasm',import.meta.url))});
  const cad=await import('replicad'),kernel=new CadKernel(oc);
  const model=height=>({version:2,features:[5,height].map((h,i)=>({
    id:'b'+i,op:'box',params:{width:30,depth:16,height:h},refs:[]
  }))});
  const query={mode:'sectionCompare',first:{kind:'body',bodyId:'b0'},second:{kind:'body',bodyId:'b1'},
    plane:'XZ',offset:1,startMm:1,endMm:3,includePoints:true,samples:11};
  const held=[];
  try{
    await kernel.rebuild(model(10));
    const baseline=kernel.measureRelation(query);
    assert(Math.abs(baseline.worst.deltaMm-5)<1e-7);
    const take=(id,offset)=>{
      const section=kernel.sectionCache.acquire(kernel.activeShape(id),{plane:'XZ',offset},cad);
      held.push(section);
      return section.wrapped;
    };
    const first=take('b0',1),second=take('b1',1);
    assert(first.IsSame(take('b0',1)));
    assert(!first.IsSame(take('b0',2)));
    take('b0',3);take('b0',4);
    assert(first.IsSame(take('b0',1)));
    assert(!second.IsSame(take('b1',1)));
    assert.equal(kernel.measureRelation({...query,offset:30}).compared,0);
    assert.equal(kernel.measureRelation({...query,samples:23}).stations.length,23);
    await kernel.rebuild(model(12));
    assert(first.IsSame(take('b0',1)));
    assert(Math.abs(kernel.measureRelation(query).worst.deltaMm-7)<1e-7);
    await kernel.rebuild(model(10));
    assert.deepEqual(kernel.measureRelation(query),baseline);
    kernel.sectionCache.clear();
    assert(!first.IsSame(take('b0',1)));
  }finally{held.forEach(item=>item.delete());kernel.dispose();}
});

test('section cursor distinguishes shifted peaks from signed same-station differences and gaps',async()=>{
  const {sectionReadings}=await import('../src/modeling/inspection/section-readings.js');
  const series=heights=>heights.map((h,i)=>({stationMm:i,point:h===null?null:[0,i,h]}));
  const report={mode:'reliefProfile',plane:'YZ',baseline:{peak:{stationMm:1},stations:series([1,5,2,3])}};
  const single=sectionReadings(report);
  assert.equal(single.initial,1);
  assert(!single.paired);
  assert.equal(single.rows[1].delta,null);
  report.candidate={stations:series([null,4,2,5])};
  const moved=sectionReadings(report);
  assert(moved.paired);
  assert.equal(moved.initial,3);
  assert.deepEqual(moved.rows.map(row=>row.delta),[null,-1,0,2]);
  const flat=sectionReadings({mode:'sectionCompare',plane:'XY',stations:[
    {stationMm:-2,firstPoint:null,secondPoint:[-2,2,7]},
    {stationMm:-1,firstPoint:[-1,3,7],secondPoint:[-1,-1,7]},
    {stationMm:0,firstPoint:[0,2,7],secondPoint:null},
    {stationMm:1,firstPoint:[1,0,7],secondPoint:[1,1,7]}
  ]});
  assert.equal(flat.initial,1);
  assert.deepEqual(flat.rows.map(row=>row.delta),[null,-4,null,1]);
});
