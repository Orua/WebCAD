import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import init from 'replicad-opencascadejs';
import * as cad from 'replicad';
import { CadKernel } from '../src/cad-kernel.js';
import { applyReferenceUpdates } from '../src/apply-reference-updates.js';
import { inspectReferenceGeometry } from '../src/modeling/feature-references/geometry.js';
import { encodeProjectV4, decodeProject } from '../src/project-container.js';
import { createReferenceSystem, resolvePlacement } from '../src/work-frame.js';

const wasmBinary = readFileSync(new URL('../node_modules/replicad-opencascadejs/dist/replicad_single.wasm', import.meta.url));
const oc = await init({wasmBinary});
const corners = [[0,0], [16,0], [16,8], [0,8]];
const lines = corners.map((startMm,i) => ({id:'line'+i, type:'line', startMm, endMm:corners[(i+1)%4]}));
const profile = {
  profileVersion:1, output:'face',
  entities:[...lines, {id:'hole', type:'circle', centerMm:[8,4], diameterMm:4}],
  loops:[
    {id:'out', edges:lines.map(({id}) => ({entityId:id, reversed:false}))},
    {id:'in', edges:[{entityId:'hole', reversed:false}]},
  ],
  regions:[{id:'region', outerLoopId:'out', holeLoopIds:['in']}],
};
const area = 128 - 4*Math.PI;
const sketch = {id:'p', op:'sketchProfile', params:profile, refs:[]};
const params = {operation:'newBody', extent:'toPlane', direction:1, planePoint:[0,0,3], planeNormal:[0,-0.6,0.8], allowanceMm:0};
const extrude = (changes = {}, refs = ['p']) => ({id:'solid', op:'profileExtrude', params:{...params, ...changes}, refs});
const build = (kernel, ...features) => kernel.rebuild({version:2, features, imports:{}});
const close = (actual, expected, tolerance = 1e-6) =>
  assert.ok(Math.abs(actual-expected) <= tolerance, actual+' differs from '+expected+' by more than '+tolerance);

function checkSupport(kernel, result, low, high, expectedNormal) {
  const body = result.bodies.find(item => item.id === 'solid');
  assert.equal(body.solidCount, 1);
  close(body.volume, area * Math.abs(low+high)/2, 0.01);
  close(cad.measureArea(kernel.activeShape('p')), area);
  const shape = kernel.activeShape('solid');
  const [hold, release] = cad.localGC();
  try {
    const shells = Array.from(cad.iterTopo(shape.wrapped, 'shell'), hold);
    assert.equal(shells.length, 1);
    assert.ok(oc.BRep_Tool.IsClosed(shells[0]));
    assert.ok(hold(new oc.BRepCheck_Analyzer(shape.wrapped, true, false, false)).IsValid());
    const faces = shape.faces.map(hold);
    const caps = faces.filter(face => face.geomType === 'PLANE' && face.wires.map(hold).length === 2);
    assert.equal(caps.length, 2);
    const top = caps.find(face => Math.abs(hold(face.center).z) > 1e-5);
    const normal = hold(top.normalAt()).toTuple();
    const alignment = normal.reduce((sum,v,i) => sum + v*expectedNormal[i], 0);
    assert.ok(alignment >= Math.cos(0.05*Math.PI/180), 'incorrect end face normal '+normal);
    const points = top.edges.map(hold).filter(edge => edge.geomType === 'LINE')
      .flatMap(edge => [hold(edge.startPoint).toTuple(), hold(edge.endPoint).toTuple()]);
    const heights = corners.map(([x,y]) => points.find(([a,b]) => Math.hypot(x-a,y-b) < 1e-6)?.[2]);
    heights.forEach((z,i) => close(z, i < 2 ? low : high, 0.001));

    // A circular sketch can split the cylindrical wall into several patches.
    const walls = faces.filter(face => face.geomType === 'CYLINDRE');
    assert.ok(walls.length > 0);
    const wallEdges = walls.flatMap(wall => wall.edges.map(hold));
    for (const cap of caps) {
      const rims = cap.clone().innerWires().map(hold);
      assert.equal(rims.length, 1);
      assert.ok(rims[0].edges.map(hold).every(edge => wallEdges.some(other => edge.isSame(other))));
    }
    const axis = hold(cad.makeLine([8,4,-12], [8,4,12]));
    close(cad.measureDistanceBetween(shape, axis), 2);
    return {heights, normal, volume:body.volume, cylinderFaces:walls.length};
  } finally { release(); }
}

