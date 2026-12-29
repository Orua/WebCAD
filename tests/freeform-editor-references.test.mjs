import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import * as cad from 'replicad';
import init from 'replicad-opencascadejs';
import { CadKernel } from '../src/cad-kernel.js';
import { applyReferenceUpdates } from '../src/apply-reference-updates.js';
import { patchDocumentParameters } from '../src/named-parameters.js';
import { encodeProjectV4, decodeProject } from '../src/project-container.js';
import {
  captureFeatureReferences, featureReferencesCover, rebindFeatureReferences, supportedReferencePaths,
} from '../src/modeling/feature-references/feature.js';
import {
  captureTopologySelection, inspectReferenceGeometry, resolveTopologySelection,
} from '../src/modeling/feature-references/geometry.js';
import { SUBD_EXAMPLE } from '../src/subd-contract.js';
import {createReferenceSystem,resolvePlacement} from '../src/work-frame.js';
import {normalizeOperationParams} from '../src/operation-registry.js';

const oc = await init({ wasmBinary: fs.readFileSync(new URL('../node_modules/replicad-opencascadejs/dist/replicad_single.wasm', import.meta.url)) });
const documentFor = features => ({ version: 2, features, imports: {} });
const feature = (id, op, params, refs = []) => ({ id, op, params, refs });
const near = (a, b, tolerance = 1e-5) => Math.abs(a - b) <= tolerance;
const topFront = 'full-line:0:plane:1:min|plane:2:max';
const getRole = (geometry, table, role) => {
  const items = geometry[table].filter(item => item.role === role);
  assert.equal(items.length, 1, role);
  return items[0];
};
const capture = (geometry, operation) => captureFeatureReferences(geometry, {
  sourceFeatureId: operation.refs[0], params: operation.params, paths: supportedReferencePaths(operation),
});
const bind = (geometry, operation, references) => rebindFeatureReferences(geometry, references, {
  sourceFeatureId: operation.refs[0], params: operation.params,
});

