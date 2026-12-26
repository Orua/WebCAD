import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath, pathToFileURL} from 'node:url';
import {analyzeSlopeContinue, buildSlopeContinue} from '../src/modeling/freeform/slope-continue.js';

const checkout = fileURLToPath(new URL('../', import.meta.url));
const cases = process.env.WEBCAD_SLOPE_CASES;
const cropOptions = {skip: cases ? false : 'Set WEBCAD_SLOPE_CASES to the local A/B crop fixture directory'};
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
  const data = fs.readFileSync(path.isAbsolute(file) ? file : path.join(cases, file)).toString('base64');
  await kernel.rebuild({
    version: 2,
    imports: {s: {name: file, format: 'step', data}},
    features: [{id: 'b', op: 'import', params: {key: 's'}, refs: []}],
  }, {headless: true});
  return kernel;
}

test('portable continuation locates a real seam, builds a descending face and rejects distant anchors', async () => {
  const {cad, oc} = await loadKernel();
  cad.setOC(oc);
  const stock = cad.makeBox([0, 0, 0], [8, 4, 2]);
  const settings = {output:'surface', seamAnchorMm:[4, 0, 2], descentDirectionMm:[0, 1, -.35],
    neighborAnchorMm:[4, 4, 0], sectionLengthMm:2, maxAnchorDistanceMm:.05};
  try {
    const face = buildSlopeContinue([stock], settings, cad);
    try {
      assert.ok(face instanceof cad.Face);
      assert.ok(face.slopeContinueReport.seam.distanceMm < 1e-6);
      assert.equal(face.slopeContinueReport.section.ascentSteps, 0);
      assert.ok(face.slopeContinueReport.section.heightsMm.length > 1);
    } finally { face.delete(); }
    assert.throws(() => buildSlopeContinue([stock], {...settings, seamAnchorMm:[4, 2, 6]}, cad),
      {code:'SLOPE_SEAM_NO_MATCH'});
  } finally { stock.delete(); }
});

test('candidate with vanished seam returns matched:false instead of distant crop edge', cropOptions, async () => {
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

test('source seam matches and explicit surface mode builds a face', cropOptions, async () => {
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
      output: 'surface',
    }, cad);
    assert.equal(face.slopeContinueReport.section.ascentSteps, 0);
    face.delete?.();
  } finally {
    kernel.dispose();
  }
});

const fullStep = process.env.WEBCAD_SLOPE_FULL_STEP;
const fullParams = process.env.WEBCAD_SLOPE_FULL_PARAMS;
test('full slope continuation leaves one solid and keeps both specified holes open', {
  skip: fullStep && fullParams ? false : 'Set WEBCAD_SLOPE_FULL_STEP and WEBCAD_SLOPE_FULL_PARAMS to the local full-part fixture',
}, async () => {
  const {CadKernel, cad, oc} = await loadKernel();
  const params = JSON.parse(fs.readFileSync(fullParams, 'utf8'));
  const kernel = await importStep(CadKernel, oc, fullStep);
  try {
    const source = kernel.activeShape('b');
    const result = buildSlopeContinue([source], params, cad);
    try {
      const {freeformReport: report} = result;
      assert.equal(report.solidCount, 1);
      assert.equal(report.closed, true);
      assert.equal(report.reservedHoles.length, 2);
      assert.ok(report.reservedHoles.every(hole => hole.through));
      assert.ok(report.sections.every(section => section.monotoneDescent === true));
      const readback = analyzeSlopeContinue(result, cad, oc, params);
      assert.equal(readback.matched, false);
    } finally { result.delete(); }
  } finally { kernel.dispose(); }
});
