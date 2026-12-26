import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import init from 'replicad-opencascadejs';
import * as cad from 'replicad';
import {buildBSplineSolid} from '../src/workbench/bspline-solid.js';
import {runWorkbenchScript} from '../src/workbench/runtime.js';
import {validateFlatBack} from '../src/workbench/flat-back.js';
import {WORKBENCH_RUNTIME_EXTENSIONS} from '../src/workbench/contracts.js';
import {CadKernel} from '../src/cad-kernel.js';
import {validateProject} from '../src/document-validation.js';
import {serializeBoundedDocument} from '../src/document-limits.js';
import {decodeProject} from '../src/project-container.js';
import {saveCommittedProject} from '../src/project-save.js';
import {validateOperationExample} from '../src/operation-registry.js';
import {createWorkbenchHost} from '../src/workbench/host.js';
import {bindWorkbenchDefinition, exportDefinitionPack, saveDefinitionPack, sourceHash} from '../src/workbench/service.js';
const oc=await init({wasmBinary:fs.readFileSync(new URL('../node_modules/replicad-opencascadejs/dist/replicad_single.wasm',import.meta.url))});
cad.setOC(oc);

const grid=()=>Array.from({length:7},(_,i)=>Array.from({length:5},(_,j)=>[i,j,3+i*j/8]));
const plan=(points,baseZ=0)=>runWorkbenchScript({type:'build',source:`
defineWorkbench({apiVersion:1,fields(){return []},build(v,cad){
  cad.output({key:'part',shape:cad.makeFlatBackSolid({points:${JSON.stringify(points)},baseZ:${baseZ}})});
}});`});

test('flat back is discoverable and survives JSON replay as one solid with one planar back',async()=>{
  assert.ok(WORKBENCH_RUNTIME_EXTENSIONS.some(x=>x.id==='cad.makeFlatBackSolid'));
  for(const points of [grid(),grid().reverse()]){
    const {outputs:[{net}]}=await plan(points,1);
    const body=buildBSplineSolid(cad,JSON.parse(JSON.stringify(net)));
    const faces=body.faces;
    try {
      assert.ok(body instanceof cad.Solid);
      assert.equal(faces.length,6);
      assert.equal(faces.filter(f=>f.geomType==='PLANE').length,1);
      assert.ok(Math.abs(cad.measureVolume(body)-66)<1e-6);
      const vertex=cad.makeVertex([1.5,2.5,3+1.5*2.5/8]);
      try{assert.ok(cad.measureDistanceBetween(body,vertex)<1e-6);}finally{vertex.delete();}
    } finally { faces.forEach(f=>f.delete());body.delete(); }
  }
});

test('bad grids fail before any geometry is made in the script or replay',async()=>{
  for(const mutate of [p=>p.pop()&&p.pop()&&p.pop()&&p.pop(),p=>p[0].pop(),p=>p[2][3][2]=0,
    p=>p[1][3]=p[0][2],p=>p[0][0][0]=Infinity,p=>p[2][1][0]=-2,p=>p.push(...Array(80).fill(p[0]))]){
    const points=grid();mutate(points);
    assert.throws(()=>validateFlatBack({points}),{code:'PARAM_SCHEMA_INVALID'});
    await assert.rejects(plan(points),{code:'PARAM_SCHEMA_INVALID'});
  }
});

test('valid input cells are rejected if spline interpolation folds between them',async()=>{
  const points=[0,1,1.01,2].map(x=>[0,1,2,3].map(y=>[x,y,3]));
  const {outputs:[{net}]}=await plan(points);
  assert.throws(()=>buildBSplineSolid(cad,net),error=>
    error.code==='PARAM_SCHEMA_INVALID' && /^points\[\d+\]\[\d+\]$/.test(error.path));
});

test('one smooth radial seam, a planar bottom and a closed curved side',async()=>{
  const rings=Array.from({length:10},(_,i)=>Array.from({length:36},(_,j)=>{
    const t=j*Math.PI/18;
    return [(i+1)*Math.cos(t),(i+1)*Math.sin(t),4-i*i/40];
  }));
  const source=pts=>"defineWorkbench({apiVersion:1,fields(){return []},build(v,cad){cad.output({key:'disk',shape:cad.makeRadialSolid({center:[0,0,4],rings:"+JSON.stringify(pts)+"})})}})";
  const {outputs:[{net}]}=await runWorkbenchScript({type:'build',source:source(rings)});
  const body=buildBSplineSolid(cad,net);
  const faces=body.faces;
  try{
    assert.equal(faces.length,3);
    assert.equal(faces.filter(f=>f.geomType==='PLANE').length,1);
    assert.ok(cad.measureVolume(body)>800);
    assert.ok(body instanceof cad.Solid);
  }finally{faces.forEach(f=>f.delete());body.delete();}
  await assert.rejects(runWorkbenchScript({type:'build',source:source(rings.map(r=>[...r,r[0]]))}),{code:'PARAM_SCHEMA_INVALID'});
  await assert.rejects(runWorkbenchScript({type:'build',source:source([...rings,rings[1]])}),{code:'PARAM_SCHEMA_INVALID'});
  rings[0][0][2]=3;
  await assert.rejects(runWorkbenchScript({type:'build',source:source(rings)}),{code:'PARAM_SCHEMA_INVALID'});
});

