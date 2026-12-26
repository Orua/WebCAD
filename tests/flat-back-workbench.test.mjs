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
import {decodeProject, encodeProjectV4} from '../src/project-container.js';
import {saveCommittedProject} from '../src/project-save.js';
import {validateOperationExample} from '../src/operation-registry.js';
import {createWorkbenchHost} from '../src/workbench/host.js';
import {bindWorkbenchDefinition, exportDefinitionPack, saveDefinitionPack, sourceHash} from '../src/workbench/service.js';
import {checkWorkbenchProgram, workbenchModelOperations} from '../src/workbench/model-program.js';
import {assertHistoryEditSafe} from '../src/history-edit-safety.js';
import {scope, tuple} from '../src/modeling/freeform/exact-input.js';
import {signedVolume} from '../src/modeling/precise-volume.js';
import {buildSplineFace} from '../src/workbench/local-region.js';
import {buildFlatBackClip} from '../src/workbench/flat-back-clip.js';
import {buildWorkbenchProgram} from '../src/workbench/model-kernel.js';
import {replaceCutWindow} from '../src/workbench/surface-window.js';
import {buildFilletLaw} from '../src/workbench/fillet-law.js';
import {sewFaces} from '../src/surface-repair.js';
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

test('G2 bridges match second derivatives in trimmed coordinates, including a one-span grid',async()=>{
  const schema=WORKBENCH_RUNTIME_EXTENSIONS.find(e=>e.id==='cad.makeBridgedSolid').inputSchema;
  assert.deepEqual(schema.properties.joins.items.properties.continuity.enum,['G1','G2']);
  const grid=(offset,n)=>Array.from({length:n},(_,i)=>Array.from({length:5},(_,j)=>{
    const x=offset+i/(n-1);
    return [x,j,2+(1+j*.1)*x*x+x*j*.05];
  }));
  const grids=[grid(-1,4),grid(0,10)];
  const script=join=>'defineWorkbench({apiVersion:1,fields(){return []},build(v,cad){cad.output({key:"junction",shape:cad.makeBridgedSolid('+
    JSON.stringify({grids,joins:[join]})+')})}})';
  const join={before:.13,after:.18,tension:.8,continuity:'G2'};
  await assert.rejects(runWorkbenchScript({type:'build',source:script({...join,continuity:'G3'})}),{code:'PARAM_SCHEMA_INVALID'});
  const {outputs:[{net}]}=await runWorkbenchScript({type:'build',source:script(join)});
  assert.equal(net.top.joins[0].continuity,'G2');
  const owned=[],keep=x=>{owned.push(x);return x;};
  try{
    const body=keep(buildBSplineSolid(cad,JSON.parse(JSON.stringify(net))));
    assert.ok(body instanceof cad.Solid);
    const p=keep(new oc.gp_Pnt());
    const vectors=Array.from({length:5},()=>keep(new oc.gp_Vec()));
    const patch=body.faces.map(keep).filter(f=>f.geomType!=='PLANE')
      .map(f=>keep(new oc.BRepAdaptor_Surface(f.wrapped,true)))
      .find(s=>{
        if(s.FirstUParameter()!==0||s.LastUParameter()!==1)return false;
        s.D2(.5,.5,p,...vectors);
        return p.Z()>1.5&&Math.abs(p.X())<.15&&Math.abs(p.Y()-2)<1e-8;
      });
    assert.ok(patch);
    for(const [u,x,width] of [[0,-join.before,join.before],[1,join.after,join.after]]){
      const speed=2*width*join.tension;
      for(const v of [0,.31,.8,1]){
        patch.D2(u,v,p,...vectors);
        const [du,,duu,,duv]=vectors;
        assert.ok(Math.abs(p.X()-x)<1e-10);
        assert.ok(Math.abs(du.X()-speed)<1e-9);
        assert.ok(Math.abs(duu.Z()-2*(1+.4*v)*speed**2)<1e-8);
        assert.ok(Math.abs(duv.Z()-(.8*x+.2)*speed)<1e-8);
      }
    }
  } finally {owned.reverse().forEach(item=>item.delete());}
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
    await t.test('whole flower tracks unchanged patch sources through V4 reopen', async()=>{
      const {readExample}=await import('../src/workbench/builtin-library.js');
      const {source}=readExample('example.free-flower','2');
      const {workbenchId}=await host.mutateWorkbench({action:'putScript',source});
      for(const curlA of [0,.2]){
        const parameters={stage:'整花',curlA};
        const {parameterHash}=await host.mutateWorkbench({action:'setParameters',workbenchId,parameters});
        const runId='flower-'+curlA;
        const preview=await host.previewWorkbench({workbenchId,runId});
        const {modelReport}=preview.outputs[0];
        const [check]=modelReport.checks;
        assert.equal(check.seams.length,10);
        assert.ok(check.seams.every(s=>s.maxGapMm<1e-6 && s.maxNormalAngleDeg<.02 && s.maxCurvatureJumpPerMm<1e-7));
        assert.ok(check.protectedRegions.every(r=>r.maxDriftMm<1e-6));
        const same=check.protectedRegions.filter(r=>r.sameSourceAsPrevious);
        assert.deepEqual(same.map(r=>r.gridIndex),curlA?[1,2,3,4]:[]);
        assert.equal(same.reduce((sum,r)=>sum+r.samples,0),curlA?840:0);
        const applied=await host.applyWorkbench({workbenchId,runId,sourceHash:preview.sourceHash,parameterHash});
        assert.deepEqual(applied.outputs[0].modelReport,modelReport);
        document=await decodeProject(encodeProjectV4(document,{includeTimeline:false}));
        assert.equal(validateProject(document).paramSchemas,true);
        assert.deepEqual(document.workbenches[workbenchId].outputs[0].modelReport,modelReport);
      }
    });
  } finally {
    kernel.dispose();
    if (undoWorker === undefined) delete globalThis.Worker;
    else globalThis.Worker = undoWorker;
  }
});

