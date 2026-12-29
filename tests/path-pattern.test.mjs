import test from 'node:test';
import assert from 'node:assert/strict';
import * as cad from 'replicad';
import {createKernel,measureExact} from './freeform-exchange.mjs';
import {getOperation,normalizeOperationParams,normalizeOperationPatch,validateOperationRefs} from '../src/operation-registry.js';
import {resolvePlacement,createReferenceSystem,describeResolvedPlacement} from '../src/work-frame.js';
import {compileFeaturePlan} from '../src/feature-plan.js';
import {validateSchema} from '../src/contracts/operation-schema.js';
import {encodeProjectV4,decodeProject} from '../src/project-container.js';
import {applyReferenceUpdates} from '../src/apply-reference-updates.js';
import {captureViewportSelectionReferences,resolveViewportSelectionReferences} from '../src/modeling/feature-references/selection.js';
import {assertHistoryEditSafe} from '../src/history-edit-safety.js';
import {resolveRebuildFeature} from '../src/rebuild-references.js';

const line=(a,b)=>({type:'line',points:[a,b]});
const arc=(a,m,b)=>({type:'arc',points:[a,m,b]});
const tilted={
  segments:[line([20,-9.6,-7.2],[20,0,0]),
    arc([20,0,0],[14.142135623730951,11.313708498984761,8.485281374238571],[0,16,12])],
  count:5,closed:false,orientation:'tangent',planeNormal:[0,-0.6,0.8],outputMode:'compound'
};
const box=(width=1,depth=2,height=.6)=>({id:'seed',op:'box',refs:[],params:{width,depth,height}});
function placed(feature,origin,quaternion,kind='model-origin'){
  const request={version:1,frame:{kind:'snapshot',origin,quaternion},sourceAnchor:{kind}};
  const placement=resolvePlacement(request,createReferenceSystem(),feature.op,feature.params);
  return {...feature,placement,semanticsVersion:2};
}
const tiltedSeed=()=>placed(box(),[20.2,-10.98,-5.36],[Math.sqrt(.1),0,0,Math.sqrt(.9)],'bounds-center');
const pattern=params=>({id:'arr',op:'pathPattern',params,refs:['seed']});
const doc=(...features)=>({version:2,features,imports:{}});
const distance=(p,q)=>Math.hypot(...p.map((x,i)=>x-q[i]));
const near=(a,b,eps=1e-8)=>assert.ok(Math.abs(a-b)<=eps,a+' vs '+b);
const tuple=v=>{try{return v.toTuple();}finally{v.delete();}};
function measureCopy(solid){
  const props=cad.measureShapeVolumeProperties(solid),edges=solid.edges;
  try{
    const directions=edges.map(edge=>{
      const a=tuple(edge.startPoint),b=tuple(edge.endPoint),length=distance(a,b);
      return {length,axis:a.map((x,i)=>(x-b[i])/length)};
    });
    const longest=Math.max(...directions.map(d=>d.length));
    return {center:props.centerOfMass,volume:props.volume,longest,
      axes:directions.filter(d=>Math.abs(d.length-longest)<1e-7).map(d=>d.axis)};
  }finally{props.delete();edges.forEach(edge=>edge.delete());}
}
function matchCopies(kernel,expected){
  const shape=kernel.shapes.get('arr');
  const {closed,valid,volume,solidCount}=measureExact(kernel,shape);
  assert.ok(closed&&valid);
  assert.equal(solidCount,expected.length);
  const solids=shape.solids;
  let actual;
  try{actual=solids.map(measureCopy);}finally{solids.forEach(s=>s.delete());}
  let centerErrorMm=0,axisErrorDeg=0;
  for(const {center,axis} of expected){
    const matches=actual.filter(copy=>distance(center,copy.center)<=.001);
    assert.equal(matches.length,1,'unique solid near '+center);
    const copy=matches[0];
    actual.splice(actual.indexOf(copy),1);
    centerErrorMm=Math.max(centerErrorMm,distance(center,copy.center));
    near(copy.volume,1.2,1.2e-5);
    near(copy.longest,2);
    assert.equal(copy.axes.length,4);
    for(const v of copy.axes){
      const cosine=Math.abs(v.reduce((s,x,i)=>s+x*axis[i],0));
      axisErrorDeg=Math.max(axisErrorDeg,Math.acos(Math.min(1,cosine))*180/Math.PI);
    }
  }
  assert.equal(actual.length,0);
  assert.ok(axisErrorDeg<=.05);
  near(volume,expected.length*1.2,expected.length*1.2e-5);
  return {volume,solidCount,centerErrorMm,axisErrorDeg};
}

