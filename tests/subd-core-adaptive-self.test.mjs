import test from 'node:test';
import assert from 'node:assert/strict';
import * as cad from 'replicad';
import { SUBD_EXAMPLE } from '../src/subd-contract.js';
import { validateSubdCage } from '../src/subd-catmark.js';
import { buildSubdBRep } from '../src/subd-brep.js';
import { createKernel } from './freeform-exchange.mjs';
import { makePatchFace } from '../src/geometry/freeform-core/regular.js';
import { screenPatchIntersections } from '../src/geometry/freeform-core/intersections.js';
import { screenSingleCharts } from '../src/geometry/freeform-core/single-chart.js';

const kernel = await createKernel();
test.after(() => kernel.dispose());

// t=2u-1. The ruled chart (t²,t³+bt,v) intersects itself at t=±.6
// for b=-.36. The same chart with b=.36 is injective by monotone Y.
function ribbon(b) {
  const xs = [1,-1/3,-1/3,1], ys = [-1-b,1-b/3, -1+b/3,1+b];
  return { uDegree:3, vDegree:1, uKnots:[0,0,0,0,1,1,1,1], vKnots:[0,0,1,1],
    poles:xs.map((x,i) => [[x,ys[i],0],[x,ys[i],1]]) };
}

test('one regular cubic chart can cross itself between distant parameters despite 81 normal samples', () => {
  const net = ribbon(-.36), face = makePatchFace(cad,net,1e-7);
  const s = kernel.oc.BRep_Tool.Surface(face.wrapped);
  try {
    const old = screenPatchIntersections({ faces:[[0,1,2,3]] },[net],[face],cad);
    assert.equal(old.normalSamples,81);
    assert.equal(old.sectionChecks,0);
    for (const u of [.2,.8]) {
      const p = s.Value(u,.5);
      try { assert.ok(Math.hypot(p.X()-.36,p.Y(),p.Z()-.5) < 1e-12); }
      finally { p.delete(); }
    }
    assert.throws(() => screenSingleCharts([face],cad), error => {
      const result = error.singleCharts;
      console.log(JSON.stringify({old,result}));
      assert.equal(result.status,'intersection');
      assert.equal(result.contact.kind,'edge');
      const [a,b] = result.contact.parameterBoxes;
      assert.ok(a[1] < b[0]);
      const [x,y] = result.contact.pointMm;
      assert.ok(Math.hypot(x-.36,y) < 1e-6);
      return true;
    });
  } finally { s.delete(); face.delete(); }
});

test('overlapping local regions allow a strongly bent injective chart', () => {
  const face = makePatchFace(cad,ribbon(.36),1e-7);
  try {
    const result = screenSingleCharts([face],cad);
    console.log(JSON.stringify(result));
    assert.equal(result.status,'screened');
    assert.equal(result.checkedCharts,1);
    assert.ok(result.regions > 1);
  } finally { face.delete(); }
});

test('an unresolved native self section is inconclusive and fatal errors still propagate', () => {
  const face = makePatchFace(cad,ribbon(-.36),1e-7);
  const runtime = Object.create(kernel.oc);
  const adapter = { ...cad, getOC:() => runtime };
  try {
    runtime.BRepAlgoAPI_Section = function(...args) {
      const op = new kernel.oc.BRepAlgoAPI_Section(...args);
      op.IsDone = () => false;
      return op;
    };
    assert.throws(() => screenSingleCharts([face],adapter), error => {
      assert.equal(error.singleCharts.status,'inconclusive');
      assert.equal(error.singleCharts.patchIndex,0);
      assert.equal(error.singleCharts.sectionChecks,1);
      assert.equal(error.singleCharts.contact,undefined);
      return true;
    });
    const fatal = new WebAssembly.RuntimeError('memory access out of bounds');
    runtime.BRepAlgoAPI_Section = function() { throw fatal; };
    assert.throws(() => screenSingleCharts([face],adapter), error => error === fatal);
  } finally { face.delete(); }
});

test('a closed section inside two unrelated charts is rejected without JS patch metadata', () => {
  // The paraboloid z=x²+y²-.25 meets z=0 on a radius-.5 circle. All
  // chart boundaries are disjoint, so edge-to-edge tests alone miss it.
  const t = [-1,0,1], square = [1,-1,1], knots = [0,0,0,1,1,1];
  const nets = [false,true].map(curved => ({
    uDegree:2, vDegree:2, uKnots:knots, vKnots:knots,
    poles:t.map((x,i) => t.map((y,j) => [x,y,curved ? square[i]+square[j]-.25 : 0]))
  }));
  const faces = nets.map(net => makePatchFace(cad,net,1e-7));
  const cage = { faces:[[0,1,2,3],[4,5,6,7]] };
  try {
    assert.throws(() => screenPatchIntersections(cage,null,faces,cad), /nonincident patches 0,1 \(edge\)/);
  } finally { faces.forEach(f => f.delete()); }
});

test('an adaptive crease fallback still checks opposite faces, all chart interiors and shared boundaries', () => {
  const cage = structuredClone(SUBD_EXAMPLE.cage);
  cage.creases = [...validateSubdCage(cage).edgeFaces.keys()].map(key => ({ edge:key.split(':').map(Number), sharpness:1 }));
  const solid = buildSubdBRep({ cage, conversionMode:'adaptive' },cad);
  try {
    const c = solid.subdApproximation.conversion;
    assert.equal(c.fallbackReason,'persistent-crease');
    assert.equal(c.intersectionScreen.nonIncidentPairs,3);
    assert.equal(c.intersectionScreen.normalSamples,486);
    assert.equal(c.intersectionScreen.singleCharts.checkedCharts,6);
    assert.equal(c.seams.sewnTopology.incidentContacts.edgePairs,12);
    assert.ok(Math.abs(solid.subdApproximation.volume - 8000) < 1e-6);
    console.log(JSON.stringify({screen:c.intersectionScreen, volume:solid.subdApproximation.volume}));
  } finally { solid.delete(); }
});
