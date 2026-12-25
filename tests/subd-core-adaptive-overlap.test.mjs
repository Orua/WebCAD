import test from 'node:test';
import assert from 'node:assert/strict';
import * as cad from 'replicad';
import { createKernel } from './freeform-exchange.mjs';
import { makePatchFace } from '../src/geometry/freeform-core/regular.js';
import { screenPatchIntersections } from '../src/geometry/freeform-core/intersections.js';
import { inspectIncidentContacts } from '../src/geometry/freeform-core/incident-contacts.js';
import { coplanarScreen } from '../src/geometry/freeform-core/coplanar.js';
import { sewFaces } from '../src/surface-repair.js';

const kernel = await createKernel(), oc = kernel.oc;
test.after(() => kernel.dispose());

const separate = { faces:[[0,1,2,3],[4,5,6,7]], edgeFaces:new Map() };
const patch = poles => ({
  uDegree:1, vDegree:1, uKnots:[0,0,1,1],
  vKnots:poles[0].length === 3 ? [0,0,.5,1,1] : [0,0,1,1], poles
});
const host = patch([0,12].map(x => [0,8].map(y => [x,y,0])));
// Rotate the inner rectangle through a half turn about world X. Its
// floating-point Z is outside the host pole box by a fraction of a femtometre.
const turned = offset => patch([1,11].map(x => [-7,-1].map(y => [x,y*Math.cos(Math.PI),y*Math.sin(Math.PI)-offset])));

function pair(nets, run) {
  const faces = nets.map(net => makePatchFace(cad,net,1e-7));
  try { run(faces); } finally { faces.forEach(f => f.delete()); }
}

test('adaptive broad phase retains the rotated coplanar 60 mm² overlap on actual OCCT and reopened BReps', () => {
  const nets = [host,turned(0)];
  pair(nets, faces => {
    const serialized = faces.map(f => f.serialize());
    const reopened = serialized.map(text => cad.deserializeShape(text));
    try {
      for (const [inputs,records] of [[faces,nets],[reopened,null]]) {
        assert.throws(() => screenPatchIntersections(separate,records,inputs,cad,true), error => {
          const d = error.overlap;
          assert.equal(d.status,'overlap');
          assert.deepEqual(d.pair,[0,1]);
          assert.equal(d.commonChecks,1);
          assert.equal(d.commonFaces,1);
          assert.ok(Math.abs(d.areaMm2 - 60) < 1e-8);
          assert.equal(d.toleranceMm,oc.Precision.Confusion());
          return true;
        });
      }
      assert.deepEqual(faces.map(f => f.serialize()),serialized);
    } finally { reopened.forEach(f => f.delete()); }
  });
});

test('parallel surfaces beyond confusion are pruned without paying for area or section operations', () => {
  const nets = [host,turned(1e-5)];
  pair(nets, faces => {
    const d = screenPatchIntersections(separate,nets,faces,cad,true);
    assert.equal(d.coplanar.commonChecks,0);
    assert.equal(d.sectionChecks,0);
    assert.equal(d.nonIncidentPairs,1);
  });
});

test('two oblique coplanar charts share a multi-span boundary without overlapping area', () => {
  const nets = [0,1].map(start => patch([start,start+1].map(u => [0,.5,1].map(v => [u+v,v,0]))));
  const cage = { faces:[[0,1,2,3],[1,4,5,2]], edgeFaces:new Map([['1:2',[0,1]]]) };
  pair(nets, faces => {
    const d = screenPatchIntersections(cage,nets,faces,cad,true);
    assert.equal(d.coplanar.commonChecks,1);
    assert.equal(d.nonIncidentPairs,0);
    const shell = sewFaces({ faces,tolerance:1e-6 },cad);
    const sewn = shell.faces, edges = sewn.map(f => f.edges);
    const support = oc.BRep_Tool.Surface(faces[0].wrapped), first = oc.BRep_Tool.Surface(sewn[0].wrapped);
    try {
      if (!first.isAliasOf(support)) sewn.reverse();
      const seam = edges[0].filter(e => edges[1].some(t => e.isSame(t)));
      assert.equal(seam.length,1);
      assert.equal(inspectIncidentContacts(cage,sewn,new Map([['1:2',seam[0]]]),cad).edgePairs,1);
    } finally {
      [support, first, ...edges.flat(), ...sewn, shell].forEach(s => s.delete());
    }
  });
});

test('extra native checks are bounded and incomplete measurements cannot be reported as clear', () => {
  const screen = coplanarScreen(cad);
  for (let i = 0; i < 32; i++) screen.spend(i%2 ? 'nearGapSections' : 'commonChecks',[0,1]);
  assert.throws(() => screen.spend('commonChecks',[1,2]), e =>
    e.overlap.status === 'inconclusive' && e.overlap.nearGapSections === 16 && e.overlap.commonChecks === 16);
  const nets = [host,turned(0)];
  pair(nets, faces => {
    const adapter = { ...cad, measureArea:() => NaN };
    assert.throws(() => screenPatchIntersections(separate,nets,faces,adapter,true),
      e => e.overlap.status === 'inconclusive');
    const fatal = new WebAssembly.RuntimeError('memory access out of bounds');
    adapter.measureArea = () => { throw fatal; };
    assert.throws(() => screenPatchIntersections(separate,nets,faces,adapter,true), e => e === fatal);
  });
});
