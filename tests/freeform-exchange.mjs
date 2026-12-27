import fs from 'node:fs';
import {fork} from 'node:child_process';
import {measureDenseSeams} from '../src/geometry/freeform-core/dense-seams.js';
import { Worker, isMainThread, parentPort, workerData } from 'node:worker_threads';
import {calculateSurfaceAnalysis} from '../src/modeling/freeform/surface-analysis.js';
import init from 'replicad-opencascadejs';
import * as cad from 'replicad';
import { CadKernel } from '../src/cad-kernel.js';

export async function createKernel() {
  const wasmBinary = fs.readFileSync(new URL('../node_modules/replicad-opencascadejs/dist/replicad_single.wasm', import.meta.url));
  return new CadKernel(await init({ wasmBinary }));
}

export function measureExact(kernel, shape) {
  const { oc } = kernel;
  const owned = [];
  const hold = item => (owned.push(item), item);
  try {
    const check = hold(new oc.BRepCheck_Analyzer(shape.wrapped, true, false, false));
    const shells = Array.from(cad.iterTopo(shape.wrapped, 'shell'), hold);
    const faces = shape.faces, edges = shape.edges;
    owned.push(...faces, ...edges);
    const geometry = kernel.bodyDimensions(shape);
    return {
      ...geometry, ...kernel.exactMassProperties(shape, geometry.solidCount),
      valid: check.IsValid(), closed: shells.length > 0 && shells.every(shell => oc.BRep_Tool.IsClosed(shell)),
      faceCount: faces.length, edgeCount: edges.length,
      surfaces: faces.map(face => face.geomType).sort()
    };
  } finally {
    for (const item of owned.reverse()) item.delete();
  }
}

// Pass only serialized STEP data across the boundary. A second CadKernel in the
// same JS context would still share Replicad's global OC instance.
export function surfaceEvidence(shape,edgeCount) {
  const results = [];
  for(let start=0;start<edgeCount;start+=12){
    const edgeIds=Array.from({length:Math.min(12,edgeCount-start)},(_,i)=>i+start);
    const report=calculateSurfaceAnalysis(shape,{mode:'seams',edgeIds,samples:11},cad);
    results.push(report.continuity);
  }
  const max=key=>Math.max(...results.map(c=>c[key]??-Infinity));
  const sum=key=>results.reduce((n,c)=>n+c[key],0);
  return {valid:sum('validSamples'),missing:sum('missingSamples'),gap:max('maxGapMm'),
    angle:max('maxAngleDeg'),curvature:max('maxCurvatureDeltaPerMm')};
}

// For trimmed sheets the total area and edge count cannot establish which
// boundaries survived. Measure each wire on the reimported BRep.
export function measureFaceLoops(shape, oc) {
  const faces = shape.faces;
  try {
    return faces.map(face => {
      const outer = oc.BRepTools.OuterWire(face.wrapped);
      let wires = [];
      try {
        wires = face.wires;
        if (outer.IsNull()) throw new Error('Face has no measurable outer boundary');
        return wires.map(wire => {
          const box = wire.boundingBox;
          try {
            return {
              outer: outer.IsSame(wire.wrapped),
              closed: oc.BRep_Tool.IsClosed(wire.wrapped),
              lengthMm: cad.measureLength(wire),
              bounds: box.bounds
            };
          } finally { box.delete(); }
        });
      } finally {
        wires.forEach(wire => wire.delete());
        outer.delete();
      }
    });
  } finally { faces.forEach(face => face.delete()); }
}

export function reopenStep(bytes,{inspectSeams=false,inspectLoops=false}={}) {
  return new Promise((resolve, reject) => {
    const worker = new Worker(new URL(import.meta.url), {workerData:{bytes,inspectSeams,inspectLoops}});
    worker.once('error', reject);
    worker.once('message', resolve);
    worker.once('exit', code => reject(new Error('STEP reader exited without measurements, code ' + code)));
  });
}

// A fresh OS process owns the WASM heap and STEP reader. No source shapes,
// prior topological indices or cached kernel objects cross the IPC channel.
export function reopenStepProcess(bytes,{inspectSeams=false,inspectLoops=false,denseSeams}={}) {
  return new Promise((resolve,reject)=>{
    const child=fork(new URL(import.meta.url),['--read-freeform-step'],{execArgv:[],serialization:'advanced'});
    let evidence;
    child.once('message',value=>{evidence=value;});
    child.once('error',reject);
    child.once('close',code=>{
      if(code===0&&evidence)resolve(evidence);
      else reject(new Error('STEP process exited without measurements, code '+code));
    });
    child.send({bytes,inspectSeams,inspectLoops,denseSeams});
  });
}

async function readStep(data) {
  const kernel = await createKernel();
  let shape;
  try {
    shape = await cad.importSTEP(new Blob([data.bytes]));
    const evidence=measureExact(kernel, shape);
    if(data.inspectSeams)evidence.seams=surfaceEvidence(shape,evidence.edgeCount);
    if(data.inspectLoops)evidence.faceLoops=measureFaceLoops(shape,kernel.oc);
    if(data.denseSeams)evidence.denseSeams=measureDenseSeams(shape,cad,data.denseSeams);
    return evidence;
  } finally {
    shape?.delete();
    kernel.dispose();
  }
}

if(!isMainThread)parentPort.postMessage(await readStep(workerData));
else if(process.argv[2]==='--read-freeform-step'&&process.send){
  process.once('message',async data=>{
    const evidence=await readStep(data);
    process.send({...evidence,readerPid:process.pid},()=>process.disconnect());
  });
}
