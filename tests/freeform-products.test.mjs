import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {createKernel,measureExact,reopenStep,surfaceEvidence} from './freeform-exchange.mjs';
import {normalizeOperationParams} from '../src/operation-registry.js';
import {cageTemplates} from '../src/subd-templates.js';

function draftSamples(shape) {
  const counts={positive:0,negative:0,critical:0,unknown:0};
  const faces=shape.faces;
  try{
    for(const f of faces)for(let i=1;i<=7;i++)for(let j=1;j<=7;j++){
      const point=f.pointOnSurface(i/8,j/8);
      let normal;
      try{
        normal=f.normalAt(point);
        const z=normal.toTuple()[2];
        if(!Number.isFinite(z))counts.unknown++;
        else counts[Math.abs(z)<Math.sin(Math.PI/90)?'critical':z>0?'positive':'negative']++;
      }finally{point.delete();normal?.delete();}
    }
  }finally{faces.forEach(f=>f.delete());}
  return {basis:'sampled',pullDirection:[0,0,1],thresholdDeg:2,...counts,fullReleaseVerified:false};
}

for(const template of Object.keys(cageTemplates).filter(id=>!['irregularFrame','naturalFlower'].includes(id))){
  test(template+' builds a closed BRep, measures real seams and reopens as STEP',async()=>{
    const kernel=await createKernel(),start=performance.now();
    try{
      const params=normalizeOperationParams('subdBody',{cage:{template}});
      const {bodies}=await kernel.rebuild({version:2,features:[{id:template,op:'subdBody',params,refs:[]}],imports:{}});
      const buildMs=performance.now()-start;
      const shape=kernel.activeShape(template),before=measureExact(kernel,shape);
      const {conversion,finalSurfaceDeviation}=bodies[0].subdApproximation;
      const draft=template==='crescentMoon'?draftSamples(shape):null;
      before.seams=surfaceEvidence(shape,before.edgeCount);
      const {data}=await kernel.export('step');
      const after=await reopenStep(data,{inspectSeams:true});
      const {widthMm,lengthMm,thicknessMm}=cageTemplates[template].defaults;
      const delta=[widthMm,lengthMm,thicknessMm].map((target,i)=>before.bounds.max[i]-before.bounds.min[i]-target);
      const report={template,before,after,delta,conversion,finalSurfaceDeviation,draft,buildMs};
      console.log(JSON.stringify({template,delta,draft,volume:before.volume,seams:before.seams,reason:conversion.fallbackReason,max:finalSurfaceDeviation.maxDeviation}));
      const output=process.env.WEBCAD_PRODUCT_OUTPUT;
      if(output){
        fs.writeFileSync(path.join(output,template+'.step'),data,{flag:'wx'});
        fs.writeFileSync(path.join(output,template+'.json'),JSON.stringify(report,null,2),{flag:'wx'});
      }
      assert.equal(finalSurfaceDeviation.failedSamples,0);
      assert.ok(delta.every(n=>Math.abs(n)<.05));
      for(const body of [before,after]){
        assert.ok(body.valid&&body.closed);
        assert.equal(body.solidCount,1);
        assert.equal(body.shellCount,1);
        assert.equal(body.faceCount,40);
        assert.ok(body.surfaces.every(s=>s==='BSPLINE_SURFACE'));
        assert.equal(body.seams.missing,0);
        assert.equal(body.seams.valid,11*body.edgeCount);
      }
      if(draft)assert.ok(draft.positive>0&&draft.negative>0);
      for(const side of ['min','max'])assert.ok(after.bounds[side].every((n,i)=>Math.abs(n-before.bounds[side][i])<.01));
      assert.ok(Math.abs(after.volume/before.volume-1)<1e-5);
      assert.ok(Math.abs(after.area/before.area-1)<1e-5);
    }finally{kernel.dispose();}
  });
}
