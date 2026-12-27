import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import * as cad from 'replicad';
import {measureDenseSeams} from '../src/geometry/freeform-core/dense-seams.js';
import {measureExact,reopenStepProcess} from './freeform-exchange.mjs';

export function saveEvidence(name,data){
  const directory=process.env.WEBCAD_CHAIN_EVIDENCE;
  if(directory)fs.writeFileSync(path.join(directory,name),data instanceof Uint8Array?data:JSON.stringify(data,null,2));
}

export function assertSeams(report,level,count){
  const rows=report.edges.filter(e=>e.classification!=='openBoundary');
  assert.ok(rows.length>=count);
  for(const e of rows){
    assert.ok(e.measurementComplete&&e.validSamples===51&&e.missingSamples===0,JSON.stringify(e));
    assert.ok(e.maxGapMm!==null&&e.maxGapMm<=.001);
    if(level==='G0')assert.equal(e.maxAngleDeg,null);
    else assert.ok(e.maxAngleDeg!==null&&e.maxAngleDeg<=.1,JSON.stringify(e));
    if(level==='G2')assert.ok(e.maxCurvatureDeltaPerMm!==null&&e.maxCurvatureDeltaPerMm<=.001,JSON.stringify(e));
    else assert.equal(e.maxCurvatureDeltaPerMm,null);
  }
  return rows;
}

export async function roundTrip(t,name,kernel,sources,output,level,hold){
  const oc=kernel.oc,report=output.freeformReport;
  const sewing=hold(new oc.BRepBuilderAPI_Sewing(1e-5,true,true,true,false));
  for(const shape of [...sources,output])for(const face of shape.faces.map(hold))sewing.Add(face.wrapped);
  sewing.Perform();
  const joined=hold(cad.cast(sewing.SewedShape()));
  assert.ok(joined instanceof cad.Shell);
  const options={samples:51,continuity:level};
  const before={...measureExact(kernel,joined),denseSeams:measureDenseSeams(joined,cad,options)};
  const bytes=new Uint8Array(await cad.exportSTEP([{shape:joined}]).arrayBuffer());
  const after=await reopenStepProcess(bytes,{inspectLoops:true,denseSeams:options});
  saveEvidence(name+'.step',bytes);
  saveEvidence(name+'.json',{report,before,after});
  assert.notEqual(after.readerPid,process.pid);
  assert.equal(after.faceCount,before.faceCount);
  assert.ok(after.faceLoops.flat().every(w=>w.closed));
  for(const side of ['min','max'])assert.ok(after.bounds[side].every((x,i)=>Math.abs(x-before.bounds[side][i])<.01));
  for(const check of [before,after]){
    assert.ok(check.valid&&!check.closed&&check.solidCount===0&&check.shellCount===1);
    const seams=assertSeams(check.denseSeams,level,report.segmentCount*3-(report.closed?0:1));
    t.diagnostic(JSON.stringify({name,stage:check.readerPid?'step':'sewn',samples:seams.length*51,
      gap:Math.max(...seams.map(e=>e.maxGapMm)),angle:level==='G0'?null:Math.max(...seams.map(e=>e.maxAngleDeg)),
      curvature:level!=='G2'?null:Math.max(...seams.map(e=>e.maxCurvatureDeltaPerMm))}));
  }
}

export function sheet(xs,y,z,offset,hold,uneven=false){
  const points=xs.map(x=>[x,y,z]);
  points.push([xs.at(-1),y+offset,z],[xs[0],y+offset,z]);
  if(!uneven)return hold(cad.makePolygon(points));
  const edges=points.map((p,i)=>{
    const q=points[(i+1)%points.length];
    return hold(i?cad.makeLine(p,q):cad.makeBezierCurve([p,[p[0]*.91+q[0]*.09,y,z],[p[0]*.75+q[0]*.25,y,z],q]));
  });
  return hold(cad.makeFace(hold(cad.assembleWire(edges))));
}

export function profile(points,first=0){
  const entities=points.map((startMm,i)=>({id:'L'+i,type:'line',startMm,endMm:points[(i+1)%points.length]}));
  const order=[...entities.slice(first),...entities.slice(0,first)];
  return {profileVersion:1,entities,loops:[{id:'loop',edges:order.map(e=>({entityId:e.id,reversed:false}))}],
    regions:[{id:'part',outerLoopId:'loop',holeLoopIds:[]}],output:'face'};
}
