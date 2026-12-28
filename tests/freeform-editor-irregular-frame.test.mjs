import assert from 'node:assert/strict';
import test from 'node:test';
import {execFile} from 'node:child_process';
import {mkdir,writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {promisify} from 'node:util';
import { createIrregularFrameCage } from '../src/modeling/freeform-editor/irregular-frame.js';
import { periodicQuadLimitBounds, samplePeriodicQuadLimit } from '../src/modeling/freeform-editor/periodic-quad-cage.js';
import { validateSubdCage } from '../src/subd-catmark.js';

function centralSections(cage, axis, offset = 0) {
  const transverse = 1 - axis;
  const sides = { negative: [], positive: [] };
  for (let j = 0; j < 512; j++) {
    const ring = j / 128;
    for (let sector = 0; sector < 16; sector++) {
      let low = sector, high = sector + 1;
      const entry = samplePeriodicQuadLimit(cage, low, ring)[transverse] - offset;
      if (entry * (samplePeriodicQuadLimit(cage, high, ring)[transverse] - offset) > 0) continue;
      for (let k = 0; k < 30; k++) {
        const mid = (low + high) / 2;
        if (entry * (samplePeriodicQuadLimit(cage, mid, ring)[transverse] - offset) > 0) low = mid;
        else high = mid;
      }
      const point = samplePeriodicQuadLimit(cage, (low + high) / 2, ring);
      sides[point[axis] < 0 ? 'negative' : 'positive'].push(point);
    }
  }
  return Object.values(sides).map(points => {
    assert.equal(points.length, 512);
    const radial = points.map(point => point[axis]), z = points.map(point => point[2]);
    return { widthMm: Math.max(...radial) - Math.min(...radial), heightMm: Math.max(...z) - Math.min(...z) };
  });
}

test('irregular frame provides an editable annulus with the specified plan envelope and local cross-section', () => {
  const cage = createIrregularFrameCage();
  const topology = validateSubdCage(cage);
  assert.equal(cage.faces.length, 64);
  assert.equal(cage.vertices.length - topology.edgeFaces.size + cage.faces.length, 0);
  assert.ok(topology.vertexFaces.every(faces => faces.length === 4));

  const bounds = periodicQuadLimitBounds(cage, 48);
  const dimensions = bounds.max.map((v, i) => v - bounds.min[i]);
  assert.ok(Math.abs(dimensions[0] - 35) < 0.003 && Math.abs(dimensions[1] - 25) < 0.003);
  assert.ok(dimensions[2] > 4, 'varied height along the ring raises the global envelope above the local thickness');

  const widths = [];
  for (let i = 0; i < 256; i++) {
    const u = i / 16;
    const outer = samplePeriodicQuadLimit(cage, u, 1), inner = samplePeriodicQuadLimit(cage, u, 3);
    const top = samplePeriodicQuadLimit(cage, u, 0), bottom = samplePeriodicQuadLimit(cage, u, 2);
    widths.push(Math.hypot(outer[0] - inner[0], outer[1] - inner[1]));
    assert.ok(Math.abs(top[2] - bottom[2] - 4) < 1e-10);
  }
  const widthRange = [Math.min(...widths), Math.max(...widths)];
  assert.ok(widthRange.every(width => Math.abs(width - 4) < 0.15));
  const sections = { x: centralSections(cage, 0), y: centralSections(cage, 1) };
  for (const { widthMm, heightMm } of [...sections.x, ...sections.y]) {
    assert.ok(Math.abs(widthMm - 4) <= 0.05);
    assert.ok(Math.abs(heightMm - 4) < 0.003);
  }
  console.log(JSON.stringify({ dimensions, widthRange, sections }));
});

test('dimensions and physical section width are independent controls with stable topology', () => {
  const base = createIrregularFrameCage();
  const changed = createIrregularFrameCage({ sectionWidthMm: 4.4, widthMm: 32 });
  assert.deepEqual(changed.faces, base.faces);
  assert.notDeepEqual(changed.vertices, base.vertices);
  assert.throws(() => createIrregularFrameCage({ sectionWidthMm: 18 }), /贯通的中心开口/);
});

const oraclePython = process.env.WEBCAD_ORACLE_PYTHON;
const evidenceDir = process.env.WEBCAD_FRAME_OUTPUT;
test('independent STEP sections agree with the design-limit samples of a drilled irregular frame',
    {skip:!(oraclePython && evidenceDir) && 'Set WEBCAD_ORACLE_PYTHON and WEBCAD_FRAME_OUTPUT for OCP STEP evidence'},async()=>{
  const [{createKernel},cad,{normalizeOperationParams}]=await Promise.all([
    import('./freeform-exchange.mjs'),import('replicad'),import('../src/operation-registry.js'),
  ]);
  const directory = evidenceDir;
  await mkdir(directory,{recursive:true});
  const cage=createIrregularFrameCage();
  const design=[
    ...centralSections(cage,0),
    centralSections(cage,1)[0],
    centralSections(cage,1,1.5)[1],
  ];
  const kernel=await createKernel();
  const path=join(directory,'drilled-irregular-frame.step');
  try{
    const params=normalizeOperationParams('subdBody',{cage:{template:'irregularFrame'}});
    await kernel.rebuild({version:2,features:[{id:'frame',op:'subdBody',params,refs:[]}],imports:{}});
    const drill=cad.makeCylinder(.6,20,[0,10.5,-5]);
    let cut;
    try{
      cut=kernel.activeShape('frame').cut(drill);
      const step=await cad.exportSTEP([{shape:cut}]);
      await writeFile(path,new Uint8Array(await step.arrayBuffer()),{flag:'wx'});
    }finally{cut?.delete();drill.delete();}
  }finally{kernel.dispose();}
  const oracle=fileURLToPath(new URL('../webcad-skills/benchmark/oracle/upgrade-check.py',import.meta.url));
  const {stdout}=await promisify(execFile)(oraclePython,['-I','-B',oracle,'frame',path,'']);
  const result=JSON.parse(stdout);
  const sections=result.exact.deliveryDimensions.measurements;
  const calibration=design.map((target,i)=>({
    design:target, widthDeviationMm:sections.frameWidth.actual[i]-target.widthMm,
    thicknessDeviationMm:sections.frameThickness.actual[i]-target.heightMm,
  }));
  await writeFile(join(directory,'irregular-frame.json'),JSON.stringify({result,calibration},null,2),{flag:'wx'});
  assert.ok(result.exact.dimensionsMm[2]>4);
  assert.ok(calibration.every(item=>Math.abs(item.widthDeviationMm)<.001 &&
    Math.abs(item.thicknessDeviationMm)<.001),JSON.stringify(calibration));
  assert.equal(result.status,'PASS',JSON.stringify(result.checks));
  for(const [key,passed] of Object.entries(result.checks))assert.equal(passed,true,key);
  console.log(JSON.stringify({status:result.status,checks:result.checks,calibration}));
});