test('bridges trim only the facing ends and match both tangent planes',async()=>{
  const {bridgeGrids,validateBridge}=await import('../src/workbench/grid-bridge.js');
  const make=x=>Array.from({length:11},(_,i)=>Array.from({length:6},(_,j)=>[x+i,j,5+Math.abs(x+i-10)*.2+j*.1]));
  const grids=[make(0),make(10),make(20)],joins=[{before:.2,after:.15},{before:.28,after:.3}];
  const input={grids,joins};
  validateBridge(input,validateFlatBack);
  const pieces=bridgeGrids(input,validateFlatBack);
  assert.equal(pieces.length,5);
  assert.ok(Math.abs(pieces[0].poles.at(-1)[0][0]-8)<1e-8);
  assert.ok(Math.abs(pieces[2].poles[0][0][0]-11.5)<1e-8);
  for(let i=1;i<pieces.length;i++){
    const a=pieces[i-1].poles,b=pieces[i].poles;
    assert.deepEqual(a.at(-1),b[0]);
    for(let j=0;j<b[0].length;j++){
      const slope=(p,q)=>(p[2]-q[2])/(p[0]-q[0]);
      assert.ok(Math.abs(slope(a.at(-1)[j],a.at(-2)[j])-slope(b[1][j],b[0][j]))<1e-8);
    }
  }
  const source="defineWorkbench({apiVersion:1,fields(){return []},build(v,cad){cad.output({key:'ribbon',shape:cad.makeBridgedSolid("+JSON.stringify(input)+")})}})";
  const {outputs:[{net}]}=await runWorkbenchScript({type:'build',source});
  const body=buildBSplineSolid(cad,net),faces=body.faces;
  try{
    assert.equal(faces.length,18);
    assert.ok(body instanceof cad.Solid);
    assert.equal(faces.filter(f=>f.geomType==='PLANE').length,1);
  } finally {faces.forEach(f=>f.delete());body.delete();}
  assert.throws(()=>validateBridge({grids,joins:[]},validateFlatBack),{code:'PARAM_SCHEMA_INVALID'});
  grids[1][0][2][2]+=.5;
  assert.throws(()=>validateBridge(input,validateFlatBack),{code:'PARAM_SCHEMA_INVALID'});
});

test('editing one curved grid preserves the opposite face and both oriented bridge tangents', async () => {
  const sector = (start, sweep, lift) => Array.from({length: 9}, (_, i) =>
    Array.from({length: 6}, (_, j) => {
      const t = i / 8, angle = start + sweep * t, r = 2 + j;
      return [r * Math.cos(angle), r * Math.sin(angle), 2 + j * lift * t * (1 - t)];
    }));
  const fixed = sector(0, .8, 1);
  const owned = [];
  const keep = item => { owned.push(item); return item; };
  const point = keep(new oc.gp_Pnt()), du = keep(new oc.gp_Vec()), dv = keep(new oc.gp_Vec());
  function topFaces(top, kind) {
    const body = keep(buildBSplineSolid(cad, {top, wall: {kind, baseZ: 0}}));
    assert.ok(body instanceof cad.Solid);
    return body.faces.map(keep).map(face => {
      const surface = keep(new oc.BRepAdaptor_Surface(face.wrapped, true));
      const lo = surface.FirstUParameter(), hi = surface.LastUParameter();
      const at = (u, v) => {
        surface.D1(u, v, point, du, dv);
        const normal = du.Crossed(dv);
        try {
          const scale = (face.orientation === 'forward' ? 1 : -1) / normal.Magnitude();
          return [point.X(), point.Y(), point.Z(), normal.X()*scale, normal.Y()*scale, normal.Z()*scale];
        } finally { normal.delete(); }
      };
      return {lo, hi, at};
    }).filter(f => f.at((f.lo + f.hi) / 2, .5)[5] > 1e-6);
  }
  const equalSample = (a, b) => a.forEach((x, i) => assert.ok(Math.abs(x - b[i]) < 1e-8,
    `position or oriented normal differs at component ${i}: ${x} vs ${b[i]}`));
  try {
    const [original] = topFaces({points: fixed}, 'flat-back-v1');
    for (const lift of [.8, 1.4]) {
      const grids = [sector(-1, 1, lift), fixed];
      const faces = topFaces({grids, joins: [{before: .09, after: .06}]}, 'bridge-v1');
      assert.equal(faces.length, 3);
      const left = faces.find(f => f.hi < 1), right = faces.find(f => f.lo > 0);
      const bridge = faces.find(f => f !== left && f !== right);
      assert.ok(Math.abs(left.at(.5, .6)[2] - (2 + .75 * lift)) < 1e-8);
      for (let i = 0; i <= 20; i++) {
        const v = i / 20;
        equalSample(left.at(.91, v), bridge.at(0, v));
        equalSample(bridge.at(1, v), right.at(.06, v));
        for (const u of [.06, .3, .7, 1]) equalSample(original.at(u, v), right.at(u, v));
      }
    }
  } finally { owned.reverse().forEach(item => item.delete()); }
});

