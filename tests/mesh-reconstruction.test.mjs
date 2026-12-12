import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import init from 'replicad-opencascadejs';
import * as cad from 'replicad';
import {analyseTopology} from '../src/mesh/reconstruction/topology.js';
import {separateContactShells} from '../src/mesh/reconstruction/contact-shells.js';
import {fitEllipsoid,recognizeEllipsoid} from '../src/mesh/reconstruction/ellipsoid-fit.js';
import {fitMeshComponent} from '../src/mesh/reconstruction/mesh-fit.js';
import {sampleDeviation} from '../src/mesh/reconstruction/deviation.js';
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
    assert.ok(Math.abs(row.construction.circleResolution.maxNominalChordSagMm - 3.4*(1-Math.cos(Math.PI/24))) < 1e-9);
    assert.ok(Math.abs(cad.measureVolume(result) - Math.PI * (3.4 ** 2 - 1.8 ** 2) * 8) < 1e-5);
    assert.equal(inspectMeshSource(source).geometryHash, topology.geometryHash);
    assert.equal(row.quality.solidCount, 1);
    assert.equal(result.reconstructionReport.assessment.status, 'candidate-review-required');
    assert.deepEqual(result.reconstructionReport.assessment.reasons, ['sampled-deviation-exceeded']);

    const rmsOnly = {...params, deviationToleranceMm: 0.04, rmsToleranceMm: 0.003};
    assert.throws(() => reconstructMesh(source, {...rmsOnly, strictDeviation: true}, cad), error =>
      error.code === 'RECONSTRUCTION_DEVIATION' && error.report.overToleranceParts.length === 0 &&
      error.report.rmsExceededParts[0] === 0 && error.details.pointsMm.length > 0);
    const rmsCandidate = reconstructMesh(source, rmsOnly, cad);
    try {
      const {assessment, parts} = rmsCandidate.reconstructionReport;
      assert.deepEqual(assessment.reasons, ['sampled-rms-exceeded']);
      assert.equal(parts[0].deviation.rmsToleranceMm, 0.003);
      assert.equal(parts[0].deviation.brepToSource.rmsOverTolerance, true);
    } finally { rmsCandidate.delete(); }

    const fair = reconstructMesh(source, {...rmsOnly, surfaceGoal:'fair'}, cad);
    try {
      const assessment = fair.reconstructionReport.assessment;
      assert.equal(assessment.status, 'shape-fairing-result');
      assert.deepEqual(assessment.reasons, []);
      assert.deepEqual(assessment.dimensionalFindings, ['sampled-rms-exceeded']);
    } finally { fair.delete(); }
    assert.throws(() => reconstructMesh(source, {...rmsOnly, surfaceGoal:'fair', strictDeviation:true}, cad),
      error => error.code === 'RECONSTRUCTION_DEVIATION');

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

function box(x, y) {
  const points = [[0,0,0],[1,0,0],[1,1,0],[0,1,0],[0,0,1],[1,0,1],[1,1,1],[0,1,1]]
    .map(([a,b,c]) => [a+x,b+y,c]);
  const indices = [0,2,1,0,3,2,4,5,6,4,6,7,0,1,5,0,5,4,1,2,6,1,6,5,2,3,7,2,7,6,3,0,4,3,4,7];
  return {positions: points.flat(), indices};
}

test('two shells sharing a four-use edge keep their original disjoint face sets', () => {
  const first = box(0,0), second = box(1,1);
  const graph = analyseTopology({positions: Float64Array.from([...first.positions, ...second.positions]),
    indices: Uint32Array.from([...first.indices, ...second.indices.map(index => index + 8)])});
  assert.equal(graph.components.length, 2);
  assert.ok(graph.components.every(component => component.boundary.length === 1));
  const {recovered,claimed} = separateContactShells(graph);
  assert.equal(recovered.size, 2);
  assert.equal(claimed.size, 24);
  for (const {component,capTriangleCount,sourceFaces} of recovered.values()) {
    assert.equal(capTriangleCount, 0);
    assert.equal(component.boundary.length, 0);
    assert.equal(new Set(sourceFaces).size, 12);
  }
});

function quadricMesh(radii, meridians, parallels) {
  const vertices = [[0, 0, radii[2]]], faces = [];
  for (let j = 1; j < parallels; j++) for (let i = 0; i < meridians; i++) {
    const u = 2 * Math.PI * i / meridians, v = Math.PI * j / parallels;
    vertices.push([radii[0] * Math.cos(u) * Math.sin(v), radii[1] * Math.sin(u) * Math.sin(v), radii[2] * Math.cos(v)]);
  }
  for (let i = 0; i < meridians; i++) {
    const j = (i + 1) % meridians, bottomRing = 1 + (parallels - 2) * meridians;
    faces.push([0, 1+i, 1+j], [vertices.length, bottomRing+j, bottomRing+i]);
    for (let k = 0; k < parallels - 2; k++) {
      const start = 1 + k*meridians;
      faces.push([start+i,start+i+meridians,start+j+meridians], [start+i,start+j+meridians,start+j]);
    }
  }
  vertices.push([0,0,-radii[2]]);
  return {positions: Float64Array.from(vertices.flat()), indices: Uint32Array.from(faces.reverse().flat())};
}

