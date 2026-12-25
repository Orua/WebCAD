import fs from 'node:fs';
import { Worker, isMainThread, parentPort, workerData } from 'node:worker_threads';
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
export function reopenStep(bytes) {
  return new Promise((resolve, reject) => {
    const worker = new Worker(new URL(import.meta.url), {workerData:bytes});
    worker.once('error', reject);
    worker.once('message', resolve);
    worker.once('exit', code => reject(new Error('STEP reader exited without measurements, code ' + code)));
  });
}

if (!isMainThread) {
  const kernel = await createKernel();
  let shape;
  try {
    shape = await cad.importSTEP(new Blob([workerData]));
    parentPort.postMessage(measureExact(kernel, shape));
  } finally {
    shape?.delete();
    kernel.dispose();
  }
}