const modelSource = `defineWorkbench({apiVersion:1, title:'Revolved profile',
  fields(values, ui) { return [ui.body('source'), ui.number('axial')]; },
  build(values, cad) {
    const stock = cad.input(values.source);
    const oval = cad.model('ellipse', {center:[5,1.5,10], normal:[1,0,0], xDirection:[0,1,0], majorRadius:values.axial, minorRadius:.6});
    const ring = cad.model('profileRevolve', {axisPoint:[5,1.5,6], axisDirection:[0,1,0], angleDeg:360}, [oval]);
    const joined = cad.model('union', {}, [stock,ring]);
    const gauge = cad.model('cylinder', {center:[5,-4,6],direction:[0,1,0],radius:3.3,height:8});
    const checked = cad.model('checkClearance', {}, [joined,gauge]);
    cad.output({key:'assembly', shape:checked, replaceInputs:[values.source]});
  },
});`;

const planModel = async (axial, script = modelSource) => (await runWorkbenchScript({source:script, type:'build', values:{source:'stock',axial}})).outputs[0].program;
const feature = (id, op, params, refs = []) => ({id, name:id, op, params, refs});
const makeProject = program => ({version:4, documentId:'recipe-test', name:'Recipe test', imports:{}, hidden:[],
  features:[feature('stock','box',{width:10, depth:3, height:2.6}),
    feature('output','jsWorkbenchSolid',{workbenchId:'wb',outputKey:'assembly',program},['stock']),
    feature('copy','copy',{x:12},['output'])],
  workbenches:{wb:{workbenchId:'wb', source:modelSource, sourceHash:sourceHash(modelSource), parameters:{source:'stock',axial:1.1}, outputs:[{featureId:'output',key:'assembly'}]}},
});

test('compiled programs only use declared operations and preceding reachable geometry', async () => {
  const program = await planModel(1.1);
  assert.deepEqual(checkWorkbenchProgram(program), ['stock']);
  assert.equal(program.nodes.length, 6);
  assert.equal(workbenchModelOperations().find(row => row.op === 'union').minInputs, 2);
  const altered = structuredClone(program);
  altered.nodes.at(-1).op = 'import';
  assert.throws(() => checkWorkbenchProgram(altered), {code:'PARAM_SCHEMA_INVALID'});
  altered.nodes.at(-1).op = 'checkClearance';
  altered.nodes.at(-1).inputs = [0, altered.nodes.length - 1];
  assert.throws(() => checkWorkbenchProgram(altered), {code:'PARAM_SCHEMA_INVALID'});
  altered.nodes.at(-1).inputs = program.nodes.at(-1).inputs;
  altered.replaceInputs = ['unrelated'];
  assert.throws(() => checkWorkbenchProgram(altered), {code:'PARAM_SCHEMA_INVALID'});
});

test('a failed corner seam fillet is diagnosed after a valid union', async()=>{
  const source=radius=>`defineWorkbench({apiVersion:1,fields(){return []},build(v,cad){
    const box=cad.model('box',{width:20,depth:20,height:10});
    const cylinder=cad.model('cylinder',{center:[0,0,5],direction:[0,0,1],radius:5,height:15});
    cad.output({key:'main',shape:cad.model('union',${JSON.stringify(radius?{seamRadiusMm:radius}:{})},[box,cylinder])});
  }});`;
  const build=async radius=>{
    const {outputs:[{program}]}=await runWorkbenchScript({source:source(radius),type:'build'});
    return buildWorkbenchProgram(cad,program,[],[],(op,{width,depth,height})=>{
      assert.equal(op,'box');
      return cad.makeBox([0,0,0],[width,depth,height]);
    });
  };
  const fused=await build();
  try {assert.ok(Math.abs(cad.measureVolume(fused)-5079.922474671487)<1e-6);}
  finally {fused.delete();}
  await assert.rejects(()=>build(1),{code:'BLEND_BUILD_FAILED',message:/接缝圆角/});
});

test('periodic elliptical revolutions cut consistently at and away from the seam',async()=>{
  const kernel=new CadKernel(oc),{hold,close}=scope();
  const drill=(x,y,radius)=>`cad.model('cylinder',{center:[${x},${y},-5],direction:[0,0,1],radius:${radius},height:10})`;
  const build=async expression=>{
    const source=`defineWorkbench({apiVersion:1,fields(){return []},build(v,cad){
      const section=cad.model('ellipse',{center:[12,0,0],normal:[0,1,0],xDirection:[1,0,0],majorRadius:3,minorRadius:2});
      const ring=cad.model('profileRevolve',{axisPoint:[0,0,0],axisDirection:[0,0,1],angleDeg:360},[section]);
      cad.output({key:'main',shape:${expression}});
    }});`;
    const {outputs:[{program}]}=await runWorkbenchScript({type:'build',source});
    const shape=hold(await kernel.operation({op:'jsWorkbenchSolid',id:'ring-cut',refs:[],params:{program}},new Map(),{}));
    assert.equal(shape.solids.map(hold).length,1);
    assert.ok(hold(new oc.BRepCheck_Analyzer(shape.wrapped,true,false,false)).IsValid());
    return signedVolume(shape,oc);
  };
  try {
    const original=await build('ring');
    const volumes=[];
    for(const [x,y] of [[12,0],[0,12],[-12,0],[0,-12]]){
      volumes.push(await build(`cad.model('cut',{},[ring,${drill(x,y,1.5)}])`));
    }
    assert.ok(volumes.every(volume=>volume<original&&Math.abs(volume-volumes[0])<2e-6));
    const cut=`cad.model('cut',{},[ring,${drill(12,0,1.2)}])`;
    const first=await build(cut), both=await build(`cad.model('cut',{},[${cut},${drill(-12,0,1.2)}])`);
    assert.ok(Math.abs(original-144*Math.PI**2)<2e-6);
    assert.ok(Math.abs(first-1403.496844)<2e-5);
    assert.ok(Math.abs((original-first)-(first-both))<2e-5);
  } finally {close();kernel.dispose();}
});