test('a single Gordon support keeps its trim, wall and isocurve through guide and bore edits',async()=>{
  const kernel=new CadKernel(oc),cold=new CadKernel(oc),referenceSystem=createReferenceSystem();
  const wire=(id,entity)=>feature(id,'sketchProfile',normalizeOperationParams('sketchProfile',{
    profileVersion:1,output:'wire',entities:[{id:'edge',...entity}],loops:[],regions:[],
    chains:[{id:'path',edges:[{entityId:'edge',reversed:false}]}]}));
  const arcs=[1.6,-1.2,2.5].map((rise,i)=>{
    const arc=wire('u'+i,{type:'arc3',startMm:[-8,0],midMm:[0,rise],endMm:[8,0]});
    const q=Math.SQRT1_2;
    return {...arc,semanticsVersion:2,placement:resolvePlacement({version:1,frame:{
      kind:'snapshot',origin:[0,[0,3,12][i],0],quaternion:[q,0,0,q]},sourceAnchor:{kind:'model-origin'}},
    referenceSystem,arc.op,arc.params)};
  });
  const rails=[-8,8].map((x,i)=>wire('v'+i,{type:'line',startMm:[x,0],endMm:[x,12]}));
  const edge=refIndex=>({refIndex,edgeId:0});
  const gordon=feature('form','gordonSurface',normalizeOperationParams('gordonSurface',{
    uEdges:[0,1,2].map(edge),vEdges:[3,4].map(edge),closedU:false,closedV:false,
    toleranceMm:.001,weightMode:'homogeneous'}),[...arcs,...rails].map(f=>f.id));
  const doc={version:4,documentId:'gordon',referenceSystem,imports:{},binaryAssets:{},features:[
    ...arcs,...rails,gordon,feature('tool','cylinder',{radius:1.4,height:14}),
    feature('move','transform',{x:0,y:6,z:-6},['tool']),
    feature('trim','surfaceTrim',{faceId:0,mode:'cut'},['form','move']),
    feature('wall','thickenFace',{faceId:0,thickness:.2},['trim']),
    feature('iso','isoCurve',normalizeOperationParams('isoCurve',{target:{refIndex:0,faceId:0},axis:'U',positions:[.5]}),['trim'])]};
  const commit=async(engine,d)=>{
    const r=await engine.rebuild(d,{headless:true,captureReferences:true});
    const next=applyReferenceUpdates(d,r.referenceUpdates);
    engine.adoptHistorySignature(next);
    return next;
  };
  const changed=(d,id,fn)=>{const next=structuredClone(d);fn(next.features.find(f=>f.id===id));return next;};
  try{
    const baseline=await commit(kernel,doc);
    for(const f of baseline.features.slice(-3))assert.match(f.topologyReferences.bindings[0].selection.anchors[0].role,/^gordon-sheet:/);
    const legacy=structuredClone(baseline);
    for(const f of legacy.features.slice(-3))f.topologyReferences.bindings[0].selection.anchors[0].role=null;
    const restored=await commit(cold,await decodeProject(encodeProjectV4(legacy)));
    for(const [engine,d] of [[kernel,baseline],[cold,restored]]){
      for(const [id,edit,volume] of [
        ['u1',f=>f.params.entities[0].midMm[1]=-2.2,43.528295],
        ['tool',f=>f.params.radius=2.15,39.261143],
      ]){
        await commit(engine,changed(d,id,edit));
        const wall=engine.shapes.get('wall'),wires=engine.shapes.get('trim').wires;
        try{
          assert.ok(near(engine.exactMassProperties(wall,1).volume,volume));
          assert.equal(wires.length,2);
          assert.ok(wires.every(wire=>oc.BRep_Tool.IsClosed(wire.wrapped)));
          assert.deepEqual(engine.shapes.get('iso').freeformReport.segments,[2]);
        }finally{wires.forEach(w=>w.delete());}
        await commit(engine,d);
      }
    }
    const replacement=changed(baseline,'tool',f=>f.id='other');
    replacement.features.find(f=>f.id==='move').refs[0]='other';
    for(const bad of [replacement,changed(baseline,'move',f=>f.params.x=7.5),
      changed(baseline,'trim',f=>f.params.mode='intersect'),changed(baseline,'u0',f=>f.params.entities[0].midMm[1]=2.1)]){
      const wall=kernel.shapes.get('wall');
      await assert.rejects(commit(kernel,bad),{code:'STALE_REFERENCE'});
      assert.equal(kernel.shapes.get('wall'),wall);
    }
  }finally{kernel.dispose();cold.dispose();}
});