test('oblique end keeps the through hole and differs from the equal-volume flat control', async t => {
  const kernel = new CadKernel(oc);
  try {
    const slope = checkSupport(kernel, await build(kernel, sketch, extrude()), 3, 9, [0,-0.6,0.8]);
    const flat = checkSupport(kernel, await build(kernel, sketch, extrude({planePoint:[0,0,6], planeNormal:[0,0,1]})), 6, 6, [0,0,1]);
    close(slope.volume, flat.volume, 0.01);
    assert.notDeepEqual(slope.heights, flat.heights);
    t.diagnostic(JSON.stringify({slope, flat}));
  } finally { kernel.dispose(); }
});

test('a fixed base drill survives simultaneous slope and bore edits only on the same clear sketch cap', async () => {
  const kernel = new CadKernel(oc);
  const point = [11.5,4,0], radius = .9;
  const document = features => ({version:4,documentId:'drill-base',features,imports:{},binaryAssets:{}});
  async function commit(d) {
    const result = await kernel.rebuild(d,{captureReferences:true,headless:true});
    const accepted = applyReferenceUpdates(d,result.referenceUpdates);
    kernel.adoptHistorySignature(accepted);
    return accepted;
  }
  function edited(original,r=2.35) {
    const d = structuredClone(original);
    d.features[0].params.entities.at(-1).diameterMm = 2*r;
    d.features[1] = extrude({planePoint:[0,0,5],planeNormal:[-.22,-.31,1]});
    return d;
  }
  function verify(d) {
    const shape = kernel.activeShape('drill');
    const h = (x,y) => 5+.22*x+.31*y;
    const expected = (128-Math.PI*2.35**2)*h(8,4)-Math.PI*radius**2*h(...point);
    close(cad.measureVolume(shape),expected,1e-5);
    assert.deepEqual(d.features[2].params.point,point);
    const axis = cad.makeLine([11.5,4,-1],[11.5,4,20]);
    try { close(cad.measureDistanceBetween(shape,axis),radius); }
    finally { axis.delete(); }
  }
  try {
    for(const followFace of [true,false]){
      await commit(document([sketch,extrude()]));
      const faceId = inspectReferenceGeometry(kernel.activeShape('solid'),cad).faces.find(f=>f.role==='plane:2:min').id;
      const hole = {id:'drill',op:'faceHole',refs:['solid'],params:{faceId,point,radius,followFace,through:true}};
      const initial = await commit(document([sketch,extrude(),hole]));
      const shape = kernel.activeShape('drill'), brep = shape.serialize();
      const replaced = structuredClone(initial);
      replaced.features[0].id = replaced.features[1].refs[0] = 'replacement';
      const reversed = edited(initial);
      reversed.features[1] = extrude({direction:-1,planePoint:[0,0,-5],planeNormal:[.22,.31,1]});
      // r=2.9 still leaves the center on material, but clips the drill footprint.
      for(const bad of [replaced,reversed,edited(initial,2.9),edited(initial,3.6)]){
        await assert.rejects(commit(bad),{code:'STALE_REFERENCE'});
        assert.equal(kernel.activeShape('drill'),shape);
        assert.deepEqual(shape.serialize(),brep);
      }
      const changed = edited(initial);
      verify(await commit(changed));
      const cold = await decodeProject(encodeProjectV4(changed));
      kernel.dispose();
      verify(await commit(cold));
    }
  } finally { kernel.dispose(); }
});

