import test from 'node:test';
import assert from 'node:assert/strict';
import {getTool,readDocs,searchTools} from '../src/page-api-docs.js';
import {KNOWLEDGE_ROUTES} from '../src/agent-knowledge.js';
import {UI_API_ROUTES} from '../src/ui-api-coverage.js';
import {createCommandService} from '../src/command-service.js';
import {createReferenceSystem} from '../src/work-frame.js';
import {getOperation,validateOperationExample,validateStoredOperation,validateEditedOperation,normalizeOperationPatch} from '../src/operation-registry.js';
import {validateSchema} from '../src/contracts/operation-schema.js';
import {bodyState} from '../src/body-state.js';
import {checkpointReports,restoreCheckpointReports} from '../src/local-checkpoint-reports.js';
import {toolDisabledReason} from '../src/tool-state.js';

const normal=[0,-.6,.8];
const arc={pathType:'arc',points:[[20,0,0],[14.142135623730951,11.313708498984761,8.485281374238571],[0,16,12]],
  section:'roundedRectangle',sectionWidth:4,sectionDepth:2,sectionCornerRadius:.5,planeNormal:normal};
const spine={pathType:'spine',spine:{kind:'polyline',pointsMm:[[0,0,0],[3,0,0],[30,0,0]]},
  stations:{count:5,distribution:'arcLength'},widthLaw:{kind:'spline',samples:[[0,2],[.5,4],[1,2]]},depthLaw:1};
const path={segments:[{type:'arc',points:arc.points}],count:5,orientation:'tangent',planeNormal:normal};
const profile={operation:'newBody',extent:'toPlane',planePoint:[0,0,3],planeNormal:normal,allowanceMm:0,direction:1};

test('live tool discovery, workflow routes, examples and exact UI routes agree',()=>{
  const workflow=KNOWLEDGE_ROUTES.find(r=>r.id==='path-tools');
  const guide=readDocs({docId:workflow.readFirst}).text;
  for(const [query,id] of [['按弧长','curveSweep'],['斜面扫掠','curveSweep'],['路径阵列','pathPattern'],['拉伸到斜面','profileExtrude']]){
    assert.equal(searchTools({query,limit:1}).items[0].id,id);
    assert.ok(workflow.tools.includes(id)&&workflow.keywords.includes(query)&&guide.includes(id));
    const card=getTool({id});
    assert.equal(card.routing.class,'local-only');
    assert.ok(card.additionalDocs.includes(workflow.readFirst));
    for(const tool of [id,'preview.start','preview.cancel','preview.commit','feature.edit','getState']){
      assert.ok(UI_API_ROUTES[id].tools.includes(tool),id+' '+tool);
    }
    for(const sample of [card.minimalExample,card.normalExample,...(card.shapingExamples??[])]){
      validateOperationExample(id,sample.params);
      validateSchema(card.refsSchema,sample.refs);
    }
    for(const sample of card.invalidExamples){
      assert.throws(()=>validateOperationExample(id,sample.params),{code:sample.errorCode});
    }
  }
  const sweep=getTool({id:'curveSweep'});
  assert.ok(sweep.shapingExamples.some(s=>s.params.stations?.distribution==='arcLength'));
  assert.ok(sweep.shapingExamples.some(s=>s.params.planeNormal));
  assert.equal(getTool({id:'profileExtrude'}).contract.refs.max,2);
  assert.equal(getTool({id:'profileExtrude'}).normalExample.params.extent,'toPlane');
  assert.equal(getTool({id:'pathPattern'}).strictContract,true);
  assert.match(getTool({id:'pathPattern'}).usage,/placement version 1 is enabled/);
});

test('sweep schema separates explicit section arrays, spine budgets and non-round path planes',()=>{
  const schema=getTool({id:'curveSweep'}).inputSchema;
  const sections={pathType:'sections',stations:[0,10].map(z=>({
    centerMm:[0,0,z],normal:[0,0,1],widthDirection:[1,0,0],widthMm:2,depthMm:1,
  }))};
  for(const params of [spine,arc,sections])validateSchema(schema,params);
  for(const params of [{...spine,stations:sections.stations},{...sections,stations:spine.stations},
    {...arc,stations:spine.stations},{...arc,planeNormal:[0,0,0]},{...spine,planeNormal:normal},
    {...sections,planeNormal:normal},{...arc,section:'round',radius:2},{...arc,planeNormal:[0,NaN,1]}]){
    assert.throws(()=>validateSchema(schema,params),{code:'PARAM_SCHEMA_INVALID'});
  }
});