test('a circular cut rim follows its cylinder across moves and exact exchanges, never a replacement cutter',async()=>{
  const kernel=new CadKernel(oc),cold=new CadKernel(oc),frame=createReferenceSystem();
  const tool=(id,x,mode)=>{
    if(mode)return [feature('raw-'+id,'cylinder',{radius:1,height:8}),
      feature(id,mode,{x,y:4,z:-1},['raw-'+id])];
    const p={radius:1,height:8};
    return {...feature(id,'cylinder',p),placement:resolvePlacement({version:1,frame:{
      kind:'snapshot',origin:[x,4,-1],quaternion:[0,0,0,1]},sourceAnchor:{kind:'model-origin'}},frame,'cylinder',p)};
  };
  const stock=feature('stock','box',{width:24,depth:8,height:6});
  const plan=(tools,finish)=>({...documentFor([stock,...tools.flat(),feature('holes','cut',{},['stock',...tools.map(t=>Array.isArray(t)?t.at(-1).id:t.id)]),
    ...(finish?[finish]:[])]),referenceSystem:frame,version:4});
  const commit=async(doc,engine=kernel)=>{
    const result=await engine.rebuild(doc,{headless:true,captureReferences:true});
    const accepted=applyReferenceUpdates(doc,result.referenceUpdates);
    engine.adoptHistorySignature(accepted);
    return accepted;
  };
  const rim=(engine,id,x,radius,z=6)=>{
    const edges=engine.shapes.get(id).edges;
    try{return edges.flatMap((edge,i)=>{
      if(edge.geomType!=='CIRCLE')return [];
      const props=cad.measureShapeLinearProperties(edge);
      try{const [a,b,c]=props.centerOfMass;
        return near(a,x)&&near(b,4)&&near(c,z)&&near(props.length,2*Math.PI*radius)?[i]:[];
      }finally{props.delete();}
    });}finally{edges.forEach(e=>e.delete());}
  };
  try{
    for(const [pair,mode] of [[false],[true],[true,'transform'],[true,'copy']]){
      const start=pair?[tool('a',5,mode),tool('b',19,mode)]:[tool('a',5)];
      await commit(plan(start));
      const edgeIds=rim(kernel,'holes',5,1);
      assert.equal(edgeIds.length,1);
      const finish=feature('finish','chamfer',{distance:.25,edgeIds},['holes']);
      const original=await commit(plan(start,finish));
      const picked=original.features.at(-1);
      const x=pair?19:9;
      const moved=await commit(plan(pair?[tool('a',x,mode),tool('b',5,mode)]:[tool('a',x)],picked));
      await commit(await decodeProject(encodeProjectV4(moved)),cold);
      for(const engine of [kernel,cold]){
        assert.equal(rim(engine,'finish',x,1.25).length,1);
        assert.equal(rim(engine,'finish',x,1,0).length,1);
        assert.equal(rim(engine,'finish',5,1).length,Number(pair));
        assert.equal(rim(engine,'finish',5,1.25).length,0);
      }
      const prior=kernel.activeShape('finish');
      if(mode){
        const replacement=tool('a',x,mode);
        replacement[0].id='replacement';
        replacement[1].refs=['replacement'];
        await assert.rejects(commit(plan([replacement,tool('b',5,mode)],picked)),{code:'STALE_REFERENCE'});
        assert.equal(kernel.activeShape('finish'),prior);
      }
      await assert.rejects(commit(plan([tool('b',5)],picked)),{code:'STALE_REFERENCE'});
      assert.equal(kernel.activeShape('finish'),prior);
    }
  }finally{kernel.dispose();cold.dispose();}
});

function rectangularSketch(width, start = 0) {
  const order = ['bottom', 'right', 'top', 'left'];
  const corners = [[0, 0], [width, 0], [width, 28], [0, 28]];
  return feature('sketch', 'sketchProfile', {
    profileVersion: 1,
    entities: order.map((id, i) => ({ id, type: 'line', startMm: corners[i], endMm: corners[(i + 1) % 4] })),
    loops: [{ id: 'outer', edges: [...order.slice(start), ...order.slice(0, start)].map(entityId => ({ entityId, reversed: false })) }],
    regions: [{ id: 'region', outerLoopId: 'outer', holeLoopIds: [] }],
    output: 'face',
  });
}

