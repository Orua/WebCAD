import assert from 'node:assert/strict';
import test from 'node:test';
import * as cad from 'replicad';
import { applyReferenceUpdates } from '../../src/apply-reference-updates.js';
import { CadKernel } from '../../src/cad-kernel.js';
import { assertHistoryEditSafe } from '../../src/history-edit-safety.js';
import { inspectReferenceGeometry } from '../../src/modeling/feature-references/geometry.js';
import { patchDocumentParameters } from '../../src/named-parameters.js';
import { decodeProject, encodeProjectV4 } from '../../src/project-container.js';
import { createKernel, measureExact } from '../freeform-exchange.mjs';
import { runWorkbenchScript } from '../../src/workbench/runtime.js';

const feature = (id, op, params, refs = []) => ({ id, op, params, refs });
const stock = (width = 30, depth = 20, height = 12) => feature('stock', 'box', { width, depth, height });
const documentFor = features => ({ version: 2, features, imports: {} });
const mm = value => ({ value, unit: 'mm' });
const change = (doc, width) => patchDocumentParameters(doc, { parameters: { w: mm(width) } });
const setUp = (doc, width) => patchDocumentParameters(doc, { parameters: { w: mm(width) }, bindings: { stock: { width: 'w' } } });
const geometry = (kernel, id = 'stock') => inspectReferenceGeometry(kernel.shapes.get(id), cad);
const top = (kernel, id = 'stock') => geometry(kernel, id).faces.find(f => f.normal?.[2] === 1 && Math.abs(f.center[2] - 12) < 1e-6);
const near = (value, expected) => assert.ok(Math.abs(value - expected) < 1e-5, `${value} versus ${expected}`);

async function commit(kernel, doc) {
  const result = await kernel.rebuild(doc, { captureReferences: true });
  const accepted = applyReferenceUpdates(doc, result.referenceUpdates);
  kernel.adoptHistorySignature(accepted);
  return accepted;
}


// Compare edits against an independently built final solid, including the
// operation on its intended face/edge. A valid but misplaced cut is a failure.
async function checkRebuild(recipe, from, to) {
  const kernel = await createKernel();
  try {
    const initial = await commit(kernel, documentFor(recipe(from)));
    const edited = structuredClone(initial);
    const goal = recipe(to);
    for (const [i, feature] of goal.slice(0,-1).entries()) edited.features[i].params = feature.params;
    assertHistoryEditSafe(initial, edited);
    await commit(kernel, edited);
    const result = measureExact(kernel, kernel.activeShape('finish'));
    assert.ok(result.valid && result.closed && result.solidCount === 1);
    const fresh = await createKernel();
    try {
      await commit(fresh, documentFor(goal));
      const expected = measureExact(fresh, fresh.activeShape('finish'));
      near(result.volume, expected.volume);
      assert.equal(result.faceCount, expected.faceCount);
    } finally { fresh.dispose(); }
  } finally { kernel.dispose(); }
}

for (const operation of ['shell', 'faceGroove']) test('constrained prism top follows radius for ' + operation, async () => {
  const ids = ['bottom','right','top','left'], vertices = [[0,0],[30,0],[30,20],[0,20]];
  const profile = {profileVersion:1,output:'face',
    entities:[...ids.map((id,i)=>({id,type:'line',startMm:vertices[i],endMm:vertices[(i+1)%4]})),
      {id:'guide',type:'circle',centerMm:[0,0],diameterMm:72.1110255,construction:true}],
    loops:[{id:'outer',edges:ids.map(entityId=>({entityId,reversed:false}))}],
    regions:[{id:'r1',outerLoopId:'outer',holeLoopIds:[]}]};
  await checkRebuild(radiusMm=>[
    feature('sketch','sketchProfile',profile),
    feature('constraints','profileConstraints',{constraints:[
      {type:'fixEntity',entityId:'bottom'},{type:'fixEntity',entityId:'left'},
      {type:'fixPoint',point:{entityId:'guide',point:'center'},positionMm:[0,0]},
      {type:'vertical',entityId:'right'},{type:'pointOnCircle',point:{entityId:'right',point:'end'},entityId:'guide'},
      {type:'radius',entityId:'guide',radiusMm}]},['sketch']),
    feature('extrusion','profileExtrude',{operation:'newBody',extent:'distance',distanceMm:18,direction:1},['constraints']),
    feature('finish',operation,operation==='shell'?{thickness:2.5,faceIds:[5]}:
      {faceId:5,lengthMm:8,widthMm:3,depthMm:1.5},['extrusion'])
  ],36.05551275,40);
});

