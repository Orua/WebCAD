import test from 'node:test';
import assert from 'node:assert/strict';
import * as cad from 'replicad';
import {createKernel,measureExact} from './freeform-exchange.mjs';
import {difficult,verifyTemplate} from './freeform-dense-exchange.mjs';
import {cageTemplates,resolveCage} from '../src/subd-templates.js';
import {buildSubdBRep} from '../src/subd-brep.js';
import {SUBD_EXAMPLE} from '../src/subd-contract.js';
import {normalizeOperationParams} from '../src/operation-registry.js';

for(const template of [...difficult,...Object.keys(cageTemplates).filter(id=>!difficult.includes(id))]){
  test(template+' adaptive smooth result is valid on both sides of STEP',async()=>{
    const {before,after,approximation}=await verifyTemplate(template,'adaptiveSmooth');
    const {conversion,volumeRelativeError,finalSurfaceDeviation}=approximation;
    const {adaptive:a,seams}=conversion;
    assert.ok(volumeRelativeError<.02);
    assert.equal(conversion.intersectionScreen.singleCharts.status,'screened');
    assert.equal(seams.sewnTopology.incidentContacts.edgePairs,before.edgeCount);
    assert.ok(seams.dense.measurementComplete);
    assert.equal(seams.dense.requestedSamples,before.edgeCount*51);
    assert.ok(Math.abs(seams.dense.maxAngleDeg-before.denseSeams.all.maxAngleDeg)<1e-8);
    if(difficult.includes(template)){
      assert.equal(a.status,'accepted',conversion.fallbackReason);
      assert.equal(a.positionTriggered,false);
      assert.ok(a.normalTriggers.length>0);
      assert.ok(a.normalTriggers.every(row=>row.t>=0&&row.t<=1&&row.angleDeg>.3&&row.cageEdge));
      assert.ok(a.refinedPatchCount<=conversion.fittedPatchCount&&a.refinedPatchCount>0);
      assert.ok(a.addedStations>0&&a.addedStations<(17**2-9**2)*before.faceCount);
      assert.ok(a.maxGrid<=17);
      assert.equal(a.after.sampleCount,a.before.sampleCount);
      assert.equal(a.after.dense.requestedSamples,a.before.dense.requestedSamples);
      assert.equal(a.after.failedSamples+a.before.failedSamples,0);
      assert.equal(finalSurfaceDeviation.fitGridOverlap,0);
      assert.ok(a.after.dense.maxAngleDeg<a.before.dense.maxAngleDeg);
      assert.ok(a.after.dense.maxGapMm<=Math.max(1e-9,a.before.dense.maxGapMm));
      assert.equal(conversion.fallbackReason,null);
      for(const body of [before,after])assert.ok(body.denseSeams.all.maxAngleDeg<=.3);
    }
    if(conversion.fittedPatchCount===0)assert.equal(a.addedStations,0);
  });
}

test('a single insufficient angular round retains only a verified initial fit, strict mode rejects without a legacy refit',async()=>{
  const kernel=await createKernel();
  const cage=resolveCage({template:'roundedBlock'});
  const params={cage,sampleDepth:4,fitGrid:5,fittingTolerance:.1,sewingTolerance:.02};
  const saved=structuredClone(cage);
  let retained;
  try{
    retained=buildSubdBRep({...params,conversionMode:'adaptiveSmooth'},cad);
    const {conversion,volumeRelativeError,finalSurfaceDeviation}=retained.subdApproximation;
    assert.equal(conversion.adaptive.status,'fallback');
    assert.ok(conversion.adaptive.warning&&conversion.fallbackReason);
    assert.ok(conversion.adaptive.after.dense.maxAngleDeg>.3);
    assert.equal(conversion.seams.dense.maxAngleDeg,conversion.adaptive.before.dense.maxAngleDeg);
    assert.ok(volumeRelativeError<.02&&finalSurfaceDeviation.maxDeviation<=params.fittingTolerance);
    const exact=measureExact(kernel,retained);
    assert.ok(exact.valid&&exact.closed&&exact.solidCount===1);
    const strict=normalizeOperationParams('subdBody',{...params,conversionMode:'adaptiveStrict'});
    assert.throws(()=>buildSubdBRep(strict,cad),error=>error.code==='GEOMETRY_INVALID'&&
      error.report.conversion.adaptive.after.dense.maxAngleDeg>.3);
    assert.deepEqual(measureExact(kernel,retained),exact);
    assert.deepEqual(cage,saved);
  }finally{retained?.delete();kernel.dispose();}
});

test('failed sewn candidate cannot erase a checked result or invoke another trial',async()=>{
  const kernel=await createKernel();
  const runtime=Object.create(kernel.oc),tolerances=[];
  runtime.BRepBuilderAPI_Sewing=function(...args){
    const sewing=new kernel.oc.BRepBuilderAPI_Sewing(...args);
    tolerances.push(args[0]);
    if(tolerances.length===2){
      const add=sewing.Add.bind(sewing);
      let count=0;
      sewing.Add=face=>{if(++count<6)add(face);};
    }
    return sewing;
  };
  let retained;
  try{
    retained=buildSubdBRep({...SUBD_EXAMPLE,conversionMode:'adaptiveSmooth',fittingTolerance:.006},
      {...cad,getOC:()=>runtime});
    const {conversion,finalSurfaceDeviation}=retained.subdApproximation;
    assert.equal(conversion.adaptive.status,'fallback');
    assert.equal(conversion.adaptive.positionTriggered,true);
    assert.match(conversion.fallbackReason,/自由边/);
    assert.equal(finalSurfaceDeviation.failedSamples,0);
    assert.ok(finalSurfaceDeviation.maxDeviation<=.006);
    assert.deepEqual(tolerances,[SUBD_EXAMPLE.sewingTolerance,SUBD_EXAMPLE.sewingTolerance]);
    assert.ok(measureExact(kernel,retained).valid);
  }finally{retained?.delete();kernel.dispose();}
});