test('a real rectangular sketch edit remaps its indexed drilling face and selected upper chamfer edge', async () => {
  const kernel = new CadKernel(oc);
  try {
    const extrusion = feature('plate', 'profileExtrude', { operation: 'newBody', extent: 'distance', direction: 1, distanceMm: 8 }, ['sketch']);
    const original = [rectangularSketch(40), extrusion];
    await kernel.rebuild(documentFor(original));
    const plate = inspectReferenceGeometry(kernel.shapes.get('plate'), cad);
    const top = getRole(plate, 'faces', 'plane:2:max');
    const drilling = feature('drilled', 'faceHole', { faceId: top.id, point: [8, 8, 8], radius: 2, through: true }, ['plate']);
    const faceReferences = capture(plate, drilling);
    await kernel.rebuild(documentFor([...original, drilling]));

    const drilled = inspectReferenceGeometry(kernel.shapes.get('drilled'), cad);
    const selected = getRole(drilled, 'edges', topFront);
    const bore = getRole(drilled, 'edges', 'bore-rim:plane:2:max:8,8');
    const chamfer = feature('beveled', 'chamfer', { edgeIds: [selected.id], distance: 0.8 }, ['drilled']);
    const edgeReferences = JSON.parse(JSON.stringify(capture(drilled, chamfer)));
    assert.ok(featureReferencesCover(chamfer, edgeReferences));
    const selection = captureTopologySelection(drilled, { sourceFeatureId: 'drilled', kind: 'edge', ids: [selected.id] });
    const boreSelection = captureTopologySelection(drilled, { sourceFeatureId: 'drilled', kind: 'edge', ids: [bore.id] });
    const baseline = (await kernel.rebuild(documentFor([...original, drilling, chamfer]))).bodies.find(body => body.id === 'beveled');
    assert.equal(baseline.solidCount, 1);

    const updated = [rectangularSketch(46, 2), extrusion];
    await kernel.rebuild(documentFor(updated));
    const changedPlate = inspectReferenceGeometry(kernel.shapes.get('plate'), cad);
    const reboundDrilling = bind(changedPlate, drilling, faceReferences);
    assert.equal(reboundDrilling.params.faceId, getRole(changedPlate, 'faces', 'plane:2:max').id);
    assert.equal(reboundDrilling.bindings[0].method, 'unique-role');
    assert.deepEqual(reboundDrilling.params.point, drilling.params.point);
    const editedDrilling = { ...drilling, params: { ...reboundDrilling.params, radius: 2.5 } };
    const updatedFeatures = [...updated, editedDrilling];
    const beforeChamfer = (await kernel.rebuild(documentFor(updatedFeatures))).bodies.find(body => body.id === 'drilled');
    const changedDrill = inspectReferenceGeometry(kernel.shapes.get('drilled'), cad);
    const reboundChamfer = bind(changedDrill, chamfer, edgeReferences);
    const newEdgeId = reboundChamfer.params.edgeIds[0];
    assert.equal(newEdgeId, getRole(changedDrill, 'edges', topFront).id);
    assert.notEqual(newEdgeId, selected.id, 'real OC changed the enumeration after rotating the closed sketch loop');
    assert.equal(reboundChamfer.bindings[0].method, 'unique-role');
    assert.deepEqual(resolveTopologySelection(changedDrill, selection, { sourceFeatureId: 'drilled' }).ids, [newEdgeId]);
    assert.equal(resolveTopologySelection(changedDrill, boreSelection, { sourceFeatureId: 'drilled' }).bindings[0].method, 'unique-role');
    assert.deepEqual(chamfer.params.edgeIds, [selected.id], 'persisted source selectors stay immutable');

    const result = await kernel.rebuild(documentFor([...updatedFeatures, { ...chamfer, params: reboundChamfer.params }]));
    const body = result.bodies.find(item => item.id === 'beveled');
    assert.equal(body.solidCount, 1);
    assert.ok(near(beforeChamfer.volume - body.volume, 0.5 * 0.8 ** 2 * 46, 1e-4));
    const planes = (await kernel.queryGeometry('beveled', 'face', { surfaceType: 'plane' })).items;
    const sloped = planes.filter(row => near(row.center[1], 0.4) && near(row.center[2], 7.6)
      && near(row.normal[1], -Math.SQRT1_2) && near(row.normal[2], Math.SQRT1_2));
    assert.equal(sloped.length, 1, 'actual bevel remains at the selected front upper edge');

    const clippingHole = { ...editedDrilling, params: { ...editedDrilling.params, point: [8, 1, 8] } };
    await kernel.rebuild(documentFor([...updated, clippingHole]));
    const clipped = inspectReferenceGeometry(kernel.shapes.get('drilled'), cad);
    assert.throws(() => bind(clipped, chamfer, edgeReferences), error =>
      error.code === 'STALE_REFERENCE' && error.details.reason === 'missing' && error.recoveryAction === 'RESELECT_TOPOLOGY');
    console.log(JSON.stringify({ solidCount: body.solidCount, oldEdge: selected.id, newEdge: newEdgeId,
      originalVolumeMm3: baseline.volume, editedVolumeMm3: body.volume, bevelRemovedMm3: beforeChamfer.volume - body.volume }));
  } finally { kernel.dispose(); }
});