const edgeCut = (id,op,edge,source,size=1)=>feature(id,op,
  {...(op==='fillet'?{radius:size}:{distance:size}),edgeIds:[edge]},[source]);

for (const first of ['chamfer','fillet']) for (const second of ['chamfer','fillet']) {
  test('shortened top edge after ' + first + ' retains ' + second, async () => {
    await checkRebuild(height=>[stock(30,20,height),edgeCut('corner',first,2,'stock'),
      edgeCut('finish',second,0,'corner')],12,16);
  });
}

for (const operation of ['faceGroove','relief']) test('mixed union base remains selected for ' + operation, async () => {
  const params = operation==='faceGroove'?{lengthMm:10,widthMm:3,depthMm:1}:{
    sizeXMm:10,sizeYMm:10,reliefHeightMm:1,
    values:[[0,0,0,0,0],[0,.4,.8,.4,0],[0,.8,1,.8,0],[0,.4,.8,.4,0],[0,0,0,0,0]],
    machiningIntent:{version:1,requestedGeometry:'continuousRelief',sourceInterpretation:'authoredHeightMap',userIntentEvidence:'height map test'}};
  await checkRebuild(width=>[
    feature('surface','surfaceFill',{boundary:{kind:'points',curve:'smooth',points:[[-11,-11,8],[11,-11,8],[11,11,8],[-11,11,8]]},
      points:[[0,0,12]],output:{kind:'surface'}}),
    feature('raised','thickenFace',{faceId:0,thickness:3},['surface']),
    feature('block','box',{width,depth:28,height:9.5}),feature('stock','transform',{x:-14,y:-14},['block']),
    feature('joined','union',{},['stock','raised']),
    feature('finish',operation,{faceId:width===28?7:5,...params},['joined'])
  ],28,34);
});

for(const operation of ['chamfer','fillet']) test('loft flange rim retains ' + operation,async()=>{
  const disc = (id,diameterMm)=>feature(id,'sketchProfile',{profileVersion:1,output:'face',
    entities:[{id:'c',type:'circle',centerMm:[0,0],diameterMm}],
    loops:[{id:'outer',edges:[{entityId:'c',reversed:false}]}],regions:[{id:'r1',outerLoopId:'outer',holeLoopIds:[]}]});
  await checkRebuild(radius=>[
    disc('base',30),disc('middle',22),disc('end',16),
    feature('middleZ','transform',{z:18},['middle']),feature('endZ','transform',{z:32},['end']),
    feature('loft','profileLoft',{operation:'newBody',ruled:false},['base','middleZ','endZ']),
    feature('flange','cylinder',{radius,height:4}),feature('joined','union',{},['loft','flange']),
    edgeCut('finish',operation,1,'joined',.5)
  ],22,24);
});

