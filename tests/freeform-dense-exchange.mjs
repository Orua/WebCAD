import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import * as cad from 'replicad';
import {createKernel,measureExact,reopenStepProcess,surfaceEvidence} from './freeform-exchange.mjs';
import {measureDenseSeams} from '../src/geometry/freeform-core/dense-seams.js';
import {normalizeOperationParams} from '../src/operation-registry.js';
import {cageTemplates} from '../src/subd-templates.js';

export const difficult=['crescentMoon','roundedBlock','curvedRibbon','domedPlaque'];

export async function verifyTemplate(template,conversionMode,fitGrid=9) {
  const kernel=await createKernel(),start=performance.now();
  try{
    const params=normalizeOperationParams('subdBody',{cage:{template},sampleDepth:4,fitGrid,conversionMode,
      fittingTolerance:.02,sewingTolerance:.02});
    const {bodies:[body]}=await kernel.rebuild({version:2,features:[{op:'subdBody',id:'shape',params,refs:[]}],imports:{}});
    const buildMs=performance.now()-start,shape=kernel.activeShape('shape');
    const before=measureExact(kernel,shape), ring=cageTemplates[template].topology.faceCount===64;
    before.denseSeams=measureDenseSeams(shape,cad);
    if(ring)before.seams=surfaceEvidence(shape,before.edgeCount);
    const {data}=await kernel.export('step');
    const after=await reopenStepProcess(data,{denseSeams:{},inspectSeams:ring});
    const report={params,before,after,approximation:body.subdApproximation,buildMs,totalMs:performance.now()-start,
      pid:process.pid,rssBytes:process.memoryUsage().rss,peakRssKiB:process.resourceUsage().maxRSS};
    const dir=process.env.WEBCAD_DENSE_OUTPUT;
    if(dir){
      const prefix=path.join(dir,[template,conversionMode,fitGrid].join('-'));
      fs.writeFileSync(prefix+'.json',JSON.stringify(report,null,2),{flag:'wx'});
      fs.writeFileSync(prefix+'.step',data,{flag:'wx'});
    }
    console.log(JSON.stringify({template,conversionMode,fitGrid,buildMs,totalMs:report.totalMs,
      peakRssKiB:report.peakRssKiB,before:before.denseSeams.all.maxAngleDeg,after:after.denseSeams.all.maxAngleDeg,
      fallback:report.approximation.conversion?.fallbackReason}));
    assert.notEqual(after.readerPid,process.pid);
    assert.ok(Number.isInteger(after.readerPid));
    for(const result of [before,after]){
      assert.ok(result.valid&&result.closed&&result.solidCount===1&&result.shellCount===1&&result.volume>0);
      assert.equal(result.faceCount,ring?64:40);
      assert.equal(result.edgeCount,ring?128:80);
      assert.ok(result.surfaces.every(s=>s==='BSPLINE_SURFACE'));
      const {all,smooth,edges}=result.denseSeams;
      assert.equal(edges.length,result.edgeCount);
      assert.ok(all.measurementComplete&&smooth.measurementComplete);
      assert.equal(all.validSamples,result.edgeCount*51);
      assert.equal(all.missingSamples,0);
      assert.ok(all.maxGapMm<.001);
      for(const point of [all.worstGap,all.worstAngle,all.worstCurvature]){
        assert.equal(point.faceIds.length,2);
        assert.ok(point.pointMm.every(Number.isFinite));
        assert.ok([point.t,point.angleDeg,point.positionGapMm,point.curvatureDeltaPerMm].every(Number.isFinite));
      }
      if(ring){
        assert.equal(result.seams.valid,1408);
        assert.equal(result.seams.missing,0);
        assert.ok(result.seams.angle<.1&&result.seams.curvature<.001);
        assert.ok(all.maxAngleDeg<.1&&all.maxCurvatureDeltaPerMm<.001);
      }
    }
    for(const side of ['min','max'])assert.ok(after.bounds[side].every((v,i)=>Math.abs(v-before.bounds[side][i])<.01));
    assert.ok(Math.abs(after.volume/before.volume-1)<1e-5);
    const {conversion,finalSurfaceDeviation}=report.approximation;
    assert.equal(finalSurfaceDeviation.failedSamples,0);
    assert.ok(finalSurfaceDeviation.maxDeviation<=params.fittingTolerance);
    if(ring){
      assert.equal(conversion.exactPatchCount,64);
      assert.equal(conversion.fallbackReason,null);
      assert.ok(finalSurfaceDeviation.maxDeviation<1e-7);
    }
    return report;
  }finally{kernel.dispose();}
}