test('real BRep duplicate geometry remains ambiguous regardless of saved index', () => {
  const kernel = new CadKernel(oc);
  const source = cad.makeBox([0, 0, 0], [16, 10, 6]);
  const left = cad.makeBox([0, 0, 0], [16, 10, 6]);
  const right = cad.makeBox([0, 0, 0], [16, 10, 6]);
  const coincident = cad.makeCompound([left, right]);
  const restored = cad.deserializeShape(source.serialize());
  try {
    const before = inspectReferenceGeometry(source, cad), after = inspectReferenceGeometry(coincident, cad);
    const edge = getRole(before, 'edges', topFront);
    const record = captureTopologySelection(before, { sourceFeatureId: 'source', kind: 'edge', ids: [edge.id] });
    assert.equal(resolveTopologySelection(inspectReferenceGeometry(restored, cad), record, { sourceFeatureId: 'source' }).bindings[0].method, 'exact');
    assert.throws(() => resolveTopologySelection(after, record, { sourceFeatureId: 'source' }), error =>
      error.code === 'STALE_REFERENCE' && error.details.reason === 'ambiguous' && error.details.candidateIds.length === 2);
    assert.throws(() => resolveTopologySelection(before, record, { sourceFeatureId: 'other' }), error =>
      error.code === 'STALE_REFERENCE' && error.details.reason === 'source');
  } finally {
    [restored, coincident, left, right, source].forEach(shape => shape.delete());
    kernel.dispose();
  }
});

test('feature selector coverage rejects unsupported scopes, sources and incomplete records', () => {
  const operation = feature('bevel', 'chamfer', { edgeIds: [4, 9], distance: 0.8 }, ['hole']);
  assert.deepEqual(supportedReferencePaths(operation), [['edgeIds', 0], ['edgeIds', 1]]);
  assert.equal(supportedReferencePaths({ ...operation, refs: ['hole', 'another'] }), null);
  assert.equal(supportedReferencePaths({ ...operation, params: { ...operation.params, faceIds: [1] } }), null);
  assert.equal(supportedReferencePaths({ ...operation, params: { ...operation.params, selector: { edgeIds: [2] } } }), null);
  assert.equal(supportedReferencePaths({ ...operation, params: { ...operation.params, nested: { neutralFaceId: 4 } } }), null);
  assert.equal(featureReferencesCover(operation, { version: 1, sourceFeatureId: 'hole', bindings: [] }), false);
});