// Analytic solution for the 12 mm lead followed by a quarter circle of R20.
// The seed is 0.2 mm radially outward and 2.3 mm above the path plane.
function tiltedExpected(count){
  return Array.from({length:count},(_,i)=>{
    const s=i*(12+10*Math.PI)/(count-1),a=Math.max(0,s-12)/20;
    const c=Math.cos(a),t=Math.sin(a),lead=Math.min(0,s-12);
    return {s,angle:a*180/Math.PI,point:[20*c,.8*(20*t+lead),.6*(20*t+lead)],
      center:[20.2*c,.8*(20.2*t+lead)-1.38,.6*(20.2*t+lead)+1.84],axis:[-t,.8*c,.6*c]};
  });
}

test('offset seed on an inclined line and arc: edit 5 to 7, match actual solids and axes',async t=>{
  const k=await createKernel();
  try{
    const seed=tiltedSeed();
    await k.rebuild(doc(seed));
    const original=k.shapes.get('seed'),sourceBytes=original.serialize();
    let params=normalizeOperationParams('pathPattern',tilted);
    for(const count of [5,7]){
      if(count===7)params=normalizeOperationPatch('pathPattern',params,{count});
      const {bodies}=await k.rebuild(doc(seed,pattern(params)));
      assert.deepEqual(bodies.map(b=>b.id),['arr']);
      assert.equal(k.shapes.get('seed'),original);
      assert.equal(original.serialize(),sourceBytes);
      const expected=tiltedExpected(count),metrics=matchCopies(k,expected);
      const report=bodies[0].pathPatternReport;
      validateSchema(getOperation('pathPattern').outputSchema.properties.pathPatternReport,report);
      assert.equal(report.coordinateSpace,'world');
      assert.equal(report.orientation,'tangent');
      assert.equal(report.outputMode,'compound');
      assert.equal(report.count,count);
      assert.equal(report.solidCount,count);
      assert.equal(report.stations.length,count);
      near(report.totalLengthMm,12+10*Math.PI);
      near(report.pitchMm,(12+10*Math.PI)/(count-1));
      report.stations.forEach(({index,distanceMm,pointMm,angleDeg},i)=>{
        assert.equal(index,i);
        near(distanceMm,expected[i].s);
        near(distance(pointMm,expected[i].point),0);
        near(angleDeg,expected[i].angle);
      });
      t.diagnostic(JSON.stringify({...metrics,length:report.totalLengthMm,pitch:report.pitchMm}));
    }
  }finally{k.dispose();}
});