test('radial attachments are separate for dry fit, and leave one bottom on assembly',async()=>{
 const ring=r=>Array.from({length:36},(_,i)=>[r*Math.cos(Math.PI*i/18),r*Math.sin(Math.PI*i/18),r<=2?4:3]);
 const input={center:[0,0,4],rings:[1,2,3,4].map(ring),attachments:[3,20].map(start=>({
   start,rows:[5,6,7,8,9,10].map(r=>ring(r).slice(start,start+7)),
 }))};
 const source=data=>"defineWorkbench({apiVersion:1,fields(){return []},build(v,cad){cad.output({key:'leaf',shape:cad.makeRimSolid("+JSON.stringify(data)+")})}})";
 for(const part of [0,1,2,undefined]){
   const {outputs:[{net}]}=await runWorkbenchScript({type:'build',source:source({...input,part})});
   const body=buildBSplineSolid(cad,net);
   const faces=body.faces;
   try{assert.ok(body instanceof cad.Solid);assert.equal(faces.filter(f=>f.geomType==='PLANE').length,1);}
   finally{faces.forEach(f=>f.delete());body.delete();}
 }
 input.attachments[1].start=4;
 await assert.rejects(runWorkbenchScript({type:'build',source:source(input)}),{code:'PARAM_SCHEMA_INVALID'});
});

