import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import init from 'replicad-opencascadejs';
import * as cad from 'replicad';
import { buildSubdBRep } from '../src/subd-brep.js';
import { SUBD_EXAMPLE } from '../src/subd-contract.js';
import { diagnoseSurface } from '../src/surface-repair.js';

const oc = await init({ wasmBinary: fs.readFileSync(new URL('../node_modules/replicad-opencascadejs/dist/replicad_single.wasm', import.meta.url)) });
cad.setOC(oc);

// Verify the tangent-plane claim independently on the final OCCT surfaces.
function checkFinalNormals(solid, vertexCount) {
  const faces = solid.faces, stars = new Map();
  const point = new oc.gp_Pnt(), du = new oc.gp_Vec(), dv = new oc.gp_Vec();
  try {
    for (const face of faces) {
      const s = oc.BRep_Tool.Surface(face.wrapped);
      try {
        for (const u of [0, 1]) for (const v of [0, 1]) {
          s.D1(u, v, point, du, dv);
          const id = [point.X(), point.Y(), point.Z()].map(x => Math.round(x * 1e8)).join(':');
          const n = du.Crossed(dv);
          try {
            n.Normalize();
            const xyz = [n.X(),n.Y(),n.Z()], first = stars.get(id);
            if (first) assert.ok(Math.hypot(...xyz.map((x,k) => x - first[k])) < 1e-8);
            else stars.set(id, xyz);
          } finally { n.delete(); }
        }
      } finally { s.delete(); }
    }
    assert.equal(stars.size, vertexCount);
  } finally { [point, du, dv, ...faces].forEach(x => x.delete()); }
}

function checkFit(cage, expected) {
  const solid = buildSubdBRep({ cage, conversionMode: 'exactRegular' }, cad);
  const check = new oc.BRepCheck_Analyzer(solid.wrapped, true, false, false);
  try {
    const { conversion, finalSurfaceDeviation, volumeRelativeError } = solid.subdApproximation;
    const topology = diagnoseSurface(solid, cad);
    console.log(JSON.stringify({ topology, ...solid.subdApproximation }));
    assert.ok(check.IsValid());
    checkFinalNormals(solid, cage.vertices.length);
    assert.equal(topology.solids, 1);
    assert.equal(topology.faces, cage.faces.length);
    assert.equal(topology.freeEdges + topology.multipleEdges, 0);
    assert.equal(conversion.fallbackReason, null);
    assert.equal(conversion.exactPatchCount, 0);
    assert.equal(conversion.fittedPatchCount, cage.faces.length);
    assert.deepEqual(conversion.tangentPlanes.valences, expected);
    assert.ok(conversion.tangentPlanes.maxBeforeDeg > 1e-4);
    assert.ok(conversion.tangentPlanes.maxAfterDeg < 1e-8);
    assert.equal(finalSurfaceDeviation.failedSamples, 0);
    assert.ok(finalSurfaceDeviation.maxDeviation < .02);
    assert.ok(volumeRelativeError < .02);
  } finally { check.delete(); solid.delete(); }
}

test('coordinated three-valence corners retain a valid solid inside the original tolerance', () => {
  checkFit(SUBD_EXAMPLE.cage, { 3: 8 });
});

test('two five-valent stars on a closed asymmetric pentagonal trapezohedron', () => {
  const vertices = [[.3,0,6],[0,0,-6]], faces = [];
  const id = i => 2 + i % 10;
  for (let i = 0; i < 10; i++) {
    vertices.push([6 * Math.cos(i * Math.PI / 5), 5 * Math.sin(i * Math.PI / 5), i % 2 ? -1 : 1]);
    if (i % 2 === 0) {
      faces.push([0,id(i),id(i+1),id(i+2)], [1,id(i+3),id(i+2),id(i+1)]);
    }
  }
  checkFit({ vertices, faces }, { 3: 10, 5: 2 });
});