test('sewing accepts a single closed spherical face and rejects an uncapped hemisphere',async()=>{
  const kernel=new CadKernel(oc),{hold,close}=scope();
  const build=async (min,cap=false)=>{
    const source=`defineWorkbench({apiVersion:1,fields(){return []},build(v,cad){
      const patch=cad.model('sphericalPatch',{radius:10,center:[0,0,0],axis:[0,0,1],xDirection:[1,0,0],latitudeMinDeg:${min},latitudeMaxDeg:90});
      const faces=[patch];
      if(${cap}){
        const edge=cad.model('ellipse',{center:[0,0,0],normal:[0,0,1],xDirection:[1,0,0],majorRadius:10,minorRadius:10});
        faces.push(cad.model('surfaceFill',{},[edge]));
      }
      cad.output({key:'main',shape:cad.model('sewFaces',{makeSolid:true},faces)});
    }});`;
    const {outputs:[{program}]}=await runWorkbenchScript({type:'build',source});
    return hold(await kernel.operation({op:'jsWorkbenchSolid',id:'sphere',refs:[],params:{program}},new Map(),{}));
  };
  try {
    const full=await build(-90),hemi=await build(0,true);
    assert.equal(full.faces.map(hold).length,1);
    for(const body of [full,hemi]){
      assert.equal(body.solids.map(hold).length,1);
      assert.ok(hold(new oc.BRepCheck_Analyzer(body.wrapped,true,false,true)).IsValid());
    }
    assert.ok(Math.abs(signedVolume(full,oc)-4000*Math.PI/3)<1e-6);
    assert.ok(Math.abs(signedVolume(hemi,oc)-2000*Math.PI/3)<.001);
    await assert.rejects(()=>build(0),{code:'GEOMETRY_INVALID',message:/自由边|未闭合/});
  } finally {close();kernel.dispose();}
});

test('workbench cut reports exhausted stock separately from a disjoint tool',async()=>{
  const kernel=new CadKernel(oc);
  try {
    const build=async (x,y,z)=>{
      const source=`defineWorkbench({apiVersion:1,fields(){return []},build(v,cad){
        const stock=cad.model('box',{width:20,depth:20,height:10});
        const tool=cad.translate(cad.model('box',{width:40,depth:40,height:40}),[${x},${y},${z}]);
        cad.output({key:'main',shape:cad.model('cut',{},[stock,tool])});
      }});`;
      const {outputs:[{program}]}=await runWorkbenchScript({type:'build',source});
      return kernel.operation({op:'jsWorkbenchSolid',id:'empty-cut',refs:[],params:{program}},new Map(),{});
    };
    await assert.rejects(()=>build(-5,-5,-5),{
      code:'GEOMETRY_INVALID',message:/切割后未保留任何实体/,details:{reason:'NO_REMAINING_SOLID'},
    });
    await assert.rejects(()=>build(100,100,0),{code:'NO_MATERIAL_REMOVED'});
  } finally {kernel.dispose();}
});

test('persisted programs reject stale bindings, mixed recipes and foreign operations before replay', async () => {
  const doc = makeProject(await planModel(1.1));
  validateProject(doc);
  for (const mutate of [
    f => { f.refs = []; },
    f => { f.params.top = {}; },
    f => { f.params.program.nodes[0].params.bodyId = 'elsewhere'; },
    f => { f.params.program.nodes.at(-1).op = 'import'; },
    (_, wb) => { wb.outputs[0].inputIds = ['wrong']; },
    (_, wb) => { wb.outputs[0].replaceInputs = []; },
    (_, wb) => { wb.source += ' '; },
  ]) {
    const candidate = structuredClone(doc);
    mutate(candidate.features[1], candidate.workbenches.wb);
    assert.throws(() => validateProject(candidate), error =>
      ['HISTORY_INVALID', 'PARAM_SCHEMA_INVALID'].includes(error.code) && error.featureId === 'output');
  }
});

test('referenced BRep programs replay, update the same output and rebuild its unindexed descendants', async () => {
  const kernel = new CadKernel(cad.getOC());
  try {
    const doc = makeProject(await planModel(1.1));
    const reopened = await decodeProject(encodeProjectV4(doc, {includeTimeline:false}));
    validateProject(reopened);
    assert.equal(reopened.workbenches.wb.source, modelSource);
    assert.deepEqual(reopened.features[1].params.program.replaceInputs, ['stock']);
    const base = await kernel.rebuild(reopened, {headless:true});
    assert.deepEqual(base.bodies.map(body => body.id), ['output','copy']);
    const before = kernel.workbenchOutputMeasurements(['output'])[0];
    assert.equal(before.solidCount, 1);
    assert.equal(before.workbenchReport.checks.at(-1).overlapMm3, 0);
    const stockBytes = kernel.shapes.get('stock').serialize();
    const next = structuredClone(reopened);
    next.features[1].params.program = await planModel(1.25);
    assertHistoryEditSafe(reopened, next);
    const updated = await kernel.rebuild(next, {headless:true});
    assert.deepEqual(updated.perFeatureMs.map(row => [row.featureId,row.reused]), [['stock',true],['output',false],['copy',false]]);
    const after = kernel.workbenchOutputMeasurements(['output','copy']);
    assert(after[0].volume > before.volume);
    assert(Math.abs(after[0].volume - after[1].volume) < 1e-6);
    assert.equal(kernel.shapes.get('stock').serialize(), stockBytes);

    const indexed = feature('edge-fillet','fillet',{edgeIds:[0],radius:.1},['copy']);
    assert.throws(() => assertHistoryEditSafe({...reopened,features:[...reopened.features,indexed]},
      {...next,features:[...next.features,indexed]}), {code:'UNSAFE_LEGACY_REFERENCE'});
    const blocked = structuredClone(next);
    blocked.features[1].params.program = await planModel(1.25, modelSource.replace('radius:3.3','radius:3.6'));
    await assert.rejects(kernel.rebuild(blocked, {headless:true}), {code:'WORKBENCH_CLEARANCE_FAILED'});
    assert.equal(kernel.workbenchOutputMeasurements(['output'])[0].volume, after[0].volume);
  } finally { kernel.dispose(); }
});

test('varying fillet measures the requested R plateau and both ramps on exact sections',()=>{
  const {hold,close}=scope();
  try{
    const stock=hold(cad.makeBox([0,0,0],[12,8,5]));
    const stations=[{s:0,radiusMm:.2},{s:.3,radiusMm:.5},{s:.7,radiusMm:.5},{s:1,radiusMm:.3}];
    for(const [fromMm,toMm] of [[[0,0,5],[12,0,5]],[[12,0,5],[0,0,5]]]){
      const {shape,report}=buildFilletLaw(cad,stock,{edges:[{fromMm,toMm,stations}],radiusToleranceMm:1e-5});
      hold(shape);
      assert.equal(report.strictValid,true);
      assert.equal(report.contactEdgeCount,2);
      assert.equal(report.terminalEdgeCount,2);
      assert.ok(report.maxRadiusErrorMm<1e-5);
      const sections=report.edges[0].sections;
      assert.equal(sections.filter(row=>row.expectedRadiusMm===.5).length,3);
      assert.ok(Math.abs(sections.find(row=>row.s===.15).radiusMm-.35)<1e-5);
      assert.ok(Math.abs(sections.find(row=>row.s===.85).radiusMm-.4)<1e-5);
      assert.ok(cad.measureVolume(shape)<480);
    }
    assert.throws(()=>buildFilletLaw(cad,stock,{edges:[{fromMm:[0,0,4.8],toMm:[12,0,5],stations}]}),
      {code:'WORKBENCH_FILLET_LAW_SELECTION'});
    assert.equal(cad.measureVolume(stock),480);
  }finally{close();}
});