test('a changed side draft keeps the same oblique opening and the joined shell floor drill', async () => {
  const kernel=new CadKernel(oc);
  const vertices=[[0,0],[36,0],[36,24],[0,24]];
  const rectangle={...sketch,params:{...profile,
    entities:vertices.map((startMm,i)=>({...lines[i],startMm,endMm:vertices[(i+1)%4]})),
    loops:[profile.loops[0]],regions:[{...profile.regions[0],holeLoopIds:[]}]}};
  const slab=extrude({planePoint:[0,0,11],planeNormal:[-.12,-.06,1]});
  const document=features=>({version:4,documentId:'draft-opening',features,imports:{},binaryAssets:{}});
  const face=(id,filter)=>inspectReferenceGeometry(kernel.shapes.get(id),cad).faces.find(filter).id;
  async function commit(d) {
    const result=await kernel.rebuild(d,{captureReferences:true,headless:true});
    const accepted=applyReferenceUpdates(d,result.referenceUpdates);
    kernel.adoptHistorySignature(accepted);
    return accepted;
  }
  const lug={...sketch,id:'lug',params:{...profile,
    entities:['out','in'].map((id,i)=>({id,type:'circle',centerMm:[18,11],diameterMm:i?2.4:8})),
    loops:['out','in'].map(id=>({id,edges:[{entityId:id,reversed:false}]}))}};
  const boss={...extrude({operation:'join',direction:-1,planeNormal:[0,0,1],planePoint:[0,0,-4]},
    ['lug','shell']),id:'flange'};
  try{
    await commit(document([rectangle,slab]));
    const draft={id:'d',op:'draftByPlane',refs:['solid'],params:{faceIds:[face('solid',f=>f.role==='plane:0:max')],
      neutralPoint:[0,0,0],neutralNormal:[0,0,1],pullDirection:[0,0,1],angleDeg:3}};
    await commit(document([rectangle,slab,draft]));
    const shell={id:'shell',op:'shell',refs:['d'],params:{thickness:1.5,faceIds:[face('d',f=>f.normal?.[2]>.99)]}};
    const chain=[rectangle,slab,draft,shell,lug,boss];
    await commit(document(chain));
    const hole={id:'drill',op:'faceHole',refs:['flange'],params:{faceId:face('flange',f=>f.normal?.[2]>.999999),
      point:[18,11,1.5],radius:.9,through:true,followFace:false}};
    const original=await commit(document([...chain,hole]));
    const initial=kernel.activeShape('drill');
    for(const edit of [
      fs=>{fs[0].id=fs[1].refs[0]='replacement';},
      fs=>{fs[1].params.planeNormal=[-.11,-.06,1];},
      fs=>{fs[6].params.point=[2,11,1.5];}, // Center inside, rim breaks through a wall.
    ]){
      const rejected=structuredClone(original);
      edit(rejected.features);
      await assert.rejects(commit(rejected),{code:'STALE_REFERENCE'});
      assert.equal(kernel.activeShape('drill'),initial);
    }
    const changed=structuredClone(original);
    changed.features[2].params.angleDeg=5;
    for(const cold of [false,true]){
      if(cold)kernel.dispose();
      await commit(cold?await decodeProject(encodeProjectV4(changed)):changed);
      const oil=kernel.activeShape('drill');
      const axis=cad.makeLine([18,11,-5],[18,11,24]);
      try{
        close(cad.measureVolume(oil),3553.07811949,1e-4);
        close(cad.measureDistanceBetween(oil,axis),.9);
        close(cad.measureVolume(kernel.shapes.get('flange'))-cad.measureVolume(oil),Math.PI*.9**2*1.5);
      }finally{axis.delete();}
    }
  }finally{kernel.dispose();}
});

test('allowance follows the extrusion direction, including reversed normals and negative travel', async t => {
  const kernel = new CadKernel(oc);
  try {
    const plus = checkSupport(kernel, await build(kernel, sketch, extrude({allowanceMm:1})), 4, 10, [0,-0.6,0.8]);
    const flipped = checkSupport(kernel, await build(kernel, sketch, extrude({planeNormal:[0,3,-4]})), 3, 9, [0,-0.6,0.8]);
    const reverse = checkSupport(kernel, await build(kernel, sketch, extrude({
      direction:-1, planePoint:[0,0,-3], planeNormal:[0,3,4], allowanceMm:-1,
    })), -2, -8, [0,-0.6,-0.8]);
    t.diagnostic(JSON.stringify({plus, flipped, reverse}));
  } finally { kernel.dispose(); }
});

test('placed profile travels along saved +X to a fixed world plane', async () => {
  const kernel = new CadKernel(oc);
  try {
    const placement = resolvePlacement({
      version:1, sourceAnchor:{kind:'model-origin'},
      frame:{kind:'snapshot', origin:[10,5,20], quaternion:[0,Math.SQRT1_2,0,Math.SQRT1_2]},
    }, createReferenceSystem(), sketch.op, profile);
    const result = await build(kernel, {...sketch, placement}, extrude({planePoint:[13,5,0], planeNormal:[4,-3,0]}));
    const body = result.bodies.find(item => item.id === 'solid');
    close(body.volume, area*6, 0.01);
    close(body.bounds.min[0], 10, 0.001);
    close(body.bounds.max[0], 19, 0.001);
    for (const [y,expected] of [[6,3.75], [12,8.25]]) {
      close(kernel.inspectThickness({bodyId:'solid', point:[10,y,18], direction:[1,0,0]}).thicknessMm, expected, 0.001);
    }
  } finally { kernel.dispose(); }
});