for (const op of ['curvedLogo','logo']) test('plane-bound ' + op + ' follows only the normal displacement', async()=>{
  const kernel=await createKernel();
  try{
    const settings = op==='logo'?{schemaVersion:2,placementVersion:2,projectionMode:'singleFace',
      source:{kind:'reviewed-contours',reviewed:true},depthMm:.4}:{depth:.4,scale:1,angle:0};
    const doc=await commit(kernel,documentFor([stock(26,26,10),feature('stamp',op,{
      faceId:5,point:[12,14,10],mode:'engrave',draftAngle:0,
      regions:[{outer:[[-3,-2],[3,-2],[3,2],[-3,2]]}],
      machiningIntent:{version:1,requestedGeometry:'constantDepthContours',sourceInterpretation:'reviewedVectors',
        userIntentEvidence:'rectangle engraving'},...settings},['stock'])]));
    const edit=structuredClone(doc);
    edit.features[0].params.height=14;
    edit.features[0].params.width=32;
    const updated=await commit(kernel,edit);
    assert.deepEqual(updated.features[1].params.point,[12,14,14]);
    near(measureExact(kernel,kernel.activeShape('stamp')).volume,32*26*14-9.6);
    assert.deepEqual(doc.features[1].params.point,[12,14,10]);
    const invalid=structuredClone(updated);
    invalid.features[1].params.point=[12,14,20];
    await assert.rejects(commit(kernel,invalid),/LOGO/);
  }finally{kernel.dispose();}
});

test('splitting the sole filled spline face survives a change to its boundary', async () => {
  const kernel = await createKernel();
  try {
    const fillParams = r => ({ boundary: { kind: 'points', curve: 'smooth',
      points: [[r, 0, 0], [0, r, 0], [-r, 0, 0], [0, -r, 0]] }, output: { kind: 'surface' } });
    const doc = await commit(kernel, documentFor([
      feature('sheet', 'surfaceFill', fillParams(10)),
      feature('split', 'splitSurface', { target: { refIndex: 0, faceId: 0 }, axis: 'U', positions: [.5] }, ['sheet']),
    ]));
    const before = measureExact(kernel, kernel.activeShape('split'));
    const next = structuredClone(doc);
    next.features[0].params = fillParams(12);
    assertHistoryEditSafe(doc, next);
    await commit(kernel, next);
    const after = measureExact(kernel, kernel.activeShape('split'));
    assert.equal(after.faceCount, 2);
    assert.ok(after.valid);
    assert.ok(Math.abs(after.area / before.area - 1.44) < 1e-3);
  } finally { kernel.dispose(); }
});

test('polygon patch boundaries remain bound when an upstream sheet changes width', async () => {
  const kernel = await createKernel();
  try {
    const fill = width => ({boundary:{kind:'points',curve:'segments',
      points:[[-8,-8,0],[width,-8,0],[width,8,0],[-8,8,0]]},output:{kind:'surface'}});
    const stock = feature('sheet','surfaceFill',fill(8));
    await commit(kernel, documentFor([stock]));
    const boundary = geometry(kernel,'sheet').edges.map(({id})=>({sourceIndex:0,edgeId:id}));
    const patched = await commit(kernel, documentFor([stock,
      feature('patch','patchOpening',{mode:'polygon',layout:'single',boundary},['sheet']),
    ]));
    const stored = patched.features[1].topologyReferences;
    assert.deepEqual(stored.sourceFeatureIds,['sheet']);
    assert.equal(stored.bindings.length,4);
    near(measureExact(kernel,kernel.activeShape('patch')).area,256);
    const next=structuredClone(patched);
    next.features[0].params=fill(10);
    assertHistoryEditSafe(patched,next);
    await commit(kernel,next);
    const result=measureExact(kernel,kernel.activeShape('patch'));
    assert.equal(result.valid,true);
    assert.equal(result.faceCount,1);
    near(result.area,288);
  } finally { kernel.dispose(); }
});