test('cut window uses actual cutter history and rejects a patch off the current aperture',()=>{
  const {hold,close}=scope(),oc=cad.getOC();
  try{
    const stock=hold(cad.makeBox([0,0,0],[10,10,4]));
    const cutter=hold(cad.makeBox([3,3,3],[7,7,5]));
    const axis={knots:[3,7],multiplicities:[5,5],degree:4};
    const makePatch=z=>{
      const poles=[3,4,5,6,7].map(x=>[3,4,5,6,7].map(y=>[x,y,z+(x===5&&y===5?1.2:0)]));
      return hold(buildSplineFace(cad,{u:axis,v:axis,poles}));
    };
    const carriers=cutter.faces.map(face=>{
      hold(face);
      const surface=hold(oc.BRep_Tool.Surface(face.wrapped)), b=oc.BRepTools.UVBounds(face.wrapped);
      const uv=[(b.UMin+b.UMax)/2,(b.VMin+b.VMax)/2];
      const a=tuple(hold(surface.Value(0,0))),p=tuple(hold(surface.Value(1,0))),q=tuple(hold(surface.Value(0,1)));
      return {support:{uv,pointMm:tuple(hold(surface.Value(...uv)))},toPatchUv:[0,1].map(i=>[p[i]-a[i],q[i]-a[i],a[i]])};
    });
    const baseline=cad.measureVolume(stock);
    const {shape,report}=replaceCutWindow(cad,[stock,cutter,makePatch(4)],{carriers});
    hold(shape);
    assert.equal(report.strictValid,true);
    assert.equal(report.contactEdgeCount,4);
    assert.ok(report.maxGapMm<1e-8);
    assert.ok(Math.abs(cad.measureVolume(shape)-400.768)<1e-6);
    assert.throws(()=>replaceCutWindow(cad,[stock,cutter,makePatch(4.001)],{carriers}),
      error=>error.code==='WORKBENCH_WINDOW_INVALID'&&error.details.resolvedGapMm>error.details.toleranceMm&&
        error.details.segmentCount===4&&error.details.failedSegmentCount===4);
    assert.equal(cad.measureVolume(stock),baseline);
  }finally{close();}
});

test('height chart clipping preserves the exact backing with measured volume on both axes',()=>{
  const {hold,close}=scope(),oc=cad.getOC();
  try{
    const axis={knots:[0,2],multiplicities:[3,3],degree:2};
    const top=hold(buildSplineFace(cad,{u:axis,v:axis,poles:[0,1,2].map(i=>[0,1,2].map(j=>[i,j,i===1&&j===1?1.2:0]))}));
    const floor=hold(cad.makePolygon([[0,0,0],[0,2,0],[2,2,0],[2,0,0]]));
    const stock=hold(sewFaces({faces:[top,floor],makeSolid:true,tolerance:1e-7},cad));
    for (const params of [{axis:'X',keep:'lower',coordinateMm:1.75},{axis:'Y',keep:'upper',coordinateMm:.25}]){
      const {shape,report}=buildFlatBackClip(cad,stock,params);
      hold(shape);
      assert.equal(report.wallFaceCount,1);
      assert.equal(report.trimWireCount,1);
      assert.equal(report.baseZMm,0);
      assert.ok(Math.abs(report.removedBackingAreaMm2-.5)<1e-8);
      assert.ok(Math.abs(report.originalMass.volumeMm3-8/15)<1e-9);
      assert.ok(Math.abs(report.retainedMass.volumeMm3-.5104166666666666)<1e-9);
      assert.ok(hold(new oc.BRepCheck_Analyzer(shape.wrapped,true,false,true)).IsValid());
    }
    assert.throws(()=>buildFlatBackClip(cad,stock,{axis:'X',keep:'lower',coordinateMm:3}),
      {code:'WORKBENCH_FLAT_CLIP_INVALID'});
  }finally{close();}
});

test('flat-back grid can be clipped and measured as one closed workbench solid', async()=>{
  const points=Array.from({length:5},(_,i)=>Array.from({length:5},(_,j)=>{
    const x=-10+i*5, y=-10+j*5;
    return [x,y,5+2*Math.cos(x*.15)*Math.cos(y*.15)];
  }));
  const source=`defineWorkbench({apiVersion:1,fields(){return []},build(v,cad){
    const stock=cad.makeFlatBackSolid({points:${JSON.stringify(points)}});
    const clipped=cad.model('clipFlatBack',{axis:'X',coordinateMm:2,keep:'upper'},[stock]);
    cad.output({key:'main',shape:clipped});
  }});`;
  const {outputs:[{program}]}=await runWorkbenchScript({source,type:'build'});
  const solid=await buildWorkbenchProgram(cad,program,[],[]);
  try {
    const report=solid.workbenchReport.checks.find(row=>row.op==='clipFlatBack');
    const {hold,close}=scope();
    try {
      assert.ok(solid instanceof cad.Solid);
      assert.ok(hold(new oc.BRepCheck_Analyzer(solid.wrapped,true,false,true)).IsValid());
      assert.equal(report.faceCount,6);
      assert.ok(Math.abs(report.faceCoordinateMm-2)<1e-6);
      assert.ok(Math.abs(report.retainedBackingAreaMm2-160)<1e-6);
      assert.ok(report.removedVolumeMm3>0);
      assert.ok(Math.abs(cad.measureVolume(solid)-report.retainedMass.volumeMm3)<1e-3);
    } finally {close();}
  } finally {solid.delete();}
});