const ring=[
  arc([10,0,0],[0,10,0],[-10,0,0]),
  arc([-10,0,0],[0,-10,0],[10,0,0])
];
test('closed circle, reversed 270° arc and opposite normal in a translated vertical frame',async t=>{
  const k=await createKernel();
  try{
    const world=([x,y,z])=>[50+x,60-z,70+y];
    const q=[Math.SQRT1_2,0,0,Math.SQRT1_2];
    const seed=placed(box(),world([10.2,.5,2.3]),q,'bounds-center');
    for(const [closed,count,sign] of [[true,8,1],[false,4,1],[false,4,-1]]){
      const segments=closed?ring:[arc([10,0,0],[-10,0,0],[0,10,0])];
      const params={segments,count,closed,orientation:'tangent',planeNormal:[0,0,2*sign]};
      const feature=placed(pattern(params),world([0,0,0]),q);
      const preview=describeResolvedPlacement(feature.op,params,feature.placement);
      near(distance(preview.worldAxis,[0,-2*sign,0]),0);
      near(distance(preview.worldSegments[0].points[0],world([10,0,0])),0);
      const {bodies}=await k.rebuild(doc(seed,feature),{headless:true});
      const report=bodies[0].pathPatternReport;
      near(report.totalLengthMm,(closed?20:15)*Math.PI);
      near(report.pitchMm,(closed?2.5:5)*Math.PI);
      assert.equal(report.stations.length,count);
      const expected=Array.from({length:count},(_,i)=>{
        const a=i*Math.PI*(closed ? .25 : -.5),c=Math.cos(a),s=Math.sin(a);
        const station=report.stations[i];
        near(distance(station.pointMm,world([10*c,10*s,0])),0);
        near(Math.cos(station.angleDeg*Math.PI/180-sign*a),1);
        return {center:world([10.2*c-.5*s,10.2*s+.5*c,2.3]),axis:[-s,0,c]};
      });
      t.diagnostic(JSON.stringify({closed,sign,...matchCopies(k,expected)}));
    }
  }finally{k.dispose();}
});

test('fixed orientation follows unequal spatial segments at global pitch, with no centering',async()=>{
  const k=await createKernel();
  try{
    const segments=[line([7,2,3],[10,2,3]),line([10,2,3],[10,12,3]),line([10,12,3],[10,12,10])];
    const {bodies}=await k.rebuild(doc(box(),pattern({segments,count:5})));
    const report=bodies[0].pathPatternReport;
    near(report.pitchMm,5);
    assert.deepEqual(report.stations.map(s=>s.angleDeg),[0,0,0,0,0]);
    const expected=[[0,0,0],[3,2,0],[3,7,0],[3,10,2],[3,10,7]];
    matchCopies(k,expected.map(([x,y,z])=>({center:[x+.5,y+1,z+.3],axis:[0,1,0]})));
  }finally{k.dispose();}
});

test('one connected fuse, disjoint fuse and invalid inputs preserve the last valid state',async()=>{
  const k=await createKernel();
  try{
    const fused=extent=>pattern({segments:[line([0,0,0],[extent,0,0])],count:3,outputMode:'fuse'});
    const {bodies}=await k.rebuild(doc(box(),fused(1.5)));
    const previous=k.activeShape('arr'),original=k.shapes.get('seed').serialize();
    const {valid,closed,volume,solidCount}=measureExact(k,previous);
    assert.ok(valid&&closed&&solidCount===1);
    near(volume,3);
    assert.equal(bodies[0].pathPatternReport.solidCount,1);
    await assert.rejects(k.rebuild(doc(box(),fused(8))),{code:'GEOMETRY_INVALID'});
    await assert.rejects(k.rebuild(doc(box(),pattern({...tilted,count:101}))),{code:'PARAM_RANGE_INVALID'});
    await assert.rejects(k.rebuild(doc(box(),pattern({...tilted,segments:[...tilted.segments].reverse()}))),{code:'PARAM_RANGE_INVALID'});
    const multi={id:'multiple',op:'linearPattern',params:{dx:5,count:2},refs:['seed']};
    await assert.rejects(k.rebuild(doc(box(),multi,{...pattern(tilted),refs:['multiple']})),{code:'GEOMETRY_INVALID'});
    assert.equal(k.activeShape('arr'),previous);
    assert.equal(k.shapes.get('seed').serialize(),original);
    near(measureExact(k,previous).volume,3);
  }finally{k.dispose();}
});