test('editable Workbench output validates, cold-rebuilds and preserves strict inputs and definition versions', async t => {
  const source = `defineWorkbench({
    apiVersion: 1, fields() { return []; },
    build(values, cad) {
      const points = [0,1,2,3].map(x => [0,1,2,3].map(y => [x,y,2]));
      cad.output({key:'part', shape:cad.makeFlatBackSolid({points})});
    },
  });`;
  // Exercise the actual host, interpreter and CAD kernel through their message
  // contracts without depending on the browser Worker constructor in Node.
  const undoWorker = globalThis.Worker;
  globalThis.Worker = class {
    async postMessage({requestId, source, ...input}) {
      try {
        const result = await runWorkbenchScript({source, ...input});
        this.onmessage({data: {...result, requestId, ok: true, sourceHash: sourceHash(source)}});
      } catch (error) {
        this.onmessage({data: {requestId, ok: false, error: error.message, code: error.code}});
      }
    }
    terminate() {}
  };
  let document = {version: 4, documentId: 'workbench-persistence-test', features: [], imports: {}, binaryAssets: {}};
  let revision = 0;
  const kernel = new CadKernel(oc);
  const host = createWorkbenchHost({
    getDocument: () => document,
    setDocument: next => { document = next; },
    getRevision: () => revision,
    bumpRevision: () => { revision++; },
    pushUndo() {}, refresh() {}, markDirty() {}, clearDocumentPreview() {},
    showDocumentPreview: async next => (await kernel.rebuild(next, {headless: true})).bodies,
    commitDocument: async (next, {expectedRevision}) => {
      assert.equal(expectedRevision, revision);
      await kernel.rebuild(next, {headless: true});
      document = next;
      revision++;
    },
  });
  try {
    const {workbenchId} = await host.mutateWorkbench({action:'putScript', source});
    const {parameterHash} = await host.mutateWorkbench({action:'setParameters', workbenchId, parameters:{}});
    const runId = 'persistence-test';
    const preview = await host.previewWorkbench({workbenchId, runId});
    await host.applyWorkbench({workbenchId, runId, sourceHash:preview.sourceHash, parameterHash});
    const {params, id: featureId} = document.features[0];
    assert.equal(Object.hasOwn(params, 'color'), false);
    assert.deepEqual(params.placement, {rotationDeg:0, xMm:0, yMm:0, zMm:0});
    assert.equal(Object.hasOwn(document.workbenches[workbenchId].outputs[0], 'color'), false);
    const liveBefore = structuredClone(document);
    assert.equal(validateProject(document).paramSchemas, true);
    assert.deepEqual(document, liveBefore);
    assert.throws(() => validateOperationExample('jsWorkbenchSolid', params),
      {code:'PARAM_SCHEMA_INVALID', path:'params.provenance'});

    const {bytes, report} = await saveCommittedProject(document, [], {
      mode:'editable',
      createWorker: () => { throw Object.assign(new Error('Use the Node codec fallback'), {code:'WORKER_UNAVAILABLE'}); },
    });
    assert.equal(report.saveMode, 'editable');
    const reopened = await decodeProject(bytes);
    const cold = new CadKernel(oc);
    try {
      assert.equal(validateProject(reopened).paramSchemas, true);
      assert.deepEqual(reopened.features[0].params.provenance, params.provenance);
      const {bodies:[body]} = await cold.rebuild(reopened, {headless:true});
      assert.equal(body.solidCount, 1);
      assert.ok(Math.abs(body.volume - 18) < 1e-6);
    } finally {
      cold.dispose();
    }
    await assert.rejects(decodeProject(bytes.subarray(0, Math.floor(bytes.length / 2))), {code:'PROJECT_FORMAT_INVALID'});

    const legacy = structuredClone(reopened);
    delete legacy.features[0].params.provenance;
    delete legacy.workbenches[workbenchId].outputs[0].provenance;
    delete legacy.workbenches[workbenchId].apiVersion;
    assert.equal(validateProject(await decodeProject(serializeBoundedDocument(legacy))).paramSchemas, true);
    legacy.features[0].params.color = undefined;
    legacy.features[0].params.placement = undefined;
    assert.equal(validateProject(legacy).paramSchemas, true);
    legacy.features[0].params.unrecognized = true;
    assert.throws(() => validateProject(legacy), {code:'PARAM_SCHEMA_INVALID', path:'params.unrecognized'});

    const draftSource = source + '\n// New definition staged for apply';
    const pack = exportDefinitionPack({definitionId:'flat-back-test', source:draftSource, version:'2'});
    bindWorkbenchDefinition(document.workbenches[workbenchId], saveDefinitionPack(document, pack));
    await host.mutateWorkbench({action:'putScript', workbenchId, source:draftSource});
    assert.equal(validateProject(document).paramSchemas, true);
    await host.recomputeWorkbenchProvenance({workbenchId, persist:true});
    assert.equal(validateProject(document).paramSchemas, true);
    await host.mutateWorkbench({action:'putScript', workbenchId, source:draftSource + '\n// Newer draft'});
    assert.equal(validateProject(document).paramSchemas, true);

    const prefix = 'workbenches.' + workbenchId;
    const cases = [
      ['foreign output', (doc, wb) => wb.outputs[0].key = 'other', 'HISTORY_INVALID', 'params.outputKey'],
      ['foreign feature provenance', (doc) => doc.features[0].params.provenance.instanceId = 'other', 'HISTORY_INVALID', 'params.provenance'],
      ['unknown provenance field', (doc) => doc.features[0].params.provenance.unknown = 'extra', 'PARAM_SCHEMA_INVALID', 'params.provenance.unknown'],
      ['forged provenance source', (doc, wb) => wb.outputs[0].provenance.sourceHash = sourceHash('other'), 'HISTORY_INVALID', prefix + '.outputs.provenance'],
      ['wrong API version', (doc, wb) => wb.apiVersion = 999, 'HISTORY_INVALID', prefix + '.apiVersion'],
      ['altered committed source', (doc, wb) => wb.source += ' ', 'HISTORY_INVALID', prefix + '.sourceHash'],
      ['wrong definition binding', (doc, wb) => wb.definitionVersion = '1', 'HISTORY_INVALID', prefix + '.definitionVersion'],
      ['altered definition version row', doc => doc.workbenchDefinitions['flat-back-test'].versions['2'].version = '1', 'HISTORY_INVALID', prefix + '.definitionVersion'],
      ['altered immutable pack', doc => doc.workbenchDefinitions['flat-back-test'].versions['2'].fields = [{key:'forged'}], 'WORKBENCH_DEFINITION_HASH', prefix + '.definitionVersion'],
    ];
    for (const [name, mutate, code, path] of cases) {
      await t.test(name, async () => {
        const copy = structuredClone(document);
        mutate(copy, copy.workbenches[workbenchId]);
        const decoded = await decodeProject(serializeBoundedDocument(copy));
        assert.throws(() => validateProject(decoded), {code, path, featureId});
      });
    }
  } finally {
    kernel.dispose();
    if (undoWorker === undefined) delete globalThis.Worker;
    else globalThis.Worker = undoWorker;
  }
});