test('sewn petal pair distinguishes G1 from G2 on both sides',async()=>{
  const {readExample}=await import('../src/workbench/builtin-library.js');
  const {source}=readExample('example.petal-pair');
  for(const continuity of ['G1','G2','G2 保留中段']){
    const values={stage:'接一道谷',continuity};
    const {outputs:[{net}]}=await runWorkbenchScript({type:'build',source,values});
    const solid=buildBSplineSolid(cad,net);
    try{
      const [check]=solid.workbenchReport.checks;
      assert.equal(check.stations,501);
      assert.deepEqual(check.seams.map(s=>s.side),['before','after']);
      for(const s of check.seams){
        assert.ok(s.maxGapMm<1e-6 && s.maxNormalAngleDeg<.02);
        assert.ok(continuity==='G1'?s.maxCurvatureJumpPerMm>1:s.maxCurvatureJumpPerMm<1e-7);
      }
      const [profile]=check.profiles;
      const cuts=profile.sections.cuts;
      assert.equal(profile.sections.status,'sampled');
      assert.deepEqual(cuts.map(c=>c.offsetMm),[3.5,5,6.5]);
      assert.ok(cuts.every(c=>c.current.valleys===1&&c.current.peaks===0&&c.current.residualMm<1e-8));
      assert.ok(Math.abs(cuts[2].deltaZMm-(continuity==='G2'?-.115972603:0))<1e-6);
      assert.equal(profile.centerSamples,793);
      assert.equal(profile.curvatureSamples,2501);
      assert.ok(profile.maxAbsCurvaturePerMm>0);
      if(continuity==='G2'){
        assert.ok(profile.maxCenterDriftMm>.01 && profile.minCenterDeltaZMm<-.01);
      }else{
        assert.ok(profile.maxCenterDriftMm<1e-9);
      }
      if(continuity==='G2 保留中段'){
        assert.equal(profile.preserveCenter,true);
        const invalid=structuredClone(net);
        invalid.top.joins[0].continuity='G1';
        assert.throws(()=>buildBSplineSolid(cad,invalid),{code:'PARAM_SCHEMA_INVALID',path:'joins[0].preserveCenter'});
      }
      assert.equal(check.protectedRegions[1].samples,210);
      assert.ok(check.protectedRegions[1].maxDriftMm<1e-6);
    }finally{solid.delete();}
  }
});

test('horizontal ruled section witnesses are refined on the original face',async()=>{
  const {inspectRuledSections}=await import('../src/modeling/freeform/ruled-sections.js');
  const u={degree:3,knots:[0,1],multiplicities:[4,4]},v={degree:1,knots:[0,1],multiplicities:[2,2]};
  const poles=[[1,-.08],[-1/3,.14],[-1/3,-.14],[1,.08]].map(([x,y])=>[[x,y,0],[x,y,1]]);
  const face=buildSplineFace(cad,{u,v,poles});
  try{
    const report=inspectRuledSections(face,[.5,2],oc);
    assert.equal(report.crossingCount,1);
    assert.equal(report.sections[1].status,'outside');
    assert.equal(report.complete,false);
    const [hit]=report.sections[0].crossings;
    assert.ok(Math.abs(hit.uA-.2)<1e-7&&Math.abs(hit.uB-.8)<1e-7&&hit.residualMm<1e-9);
    assert.throws(()=>inspectRuledSections(face,[.5,.5],oc),{code:'PARAM_SCHEMA_INVALID'});
  }finally{face.delete();}
});

test('patch rim matching works on a copy, limits displacement and protects its middle',async()=>{
  const {matchPatchRims}=await import('../src/workbench/match-patch-rims.js');
  const {makeParameterSpline}=await import('../src/workbench/local-region.js');
  const {hold,close}=scope();
  try{
    const box=hold(cad.makeBox([0,0,0],[12,12,12]));
    const support=hold(oc.BRep_Tool.Surface(box.faces.map(hold)[0].wrapped));
    const poles=Array.from({length:4},(_,i)=>Array.from({length:10},(_,j)=>{
      const pt=tuple(hold(support.Value(i/3,j/9)));
      if(i===1&&j===0)pt[0]+=3e-6;
      return pt;
    }));
    const u={degree:3,knots:[0,1],multiplicities:[4,4]};
    const v={degree:3,knots:[0,1,2,3,4,5,6,7],multiplicities:[4,1,1,1,1,1,1,4]};
    const face=hold(buildSplineFace(cad,{poles,u,v})),before=face.serialize();
    const corners=[[0,0],[1,0],[1,1],[0,1]];
    const trims=corners.map((p,i)=>makeParameterSpline({poles:[p,corners[(i+1)%4]],
      axis:{degree:1,knots:[0,1],multiplicities:[2,2]}},oc,hold));
    const fit=(maxPoleShiftMm,vMaxEdge=2)=>matchPatchRims(cad,face,support,trims,{maxPoleShiftMm,vMinEdge:0,vMaxEdge},hold);
    assert.throws(()=>fit(1e-8),e=>e.code==='WORKBENCH_PATCH_INVALID'&&e.details.requiredMm>1e-8);
    assert.throws(()=>fit(1e-5,1),{code:'WORKBENCH_PATCH_INVALID'});
    const {patch,report}=fit(1e-5);
    assert.ok(report.rims[0].beforeGapMm>1e-6);
    assert.ok(report.rims.every(r=>r.afterGapMm<1e-9));
    assert.equal(report.rims[1].reversed,true);
    assert.deepEqual(report.protectedV,[3,4]);
    const a=hold(new oc.BRepAdaptor_Surface(face.wrapped,true)),b=hold(new oc.BRepAdaptor_Surface(patch.wrapped,true));
    for(const x of [.1,.5,.9])assert.ok(hold(a.Value(x,3.5)).Distance(hold(b.Value(x,3.5)))<1e-10);
    assert.equal(face.serialize(),before);
  }finally{close();}
});

