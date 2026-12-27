import test from 'node:test';
import assert from 'node:assert/strict';
import {appendSketchIntent, solveSketchIntent} from '../src/modeling/profiles/profile-sketch-intent.js';
import {resolveProfileRecipe, constrainProfileRecipe} from '../src/modeling/profiles/profile-constraint-history.js';
import {normalizeOperationParams, normalizeOperationPatch} from '../src/operation-registry.js';
import {createSketchSnap} from '../src/viewport-experience/drafting/sketch-snap.js';
import {lineIntentConstraints, lineIntentOptions} from '../src/viewport-experience/drafting/sketch-intent.js';

const pointRef = (entityId, point) => ({entityId, point});
const line = (id, startMm, endMm) => ({id, type: 'line', startMm, endMm});
const edge = entityId => ({entityId, reversed: false});
const circle = {type: 'circle', id: 'bore', centerMm: [0, 0], diameterMm: 20};
const frame = {origin: [2, 3, 7], quaternion: [Math.SQRT1_2, 0, 0, Math.SQRT1_2]};
const project = ([x,y]) => [x*8, -y*8];
const near = (actual, expected, tolerance = 1e-6) => assert.ok(Math.abs(actual - expected) <= tolerance, `${actual} versus ${expected}`);
const absolute = entity => Math.hypot(...entity.endMm.map((value, i) => value - entity.startMm[i]));
const lineWire = (entities, constraints) => ({
  profileVersion: 1, output: 'wire', entities,
  chains: entities.map(entity => ({id: `path-${entity.id}`, edges: [edge(entity.id)]})),
  ...(constraints ? {constraints} : {}),
});
const rectangle = width => ({
  profileVersion: 1, output: 'face',
  entities: [line('bottom',[0,0],[40,0]), line('right',[40,0],[40,30]), line('top',[40,30],[0,30]), line('left',[0,30],[0,0])],
  loops: [{id: 'outside', edges: ['bottom','right','top','left'].map(edge)}],
  regions: [{id: 'plate', outerLoopId: 'outside', holeLoopIds: []}],
  constraints: [
    {type: 'horizontal', entityId: 'bottom'}, {type: 'vertical', entityId: 'right'},
    {type: 'horizontal', entityId: 'top'}, {type: 'vertical', entityId: 'left'},
    {type: 'coincident', first: pointRef('bottom','start'), second: pointRef('left','end')},
    {id: 'width', type: 'length', entityId: 'bottom', lengthMm: width},
    {id: 'height', type: 'length', entityId: 'right', lengthMm: 30},
  ],
});

test('line capture carries stable references for horizontal, vertical and coincident', () => {
  const snap = createSketchSnap();
  snap.setEntities([line('reference',[10,.3],[10,9])]);
  const hit = snap.update({point: [10,.31], start: [0,0], project});
  assert.equal(hit.kind, 'endpoint');
  assert.deepEqual(lineIntentConstraints('authored', lineIntentOptions({start:[0,0], endSnap:hit, project})), [
    {type:'coincident',first:pointRef('authored','end'),second:pointRef('reference','start')},
    {type:'horizontal',entityId:'authored'},
  ]);
  for (const [point,type] of [[[5,.4],'horizontal'],[[.3,5],'vertical']]) {
    snap.reset();
    const hit = snap.update({point, start: [0,0], project});
    assert.equal(hit.kind, type);
    assert.deepEqual(lineIntentOptions({start:[0,0],endSnap:hit,project}), [{type}]);
  }
});

test('parallel, perpendicular and signed circle tangent reference actual analytic IDs', () => {
  const snap = createSketchSnap();
  const reference = line('diagonal',[0,0],[20,10]);
  snap.setEntities([reference]);
  for (const [start,pointer,kind] of [
    [[0,3],[16,11.1],'parallel'], [[10,0],[6,8.1],'perpendicular'],
  ]) {
    snap.reset();
    snap.update({point:[12,6],project});
    let hit = snap.update({point:pointer,start,project});
    for (let i=0;i<8&&hit?.kind!==kind;i++) hit=snap.cycle();
    assert.equal(hit?.kind,kind);
    assert.deepEqual(lineIntentConstraints('drawn',lineIntentOptions({start,endSnap:hit,project})), [
      {type:kind,firstId:'drawn',secondId:'diagonal'},
    ]);
  }
  snap.setEntities([circle]);
  const start=[15,0];
  const tx=100/15,ty=Math.sqrt(100-tx**2);
  const tangent=snap.update({point:[tx,ty],start,project});
  assert.equal(tangent?.kind,'tangent');
  const constraints=lineIntentConstraints('segment',lineIntentOptions({start,endSnap:tangent,project}));
  assert.deepEqual(constraints,[{type:'tangent',lineId:'segment',circleId:'bore',side:'left'}]);
  const solved=solveSketchIntent(lineWire([circle,line('segment',start,tangent.position)],constraints));
  assert.ok(solved.diagnostics.underconstrained);
  assert.throws(()=>solveSketchIntent(lineWire([{id:'arc',type:'arc3',startMm:[0,0],endMm:[2,0],midMm:[1,1]}],constraints)), {code:'PROFILE_CONSTRAINT_UNSUPPORTED'});
});

