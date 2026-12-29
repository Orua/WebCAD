import test from 'node:test';
import assert from 'node:assert/strict';
import * as cad from 'replicad';
import {createKernel,measureExact} from './freeform-exchange.mjs';
import {decodeProject,encodeProjectV4} from '../src/project-container.js';
import {recordTimeline,restoreTimeline} from '../src/document-timeline.js';
import {validateProject} from '../src/document-validation.js';
import {bodyState} from '../src/body-state.js';
import {createReferenceSystem,resolvePlacement} from '../src/work-frame.js';

const near=(x,y,epsilon)=>assert.ok(Math.abs(x-y)<=epsilon,`${x} vs ${y} (±${epsilon})`);
const feature=(id,op,params,refs=[])=>({id,name:id,op,params,refs});
const planeNormal=[0,-.6,.8];
const segments=[
  {type:'line',points:[[20,-9.6,-7.2],[20,0,0]]},
  {type:'arc',points:[[20,0,0],[14.142135623730951,11.313708498984761,8.485281374238571],[0,16,12]]},
];

function historyState(changed){
  const seed=feature('seed','box',{width:1,depth:2,height:.6});
  seed.semanticsVersion=2;
  seed.placement=resolvePlacement({
    version:1,sourceAnchor:{kind:'model-origin'},
    frame:{kind:'snapshot',origin:[19.7,-11.6,-6.2],quaternion:[Math.sqrt(.1),0,0,Math.sqrt(.9)]},
  },createReferenceSystem(),seed.op,seed.params);
  const corners=[[0,0],[16,0],[16,8],[0,8]];
  const lines=corners.map((startMm,i)=>({id:'line'+i,type:'line',startMm,endMm:corners[(i+1)%4]}));
  const profile=feature('sketch','sketchProfile',{
    profileVersion:1,output:'face',entities:[...lines,{id:'hole',type:'circle',centerMm:[8,4],diameterMm:4}],
    loops:[{id:'out',edges:lines.map(({id})=>({entityId:id,reversed:false}))},
      {id:'in',edges:[{entityId:'hole',reversed:false}]}],
    regions:[{id:'region',outerLoopId:'out',holeLoopIds:['in']}],
  });
  const spine={kind:'polyline',pointsMm:[[0,0,0],[changed?6:3,0,0],[30,0,0]]};
  const sweep={pathType:'spine',spine,widthLaw:{kind:'spline',samples:[[0,2],[.5,4],[1,2]]},depthLaw:1,loftDegree:2};
  return {version:4,documentId:'path-and-plane',imports:{},binaryAssets:{},features:[
    feature('taper','curveSweep',{...sweep,stations:{count:5,distribution:'arcLength'},rollMode:'absolute',lawSampling:'preserveKnots'}),
    feature('legacy','curveSweep',{...sweep,stations:{count:5}}),
    feature('band','curveSweep',{pathType:'segments',segments,planeNormal,section:'roundedRectangle',
      sectionWidth:4,sectionDepth:2,sectionCornerRadius:.5}),
    seed,
    feature('gems','pathPattern',{segments,count:changed?7:5,closed:false,orientation:'tangent',planeNormal,outputMode:'compound'},['seed']),
    profile,
    feature('base','profileExtrude',{operation:'newBody',extent:'toPlane',direction:1,planePoint:[0,0,3],
      planeNormal,allowanceMm:changed?1:0},['sketch']),
  ]};
}

async function checkState(kernel,doc,changed){
  validateProject(doc);
  const {bodies}=await kernel.rebuild(doc);
  const body=id=>bodyState(bodies.find(b=>b.id===id));
  assert.ok(!bodies.some(b=>b.id==='seed'));
  const arc=body('taper').loftReport,legacy=body('legacy').loftReport;
  assert.equal(arc.spineSampling.coordinateSpace,'operation-local-before-placement');
  near(arc.spineSampling.totalLengthMm,30,.001);
  assert.deepEqual(arc.spineFrames.map(f=>f.distanceMm),[0,7.5,15,22.5,30]);
  near(arc.spineFrames[2].centerMm[0],15,.001);
  near(legacy.spineFrames[2].centerMm[0],changed?6:3,.001);
  assert.equal(legacy.rollMode,'incremental');
  assert.deepEqual(doc.features.find(f=>f.id==='legacy').params.stations,{count:5});
  const count=changed?7:5;
  const measured={};
  for(const [id,n,expected] of [['band',1,338.010275],['gems',count,1.2*count],['base',1,(128-4*Math.PI)*(changed?7:6)]]){
    const exact=measureExact(kernel,kernel.activeShape(id));
    assert.ok(exact.closed&&exact.valid,id);
    assert.equal(exact.solidCount,n);
    near(exact.volume,expected,id==='gems'?expected*1e-5:.01);
    measured[id]=exact.volume;
  }
  const report=body('gems').pathPatternReport;
  assert.equal(report.coordinateSpace,'world');
  assert.equal(report.stations.length,count);
  const pitch=(12+10*Math.PI)/(count-1);
  near(report.pitchMm,pitch,1e-8);
  // Compare each real solid to the offset path, independently of OCCT's enumeration and the report.
  const solids=kernel.activeShape('gems').solids;
  try{
    const centers=solids.map(s=>{
      const properties=cad.measureShapeVolumeProperties(s);
      try{return properties.centerOfMass;}finally{properties.delete();}
    });
    for(let i=0;i<count;i++){
      const t=Math.max(0,i*pitch-12)/20;
      const y=Math.min(0,i*pitch-12)+20.2*Math.sin(t);
      const expected=[20.2*Math.cos(t),.8*y-.6*2.3,.6*y+.8*2.3];
      const index=centers.findIndex(c=>Math.hypot(...c.map((v,j)=>v-expected[j]))<=.001);
      assert.notEqual(index,-1,'missing offset solid '+i);
      centers.splice(index,1);
    }
    assert.equal(centers.length,0);
  }finally{solids.forEach(s=>s.delete());}
  console.log({count,pitch,measured});
}

test('V4 keeps a tilted band, offset array, arc-length and legacy spines and a through-bore base across edits',async()=>{
  const initial=historyState(false),edited=historyState(true);
  recordTimeline({...initial,features:[]},initial,{label:'Original'});
  const originalId=initial.timeline.entries.at(-1).id;
  edited.timeline=structuredClone(initial.timeline);
  recordTimeline(initial,edited,{label:'Move spine vertex, change count and allowance'});
  const reopened=await decodeProject(encodeProjectV4(edited));
  const kernel=await createKernel();
  kernel.quality='draft';
  try{
    await checkState(kernel,reopened,true);
    const restored=restoreTimeline(reopened,originalId);
    delete restored.timeline;
    await checkState(kernel,restored,false);
    await checkState(kernel,reopened,true);
  }finally{kernel.dispose();}
});