test('a complete polygon patch follows a skew or rotated sheet but rejects a new edge', async () => {
  const kernel = await createKernel();
  try {
    const rectangle = [[-8,-8,0],[8,-8,0],[8,8,0],[-8,8,0]];
    const rotate = ([x,y,z]) => [0.8*x - 0.6*y, 0.6*x + 0.8*y, z];
    const fill = points => ({boundary:{kind:'points',curve:'segments',points}, output:{kind:'surface'}});
    for (const [initial, edited, expected] of [
      [rectangle, [[-8,-8,0],[8,-8,0],[10,8,0],[-8,8,0]], 272],
      [rectangle.map(rotate), [[-8,-8,0],[10,-8,0],[10,8,0],[-8,8,0]].map(rotate), 288],
    ]) {
      const source = feature('sheet','surfaceFill',fill(initial));
      await commit(kernel, documentFor([source]));
      const boundary = geometry(kernel,'sheet').edges.map(({id}) => ({sourceIndex:0,edgeId:id}));
      const original = await commit(kernel, documentFor([source,
        feature('patch','patchOpening',{mode:'polygon',layout:'single',boundary},['sheet']),
      ]));
      const next = structuredClone(original);
      next.features[0].params = fill(edited);
      assertHistoryEditSafe(original,next);
      const accepted = await commit(kernel,next);
      const result = measureExact(kernel,kernel.activeShape('patch'));
      assert.ok(result.valid);
      assert.equal(result.edgeCount,4);
      near(result.area,expected);
      const changed = structuredClone(accepted);
      changed.features[0].params = fill([[-8,-8,0],[8,-8,0],[10,5,0],[8,8,0],[-8,8,0]]);
      await assert.rejects(commit(kernel,changed),{code:'STALE_REFERENCE'});
      near(measureExact(kernel,kernel.activeShape('patch')).area,expected);
    }
  } finally { kernel.dispose(); }
});

test('automatic polishing follows a named width on the selected top edge', async () => {
  const kernel = await createKernel();
  try {
    const source = stock();
    const box = await commit(kernel,documentFor([source]));
    const topEdge = geometry(kernel).edges.find(e => e.role === 'full-line:1:plane:0:min|plane:2:max');
    const polish = feature('polish','rounding',{specVersion:3,scope:{kind:'edges',edgeIds:[topEdge.id]}},['stock']);
    const doc = await commit(kernel,setUp({...box,features:[source,polish]},30));
    const changed = change(doc,36);
    assertHistoryEditSafe(doc,changed);
    await commit(kernel,changed);
    const shape = kernel.activeShape('polish');
    const measured = measureExact(kernel,shape);
    assert.ok(measured.valid && measured.closed && measured.solidCount === 1);
    assert.ok(measured.volume > 8500 && measured.volume < 8640);
    assert.equal(shape.roundingReport.specVersion,3);
    assert.deepEqual(shape.roundingReport.region.requestedEdgeIds,[topEdge.id]);
  } finally { kernel.dispose(); }
});

test('a curve blend rebinds the moved edge of a filled sheet after a legacy checkpoint reopen', async () => {
  const kernel = await createKernel(), cold = new CadKernel(kernel.oc);
  try {
    const fill = (x,h) => ({boundary:{kind:'points',curve:'segments',
      points:[[x-8,-8,0],[x+8,-8,0],[x+8,8,0],[x-8,8,0]]},points:[[x,0,h]],output:{kind:'surface'}});
    const initial = await commit(kernel,documentFor([
      feature('left','surfaceFill',fill(0,1.5)),feature('right','surfaceFill',fill(28,2)),
      feature('blend','blendCurve',{a:{refIndex:0,edgeId:1},b:{refIndex:1,edgeId:3},
        endA:'end',endB:'start',orderA:'G1',orderB:'G1',scaleA:1,scaleB:1},['left','right']),
    ]));
    for (const binding of initial.features[2].topologyReferences.bindings) binding.selection.anchors[0].role = null;
    await kernel.rebuild(initial);
    const baked = kernel.bakeProject(initial,{thresholdMs:0});
    const restored = await commit(cold,await decodeProject(encodeProjectV4(baked.document)));
    const next = structuredClone(restored);
    next.features[0].params.boundary.points[1][0] = 10;
    next.features[0].params.boundary.points[2][0] = 10;
    assertHistoryEditSafe(restored,next);
    await commit(cold,next);
    const blend = cold.activeShape('blend');
    const edges = blend.edges;
    try {
      assert.equal(edges.length,1);
      const start=edges[0].startPoint, end=edges[0].endPoint;
      try { near(start.toTuple()[0],10); near(end.toTuple()[0],20); }
      finally { start.delete(); end.delete(); }
    } finally { edges.forEach(edge=>edge.delete()); }
  } finally { cold.dispose(); kernel.dispose(); }
});