test('rotated, translated and shuffled quadrics fit their axes and reject angular or incomplete shells', async () => {
  const oc = await init({wasmBinary: fs.readFileSync(new URL('../node_modules/replicad-opencascadejs/dist/replicad_single.wasm', import.meta.url))});
  cad.setOC(oc);
  const center = [18, -9, 7], radii = [3.2, 1.9, 0.7];
  const input = new MeshShape(quadricMesh(radii, 20, 12), {units:'mm'})
    .rotate(48, [0, 0, 0], [1, 2, 3]).translate(center);
  const graph = analyseTopology(input.transformed());
  const result = fitEllipsoid(graph, graph.components[0], 0.02, cad);
  assert.ok(result);
  try {
    assert.equal(result.construction.method, 'ellipsoid');
    assert.ok(result.construction.radiiMm.every((radius, i) => Math.abs(radius-radii[i]) < 1e-8));
    assert.ok(result.construction.centerMm.every((value, i) => Math.abs(value-center[i]) < 1e-8));
    assert.ok(Math.abs(cad.measureVolume(result.shape) - (4 * Math.PI / 3)*radii.reduce((a, b) => a*b)) < 0.002);
    assert.ok(result.construction.maxVertexResidualMm < 1e-8);
  } finally { result.shape.delete(); }
  const coarse = analyseTopology(quadricMesh([2,2,2], 8, 5));
  assert.equal(recognizeEllipsoid(coarse, coarse.components[0], 0.02), null);
  const flat = analyseTopology(annulus());
  assert.equal(recognizeEllipsoid(flat, flat.components[0], 0.02), null);
  const dense = quadricMesh([2,2,2], 20, 12);
  const open = analyseTopology({...dense, indices: dense.indices.slice(3)});
  assert.equal(recognizeEllipsoid(open, open.components[0], 0.02), null);
  const sphere = analyseTopology(dense);
  assert.equal(recognizeEllipsoid(sphere, sphere.components[0], 0.02).method, 'sphere');
});

test('candidate face coverage counts actual samples and discloses every skipped face in range', () => {
  const graph = analyseTopology({positions: new Float64Array([0,0,0,1,0,0,0,1,0]), indices: new Uint32Array([0,1,2])});
  const mesh = {vertices:[0,0,0,1,0,0,0,1,0], triangles:[0,1,2]};
  const makeFace = index => ({delete(){}, clone(){return makeFace(index);}, mesh(){return index===8?{vertices:[],triangles:[]}:mesh;}});
  class Probe {
    LoadS1(point){this.point=point;}
    LoadS2(){}
    Perform(){}
    IsDone(){return true;}
    NbSolution(){return 1;}
    Value(){return 0;}
    PointOnShape2(){return {X:()=>this.point[0],Y:()=>this.point[1],Z:()=>this.point[2],delete(){}};}
    delete(){}
  }
  const probeCad = {getOC:()=>({BRepExtrema_DistShapeShape:Probe}), compoundShapes:()=>({delete(){}}),
    makeVertex:point=>({wrapped:point,delete(){}})};
  const candidate = {faces:Array.from({length:97},(_,i)=>makeFace(i))};
  const result = sampleDeviation(graph, graph.components[0], candidate, {toleranceMm:0.02}, probeCad);
  assert.equal(result.sampling.sampledFaces, 95);
  assert.deepEqual(result.sampling.unmeasuredFaceIds, [8,96]);
  assert.equal(result.sampling.candidateCoverageComplete, false);
  assert.equal(result.brepToSource.overToleranceCount, 0);
});

test('a misaligned tapered strip follows alternating source diagonals after triangle reordering and rigid placement', async () => {
  const oc = await init({wasmBinary: fs.readFileSync(new URL('../node_modules/replicad-opencascadejs/dist/replicad_single.wasm', import.meta.url))});
  cad.setOC(oc);
  const sides = 16, points = [], triangles = [];
  for (const [j, width] of [2.1, 1.8, 1.1, .8].entries()) for (let i = 0; i < sides; i++) {
    const u = i * 2 * Math.PI / sides;
    points.push([width*Math.cos(u) + .1*j, .38*Math.sin(u) + .16*Math.cos(2*u + .17*j), 1.4*j]);
  }
  for (let j = 0; j < 3; j++) for (let i = 0; i < sides; i++) {
    const a = j*sides+i, b = j*sides+(i+1)%sides, c = b+sides, d = a+sides;
    if ((i+j)%2) triangles.push([a,b,c],[a,c,d]);
    else triangles.push([a,b,d],[b,c,d]);
  }
  for (const [j, sign] of [[0,-1],[3,1]]) {
    const center = points.length;
    points.push([.1*j, 0, 1.4*j]);
    for (let i = 0; i < sides; i++) {
      const tri = [center, j*sides+i, j*sides+(i+1)%sides];
      triangles.push(sign < 0 ? tri.reverse() : tri);
    }
  }
  const mesh = new MeshShape({positions: Float64Array.from(points.flat()),
    indices: Uint32Array.from(triangles.reverse().flat())}, {units:'mm'}).rotate(27,[0,0,0],[3,-2,1]).translate([3,4,-2]);
  const graph = analyseTopology(mesh.transformed()), part = graph.components[0];
  const fit = fitMeshComponent(graph, part, .02, cad);
  assert.equal(fit.construction?.method, 'mesh-strip-spline');
  try {
    assert.equal(fit.construction.sourceCellCount, 3*sides);
    const deviation = sampleDeviation(graph, part, fit.shape, {toleranceMm:.02,rmsToleranceMm:.01}, cad);
    for (const row of [deviation.sourceToBrep, deviation.brepToSource]) {
      assert.equal(row.overToleranceCount, 0);
      assert.equal(row.rmsOverTolerance, false);
    }
    assert.equal(deviation.sampling.candidateCoverageComplete, true);
  } finally { fit.shape.delete(); }
});