test('bounded fillet, split surface, on-surface curve and badge follow a named width after cold reopen',async()=>{
  const kernel=new CadKernel(oc);
  const cold=new CadKernel(oc);
  const stock=feature('stock','box',{width:30,depth:20,height:12});
  const source={version:4,documentId:'named-width',imports:{},binaryAssets:{},features:[stock]};
  async function commit(instance,doc){
    const result=await instance.rebuild(doc,{captureReferences:true});
    const accepted=applyReferenceUpdates(doc,result.referenceUpdates);
    instance.adoptHistorySignature(accepted);
    return {accepted,result};
  }
  try{
    await commit(kernel,source);
    const faces=(await kernel.queryGeometry('stock','face',{})).items;
    const top=faces.find(row=>near(row.center[2],12)).topologyId;
    const bottom=faces.find(row=>near(row.center[2],0)).topologyId;
    const edges=(await kernel.queryGeometry('stock','edge',{})).items;
    const edge=edges.find(row=>near(row.midpoint[2],12)).topologyId;
    const cases=[
      ['boundedFillet',{edgeIds:[edge],protectedFaceIds:[bottom],radius:2,segments:[{from:.15,to:.85}],
        radiusStations:[[0,0],[.5,2],[1,0]]},[['edgeIds',0],['protectedFaceIds',0]]],
      ['splitSurface',{target:{refIndex:0,faceId:top},axis:'U',positions:[.5]},[['target','faceId']]],
      ['curveOnSurface',{target:{refIndex:0,faceId:top},shortestU:false,uvPoints:[[.2,.2],[.8,.2],[.5,.8]],closed:true},
        [['target','faceId']]],
      ['badge',{faceId:top,thicknessMm:2},[['faceId']]],
    ];
    for(const [op,params,paths] of cases){
      const legacy={...source,documentId:op,features:[stock,feature('picked',op,params,['stock'])]};
      const original=patchDocumentParameters(legacy,{parameters:{w:{value:30,unit:'mm'}},bindings:{stock:{width:'w'}}});
      assert.throws(()=>patchDocumentParameters(original,{parameters:{w:{value:40,unit:'mm'}}}),
        {code:'UNSAFE_LEGACY_REFERENCE'});
      const {accepted:captured}=await commit(kernel,original);
      const downstream=captured.features[1];
      assert.ok(featureReferencesCover(downstream,downstream.topologyReferences),op);
      assert.deepEqual(downstream.topologyReferences.bindings.map(row=>row.path),paths);

      const reopened=await decodeProject(encodeProjectV4(original));
      const {accepted:restored}=await commit(cold,reopened);
      await kernel.rebuild(original);
      const baked=kernel.bakeProject(original,{thresholdMs:0}).document;
      assert.ok(baked.features.every(row=>row.compiledCheckpoint),op);
      const saved=await decodeProject(encodeProjectV4(baked));
      const {accepted:retained,result:openResult}=await commit(kernel,saved);
      assert.deepEqual(openResult.compiledReuse,['stock','picked'],op);
      assert.ok(featureReferencesCover(retained.features[1],retained.features[1].topologyReferences),op);
      const adjusted=patchDocumentParameters(restored,{parameters:{w:{value:40,unit:'mm'}}});
      const {result,accepted}=await commit(cold,adjusted);
      assert.equal(accepted.features[0].params.width,40,op);
      assert.ok(result.bodies.some(row=>row.id==='picked'),op);
      const referenceUpdate=result.referenceUpdates.find(row=>row.featureId==='picked');
      assert.deepEqual(referenceUpdate.bindings.map(row=>row.path),paths,op);
      assert.ok(referenceUpdate.bindings.some(row=>row.method==='unique-role'),op);
    }
  }finally{cold.dispose();kernel.dispose();}
});

test('a SubD cage can be edited upstream of a coordinate-defined bore without an invented face binding', async () => {
  const kernel = new CadKernel(oc);
  try {
    const subd = feature('cage', 'subdBody', structuredClone(SUBD_EXAMPLE));
    const hole = feature('bore', 'hole', { x: 0, y: 0, z: -15, radius: 1, depth: 30, axis: 'Z', direction: 1 }, ['cage']);
    assert.equal(supportedReferencePaths(hole), null);
    const original = (await kernel.rebuild(documentFor([subd, hole]))).bodies.find(body => body.id === 'bore');
    const edited = structuredClone(subd);
    edited.params.cage.vertices[6][2] += 0.4;
    const rebuilt = (await kernel.rebuild(documentFor([edited, hole]))).bodies.find(body => body.id === 'bore');
    assert.equal(rebuilt.solidCount, 1);
    assert.ok(rebuilt.volume > original.volume);
    const bores = (await kernel.queryGeometry('bore', 'face', { surfaceType: 'cylinder' })).items;
    assert.ok(bores.some(item => near(item.cylinder.radiusMm, 1) && near(item.cylinder.origin[0], 0) && near(item.cylinder.origin[1], 0)));
  } finally { kernel.dispose(); }
});