test('two-cylinder junctions retain equal-radius edits and explain a mismatched radius', async () => {
  const kernel=await createKernel();
  try {
    const doc = await commit(kernel,documentFor([
      feature('main','cylinder',{radius:4,height:24}),
      feature('bar','cylinder',{radius:4,height:16}),
      feature('side','transform',{ry:90,z:12},['bar']),
      feature('joined','union',{},['main','side']),
      feature('result','rodJunction',{faceIds:[0,1],radiusMm:1},['joined']),
    ]));
    const before = measureExact(kernel,kernel.activeShape('result'));
    const changed = structuredClone(doc);
    changed.features[0].params.radius=4.5;
    assertHistoryEditSafe(doc,changed);
    await assert.rejects(commit(kernel,changed),{code:'GEOMETRY_INVALID',message:/等径/});
    near(measureExact(kernel,kernel.activeShape('result')).volume,before.volume);
    changed.features[1].params.radius=4.5;
    await commit(kernel,changed);
    const after = measureExact(kernel,kernel.activeShape('result'));
    assert.ok(after.valid && after.closed && after.solidCount===1 && after.volume>before.volume);
  } finally { kernel.dispose(); }
});

test('explicit full edge blends on a tapered box survive upstream sizing', async () => {
  const kernel = await createKernel();
  try {
    for (const [op, params] of [['fillet', { radius: .5 }], ['chamfer', { distance: .5 }]]) {
      const doc = await commit(kernel, documentFor([
        stock(40, 10, 6),
        feature('taper', 'deform', { kind: 'taper', axis: 'x', scaleStart: 1, scaleEnd: .5 }, ['stock']),
        feature('blend', op, { ...params, edgeIds: Array.from({length: 12}, (_, i) => i) }, ['taper']),
      ]));
      const next = structuredClone(doc);
      next.features[0].params.depth = 14;
      assertHistoryEditSafe(doc, next);
      await commit(kernel, next);
      const after = measureExact(kernel, kernel.activeShape('blend'));
      assert.ok(after.valid && after.closed && after.solidCount === 1, op);
      const control = structuredClone(next);
      control.features[2].params = { ...params, allEdges: true };
      delete control.features[2].topologyReferences;
      await commit(kernel, control);
      near(after.volume, measureExact(kernel, kernel.activeShape('blend')).volume);
    }
  } finally { kernel.dispose(); }
});