test('workbench matches nonuniform rims and keeps strict shared-edge pcurves after pole shifts',async()=>{
  const kernel=new CadKernel(oc),{hold,close}=scope();
  const corners=[[4,4],[4,16],[16,16],[16,4]];
  const aperture=corners.map((point,i)=>({poles:[point,corners[(i+1)%4]],axis:{degree:1,knots:[0,1],multiplicities:[2,2]}}));
  const axis={degree:3,knots:Array.from({length:8},(_,i)=>i/7),multiplicities:[4,1,1,1,1,1,1,4]};
  try {
    const cases=[
      {offset:0,rimShifts:[0,0]},
      {offset:5e-9,rimShifts:[0,0]},
      ...[[5e-6,0],[1e-5,0],[3e-5,0],[5e-6,5e-6]].map(rimShifts=>({offset:0,rimShifts})),
    ];
    for(const {offset,rimShifts} of cases){
      const poles=Array.from({length:10},(_,i)=>Array.from({length:10},(_,j)=>{
        const shift=i>0&&i<9?(j===0?rimShifts[0]:j===9?rimShifts[1]:0):0;
        return [4+12*i/9,4+12*j/9,10+offset+shift];
      }));
      const params={support:{uv:[10,10],pointMm:[10,10,10]},aperture,
        matchRims:{vMinEdge:3,vMaxEdge:1,maxPoleShiftMm:.00005}};
      const source=`defineWorkbench({apiVersion:1,fields(){return []},build(v,cad){
        const stock=cad.model('box',{width:20,depth:20,height:10});
        const patch=cad.model('splineFace',${JSON.stringify({poles,u:axis,v:axis})});
        cad.output({key:'main',shape:cad.model('replaceFaceRegion',${JSON.stringify(params)},[stock,patch])});
      }});`;
      const {outputs:[{program}]}=await runWorkbenchScript({type:'build',source});
      const body=hold(await kernel.operation({op:'jsWorkbenchSolid',id:'rim-match',refs:[],params:{program}},new Map(),{}));
      const result=body.workbenchReport.checks.find(row=>row.op==='replaceFaceRegion');
      assert.equal(result.strictValid,true);
      assert.equal(result.contactEdgeCount,4);
      const moving=rimShifts.some(shift=>shift>0);
      assert.equal(body.solids.map(hold).length,1);
      assert.ok(hold(new oc.BRepCheck_Analyzer(body.wrapped,true,false,true)).IsValid());
      assert.ok(Math.abs(signedVolume(body,oc)-4000)<.005);
      for(const [i,rim] of result.rimMatch.rims.entries()){
        assert.ok(Math.abs(rim.poleBoundMm-rimShifts[i])<1e-10);
        assert.ok(Math.abs(rim.afterGapMm-offset)<1e-10);
      }
      if(moving){
        assert.ok(result.rimMatch.refinedUPoles>10);
        assert.ok(result.retainedPcurveRepairs.length>0);
        assert.ok(result.retainedPcurveRepairs.every(row=>row.afterGapMm<row.beforeGapMm&&row.afterGapMm<=row.edgeToleranceMm));
      }else{
        assert.equal(result.rimMatch.refinedUPoles,10);
        assert.equal(result.retainedPcurveRepairs,undefined);
      }
    }
  } finally {close();kernel.dispose();}
});

test('fixed bridge sections distinguish unavailable, partial and invalid requests',async()=>{
  const {readExample}=await import('../src/workbench/builtin-library.js');
  const {source}=readExample('example.petal-pair','2');
  const {outputs:[{net}]}=await runWorkbenchScript({type:'build',source,values:{stage:'接一道谷'}});
  const [join]=net.top.joins;
  assert.equal(join.sections,undefined);
  const measure=sections=>{
    const body=buildBSplineSolid(cad,{...net,top:{...net.top,joins:[{...join,sections}]}});
    try{return body.workbenchReport.checks[0].profiles[0].sections;}
    finally{body.delete();}
  };
  assert.equal(measure({angleDeg:216,offsetsMm:[0]}).reason,'V_NOT_MONOTONE');
  const result=measure({angleDeg:126,offsetsMm:[5,100]});
  assert.equal(result.status,'partial');
  assert.equal(result.cuts[1].reason,'OUTSIDE_COMMON_RANGE');
  assert.equal(result.cuts[1].deltaZMm,undefined);
  assert.throws(()=>measure({angleDeg:126,offsetsMm:[5,5]}),{code:'PARAM_SCHEMA_INVALID',path:'joins[0].sections'});
});

test('closed bridges preserve the root plane when one petal changes and require the last join',async()=>{
  const {readExample}=await import('../src/workbench/builtin-library.js');
  const {validateBridge}=await import('../src/workbench/grid-bridge.js');
  const {source}=readExample('example.free-flower','2');
  const {outputs:[{net}]}=await runWorkbenchScript({type:'build',source,values:{stage:'五瓣合面',curlA:.2}});
  const {grids,joins,capCenter}=net.top;
  assert.equal(grids.length,5);
  assert.equal(joins.length,5);
  assert.ok(joins.every(j=>j.continuity==='G2'));
  assert.deepEqual(capCenter,[0,0,2.71]);
  const body=buildBSplineSolid(cad,JSON.parse(JSON.stringify(net)));
  const faces=body.faces;
  try{
    assert.ok(body instanceof cad.Solid);
    assert.equal(faces.length,22);
    assert.equal(faces.filter(f=>f.geomType==='PLANE').length,2);
    const check=new oc.BRepCheck_Analyzer(body.wrapped,true,false,false);
    try{assert.ok(check.IsValid());}finally{check.delete();}
  }finally{faces.forEach(f=>f.delete());body.delete();}
  const options={grids,joins,capCenter,baseZ:net.wall.baseZ};
  const rejects=arg=>assert.throws(()=>validateBridge({...options,...arg},validateFlatBack),{code:'PARAM_SCHEMA_INVALID'});
  rejects({joins:joins.slice(1)});
  rejects({capCenter:[0,0,2]});
  rejects({capCenter:[50,50,2.71]});
  rejects({grids:grids.concat(grids),joins:joins.concat(joins)});
  const gap=structuredClone(grids);
  gap.at(-1).at(-1)[1][2]+=.005;
  rejects({grids:gap});
});