function edgeAt(shape,point){
  const edges=shape.edges;
  try{return edges.findIndex(e=>distance(tuple(e.pointAt(.5)),point)<1e-6);}
  finally{edges.forEach(e=>e.delete());}
}
function longEdgeCenter(count,i){
  const {center,angle}=tiltedExpected(count)[i];
  const a=angle*Math.PI/180;
  return [center[0]+.5*Math.cos(a),center[1]+.4*Math.sin(a)-.18,center[2]+.3*Math.sin(a)+.24];
}
const selection=(k,id)=>captureViewportSelectionReferences(k.activeShape('arr'),cad,{bodyId:'arr',kind:'edge',ids:[id]},k);
const restore=(k,ticket)=>resolveViewportSelectionReferences(k.activeShape('arr'),cad,ticket,k);

test('inclined arc edge follows its own station when another copy takes its old position',async()=>{
  const k=await createKernel();
  try{
    const recipe=count=>doc(tiltedSeed(),pattern({...tilted,count}));
    await k.rebuild(recipe(5));
    const id=edgeAt(k.activeShape('arr'),longEdgeCenter(5,2));
    assert.ok(id>=0);
    const ticket=selection(k,id);
    assert.equal(ticket.status,'captured');
    assert.match(ticket.snapshot.anchors[0].role,/^pattern:/);
    await k.rebuild(recipe(7));
    const target=edgeAt(k.activeShape('arr'),longEdgeCenter(7,2));
    const coincident=edgeAt(k.activeShape('arr'),longEdgeCenter(7,3));
    assert.ok(target>=0&&coincident>=0&&target!==coincident);
    assert.deepEqual(restore(k,ticket).selection.ids,[target]);

    const origin=[0,0,0],b=[10,0,0];
    const path=segments=>doc(box(),pattern({segments,count:4}));
    await k.rebuild(path([line(origin,[30,0,0])]));
    const first=selection(k,edgeAt(k.activeShape('arr'),[0,1,0]));
    assert.equal(first.status,'captured');
    await k.rebuild(path([line(origin,b),line(b,origin),line(origin,[-10,0,0])]));
    assert.equal(restore(k,first).status,'cleared');
    assert.equal(selection(k,edgeAt(k.activeShape('arr'),[0,1,0])).status,'cleared');
  }finally{k.dispose();}
});

test('an edge on a secondary path reference cannot transfer to the remaining end copy',async()=>{
  const k=await createKernel();
  try{
    const stock={...box(),id:'other'};
    const rebuild=count=>k.rebuild(doc(stock,box(),pattern({count,segments:[line([0,0,0],[30,0,0])]})));
    await rebuild(4);
    const edgeId=edgeAt(k.activeShape('arr'),[30,1,0]);
    assert.ok(edgeId>=0);
    const child={id:'curve',op:'blendCurve',refs:['other','arr'],params:{
      a:{refIndex:0,edgeId:edgeAt(k.activeShape('other'),[0,1,0])},b:{refIndex:1,edgeId}
    }};
    const updates=[];
    resolveRebuildFeature(child,k.shapes,cad,updates,true,k.patternSources);
    const {topologyReferences}=updates[0];
    assert.match(topologyReferences.bindings[1].selection.anchors[0].role,/^pattern:/);
    await rebuild(3);
    assert.throws(()=>resolveRebuildFeature({...child,topologyReferences},k.shapes,cad,[],true,k.patternSources),
      {code:'STALE_REFERENCE'});
  }finally{k.dispose();}
});

async function commit(k,document){
  const result=await k.rebuild(document,{captureReferences:true});
  const updated=applyReferenceUpdates(document,result.referenceUpdates);
  k.adoptHistorySignature(updated);
  return updated;
}
function boreRim(shape,x){
  const edges=shape.edges;
  try{return edges.findIndex(edge=>{
    if(edge.geomType!=='CIRCLE')return false;
    const props=cad.measureShapeLinearProperties(edge);
    try{return distance(props.centerOfMass,[x,5,6])<1e-6&&Math.abs(props.length-4*Math.PI)<1e-6;}
    finally{props.delete();}
  });}finally{edges.forEach(e=>e.delete());}
}

