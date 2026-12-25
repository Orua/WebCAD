import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import init from 'replicad-opencascadejs';
import * as cad from 'replicad';
import { buildSubdBRep } from '../src/subd-brep.js';
import { SUBD_EXAMPLE } from '../src/subd-contract.js';
import { createRebuildSamplerCache, makeCatmullClarkSampler } from '../src/subd-catmark.js';
import { diagnoseSurface } from '../src/surface-repair.js';

test('local updates, reordered connectivity, persistent creases, depth and undo match uncached subdivision', () => {
  const get = createRebuildSamplerCache(), cage = structuredClone(SUBD_EXAMPLE.cage);
  const first = get(cage, 3), before = first.sample(0, .25, .25);
  const repeated = get(structuredClone(cage), 3);
  assert.equal(first.refinedLevels.at(-1), repeated.refinedLevels.at(-1));
  const edited = () => {
    const warm = get(cage, 3), fresh = makeCatmullClarkSampler(cage, 3);
    for (let level = 0; level < warm.refinedLevels.length; level++) {
      assert.deepEqual(warm.refinedLevels[level].vertices, fresh.refinedLevels[level].vertices);
    }
    return warm;
  };
  cage.vertices[0][2] += .125;
  const moved = edited(), grid = moved.refinedLevels.at(-1), old = first.refinedLevels.at(-1);
  assert.equal(grid.faces, old.faces);
  const unchanged = grid.vertices.filter((v, i) => old.vertices[i] === v).length;
  console.log({ unchanged, total: grid.vertices.length });
  assert.ok(unchanged > 0 && unchanged < grid.vertices.length);
  assert.deepEqual(first.sample(0, .25, .25), before);
  assert.notDeepEqual(moved.sample(0, .25, .25), before);
  cage.vertices[0][2] -= .125;
  assert.deepEqual(edited().sample(0, .25, .25), before);
  cage.faces.reverse();
  assert.notEqual(edited().refinedLevels.at(-1).faces, grid.faces);
  cage.creases = [{ edge: [0, 1], sharpness: .375 }];
  const creased = edited();
  cage.vertices[1][1] += 1;
  assert.equal(edited().refinedLevels.at(-1).faces, creased.refinedLevels.at(-1).faces);
  assert.equal(get(cage, 4).refinedLevels.length, 6);
  assert.throws(() => get({ ...cage, faces: cage.faces.slice(1) }, 3), /closed/);
});

test('repeated and undone worker reconstructions still produce independently owned closed BReps', async () => {
  const oc = await init({ wasmBinary: fs.readFileSync(new URL('../node_modules/replicad-opencascadejs/dist/replicad_single.wasm', import.meta.url)) });
  cad.setOC(oc);
  const cage = structuredClone(SUBD_EXAMPLE.cage), durations = [];
  function build() {
    const start = performance.now();
    const solid = buildSubdBRep({ cage, conversionMode: 'exactRegular' }, cad);
    durations.push(performance.now() - start);
    try {
      const topology = diagnoseSurface(solid, cad);
      assert.equal(topology.solids, 1);
      assert.equal(topology.freeEdges + topology.multipleEdges, 0);
      return solid.subdApproximation;
    } finally { solid.delete(); }
  }
  const first = build();
  assert.deepEqual(build(), first);
  cage.vertices[0][2] += .125;
  assert.notEqual(build().volume, first.volume);
  cage.vertices[0][2] -= .125;
  assert.deepEqual(build(), first);
  console.log({ coldRepeatMoveUndoMs: durations });
});