test('cap reliefs share one seat, reject overlapping, detached or raised rims and preserve a single backing',async()=>{
  const {readExample}=await import('../src/workbench/builtin-library.js');
  const {source}=readExample('example.free-flower','2');
  const {outputs:[{net}]}=await runWorkbenchScript({type:'build',source,values:{stage:'整花',curlA:.2}});
  const detail=net.top.capReliefs[0];
  const build=capReliefs=>buildBSplineSolid(cad,{wall:net.wall,top:{...net.top,capReliefs}});
  assert.equal(net.top.capReliefs.length,9);
  const body=build(net.top.capReliefs),faces=body.faces;
  try{
    assert.ok(body instanceof cad.Solid);
    assert.equal(faces.length,31);
    assert.equal(faces.filter(f=>f.geomType==='PLANE').length,2);
  }finally{faces.forEach(f=>f.delete());body.delete();}
  const shifted=dx=>{
    const move=([x,y,z])=>[x+dx,y,z];
    return {center:move(detail.center),rings:detail.rings.map(r=>r.map(move))};
  };
  assert.throws(()=>build([detail,shifted(.3)]),{code:'PARAM_SCHEMA_INVALID'});
  assert.throws(()=>build([shifted(5)]),{code:'PARAM_SCHEMA_INVALID'});
  const raised=shifted(0);
  raised.rings.at(-2)[2][2]+=.03;
  assert.throws(()=>build([raised]),{code:'PARAM_SCHEMA_INVALID',path:'capReliefs[0].rings'});
});

test('periodic trim correction keeps the space curve, tolerance and remote face fixed',async()=>{
  const {sewFaces}=await import('../src/surface-repair.js');
  const {matchPeriodicBoundary}=await import('../src/workbench/periodic-boundary.js');
  const {scope}=await import('../src/modeling/freeform/exact-input.js');
  const {hold,close}=scope();
  try{
    const arr=(T,v)=>{
      const a=hold(new T(1,v.length));
      v.forEach((x,i)=>a.SetValue(i+1,x));
      return a;
    };
    const poles=hold(new oc.NCollection_Array2_gp_Pnt(1,6,1,16));
    for(let i=1;i<=6;i++)for(let j=1;j<=16;j++){
      const angle=Math.PI*j/8;
      poles.SetValue(i,j,hold(new oc.gp_Pnt(2*Math.cos(angle),2*Math.sin(angle),i-1)));
    }
    const knots=v=>arr(oc.NCollection_Array1_double,v),mult=v=>arr(oc.NCollection_Array1_int,v);
    const surface=hold(new oc.Geom_BSplineSurface(poles,knots([0,1]),knots(Array.from({length:17},(_,i)=>i)),
      mult([6,6]),mult(Array(17).fill(1)),5,4,false,true));
    const wall=hold(cad.cast(hold(new oc.BRepBuilderAPI_MakeFace(surface,0,.8,0,16,1e-7)).Face()));
    const ends=[0,.8].map(u=>{
      const maker=hold(new oc.BRepBuilderAPI_MakeEdge(hold(surface.UIso(u))));
      return hold(cad.makeFace(hold(cad.assembleWire([hold(cad.cast(maker.Edge()))]))));
    });
    const source=hold(sewFaces({faces:[wall,...ends],makeSolid:true},cad));
    const face=source.faces.map(hold).find(f=>f.geomType==='BSPLINE_SURFACE');
    const support=hold(oc.BRep_Tool.Surface(face.wrapped)),p=hold(support.Pole(6,7));
    p.SetZ(p.Z()+6e-6);
    support.SetPole(6,7,p);
    const bytes=source.serialize();
    const opts={expectedEdges:1,halfWidthU:.125,maxShiftMm:8e-6};
    assert.throws(()=>matchPeriodicBoundary(cad,source,{...opts,maxShiftMm:1e-9}));
    const {shape,report}=matchPeriodicBoundary(cad,source,opts);
    hold(shape);
    assert.equal(report.strictValid,true);
    assert.equal(source.serialize(),bytes);
    const [item]=report.repairs;
    assert.ok(item.beforeGapMm>item.edgeToleranceMm&&item.afterGapMm<=item.edgeToleranceMm);
    assert.ok(item.maxPoleShiftMm<=opts.maxShiftMm);
    const fixed=shape.faces.map(hold).find(f=>f.geomType==='BSPLINE_SURFACE');
    const modified=hold(oc.BRep_Tool.Surface(fixed.wrapped));
    for(const t of [0,3,6,9,12,16]){
      assert.ok(hold(modified.Value(.25,t)).Distance(hold(support.Value(.25,t)))<1e-10);
    }
    assert.throws(()=>matchPeriodicBoundary(cad,shape,opts));
  }finally{close();}
});

test('cylinder through a ribbed spline blank retains its circular rim and passes strict checks',async()=>{
  const kernel=new CadKernel(oc),{hold,close}=scope();
  try{
    const rings=Array.from({length:18},(_,i)=>Array.from({length:128},(_,j)=>{
      const a=2*Math.PI*j/128,u=(i+1)/18,f=.5+.5*Math.cos(12*(a-Math.PI/2));
      const r=10.7+3.6*Math.sin(a)+1.25*Math.cos(2*a)+.9*(f-.5);
      return [-1.22*r*u*Math.cos(a),-r*u*Math.sin(a)+3.3,i?1.1+3*(1-u*u)+1.4*Math.sin(Math.PI*u)*f*f:4.1];
    }));
    const source="defineWorkbench({apiVersion:1,fields(){return []},build(v,cad){const stock=cad.makeRadialSolid("+
      JSON.stringify({center:[0,3.3,4.1],rings,baseZ:0})+
      ");const bit=cad.model('cylinder',{center:[0,7,-1],direction:[0,0,1],radius:1.25,height:10});"+
      "cad.output({key:'part',shape:cad.model('cut',{},[stock,bit])});}})";
    const {outputs:[{program}]}=await runWorkbenchScript({type:'build',source,values:{}});
    const shape=hold(await kernel.operation({op:'jsWorkbenchSolid',id:'test',refs:[],params:{program}},new Map(),{}));
    const check=shape.workbenchReport.checks.at(-1);
    assert.equal(check.strictValid,true);
    assert.equal(shape.solids.map(hold).length,1);
    assert.ok(hold(new oc.BRepCheck_Analyzer(shape.wrapped,true,false,true)).IsValid());
    const [rim]=check.rims;
    assert.ok(rim.beforeGapMm>rim.edgeToleranceMm&&rim.afterGapMm<1e-6);
    const edge=shape.edges.map(hold)[rim.edgeId],curve=hold(new oc.BRepAdaptor_Curve(edge.wrapped)),p=hold(new oc.gp_Pnt());
    assert.equal(oc.BRep_Tool.Tolerance(edge.wrapped),rim.edgeToleranceMm);
    for(let i=0;i<=1000;i++){
      curve.D0(curve.FirstParameter()+(curve.LastParameter()-curve.FirstParameter())*i/1000,p);
      assert.ok(Math.abs(Math.hypot(p.X(),p.Y()-7)-1.25)<1e-6);
    }
  }finally{close();kernel.dispose();}
});

