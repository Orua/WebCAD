import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import {Worker,isMainThread,parentPort,workerData} from 'node:worker_threads';
import init from 'replicad-opencascadejs';
import * as cad from 'replicad';
import {CadKernel} from '../src/cad-kernel.js';
import {curveReader,distance,maxDistance,scope,validShape} from '../src/modeling/freeform/exact-input.js';
import {calculateSurfaceAnalysis} from '../src/modeling/freeform/surface-analysis.js';

export function inspectHolesSTEP(inputs,step) {
  return new Promise((resolve,reject)=>{
    const worker=new Worker(new URL(import.meta.url),{workerData:{inputs,step}});
    worker.once('error',reject);
    worker.once('message',resolve);
    worker.once('exit',code=>reject(Error('No STEP readback: '+code)));
  });
}

export function auditHoles(kernel,sources,result) {
  const {hold,close}=scope(),oc=kernel.oc;
  try{
    function loops(shape){
      return shape.faces.map(hold).map(face=>{
        const outer=hold(cad.cast(oc.BRepTools.OuterWire(face.wrapped)));
        const wires=face.wires.map(hold);
        assert.ok(wires.every(w=>oc.BRep_Tool.IsClosed(w.wrapped)));
        const holes=wires.filter(w=>!w.isSame(outer)).map(wire=>{
          const points=wire.edges.map(hold).flatMap(e=>{
            const r=curveReader(e,oc,hold);
            return Array.from({length:97},(_,i)=>r.at(i/96));
          });
          const center=[0,1,2].map(k=>(Math.min(...points.map(p=>p[k]))+Math.max(...points.map(p=>p[k])))/2);
          return {wire,points,center,clearance:cad.measureDistanceBetween(hold(cad.makeVertex(center)),face)};
        });
        return {loops:wires.length,holes};
      });
    }
    const previous=sources.flatMap(loops),current=loops(result);
    const rings=rows=>rows.map(row=>row.loops).sort((a,b)=>a-b);
    assert.deepEqual(rings(current),rings(previous));
    const remaining=current.flatMap(row=>row.holes);
    const holes=previous.flatMap(row=>row.holes).map(original=>{
      const candidates=remaining.map((hole,index)=>({hole,index,d:distance(original.center,hole.center)}))
        .sort((a,b)=>a.d-b.d);
      const {hole,index}=candidates[0];
      remaining.splice(index,1);
      const drift=Math.max(maxDistance(hole.points,original.wire,cad),maxDistance(original.points,hole.wire,cad));
      assert.ok(drift<=1e-6,'Hole drift '+drift);
      assert.ok(hole.clearance>.1&&Math.abs(hole.clearance-original.clearance)<1e-5);
      return {centerMm:original.center,clearanceMm:hole.clearance,sourceClearanceMm:original.clearance,
        maxBidirectionalDriftMm:drift,samplesPerEdge:97};
    });
    assert.equal(remaining.length,0);
    const edgeCount=result.edges.map(hold).length;
    const seams=[];
    for(let i=0;i<edgeCount;i+=12){
      const edgeIds=Array.from({length:Math.min(12,edgeCount-i)},(_,j)=>i+j);
      const rows=calculateSurfaceAnalysis(result,{mode:'seams',edgeIds,samples:41},cad).edges;
      for(const row of rows.filter(r=>r.faceIds.length===2)){
        const {validSamples,maxGapMm,maxAngleDeg,maxCurvatureDeltaPerMm}=row.continuity;
        assert.equal(validSamples,41);
        assert.ok(maxGapMm<1e-6&&maxAngleDeg<1e-5&&maxCurvatureDeltaPerMm<1e-6);
        seams.push({edgeId:row.edgeId,validSamples,maxGapMm,maxAngleDeg,maxCurvatureDeltaPerMm});
      }
    }
    const dim=kernel.bodyDimensions(result);
    const faces=result.faces.map(hold);
    assert.ok(validShape(result,oc)&&!dim.solidCount&&dim.shellCount===1);
    assert.equal(seams.length,sources.length-1);
    assert.ok(faces.every(f=>f.geomType==='BSPLINE_SURFACE'));
    return {...dim,valid:true,faceCount:faces.length,edgeCount,wireCounts:rings(current),holeCount:holes.length,
      areaMm2:kernel.exactMassProperties(result,dim.solidCount).area,holes,seams};
  }finally{close();}
}

if(!isMainThread){
  const wasmBinary=await fs.readFile(new URL('../node_modules/replicad-opencascadejs/dist/replicad_single.wasm',import.meta.url));
  const kernel=new CadKernel(await init({wasmBinary})),{hold,close}=scope();
  try{
    const sources=[];
    for(const bytes of workerData.inputs)sources.push(hold(await cad.importSTEP(new Blob([bytes]))));
    const result=hold(await cad.importSTEP(new Blob([workerData.step])));
    parentPort.postMessage(auditHoles(kernel,sources,result));
  }finally{close();kernel.dispose();}
}