test('shell, round and signed planar operations keep their selections through named edits', async () => {
  const kernel = await createKernel();
  try {
    const source = stock();
    await commit(kernel, documentFor([source]));
    const face = top(kernel);
    const front = geometry(kernel).edges.find(e => e.role === 'full-line:0:plane:1:min|plane:2:max');
    const left = geometry(kernel).edges.find(e => e.role === 'full-line:1:plane:0:min|plane:2:max');
    const examples = [
      ['shell', { faceIds: [face.id], thickness: 1.5 }, 2995.5, 40],
      ['round', { edgeIds: [front.id], mode: 'edge', radiusMm: 1 }, 8640 - 36 * (1 - Math.PI / 4), 36],
      ['round', { edgeIds: [left.id] }, 8640 - 20 * (1 - Math.PI / 4) * 1.8 ** 2, 36],
      ['faceGroove', { faceId: face.id, targetFaceSignature: face.signature, lengthMm: 8, widthMm: 4, depthMm: 2 }, 8576, 36],
      ['logo', { faceId: face.id, point: [10, 10, 12], targetFaceSignature: face.signature, targetFaceArea: 600,
        targetSurfaceType: 'PLANE', targetFaceCenter: face.center, placementVersion: 2, projectionMode: 'singleFace',
        mode: 'engrave', depth: .2, regions: [{ outer: [[-2, -2], [2, -2], [0, 2]] }] }, 8638.4, 36],
    ];
    for (const [op, params, expected, width] of examples) {
      const doc = await commit(kernel, setUp(documentFor([source, feature('output', op, params, ['stock'])]), 30));
      assert.ok(doc.features[1].topologyReferences, op);
      const candidate = change(doc, width);
      assertHistoryEditSafe(doc, candidate);
      const accepted = await commit(kernel, candidate);
      const body = measureExact(kernel, kernel.activeShape('output'));
      assert.ok(body.valid && body.solidCount === 1, op);
      near(body.volume, expected);
      if (op === 'round' && !params.mode) {
        assert.equal(accepted.features[1].topologyReferences.roundMode, 'edge');
        assert.equal(kernel.activeShape('output').roundReport.requestedMode, 'auto');
      }
      const again = change(accepted, 30);
      assertHistoryEditSafe(accepted, again);
      await commit(kernel, again);
    }
  } finally { kernel.dispose(); }
});

const workbench = `defineWorkbench({apiVersion:1,fields(v,ui){return [ui.body('stock'),ui.number('radius')];},build(v,cad){
  const patch=cad.model('sphericalPatch',{radius:v.radius,center:[18,12,12],axis:[0,0,1],xDirection:[1,0,0],latitudeMinDeg:-90,latitudeMaxDeg:90});
  const pearl=cad.model('sewFaces',{makeSolid:true},[patch]);
  const shape=cad.model('union',{},[cad.input(v.stock),pearl]);
  cad.output({key:'joined',shape,replaceInputs:[v.stock]});
}});`;
const makeProgram = async radius => (await runWorkbenchScript({
  type: 'build', source: workbench, values: { stock: 'stock', radius },
})).outputs[0].program;

test('face hole stays on the same trimmed plane after ordinary and workbench union edits', async () => {
  const kernel = await createKernel();
  try {
    const post = feature('post', 'cylinder', { radius: 4, height: 10 });
    const placed = feature('placed', 'transform', { x: 18, y: 12, z: 8 }, ['post']);
    const ordinary = [post, placed, feature('joined', 'union', {}, ['stock', 'placed'])];
    const scripted = [feature('joined', 'jsWorkbenchSolid', {
      workbenchId: 'wb', outputKey: 'joined', program: await makeProgram(4.5),
    }, ['stock'])];
    for (const construction of [ordinary, scripted]) {
      const features = [stock(36, 24), ...construction];
      const initial = setUp(documentFor(features), 36);
      await commit(kernel, initial);
      const plane = top(kernel, 'joined');
      const hole = feature('hole', 'faceHole', { faceId: plane.id, point: [30, 12, 12], radius: 1.6, through: true }, ['joined']);
      const doc = await commit(kernel, { ...initial, features: [...initial.features, hole] });
      const before = measureExact(kernel, kernel.activeShape('hole'));
      const enlarged = change(doc, 44);
      assertHistoryEditSafe(doc, enlarged);
      const accepted = await commit(kernel, enlarged);
      const after = measureExact(kernel, kernel.activeShape('hole'));
      assert.ok(after.valid && after.solidCount === 1);
      near(after.volume - before.volume, 8 * 24 * 12);
      if (construction === scripted) {
        const candidate = structuredClone(accepted);
        candidate.features[1].params.program = await makeProgram(5.5);
        assertHistoryEditSafe(accepted, candidate);
        await commit(kernel, candidate);
        const updated = measureExact(kernel, kernel.activeShape('hole'));
        near(updated.volume - after.volume, 2 * Math.PI / 3 * (5.5 ** 3 - 4.5 ** 3));
      }
      const narrow = change(accepted, 26);
      await assert.rejects(kernel.rebuild(narrow, { captureReferences: true }));
      assert.ok(measureExact(kernel, kernel.activeShape('hole')).valid);
    }
  } finally { kernel.dispose(); }
});