test('coincident periodic seam cannot silently leave a radial window uncut',async()=>{
  const source=`defineWorkbench({apiVersion:1,fields(){return []},build(v,cad){
    const {cos,sin,PI}=Math;
    function blank(tool){
      const rings=Array.from({length:tool?5:24},(_,i)=>Array.from({length:120},(_,j)=>{
        const u=(i+1)/(tool?5:24),a=j*2*PI/120;
        const r=u*(tool?9.1*(1+.13*cos(3*a+.6)):16.4+2.05*cos(3*a)-.66*sin(6*a));
        const z=1.5+2.2*sin(PI*u)+2.6*u*(.4+.6*sin(PI*u))*(.5+.5*cos(3*a+4.6*(1-u)))+.55*u*sin(6*a+.7);
        return [1.06*r*cos(a),r*sin(a),tool?10:(i===0?1.8:z)];
      }));
      return cad.makeRadialSolid({center:[0,0,tool?10:1.8],rings,baseZ:tool?-1:0});
    }
    cad.output({key:'frame',shape:cad.model('cut',{},[blank(false),blank(true)])});
  }})`;
  const {outputs:[{program}]}=await runWorkbenchScript({type:'build',source,values:{}});
  const kernel=new CadKernel(oc),{hold,close}=scope();
  try{
    const shape=hold(await kernel.operation({op:'jsWorkbenchSolid',id:'test',refs:[],params:{program}},new Map(),{}));
    assert.ok(shape.workbenchReport.checks[0].removedVolumeMm3>1000);
    assert.equal(shape.faces.map(hold).length,4);
    assert.ok(hold(new oc.BRepCheck_Analyzer(shape.wrapped,true,false,true)).IsValid());
    const gauge=hold(cad.makeCylinder(5,12,[0,0,-2]));
    assert.equal(hold(shape.intersect(gauge)).solids.map(hold).length,0);
  }finally{close();kernel.dispose();}
});

test('same-parameter repair leaves the original cylinder and its spatial edges untouched by default',async()=>{
  const {repairCurveParameters}=await import('../src/workbench/repair-pcurve.js');
  const {scope}=await import('../src/modeling/freeform/exact-input.js');
  const {hold,close}=scope();
  try{
    const body=hold(cad.makeCylinder(3,6));
    const face=body.faces.map(hold).find(f=>f.geomType==='CYLINDRE'||f.geomType==='CYLINDER');
    const edge=face.edges.map(hold).find(e=>e.geomType==='CIRCLE');
    const trim=hold(new oc.BRepAdaptor_Curve2d(edge.wrapped,face.wrapped));
    hold(trim.Curve()).Translate(hold(new oc.gp_Vec2d(.00001,0)));
    const strict=s=>hold(new oc.BRepCheck_Analyzer(s.wrapped,true,false,true)).IsValid();
    assert.equal(strict(body),false);
    const {calculateSurfaceAnalysis}=await import('../src/modeling/freeform/surface-analysis.js');
    const audit=(shape,args={})=>calculateSurfaceAnalysis(shape,{mode:'edgeAudit',bodyId:'source',...args},cad);
    const original=body.serialize();
    const failed=audit(body);
    assert.equal(failed.strictValid,false);
    assert.ok(failed.overruns.length>0);
    assert.equal(failed.samples.length,failed.overruns.length);
    const {edgeId,gapMm,toleranceMm}=failed.overruns[0];
    assert.ok(gapMm>toleranceMm);
    assert.ok(audit(body,{edgeId}).uses.some(x=>x.status==='over'));
    assert.throws(()=>audit(body,{samples:2}),{code:'PARAM_SCHEMA_INVALID'});
    assert.equal(original,body.serialize());
    const wrapped=hold(cad.makeCompound([cad.deserializeShape(original)])),savedWrapper=wrapped.serialize();
    const repaired=hold(repairCurveParameters(cad,wrapped).shape);
    assert.ok(strict(repaired));
    assert.equal(wrapped.serialize(),savedWrapper);
    assert.equal(repaired.solids.map(hold).length,1);
    assert.equal(body.serialize(),original);
    const {shape,report}=repairCurveParameters(cad,body);
    hold(shape);
    assert.equal(strict(shape),true);
    const passed=audit(shape);
    assert.equal(passed.strictValid,true);
    assert.equal(passed.overruns.length,0);
    assert.equal(passed.checkedUses,0);
    assert.equal(report.adjustedEdgeCount,0);
    assert.equal(report.maxPoleShiftMm,0);
    assert.equal(body.serialize(),original);
    assert.ok(Math.abs(cad.measureVolume(shape)-54*Math.PI)<1e-7);
    assert.throws(()=>repairCurveParameters(cad,body,{maxEdgeShiftMm:1}),{code:'WORKBENCH_PCURVE_REPAIR_FAILED'});
  }finally{close();}
});

test('workbench prefix reuse reruns the gauge, restores after rejection and invalidates on source or upstream edit',async()=>{
  const kernel=new CadKernel(cad.getOC());
  const run=async program=>{
    const doc=makeProject(program);
    await kernel.rebuild(doc,{headless:true});
    return kernel.activeShape('output').workbenchReport;
  };
  try{
    const base=await planModel(1.1);
    assert.equal((await run(base)).reusedSteps,0);
    const check=structuredClone(base);
    const gauge=check.nodes.find(n=>n.op==='cylinder');
    gauge.params.radius=3.2;
    const hot=await run(check);
    assert.equal(hot.reusedSteps,4);
    assert.equal(hot.checks.at(-1).overlapMm3,0);
    const prior=kernel.activeShape('output').serialize();
    gauge.params.radius=4.2;
    await assert.rejects(run(check),{code:'WORKBENCH_CLEARANCE_FAILED'});
    assert.equal(kernel.activeShape('output').serialize(),prior);
    gauge.params.radius=3.1;
    assert.equal((await run(check)).reusedSteps,4);
    const update=await planModel(1.25);
    assert.equal((await run(update)).reusedSteps,0);
    const newSource=makeProject(update);
    newSource.features[0].params.width=11;
    await kernel.rebuild(newSource,{headless:true});
    assert.equal(kernel.activeShape('output').workbenchReport.reusedSteps,0);
  }finally{kernel.dispose();}
});
