import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import init from 'replicad-opencascadejs';
import * as cad from 'replicad';
import { SUBD_EXAMPLE } from '../src/subd-contract.js';
import { validateSubdCage, makeCatmullClarkSampler } from '../src/subd-catmark.js';
import { makePatchFace } from '../src/geometry/freeform-core/regular.js';
import { fitExtraordinary } from '../src/geometry/freeform-core/extraordinary.js';
import { verifySewnTopology } from '../src/geometry/freeform-core/patch-seams.js';
import { sewFaces, diagnoseSurface } from '../src/surface-repair.js';

test('a closed shell cannot hide a swapped source patch or a rotated chart', async () => {
  const oc = await init({ wasmBinary: fs.readFileSync(new URL('../node_modules/replicad-opencascadejs/dist/replicad_single.wasm', import.meta.url)) });
  cad.setOC(oc);
  const cage = validateSubdCage(SUBD_EXAMPLE.cage);
  const { patches } = fitExtraordinary(cage, makeCatmullClarkSampler(cage, 3), cage.faces.map(() => null), 9);
  const faces = patches.map(p => makePatchFace(cad, p, .02));
  const solid = sewFaces({ faces, tolerance:.02, makeSolid:true }, cad);
  try {
    const topology = diagnoseSurface(solid, cad);
    assert.equal(topology.freeEdges + topology.multipleEdges, 0);
    assert.deepEqual(verifySewnTopology(cage, solid, faces, cad), { faceCount:6, vertexCount:8, matchedEdges:12 });
    const swapped = [...faces];
    [swapped[0], swapped[2]] = [swapped[2], swapped[0]];
    assert.throws(() => verifySewnTopology(cage, solid, swapped, cad), /Mismatched sewn SubD adjacency/);
    const rotated = structuredClone(SUBD_EXAMPLE.cage);
    rotated.faces[0].push(rotated.faces[0].shift());
    assert.throws(() => verifySewnTopology(validateSubdCage(rotated), solid, faces, cad), /Mismatched sewn SubD adjacency/);
  } finally { solid.delete(); faces.forEach(f => f.delete()); }
});