test('a downstream rim fillet rebinds uniquely and refuses a removed path instance',async()=>{
  const k=await createKernel();
  try{
    const stock={...box(22,10,6),id:'stock'};
    const seed={id:'seed',op:'hole',refs:['stock'],params:{axis:'Z',direction:-1,x:11,y:5,z:7,radius:2,depth:9}};
    const path=(length,count)=>pattern({segments:[line([0,0,0],[length,0,0])],count,outputMode:'fuse'});
    const original=doc(stock,seed,path(42,4));
    await commit(k,original);
    const edge=boreRim(k.activeShape('arr'),53);
    assert.ok(edge>=0);
    const finish={id:'rim',op:'fillet',refs:['arr'],params:{radius:.5,edgeIds:[edge]}};
    const before=await commit(k,doc(...original.features,finish));
    const previous=k.activeShape('rim');
    const removed=structuredClone(before);
    // Shorten 4 to 3 at the same total length. Station 2 replaces station 3
    // at x=53, so the original coordinates alone are a misleading match.
    removed.features[2]=path(42,3);
    assertHistoryEditSafe(before,removed);
    await assert.rejects(commit(k,removed),{code:'STALE_REFERENCE'});
    assert.equal(k.activeShape('rim'),previous);
    const edited=structuredClone(before);
    edited.features[2]=path(63,4);
    assertHistoryEditSafe(before,edited);
    const after=await commit(k,edited);
    const target=boreRim(k.shapes.get('arr'),74);
    assert.ok(target>=0);
    assert.deepEqual(after.features.at(-1).params.edgeIds,[target]);
    const result=k.activeShape('rim');
    assert.equal(boreRim(result,74),-1);
    assert.ok(boreRim(result,53)>=0);
  }finally{k.dispose();}
});

test('strict contract rejects malformed segments, bad closure, plane and tangent mismatches',()=>{
  const card=getOperation('pathPattern'),normalize=p=>normalizeOperationParams(card.id,p);
  assert.ok(card.strictContract&&card.v2Executable&&card.consumesInputs);
  assert.equal(card.category,'organization');
  assert.equal(card.preservesInputs,false);
  assert.deepEqual(validateOperationRefs(card.id,['seed']),['seed']);
  for(const refs of [[],['a','b']])assert.throws(()=>validateOperationRefs(card.id,refs));
  const basic=card.minimalExample.params;
  assert.deepEqual(normalize(basic),{...basic,closed:false,orientation:'fixed',outputMode:'compound'});
  const fixed=normalizeOperationPatch(card.id,tilted,{orientation:'fixed'});
  assert.ok(!Object.hasOwn(fixed,'planeNormal'));
  assert.throws(()=>normalizeOperationPatch(card.id,tilted,{orientation:'fixed',planeNormal:[0,0,1]}));
  const a=[0,0,0],b=[10,0,0],c=[20,0,0],tangent={orientation:'tangent',planeNormal:[0,0,1]};
  const segments=Array.from({length:64},(_,i)=>line([i,0,0],[i+1,0,0]));
  assert.equal(normalize({count:100,segments}).count,100);
  for(const params of [
    {},{count:4},{segments:basic.segments},{...basic,count:1},{...basic,count:101},{...basic,count:2.5},
    {...basic,count:'4'},{...basic,closed:0},{...basic,orientation:'auto'},{...basic,outputMode:'copy'},
    {...basic,spacing:4},{...basic,segments:[]},{...basic,segments:[...segments,line([64,0,0],[65,0,0])]},
    {...basic,segments:[{type:'spline',points:[a,b,c]}]},{...basic,segments:[{...line(a,b),extra:0}]},
    {...basic,segments:[{type:'arc',points:[a,b]}]},{...basic,segments:[{type:'line',points:[a,b,c]}]},
    {...basic,segments:[line(a,[1,2])]},{...basic,segments:[line(a,[1,2,Infinity])]},
    {...basic,segments:[line(a,a)]},{...basic,segments:[arc(a,b,c)]},{...basic,segments:[arc(a,b,b)]},
    {...basic,segments:[line(a,b),line([10.000002,0,0],c)]},{...basic,closed:true},{...basic,segments:ring},
    {...basic,planeNormal:[0,0,1]},{...basic,orientation:'tangent'},{...tilted,planeNormal:[0,0,0]},
    {...tilted,planeNormal:[0,0,NaN]},{...tilted,planeNormal:[0,1]},{...tilted,planeNormal:[0,0,1]},
    {...basic,...tangent,segments:[arc(a,[5,5,2e-6],b)]},
    {...basic,...tangent,segments:[line(a,b),line(b,[20,.00018,0])]},
    {...basic,...tangent,closed:true,segments:[line(a,b),line(b,a)]},
    {...basic,...tangent,closed:true,segments:[line(a,[1,0,0]),
      arc([1,0,0],[2,1,0],[0,1,0]),line([0,1,0],a)]}
  ]){
    assert.throws(()=>normalize(params),error=>/^PARAM_(SCHEMA|RANGE)_INVALID$/.test(error.code)
      &&error.path.startsWith('params'),JSON.stringify(params));
  }
  normalize({...basic,...tangent,segments:[line(a,b),line([10.0000005,0,0],[20,.00017,0])]});
  normalize({...basic,...tangent,segments:[line(a,[10,0,1e-6])]});
  normalize({...basic,segments:[line(a,b),line(b,[0,0,1e-6])],closed:true});
});

