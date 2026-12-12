import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import init from 'replicad-opencascadejs';
import * as cad from 'replicad';
import {CadKernel} from '../src/cad-kernel.js';
import {appendScultaParts, buildScultaFeature, inspectSculta} from '../src/mesh/reconstruction/sculta-transaction.js';
import {parseScultaSource} from '../src/mesh/reconstruction/sculta-source.js';
import {finalStateProject} from '../src/project-final-state.js';
import {encodeProjectV4, decodeProject} from '../src/project-container.js';

const source = new TextEncoder().encode('units("cm")\nsmall=cyl(.1,.5)|move(1,0,0)\nleft=cyl(.3,.2)|move(-1,0,0)');

test('Sculta input only accepts bounded literal declarations and reports the failing location', () => {
  const result = inspectSculta(source, 'source.sculta');
  assert.deepEqual(result.parts.map(part => part.id), ['small', 'left']);
  assert.equal(result.units, 'cm');
  for (const code of ['x = import("file")', 'x = cyl(1 + 1,2)', 'x = cyl(1,2) | subprocess("cmd")', 'x = cyl(1,2,z0=0,z0=0)'])
    assert.throws(() => parseScultaSource('units("mm")\n' + code), error => error.code === 'SCULTA_SOURCE_INVALID' && error.line === 2);
});

test('selected Sculta parts keep source location and exact BRep through STEP and native reopen', async () => {
  const oc = await init({wasmBinary: fs.readFileSync(new URL('../node_modules/replicad-opencascadejs/dist/replicad_single.wasm', import.meta.url))});
  const kernel = new CadKernel(oc);
  const document = {version: 2, documentId: 'source-test', name: 'Sculta', features: [], imports: {}, hidden: []};
  assert.throws(() => appendScultaParts(document, source, 'source.sculta', ['small', 'absent']));
  assert.equal(document.features.length, 0);
  const added = appendScultaParts(document, source, 'source.sculta', ['small']);
  const [id] = added.ids;
  try {
    await kernel.rebuild(document, {headless: true});
    const shape = kernel.shapes.get(id);
    assert.equal(shape.reconstructionReport.construction.radiusMm, 1);
    assert.ok(Math.abs(cad.measureVolume(shape) - 5 * Math.PI) < 1e-5);
    const step = await cad.exportSTEP([{shape, name: 'small'}]);
    const reopened = await cad.importSTEP(step);
    const box = reopened.boundingBox, faces = reopened.faces;
    try {
      assert.ok(faces.some(face => face.geomType === 'CYLINDRE'));
      assert.ok(Math.abs(box.bounds[0][0] - 9) < 1e-5);
    } finally {
      box.delete();
      faces.forEach(face => face.delete());
      reopened.delete();
    }
    const saved = await decodeProject(encodeProjectV4(finalStateProject(document, kernel.finalShapeSources())));
    assert.equal(saved.features[0].reconstruction.sourceSha256, added.sourceSha256);
    assert.match(saved.features[0].reconstruction.recipe, /small/);
    await kernel.rebuild(saved, {headless: true});
    assert.ok(Math.abs(cad.measureVolume(kernel.shapes.get(id)) - 5 * Math.PI) < 1e-5);
  } finally {
    kernel.dispose();
  }
});

test('adjacent loft imports keep a shared smooth skin when only one member is requested', async () => {
  const oc = await init({wasmBinary: fs.readFileSync(new URL('../node_modules/replicad-opencascadejs/dist/replicad_single.wasm', import.meta.url))});
  cad.setOC(oc);
  const ring = w => [[0,0],[w,0],[w,1],[0,1]];
  const a = [[0,ring(3)],[2,ring(3.5)]], b = [[2,ring(3.5)],[3,ring(3.1)],[5,ring(2.8)]];
  const source = new TextEncoder().encode('units("mm")\nleft=loft('+JSON.stringify(a)+')\nright=loft('+JSON.stringify(b)+')');
  const doc = {features:[]};
  appendScultaParts(doc,source,'joined.sculta',['right']);
  assert.equal(doc.features.length,1);
  const feature = doc.features[0];
  const shape = buildScultaFeature(feature.params,cad,feature.reconstruction);
  try {
    const fair = shape.reconstructionReport.construction.fairing;
    assert.deepEqual(fair.joinedComponents,['left','right']);
    assert.equal(fair.preservedCreaseRails.length,4);
    assert.ok(fair.maxStationMoveMm>0 && fair.maxStationMoveMm<.5);
    assert.ok(cad.measureVolume(shape)>0);
    const data = new Uint8Array([1,2,3]);
    const saved = finalStateProject(doc,[{id:feature.id,format:'brep',data}]);
    assert.equal(saved.features[0].reconstruction.fairingSource,feature.params.fairingSource);
  } finally { shape.delete(); }
});
