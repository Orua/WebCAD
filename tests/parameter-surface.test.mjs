import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import init from 'replicad-opencascadejs';
import * as cad from 'replicad';
import {buildFittedSurface} from '../src/fitted-surface.js';
import {interpolateStations, parameterSurfaceGrid, uniformSurfaceGrid} from '../src/uniform-surface-grid.js';
import {hasSurfaceSolveReport} from '../src/local-checkpoint-reports.js';

const oc = await init({wasmBinary: fs.readFileSync(new URL('../node_modules/replicad-opencascadejs/dist/replicad_single.wasm', import.meta.url))});
cad.setOC(oc);
const U = [0, 1/30, 2/15, 5/9, 1], V = [0, 1/12, 5/12, 1];
const polynomial = (u,v) => [18*u, 12*v, 3*u*u - 2*v*v + u*v + .5*u**3];
function input(fn = polynomial, uParameters = U, vParameters = V) {
  const points = uParameters.map(u => vParameters.map(v => fn(u, v)));
  return {points, interpolation: 'parameterCubic', tolerance: .001, uParameters, vParameters};
}
const error = (p,[x,y,z]) => Math.hypot(p.X()-x, p.Y()-y, p.Z()-z);

function inspect(params, callback) {
  const saved = structuredClone(params);
  const shape = buildFittedSurface(params, cad);
  const faces = shape.faces;
  try {
    assert.equal(faces.length, 1);
    assert.equal(shape.solids.length, 0);
    const surface = new oc.BRepAdaptor_Surface(faces[0].wrapped, true);
    const p = new oc.gp_Pnt(), du = new oc.gp_Vec(), dv = new oc.gp_Vec();
    try { callback(surface, p, du, dv, shape.freeformReport); }
    finally { [dv, du, p, surface].forEach(item => item.delete()); }
  } finally {
    faces.forEach(face => face.delete());
    shape.delete();
    assert.deepEqual(params, saved);
  }
}

test('nonuniform 5×4 polynomial at specified UV, 41×41 independent stations and oriented derivatives', t => {
  const params = input();
  inspect(params, (surface, p, du, dv, report) => {
    assert.equal(report.kind, 'fittedSurface');
    assert.equal(report.interpolation, 'parameterCubic');
    assert.equal(report.basis, 'sampled');
    assert.deepEqual(report.uParameters, U);
    assert.deepEqual(report.vParameters, V);
    assert.equal(report.nodeCount, 20);
    assert.equal(report.sampleCount, 48*45);
    assert.ok(report.minNormalizedJacobian > .99 && report.minNormalizedJacobian <= 1);
    let nodeMax = 0, gridMax = 0, dzMax = 0;
    for (const [i,u] of U.entries()) for (const [j,v] of V.entries()) {
      surface.D0(u, v, p);
      nodeMax = Math.max(nodeMax, error(p, params.points[i][j]));
    }
    for (let i = 0; i <= 40; i++) for (let j = 0; j <= 40; j++) {
      surface.D1(i/40, j/40, p, du, dv);
      gridMax = Math.max(gridMax, error(p, polynomial(i/40, j/40)));
      dzMax = Math.max(dzMax, Math.abs(du.X()*dv.Y() - du.Y()*dv.X() - 216));
    }
    surface.D0(.5, .5, p);
    assert.ok(error(p, [9,6,.5625]) <= 1e-5);
    assert.ok(Math.abs(report.maxCorrespondenceErrorMm - nodeMax) < 1e-12);
    assert.ok(nodeMax <= 1e-5 && gridMax <= 1e-5 && dzMax <= 1e-8);
    t.diagnostic(JSON.stringify({nodeMax, gridMax, dzMax}));
  });
});