test('equivalent remote plane anchors preserve both local thickness and material', async () => {
  const kernel = new CadKernel(oc);
  const vertices = [[0,0],[19,0],[19,11],[0,11]];
  const rectangle = {...sketch, params:{
    ...profile, entities:vertices.map((startMm,i)=>({...lines[i],startMm,endMm:vertices[(i+1)%4]})),
    loops:[profile.loops[0]], regions:[{...profile.regions[0],holeLoopIds:[]}],
  }};
  const t = 2**54;
  try {
    // Every anchor lies on z = 5 + x/4 + y/2. The last two also exercise
    // cancellation between large products when the normal is rescaled.
    for (const [x,y,scale] of [[0,0,1],[2**32,0,1],[t,0,1],[2**53+2,0,-3],[t,-t/2,11]]) {
      const planePoint = [x,y,x/4+y/2+5];
      const planeNormal = [-.25*scale,-.5*scale,scale];
      const result = await build(kernel,rectangle,extrude({planePoint,planeNormal}));
      const body = result.bodies.find(item=>item.id==='solid');
      assert.equal(body.solidCount,1);
      close(body.volume,19*11*(5+9.5/4+5.5/2),1e-5);
      close(kernel.inspectThickness({bodyId:'solid',point:[4,3,0],direction:[0,0,1]}).thicknessMm,7.5);
    }
    await rejectUnchanged(kernel,[rectangle,extrude({planePoint:[t,0,t/4-1],planeNormal:[-.25,-.5,1]})],/局部行程/);
  } finally {kernel.dispose();}
});

async function rejectUnchanged(kernel, features, message) {
  const before = [...kernel.active.keys()].map(id => {
    const shape = kernel.activeShape(id);
    return {id, shape, brep:shape.serialize()};
  });
  await assert.rejects(build(kernel, ...features), error => {
    assert.equal(error.code, 'PROFILE_EXTRUDE_INVALID');
    assert.match(error.message, message);
    return true;
  });
  assert.deepEqual([...kernel.active.keys()], before.map(entry => entry.id));
  for (const {id, shape, brep} of before) {
    assert.equal(kernel.activeShape(id), shape);
    assert.deepEqual(shape.serialize(), brep);
  }
}

test('locally invalid stroke, parallel direction or invalid normal leaves prior slope intact', async () => {
  const kernel = new CadKernel(oc);
  try {
    await build(kernel, sketch, extrude());
    for (const [changes, error] of [
      [{planePoint:[0,0,-1]}, /局部行程/],
      [{allowanceMm:-3}, /局部行程/],
      [{planePoint:[0,0,999996]}, /局部行程/],
      [{planeNormal:[1,0,1e-7]}, /平行/],
      [{planeNormal:[0,0,0]}, /非零/],
      [{direction:-1}, /正距离/],
    ]) await rejectUnchanged(kernel, [sketch, extrude(changes)], error);
  } finally { kernel.dispose(); }
});

const disks = centers => ({
  ...sketch, params:{
    profileVersion:1, output:'face',
    entities:centers.map((centerMm,i) => ({id:'c'+i, type:'circle', centerMm, diameterMm:4})),
    loops:centers.map((_,i) => ({id:'l'+i, edges:[{entityId:'c'+i, reversed:false}]})),
    regions:centers.map((_,i) => ({id:'r'+i, outerLoopId:'l'+i, holeLoopIds:[]})),
  },
});