test('an exact older editable checkpoint gains a persistent drilling plane before the next edit', async () => {
  const kernel = await createKernel();
  try {
    const post = feature('post', 'cylinder', { radius: 4, height: 10 });
    const placed = feature('placed', 'transform', { x: 18, y: 12, z: 8 }, ['post']);
    const initial = setUp(documentFor([stock(36, 24), post, placed, feature('joined', 'union', {}, ['stock', 'placed'])]), 36);
    await commit(kernel, initial);
    const hole = feature('hole', 'faceHole', { faceId: top(kernel, 'joined').id, point: [30, 12, 12],
      radius: 1.6, through: true }, ['joined']);
    const accepted = await commit(kernel, { ...initial, features: [...initial.features, hole] });
    const legacy = structuredClone(accepted);
    legacy.features.at(-1).topologyReferences.bindings[0].selection.anchors[0].role = null;
    kernel.adoptHistorySignature(legacy);
    const baked = kernel.bakeProject(legacy, { thresholdMs: 0 });
    assert.equal(baked.baked.length, 5);
    const loaded = await decodeProject(encodeProjectV4(baked.document));
    const cold = new CadKernel(kernel.oc);
    try {
      const recovered = await commit(cold, loaded);
      const [anchor] = recovered.features.at(-1).topologyReferences.bindings[0].selection.anchors;
      assert.match(anchor.role, /drill-plane/);
      const edited = change(recovered, 44);
      assertHistoryEditSafe(recovered, edited);
      await commit(cold, edited);
      assert.ok(measureExact(cold, cold.activeShape('hole')).valid);
    } finally { cold.dispose(); }
  } finally { kernel.dispose(); }
});

function fill(left, right, x, rise) {
  return { boundary: { kind: 'points', curve: 'segments', points: [[left, -8, 0], [right, -8, 0], [right, 8, 0], [left, 8, 0]] },
    points: [[x, 0, rise]], output: { kind: 'surface' } };
}

test('G1 bridge follows an edited open side of a rectangular filled surface', async () => {
  const kernel = await createKernel();
  try {
    const doc = documentFor([feature('left', 'surfaceFill', fill(-8, 8, 0, 1.5)),
      feature('right', 'surfaceFill', fill(20, 36, 28, 2))]);
    await commit(kernel, doc);
    async function side(id, refIndex, x) {
      const result = await kernel.queryGeometry(id, 'edge', { bounds: { min: [x, -8.001, -.001], max: [x, 8.001, .001] } });
      assert.equal(result.items.length, 1);
      return { refIndex, edgeId: result.items[0].topologyId, faceId: 0, continuity: 'G1' };
    }
    const bridge = feature('bridge', 'surfaceBridge', {
      a: await side('left', 0, 8), b: await side('right', 1, 20), pairing: 'reverse',
    }, ['left', 'right']);
    const starting = await commit(kernel, { ...doc, features: [...doc.features, bridge] });
    const before = measureExact(kernel, kernel.activeShape('bridge'));
    const candidate = structuredClone(starting);
    candidate.features[0].params = fill(-8, 10, 0, 1.5);
    assertHistoryEditSafe(starting, candidate);
    await commit(kernel, candidate);
    const after = measureExact(kernel, kernel.activeShape('bridge'));
    assert.ok(after.valid && after.faceCount === 1 && after.solidCount === 0);
    assert.ok(after.area < before.area);
    const unrelated = structuredClone(starting);
    unrelated.features[0].params.boundary.points[2][0] = 10;
    await assert.rejects(kernel.rebuild(unrelated, { captureReferences: true }), { code: 'STALE_REFERENCE' });
  } finally { kernel.dispose(); }
});