test('open face draft solves provisionally, while output must still validate as a face', () => {
  const source=rectangle(40);
  const open={...source,entities:source.entities.slice(0,2),constraints:source.constraints.slice(0,2),
    loops:[{...source.loops[0],edges:source.loops[0].edges.slice(0,2)}]};
  const result=solveSketchIntent(open,{draft:true});
  assert.equal(result.profile.output,'face');
  assert.deepEqual(result.profile.loops,open.loops);
  assert.ok(result.diagnostics.underconstrained);
  assert.throws(()=>solveSketchIntent(open), {code:'PROFILE_INVALID'});
});

test('normalize sketch and width edit retain IDs, relationships, shape and replay idempotence', () => {
  const before=normalizeOperationParams('sketchProfile',rectangle(40));
  const constraints=before.constraints.map(item=>item.id==='width'?{...item,lengthMm:46}:item);
  const after=normalizeOperationPatch('sketchProfile',before,{constraints});
  near(absolute(after.entities[0]),46);
  near(absolute(after.entities[2]),46);
  near(absolute(after.entities[1]),30);
  assert.deepEqual(after.entities.map(entity=>entity.id),before.entities.map(entity=>entity.id));
  assert.deepEqual(after.constraints,constraints);
  assert.deepEqual(normalizeOperationParams('sketchProfile',after),after);
  for(let index=0;index<after.entities.length;index++){
    assert.deepEqual(after.entities[index].endMm,after.entities[(index+1)%4].startMm);
  }
  const placement={frameSnapshot:frame};
  const source=resolveProfileRecipe([{id:'profile',op:'sketchProfile',params:after,placement}],'profile');
  const derived=constrainProfileRecipe(source,[{type:'fixPoint',point:pointRef('bottom','start'),positionMm:[0,0]}]);
  assert.deepEqual(derived.placement,placement);
  assert.equal(derived.constraints.length,constraints.length+1);
  near(absolute(derived.profile.entities[1]),30);
  near(absolute(derived.profile.entities[0]),46);
  derived.profile.entities[0].startMm.forEach(value=>near(value,0));
  assert.throws(()=>constrainProfileRecipe(source,[{type:'length',entityId:'bottom',lengthMm:45}]), {code:'PROFILE_CONSTRAINT_UNSATISFIED'});
});

test('repeated symmetric relations are skipped and inconsistent captures leave the input unchanged', () => {
  const first=pointRef('one','start'),second=pointRef('two','start');
  const existing=[{id:'known',type:'coincident',first,second}];
  const outcome=appendSketchIntent(existing,[{type:'coincident',first:second,second:first}]);
  assert.deepEqual(outcome.constraints,existing);
  assert.equal(outcome.duplicates.length,1);
  const source=lineWire([line('one',[0,0],[0,5]),line('two',[10,.5],[10,5]),line('drawn',[0,0],[10,.5])],[
    {id:'pinned-one',type:'fixPoint',point:first,positionMm:[0,0]},
    {id:'pinned-two',type:'fixPoint',point:second,positionMm:[10,.5]},
  ]);
  const copy=structuredClone(source);
  const proposed=[
    {type:'coincident',first:pointRef('drawn','start'),second:first},
    {type:'coincident',first:pointRef('drawn','end'),second:second},
    {id:'conflicting-horizontal',type:'horizontal',entityId:'drawn'},
  ];
  assert.throws(()=>solveSketchIntent({...source,constraints:[...source.constraints,...proposed]},{draft:true}),error=>{
    assert.equal(error.code,'PROFILE_CONSTRAINT_UNSATISFIED');
    assert.ok(error.message.includes('conflicting-horizontal'),error.message);
    assert.ok(error.diagnostics.unsatisfiedConstraintIds.length);
    return true;
  });
  assert.deepEqual(source,copy);
  assert.deepEqual(solveSketchIntent(source,{draft:true}).profile,copy);
});
