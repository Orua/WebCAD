import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import init from 'replicad-opencascadejs';
import * as cad from 'replicad';
import { buildSubdBRep } from '../src/subd-brep.js';
import { SUBD_EXAMPLE } from '../src/subd-contract.js';
import { makeCatmullClarkSampler } from '../src/subd-catmark.js';
import { diagnoseSurface } from '../src/surface-repair.js';
import { measureFinalDeviation } from '../src/geometry/freeform-core/final-deviation.js';

const oc = await init({ wasmBinary: fs.readFileSync(new URL('../node_modules/replicad-opencascadejs/dist/replicad_single.wasm', import.meta.url)) });
cad.setOC(oc);

test('default sewn SubD measures off-grid limit witnesses on the corresponding final faces', () => {
  const start = performance.now(), initial = process.memoryUsage();
  const solid = buildSubdBRep({ cage: SUBD_EXAMPLE.cage }, cad);
  const buildMs = performance.now() - start, rssDelta = process.memoryUsage().rss - initial.rss;
  const check = new oc.BRepCheck_Analyzer(solid.wrapped, true, false, false);
  const bounds = solid.boundingBox;
  try {
    const report = solid.subdApproximation, d = report.finalSurfaceDeviation;
    const topology = diagnoseSurface(solid, cad);
    console.log(JSON.stringify({ buildMs, rssDelta, bounds: bounds.bounds, topology, ...report }));
    assert.equal(check.IsValid(), true);
    assert.equal(topology.solids, 1);
    assert.equal(topology.freeEdges + topology.multipleEdges, 0);
    assert.equal(report.fitGrid, 9);
    assert.equal(d.fitGridOverlap, 0);
    assert.equal(d.sampleCount, 6 * 16);
    assert.equal(d.failedSamples, 0);
    assert.ok(0 < d.meanDeviation && d.meanDeviation <= d.rmsDeviation && d.rmsDeviation <= d.maxDeviation);
    assert.notEqual(d.maxDeviation, report.maxLimitSampleError);
    const w = d.worstPoint;
    assert.ok(Math.abs(Math.hypot(...w.reference.map((x,i) => x - w.nearest[i])) - d.maxDeviation) < 1e-8);
    assert.deepEqual(JSON.parse(JSON.stringify(d)), d);
    assert.ok(report.volumeRelativeError < 0.02);
  } finally { bounds.delete(); check.delete(); solid.delete(); }
});

test('unmatched support never silently measures a different face or reports zero deviation', () => {
  const solid = cad.makeBox([0, 0, 0], [1, 1, 1]);
  const other = cad.makeBox([0, 0, 0], [1, 1, 1]), faces = other.faces;
  try {
    const d = measureFinalDeviation(cad, solid, faces, makeCatmullClarkSampler(SUBD_EXAMPLE.cage, 3), 9);
    assert.equal(d.sampleCount, 0);
    assert.equal(d.failedSamples, 96);
    assert.equal(d.failures.unmatchedPatch, 96);
    assert.equal(d.maxDeviation, null);
    assert.equal(d.rmsDeviation, null);
  } finally { faces.forEach(f => f.delete()); other.delete(); solid.delete(); }
});

test('fatal WASM failures propagate instead of producing a partial measurement report', () => {
  const solid = cad.makeBox([0, 0, 0], [1, 1, 1]), patches = solid.faces;
  const failure = new WebAssembly.RuntimeError('memory access out of bounds');
  const sampler = { levels: 3, limitVertex() { throw failure; } };
  try {
    assert.throws(() => measureFinalDeviation(cad, solid, patches, sampler, 9), error => error === failure);
  } finally { patches.forEach(f => f.delete()); solid.delete(); }
});

test('placed SubD deviation witnesses and cage projection share one world frame after reopen',async()=>{
  const {CadKernel}=await import('../src/cad-kernel.js');
  const {resolvePlacement,createReferenceSystem,worldPoint}=await import('../src/work-frame.js');
  const {decodeProject,encodeProjectV4}=await import('../src/project-container.js');
  const kernel=new CadKernel(oc),reader=new CadKernel(oc),params={...SUBD_EXAMPLE,conversionMode:'exactRegular'};
  const feature={op:'subdBody',params,refs:[],id:'placed'};
  const doc={version:2,features:[feature],imports:{}};
  try{
    const initial=await kernel.rebuild(doc,{headless:true});
    const before=initial.bodies[0].subdApproximation.finalSurfaceDeviation;
    const frame={kind:'snapshot',origin:[100,-13,8],quaternion:[0,0,Math.SQRT1_2,Math.SQRT1_2]};
    const anchor=[2,3,4];
    feature.placement=resolvePlacement({version:1,frame,sourceAnchor:{kind:'point',point:anchor}},createReferenceSystem(),feature.op,params);
    const placed=await kernel.rebuild(doc,{headless:true});
    const report=placed.bodies[0].subdApproximation;
    assert.deepEqual(report.cageToWorld.origin.map(Math.round),[103,-15,4]);
    const check=body=>{
      const d=body.subdApproximation.finalSurfaceDeviation;
      assert.equal(d.coordinateSystem,'world');
      for(const kind of ['reference','nearest']){
        const expected=worldPoint(frame,before.worstPoint[kind].map((v,i)=>v-anchor[i]));
        const actual=d.worstPoint[kind];
        assert(Math.hypot(...actual.map((v,i)=>v-expected[i]))<1e-8);
        assert(actual[0]>90&&actual[0]<115);
      }
      assert.equal(before.maxDeviation,d.maxDeviation);
    };
    check(placed.bodies[0]);
    const baked=kernel.bakeProject(doc,{thresholdMs:0}).document;
    const reopened=await reader.rebuild(await decodeProject(encodeProjectV4(baked)),{headless:true});
    assert.deepEqual(reopened.compiledReuse,['placed']);
    check(reopened.bodies[0]);
    const visible=await reader.rebuild(doc);
    check(visible.bodies[0]);
    assert(visible.bodies[0].positions.length>0);
    const hidden=await reader.rebuild({...doc,hidden:['placed']},{headless:true});
    check(hidden.bodies[0]);
    assert.equal(hidden.bodies[0].positions.length,0);
    assert.deepEqual(params.cage.vertices[0],[-10,-10,-10]);
  }finally{kernel.dispose();reader.dispose();}
});
