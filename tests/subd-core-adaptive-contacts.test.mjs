import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import init from 'replicad-opencascadejs';
import * as cad from 'replicad';
import { makePatchFace } from '../src/geometry/freeform-core/regular.js';
import { screenPatchIntersections } from '../src/geometry/freeform-core/intersections.js';
import { inspectIncidentContacts } from '../src/geometry/freeform-core/incident-contacts.js';
import { sewFaces } from '../src/surface-repair.js';

const oc = await init({ wasmBinary:fs.readFileSync(new URL('../node_modules/replicad-opencascadejs/dist/replicad_single.wasm', import.meta.url)) });
cad.setOC(oc);

function patch(poles) {
  const n = poles.length;
  return { poles, uDegree:n-1, vDegree:1, uKnots:[...Array(n).fill(0),...Array(n).fill(1)], vKnots:[0,0,1,1] };
}
const plane = patch([[[0,0,0],[0,1,0]], [[1,0,0],[1,1,0]]]);
function inspect(other, edge) {
  const cage = { faces:[[0,1,2,3], edge ? [3,4,5,0] : [0,4,5,6]], edgeFaces:new Map(edge ? [['0:3',[0,1]]] : []) };
  const patches = [plane,other], faces = patches.map(p => makePatchFace(cad, p, 1e-7));
  const owned = [...faces], hold = v => (owned.push(v), v);
  try {
    const previous = screenPatchIntersections(cage, patches, faces, cad);
    assert.equal(previous.sectionChecks, 0);
    const seams = new Map();
    let pair = faces;
    if (edge) {
      const shell = hold(sewFaces({ faces, tolerance:1e-6 }, cad));
      const left = hold(oc.BRep_Tool.Surface(faces[0].wrapped));
      pair = shell.faces.map(hold);
      if (!left.isAliasOf(hold(oc.BRep_Tool.Surface(pair[0].wrapped)))) pair.reverse();
      const [a,b] = pair.map(face => face.edges.map(hold));
      const shared = a.filter(e => b.some(second => second.isSame(e)));
      assert.equal(shared.length, 1);
      seams.set('0:3', shared[0]);
    }
    const start = performance.now();
    try { return inspectIncidentContacts(cage, pair, seams, cad); }
    finally { console.log(JSON.stringify({ contact:edge ? 'edge' : 'vertex', checkMs:performance.now()-start })); }
  } finally { owned.reverse().forEach(v => v.delete()); }
}

function rejectedContact(kind) {
  return error => {
    assert.match(error.message, new RegExp('intersection outside shared ' + kind));
    assert.deepEqual(error.incidentContacts.failedPatches, [0,1]);
    assert.ok(error.incidentContacts.elapsedMs > 0);
    console.log(JSON.stringify(error.incidentContacts));
    return true;
  };
}

test('adaptive sections admit a common edge but reject a second branch at x=.48', () => {
  const legal = patch([[[0,1,0],[0,0,0]], [[-1,1,0],[-1,0,0]]]);
  assert.equal(inspect(legal, true).edgePairs, 1);
  // x = 2u²-u, y = 1-v, z = u²(u-.8). The u=0 boundary is tangent
  // to the plane, but u=.8 gives a second, unrelated intersection line.
  const crossing = patch([[0,0],[-1/3,0],[0,-.8/3],[1,.2]].map(([x,z]) => [[x,1,z],[x,0,z]]));
  assert.throws(() => inspect(crossing, true), rejectedContact('edge'));
});

test('an isolated corner is legal but z=u+v-3uv also crosses away from it', () => {
  const legal = patch([[[0,0,0],[0,1,1]], [[1,0,1],[1,1,2]]]);
  assert.equal(inspect(legal, false).vertexPairs, 1);
  const crossing = patch([[[0,0,0],[0,1,1]], [[1,0,1],[1,1,-1]]]);
  assert.throws(() => inspect(crossing, false), rejectedContact('vertex'));
});