test('axes exchange, rigid rotation into YZ, quadratic 3×5 and maximum 12×12 grid', () => {
  const ticks = Array.from({length:12}, (_,i) => (i/11)**1.5);
  for (const [fn,us,vs] of [
    [(u,v) => polynomial(v,u), V, U],
    [(u,v) => { const [x,y,z] = polynomial(u,v); return [20+z, -13+x, 7+y]; }, U, V],
    [(u,v) => [4*u, 6*v, u*u+v**3-u*v], [0,.17,1], U],
    [polynomial, ticks, ticks],
  ]) {
    inspect(input(fn,us,vs), (surface,p) => {
      for (const u of [0,.054,.301,.84,1]) for (const v of [0,.194,.57,.98,1]) {
        surface.D0(u,v,p);
        assert.ok(error(p,fn(u,v)) <= 1e-5);
      }
    });
  }
});

test('no parameter inference, coercion, sorting, ill-conditioned solves or singular face derivatives', () => {
  const reject = (changes, pattern) => assert.throws(() => buildFittedSurface({...input(), ...changes},cad), pattern);
  for (const uParameters of [undefined, null, V, [0,.1,.1,.4,1], [0,.3,.2,.4,1], [0,.1,'0.2',.4,1],
    [.01,.1,.2,.4,1], [0,.1,.2,.4,.99], [0,NaN,.2,.4,1], [0,1e-15,.2,.4,1], [0,1e-10,.2,.4,1]]) {
    reject({uParameters}, /uParameters/);
  }
  for (const vParameters of [undefined, U, [0,.1,Infinity,1]]) reject({vParameters}, /vParameters/);
  for (const interpolation of ['uniformCubic','approximate']) reject({interpolation}, /uParameters/);
  reject(input((u,v) => [u**3, v, 0]), /退化/);
  reject(input((u,v) => [u + v, (u-.5)**3, 0]), /退化/);
});

test('existing uniform tensor and multi-channel station interpolation retain uniform semantics', () => {
  const {points} = input();
  const ticks = n => Array.from({length:n}, (_,i) => i/(n-1));
  assert.deepEqual(uniformSurfaceGrid(points), parameterSurfaceGrid(points, ticks(5), ticks(4)));
  const rows = points.map(row => row.flat());
  const {matrix, values} = interpolateStations(rows);
  for (const [i,row] of rows.entries()) for (const [j,target] of row.entries()) {
    const restored = matrix[i].reduce((sum, w, k) => sum + w*values[k][j], 0);
    assert.ok(Math.abs(restored - target) < 1e-10);
  }
});

test('reject tensor foldbacks between probes, including locked fairing and rotated grids', () => {
  const profiles=[[0,1,10],[0,2,10],[0,4,10],[0,5,10],[0,9,10],[0,1,9,10],[0,4.8,5.2,10],[0,3,3.2,6,10]];
  const reject=cfg=>assert.throws(()=>buildFittedSurface(cfg,cad),
    e=>e.code==='FREEFORM_TOLERANCE'&&/折返/.test(e.message));
  for(const [index,xs] of profiles.entries()){
    const points=xs.map(x=>[0,4,8].map(y=>[x,y,0]));
    const grid={points,interpolation:'parameterCubic',uParameters:xs.map((_,i)=>i/(xs.length-1)),vParameters:[0,.5,1]};
    const fair={points,interpolation:'fairCubic',lockedNodes:xs.slice(1,-1).map((_,i)=>[i+1,1])};
    const uniform={points,interpolation:'uniformCubic'};
    if([0,1,4,5,7].includes(index)){
      for(const p of [grid,fair,uniform])reject(p);
      reject({...uniform,points:points[0].map((_,j)=>points.map(row=>[80,row[j][1],-row[j][0]]))});
    }else for(const p of [grid,fair,uniform])inspect(p,()=>{});
    inspect({...grid,uParameters:xs.map(x=>x/10)},(s,p,du,dv,r)=>{
      assert.equal(r.regularity.method,'tensor-jacobian-v1');
      const feature={op:'fittedSurface',params:grid};
      assert.ok(hasSurfaceSolveReport(feature,{freeformReport:r}));
      assert.ok(!hasSurfaceSolveReport(feature,{freeformReport:{...r,regularity:undefined}}));
      for(const u of [.01,.1875,.203,.774,.999]){
        s.D1(u,.5,p,du,dv);
        assert.ok(Math.abs(p.X()-10*u)<1e-9 && Math.abs(du.X()-10)<1e-8);
      }
    });
  }
  // The two derivative roots lie within one ordinary sampling interval.
  reject(input((u,v)=>[(u-.531)**3-1e-8*(u-.531),v,0]));
  // Smooth turn past a vertical tangent, without a local singularity.
  inspect(input((u,v)=>[(u-.48)**2,v,u*.05]),()=>{});
});