test('legacy unused station budgets survive reopen and unrelated edits only',()=>{
  const original={pathType:'arc',points:arc.points,radius:1,stations:{count:4,distribution:'uniform'}};
  const snapshot=structuredClone(original);
  assert.deepEqual(validateStoredOperation('curveSweep',original),snapshot);
  validateEditedOperation('curveSweep',original,{radius:2},{...original,radius:2});
  assert.deepEqual(original,snapshot);
  assert.throws(()=>validateOperationExample('curveSweep',original),{path:'params.stations'});
  assert.throws(()=>validateEditedOperation('curveSweep',original,{stations:original.stations},original),{path:'params.stations'});
  assert.throws(()=>validateStoredOperation('curveSweep',{...original,stations:spine.stations}),{path:'params.stations'});
  assert.throws(()=>validateStoredOperation('curveSweep',{...original,stations:{count:101}}),{path:'params.stations'});
  for(const [key,value] of [['pathType','segments'],['section','round']]){
    assert.throws(()=>validateEditedOperation('curveSweep',arc,{[key]:value},{...arc,[key]:value}),{path:'params.'+key});
  }
  assert.throws(()=>normalizeOperationPatch('profileExtrude',profile,{extent:'distance',distanceMm:5}),{path:'params.extent'});
});

test('invalid requests fail on the responsible field before add, preview or feature edit',async()=>{
  const context={sessionId:'s',documentId:'d',documentInstanceId:'i',expectedRevision:3};
  const state={...context,revision:3,kernelReady:true,referenceSystem:createReferenceSystem(),
    features:[],bodies:[{id:'source'}],selectedIds:[],busy:false};
  let dispatched=0;
  const commands=createCommandService({allowAdvisory:true,snapshot:()=>structuredClone(state),execute:async()=>{dispatched++;}});
  for(const [op,params,patch,field] of [
    ['curveSweep',spine,{planeNormal:normal},'planeNormal'],
    ['curveSweep',arc,{planeNormal:[0,0,0]},'planeNormal'],
    ['curveSweep',arc,{stations:spine.stations},'stations'],
    ['curveSweep',spine,{stations:{count:2,distribution:'arcLength'},lawSampling:'preserveKnots'},'stations.count'],
    ['pathPattern',path,{count:101},'count'],
    ['profileExtrude',profile,{planeNormal:[0,0,0]},'planeNormal'],
  ]){
    const card=getOperation(op),refs=op==='curveSweep'?[]:['source'];
    const add={op,params:{...params,...patch},refs,opVersion:card.version,schemaHash:card.schemaHash};
    state.features=[{id:'feature',op,params,refs}];
    const edit={featureId:'feature',params:patch};
    for(const [action,args] of [['feature.add',add],['feature.edit',edit],['preview.start',add],['preview.start',{featureEdit:edit}]]){
      const result=await commands.execute({context,idempotencyKey:crypto.randomUUID(),action,args});
      assert.equal(result.status,'failed',op+' '+action);
      assert.equal(result.error.path,'params.'+field,JSON.stringify(result.error));
      assert.equal(result.commitState,'not_committed');
      assert.equal(result.currentRevision,3);
    }
  }
  assert.equal(dispatched,0);
});

test('array reports survive the public body filter and checkpoint, and a fixed edit clears only the normal',()=>{
  const state={kernelReady:true,selectedIds:['s'],bodies:[{id:'s',solidCount:1,geometryType:'brep'}]};
  assert.equal(toolDisabledReason('pathPattern',state),'');
  for(const patch of [{solidCount:2},{geometryType:'rawMesh'},{geometryType:'mesh'}]){
    assert.ok(toolDisabledReason('pathPattern',{...state,bodies:[{...state.bodies[0],...patch}]}));
  }
  const fixed=normalizeOperationPatch('pathPattern',path,{orientation:'fixed'});
  assert.equal(fixed.planeNormal,undefined);
  assert.deepEqual(fixed.segments,path.segments);
  const stations=[0,10].map((x,index)=>({pointMm:[x,0,0],angleDeg:0,distanceMm:x,index}));
  const pathPatternReport={totalLengthMm:10,pitchMm:10,count:2,orientation:'fixed',outputMode:'compound',
    solidCount:2,coordinateSpace:'world',stations};
  const restored=bodyState(restoreCheckpointReports({},checkpointReports({pathPatternReport})));
  assert.deepEqual(restored.pathPatternReport,pathPatternReport);
  validateSchema(getTool({id:'pathPattern'}).outputSchema.properties.pathPatternReport,restored.pathPatternReport);
});