test('throughSelected checks cylinder support along the placed cutter, including the tangent plane', async () => {
  const kernel = new CadKernel(oc);
  const cylinder = {id:'stock',op:'cylinder',params:{radius:10,height:20},refs:[]};
  const source = disks([[0,0]]);
  const tool = (extent,direction=1) => ({
    id:'solid',op:'profileExtrude',refs:['p','stock'],
    params:{operation:'cut',extent,direction,...(extent==='distance'?{distanceMm:30}:{})},
  });
  function positioned(start, axial=false) {
    const origin = axial?[start,0,10]:[start*Math.SQRT1_2,start*Math.SQRT1_2,10];
    const quaternion = axial?[0,Math.SQRT1_2,0,Math.SQRT1_2]:[-.5,.5,0,Math.SQRT1_2];
    const placement = resolvePlacement({
      version:1,sourceAnchor:{kind:'model-origin'},frame:{kind:'snapshot',origin,quaternion},
    },createReferenceSystem(),source.op,source.params);
    return {...source,placement};
  }
  try {
    // The diagonal projection of the world box starts at -10√2; the
    // cylinder itself starts at -10. Compare against a 30 mm long cut.
    const control = await build(kernel,positioned(-10.1),cylinder,tool('distance'));
    const expected = control.bodies.find(item=>item.id==='solid').volume;
    for(const [start,axial] of [[-10.1,false],[-14.3,false],[-10.1,true],[-10,false]]){
      const result = await build(kernel,positioned(start,axial),cylinder,tool('throughSelected'));
      const body = result.bodies.find(item=>item.id==='solid');
      assert.equal(body.solidCount,1);
      close(body.volume,expected,1e-4);
      const [x,y]=axial?[40,0]:[40*Math.SQRT1_2,40*Math.SQRT1_2];
      const axis=cad.makeLine([-x,-y,10],[x,y,10]);
      try{close(cad.measureDistanceBetween(kernel.activeShape('solid'),axis),2,1e-5);}
      finally{axis.delete();}
    }
    await rejectUnchanged(kernel,[positioned(-9.9),cylinder,tool('throughSelected')],/轮廓平面/);
    await rejectUnchanged(kernel,[positioned(-10.1),cylinder,tool('throughSelected',-1)],/轮廓平面/);
  } finally { kernel.dispose(); }
});

test('circle extrema between vertices decide travel, without using world box corners', async () => {
  const kernel = new CadKernel(oc);
  const disk = disks([[0,0]]);
  const slope = z => extrude({planePoint:[0,0,z], planeNormal:[-1,-1,1]});
  try {
    // z = 3+x+y stays positive on r=2, but is negative at (-2,-2).
    const result = await build(kernel, disk, slope(3));
    close(result.bodies.find(item => item.id === 'solid').volume, 12*Math.PI, 0.01);
    // All cardinal points remain legal, while the diagonal extremum is invalid.
    await rejectUnchanged(kernel, [disk, slope(2.2)], /局部行程/);
    await rejectUnchanged(kernel, [disk, slope(1e6-2.2)], /局部行程/);
  } finally { kernel.dispose(); }
});

const stock = height => ({id:'stock', op:'box', refs:[], params:{width:20, depth:12, height}});
const machine = (operation, changes) => extrude({operation, ...changes}, ['p','stock']);
test('oblique machining changes the explicit target only and rejects a join adding no material', async t => {
  const kernel = new CadKernel(oc);
  try {
    await build(kernel, sketch, stock(12));
    await rejectUnchanged(kernel, [sketch, stock(12), machine('join')], /加料/);
    await rejectUnchanged(kernel, [sketch, stock(12), machine('cut', {planePoint:[0,0,-1]})], /局部行程/);
    for (const [operation, height, expected] of [
      ['join', 2, 480 + 4*area], ['cut', 12, 2880 - 6*area], ['intersect', 12, 6*area],
    ]) {
      const result = await build(kernel, sketch, stock(height), machine(operation));
      assert.deepEqual(result.bodies.map(item => item.id).sort(), ['p','solid']);
      close(cad.measureArea(kernel.activeShape('p')), area);
      const body = result.bodies.find(item => item.id === 'solid');
      assert.equal(body.solidCount, 1);
      close(body.volume, expected, 0.01);
      t.diagnostic(operation+' volume '+body.volume);
    }
  } finally { kernel.dispose(); }
});

test('multi-region machining considers the full second ring and cannot create a disconnected new body', async () => {
  const kernel = new CadKernel(oc);
  const pair = disks([[5,3], [12,8]]);
  try {
    const result = await build(kernel, pair, stock(12), machine('cut'));
    close(result.bodies.find(item => item.id === 'solid').volume, 2880 - 4*Math.PI*(5.25+9), 0.01);
    await rejectUnchanged(kernel, [pair, stock(12), machine('cut', {planePoint:[0,0,9], planeNormal:[0,1,1]})], /局部行程/);
    await rejectUnchanged(kernel, [pair, extrude()], /多个分离区域/);
    await rejectUnchanged(kernel, [pair, stock(12), machine('intersect')], /单一实体|一个有效/);
  } finally { kernel.dispose(); }
});