test('a feature plan consumes the seed once, and cold V4 checkpoint replay preserves the world report',async()=>{
  const params={segments:[line([0,0,0],[0,12,0])],count:4};
  const feature=(key,op,params,refs,placement)=>{
    const {version:opVersion,schemaHash}=getOperation(op);
    return {key,op,opVersion,schemaHash,params,refs,...(placement?{placement}:{})};
  };
  const placement={version:1,frame:{kind:'snapshot',origin:[20,30,40],quaternion:[0,0,Math.SQRT1_2,Math.SQRT1_2]}};
  const features=[feature('stock','box',box().params,[]),feature('gems','pathPattern',params,[{feature:'stock'}],placement)];
  const state={features:[],bodies:[],referenceSystem:createReferenceSystem()};
  const ids=['seed','arr'];
  const plan=await compileFeaturePlan({features},state,{uid:()=>ids.shift()});
  await assert.rejects(compileFeaturePlan({features:[...features,{...features[1],key:'repeat'}]},state),{code:'STALE_REFERENCE'});
  const project={...doc(...plan.features),version:4,binaryAssets:{},documentId:'path-test'};
  const k=await createKernel();
  try{
    const {bodies}=await k.rebuild(project,{headless:true});
    const report=bodies[0].pathPatternReport;
    near(distance(report.stations[3].pointMm,[8,30,40]),0);
    const {document,baked}=k.bakeProject(project,{thresholdMs:0,recordHistory:false});
    assert.ok(baked.includes('arr'));
    const loaded=await decodeProject(encodeProjectV4(document));
    await k.rebuild(doc(),{headless:true});
    const reopened=await k.rebuild(loaded,{headless:true});
    assert.ok(reopened.compiledReuse.includes('arr'));
    assert.deepEqual(reopened.bodies[0].pathPatternReport,report);
    matchCopies(k,[0,1,2,3].map(i=>({center:[-4*i,0,.3],axis:[0,1,0]})));
    loaded.features[1].params.count=3;
    const changed=await k.rebuild(loaded,{headless:true});
    assert.ok(changed.compiledInvalidated.includes('arr'));
    assert.equal(changed.bodies[0].pathPatternReport.pitchMm,6);
    matchCopies(k,[0,1,2].map(i=>({center:[-6*i,0,.3],axis:[0,1,0]})));
  }finally{k.dispose();}
});
