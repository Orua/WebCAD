import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {pathToFileURL} from 'node:url';
import {analyzeSlopeContinue, buildSlopeContinue} from '../src/modeling/freeform/slope-continue.js';

const checkout = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const cases = '/workspace/webcad-petal-tools/review/cases';
const modules = path.join(checkout, 'node_modules/replicad-opencascadejs/dist');

async function loadKernel() {
  const {default: init} = await import(pathToFileURL(path.join(modules, 'replicad_single.js')));
  const {CadKernel} = await import(pathToFileURL(path.join(checkout, 'src/cad-kernel.js')));
  const cad = await import(pathToFileURL(path.join(checkout, 'node_modules/replicad/dist/replicad.js')));
  const oc = await init({wasmBinary: fs.readFileSync(path.join(modules, 'replicad_single.wasm'))});
  return {CadKernel, cad, oc};
}

async function importStep(CadKernel, oc, file) {
  const kernel = new CadKernel(oc);
  const data = fs.readFileSync(path.join(cases, file)).toString('base64');
  await kernel.rebuild({
    version: 2,
    imports: {s: {name: file, format: 'step', data}},
    features: [{id: 'b', op: 'import', params: {key: 's'}, refs: []}],
  }, {headless: true});
  return kernel;
}

test('candidate with vanished seam returns matched:false instead of distant crop edge', async () => {
  const {CadKernel, cad, oc} = await loadKernel();
  const metrics = JSON.parse(fs.readFileSync(path.join(cases, 'case-metrics.json'), 'utf8'));
  const crop = metrics.seamCrops.find((c) => c.id === 'A');
  const cand = crop.files.find((f) => f.file.includes('candidate')).file;
  const kernel = await importStep(CadKernel, oc, cand);
  try {
    const report = analyzeSlopeContinue(kernel.activeShape('b'), cad, oc, {
      seamAnchorMm: crop.oldSeamAnchorInCropMm,
      descentDirectionMm: [0, -1, -0.35],
      maxAnchorDistanceMm: 0.35,
    });
    assert.equal(report.matched, false);
    assert.ok(report.nearest.distanceMm > 0.35);
  } finally {
    kernel.dispose();
  }
});

test('source seam matches and slopeContinue builds a face without a second peak', async () => {
  const {CadKernel, cad, oc} = await loadKernel();
  const metrics = JSON.parse(fs.readFileSync(path.join(cases, 'case-metrics.json'), 'utf8'));
  const crop = metrics.seamCrops.find((c) => c.id === 'A');
  const source = crop.files.find((f) => f.file.includes('source')).file;
  const kernel = await importStep(CadKernel, oc, source);
  try {
    const analysis = analyzeSlopeContinue(kernel.activeShape('b'), cad, oc, {
      seamAnchorMm: crop.oldSeamAnchorInCropMm,
      descentDirectionMm: [0, -1, -0.35],
      sectionLengthMm: 1.2,
      maxAnchorDistanceMm: 0.5,
    });
    assert.equal(analysis.matched, true);
    assert.ok(analysis.seam.distanceMm <= 0.5);
    const face = buildSlopeContinue([kernel.activeShape('b')], {
      seamAnchorMm: crop.oldSeamAnchorInCropMm,
      descentDirectionMm: [0, -1, -0.35],
      sectionLengthMm: 1.2,
      maxAnchorDistanceMm: 0.5,
    }, cad);
    assert.equal(face.slopeContinueReport.section.hasSecondPeak, false);
    face.delete?.();
  } finally {
    kernel.dispose();
  }
});