test('fairCubic reports actual UV displacement including tangential motion on a plane', () => {
  const points = [0,1,2].map(i => [0,1,2].map(j => [i,j,0]));
  points[1][1][0] += .2;
  const params = {points, interpolation:'fairCubic', tolerance:.1, lockedNodes:[[0,1]]};
  // Only the center moves. Two second differences yield an 8× penalty.
  const expected = .2 * .8 / 1.8;
  inspect(params, (surface,p,du,dv,report) => {
    surface.D0(.5,.5,p);
    assert.ok(error(p,[1.2-expected,1,0]) < 1e-10);
    assert.equal(report.interpolation, 'fairCubic');
    assert.equal(report.fairness, .1);
    assert.equal(report.lockedNodeCount, 8);
    assert.equal(report.nodeCount, 9);
    assert.ok(report.maxLockedErrorMm < 1e-10);
    assert.ok(Math.abs(report.maxCorrespondenceErrorMm - expected) < 1e-10);
    assert.ok(report.energyAfter < report.energyBefore);
  });
  assert.throws(() => buildFittedSurface({...params,tolerance:.08},cad), e =>
    e.code === 'FREEFORM_TOLERANCE' && Math.abs(e.report.maxCorrespondenceErrorMm - expected) < 1e-10);
  inspect({...params, lockedNodes:[[1,1],[2,2]]}, (surface,p,du,dv,report) => {
    assert.equal(report.lockedNodeCount, 9);
    assert.ok(report.maxCorrespondenceErrorMm < 1e-10);
    assert.equal(report.energyAfter, report.energyBefore);
  });
  for (const changes of [{lockedNodes:[[3,0]]}, {lockedNodes:[[0,1],[0,1]]}, {fairness:0}, {uParameters:[0,.5,1]}]) {
    assert.throws(() => buildFittedSurface({...params,...changes},cad), /lockedNodes|fairness|uParameters/);
  }
  assert.throws(() => buildFittedSurface({...input(),fairness:.1},cad), /fairness/);
  assert.throws(() => buildFittedSurface({points,lockedNodes:[]},cad), /lockedNodes/);
});

test('fairCubic retains curved rims and a calibrated interior point on a rectangular grid', () => {
  const points = Array.from({length:4}, (_,i) => Array.from({length:6}, (_,j) =>
    [2*i,2*j,.04*i*i + .06*j*j + .1*(-1)**(i+j)]));
  const params = {points, interpolation:'fairCubic', tolerance:.3, fairness:.2, lockedNodes:[[1,4]]};
  inspect({points, interpolation:'uniformCubic'}, (original,q) => {
    inspect(params, (surface,p,du,dv,report) => {
      assert.equal(report.lockedNodeCount, 17);
      assert.equal(report.nodeCount, 24);
      assert.equal(report.fairness, .2);
      assert.ok(report.maxCorrespondenceErrorMm > .01 && report.maxCorrespondenceErrorMm <= .3);
      surface.D0(1/3,4/5,p);
      assert.ok(error(p,points[1][4]) <= 1e-5);
      for (let i = 0; i <= 128; i++) for (const uv of [[0,i/128],[1,i/128],[i/128,0],[i/128,1]]) {
        surface.D0(...uv,p);
        original.D0(...uv,q);
        assert.ok(error(p,[q.X(),q.Y(),q.Z()]) <= 1e-5);
      }
    });
  });
});
