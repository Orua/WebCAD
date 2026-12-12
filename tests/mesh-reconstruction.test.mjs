import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import init from 'replicad-opencascadejs';
import * as cad from 'replicad';
import {MeshShape} from '../src/mesh/mesh-shape.js';
import {CadKernel} from '../src/cad-kernel.js';
import {binaryHash} from '../src/contracts/operation-schema.js';
import {exportBinarySTL} from '../src/mesh/stl-source.js';

import {inspectMeshSource, reconstructMesh, traceMeshReconstructionSection} from '../src/mesh/reconstruction/reconstruct-mesh.js';

function annulus() {
  const sides = 24, vertices = [];
  for (const z of [0, 8]) for (const radius of [3.4, 1.8]) for (let i = 0; i < sides; i++) {
    const angle = 2 * Math.PI * i / sides;
    vertices.push([radius * Math.cos(angle), radius * Math.sin(angle), z]);
  }
  const triangles = [];
  function quad(a, b, c, d) { triangles.push([a, b, c], [a, c, d]); }
  for (let i = 0; i < sides; i++) {
    const j = (i + 1) % sides;
    quad(i, j, j + 2 * sides, i + 2 * sides);
    quad(i + sides, i + 3 * sides, j + 3 * sides, j + sides);
    quad(i, i + sides, j + sides, j);
    quad(i + 2 * sides, j + 2 * sides, j + 3 * sides, i + 3 * sides);
  }
  return {positions: Float64Array.from(vertices.flat()), indices: Uint32Array.from(triangles.reverse().flat())};
}

test('rotated and shuffled mesh yields a closed exact annulus with its hole and retains the source', async () => {
  const oc = await init({wasmBinary: fs.readFileSync(new URL('../node_modules/replicad-opencascadejs/dist/replicad_single.wasm', import.meta.url))});
  cad.setOC(oc);
  const source = new MeshShape(annulus(), {units: 'mm'}).rotate(42, [0, 0, 0], [1, 2, 3]).translate([9, -7, 4]);
  const topology = inspectMeshSource(source);
  assert.equal(topology.components.length, 1);
  assert.equal(topology.components[0].closed, true);
  assert.throws(() => reconstructMesh(source, {geometryHash: 'expired-fingerprint', fitToleranceMm: 0.02}, cad),
    error => error.code === 'STALE_REFERENCE');
  const params = {geometryHash: topology.geometryHash, components: [0], fitToleranceMm: 0.02, deviationToleranceMm: 0.02};
  assert.throws(() => reconstructMesh(source, {...params, strictDeviation: true}, cad),
    error => error.code === 'RECONSTRUCTION_DEVIATION' && error.report.parts[0].deviation.brepToSource.maxMm > 0.02);
  const result = reconstructMesh(source, params, cad);
  const faces = result.faces;
  try {
    const row = result.reconstructionReport.parts[0];
    assert.equal(row.quality.closedShellCount, 1);
    assert.ok(row.quality.sampledSharedEdges.every(seam => seam.g0MaxMm < 1e-5 && seam.g2CrossSeamDeltaPerMm === null));
    assert.equal(row.deviation.isGlobalBound, false);
    assert.ok(row.deviation.brepToSource.maxMm < 0.032);
    assert.equal(faces.filter(face => face.geomType === 'CYLINDRE').length, 2);
    assert.ok(Math.abs(cad.measureVolume(result) - Math.PI * (3.4 ** 2 - 1.8 ** 2) * 8) < 1e-5);
    assert.equal(inspectMeshSource(source).geometryHash, topology.geometryHash);
    assert.equal(row.quality.solidCount, 1);
    assert.equal(result.reconstructionReport.assessment.status, 'candidate-review-required');
    assert.deepEqual(result.reconstructionReport.assessment.reasons, ['sampled-deviation-exceeded']);

    const plain = new MeshShape(annulus(), {units: 'mm'});
    const shape = traceMeshReconstructionSection(plain, {geometryHash: inspectMeshSource(plain).geometryHash,
      componentIndex: 0, section: {axis: 'Z', positionMm: 4}}).section;
    assert.equal(shape.status, 'traced');
    assert.equal(shape.contours.length, 2);
    assert.ok(shape.contours.every(loop => loop.reusable && loop.closed && loop.pointsMm.every(point => point[2] === 4)));

  } finally {
    faces.forEach(face => face.delete());
    result.delete();
  }
});

test('a slow precise result depending on a raw mesh is saveable without a BRep-only history checkpoint', async () => {
  const oc = await init({wasmBinary: fs.readFileSync(new URL('../node_modules/replicad-opencascadejs/dist/replicad_single.wasm', import.meta.url))});
  const kernel = new CadKernel(oc);
  const {bytes} = exportBinarySTL(annulus()), hash = binaryHash(bytes).slice(7);
  const document = {version: 4, features: [{id: 'raw', op: 'import', params: {key: 'raw'}, refs: []}],
    imports: {raw: {format: 'stl', units: 'mm', assetHash: hash}}, binaryAssets: {[hash]: bytes}, hidden: []};
  try {
    await kernel.rebuild(document, {headless: true});
    const {geometryHash} = kernel.inspectMeshReconstruction({bodyId: 'raw'});
    document.features.push({id: 'rebuilt', op: 'meshReconstruct', refs: ['raw'], params: {fitToleranceMm: 0.02, geometryHash}});
    await kernel.rebuild(document, {headless: true});
    assert.deepEqual(kernel.bakeProject(document, {thresholdMs: 0}).baked, []);
    assert.deepEqual(kernel.finalShapeSources().map(body => body.format), ['mesh', 'brep']);
  } finally {
    kernel.dispose();
  }
});
