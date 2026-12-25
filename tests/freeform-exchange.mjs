import fs from 'node:fs';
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

if (!isMainThread) {
  const kernel = await createKernel();
  let shape;
  try {
    shape = await cad.importSTEP(new Blob([workerData.bytes]));
    const evidence=measureExact(kernel, shape);
    if(workerData.inspectSeams)evidence.seams=surfaceEvidence(shape,evidence.edgeCount);
    if(workerData.inspectLoops)evidence.faceLoops=measureFaceLoops(shape,kernel.oc);
    parentPort.postMessage(evidence);
  } finally {
    shape?.delete();
    kernel.dispose();
  }
}
