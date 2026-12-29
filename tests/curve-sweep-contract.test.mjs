import test from 'node:test';
import assert from 'node:assert/strict';
import {getOperation,validateOperationExample,validateStoredOperation,validateEditedOperation,legacySweepWarnings} from '../src/operation-registry.js';
import {validateSchema} from '../src/contracts/operation-schema.js';
import {createCommandService} from '../src/command-service.js';
import {createReferenceSystem} from '../src/work-frame.js';
import {bodyState,bodyWarnings,scopeOperationWarnings} from '../src/body-state.js';
test('the sweep card points to readable per-body reports and scoped batch warnings',()=>{
  const text=getOperation('curveSweep').inputSchema.properties.loftDegree.description;
  const loftReport={warning:{code:'LOFT_VOLUME_MISMATCH'},envelopeWarning:{code:'LOFT_ENVELOPE_EXCEEDED'}};
  const body={id:'curve',loftReport},state=bodyState(body);
  for(const name of Object.keys(loftReport)){
    assert.ok(text.includes('getState().bodies[].loftReport.'+name));
    assert.equal(state.loftReport[name].code,loftReport[name].code);
  }
  assert.ok(text.includes('results[].result.warnings'));
  const all=bodyWarnings([body,{...body,id:'other'}]);
  const own=scopeOperationWarnings(all,{createdBodyIds:['curve']});
  assert.deepEqual(own.map(w=>w.code),['LOFT_VOLUME_MISMATCH','LOFT_ENVELOPE_EXCEEDED']);
  assert.ok(own.every(w=>w.bodyId==='curve'));
});
const points=[[20,0,0],[Math.SQRT2*10,Math.SQRT2*10,0],[0,20,0]];
test('round sweep missing radius is a parameter error at the exact field, not a kernel failure',()=>{
 const original={pathType:'arc',points,section:'round',sectionSize:2.5};
 assert.throws(()=>validateOperationExample('curveSweep',original),error=>error.code==='PARAM_SCHEMA_INVALID'&&error.path==='params.radius'&&error.message.includes('sectionSize'));
 assert.throws(()=>validateSchema(getOperation('curveSweep').inputSchema,original));
 assert.doesNotThrow(()=>validateOperationExample('curveSweep',{pathType:'arc',points,radius:3}));
 assert.throws(()=>validateOperationExample('curveSweep',{pathType:'arc',points,radius:0}),error=>error.code==='PARAM_RANGE_INVALID');
});
test('round-radius condition does not constrain explicit stations, spine profiles or nonround sections',()=>{
 const schema=getOperation('curveSweep').inputSchema;
 assert.doesNotThrow(()=>validateSchema(schema,{pathType:'sections'}));
 assert.doesNotThrow(()=>validateSchema(schema,{pathType:'spine'}));
 assert.doesNotThrow(()=>validateSchema(schema,{pathType:'arc',points,section:'chamferedSquare',sectionSize:2,sectionChamfer:.2}));
 assert.match(schema.properties.radius.description,/Required/);
});


test('spine law sampling is a public budgeted contract, not an ignored shaping promise',()=>{
 const base={pathType:'spine',spine:{pointsMm:[[0,0,0],[30,0,0]]},stations:{count:3},widthLaw:{kind:'spline',samples:[[0,3.5],[.17,11],[.4,6],[1,2]]},depthLaw:3};
 for(const lawSampling of [undefined,'stations'])assert.doesNotThrow(()=>validateOperationExample('curveSweep',{...base,...(lawSampling?{lawSampling}:{})}));
 assert.throws(()=>validateOperationExample('curveSweep',{...base,lawSampling:'preserveKnots'}),e=>e.code==='PARAM_SCHEMA_INVALID'&&e.path==='params.stations.count'&&/4/.test(e.message));
 assert.doesNotThrow(()=>validateOperationExample('curveSweep',{...base,stations:{count:4},lawSampling:'preserveKnots'}));
 assert.throws(()=>validateOperationExample('curveSweep',{...base,lawSampling:'automatic'}),e=>e.code==='PARAM_SCHEMA_INVALID');
 assert.throws(()=>validateOperationExample('curveSweep',{pathType:'arc',points,radius:3,lawSampling:'preserveKnots'}),e=>e.code==='PARAM_SCHEMA_INVALID'&&e.path==='params.lawSampling');
 for(const count of [1,65])assert.throws(()=>validateOperationExample('curveSweep',{...base,stations:{count},lawSampling:'preserveKnots'}));
});



const ring = {pathType:'segments', closed:true, section:'round', radius:1, segments:[
  {type:'arc',points:[[10,0,0],[0,10,0],[-10,0,0]]},
  {type:'arc',points:[[-10,0,0],[0,-10,0],[10,0,0]]},
]};
const sections = {pathType:'sections', stations:[0,5].map(z=>({
  centerMm:[0,0,z], normal:[0,0,1], widthDirection:[1,0,0], widthMm:2, depthMm:2,
}))};
const developmentInputs = [
  {pathType:'arc',points,radius:1},
  {pathType:'spline',points,radius:1},
  ring, sections,
];

const pipeExtras={guides:[{role:'lateral',pointsMm:[[6,0,0],[8,8,10],[2,13,16]]}],
  startCondition:'G1',endCondition:'G2',matchTo:{featureId:'other',end:'end'},
  startCap:{kind:'round'},endCap:{kind:'point'},spine:{pointsMm:[[0,0,0],[1,1,1]]}};

test('old pipe extras survive reopen and size edits with a warning but cannot be written anew',()=>{
  const op='curveSweep',old={...ring,points,...pipeExtras};
  assert.equal(validateStoredOperation(op,old),old);
  const edited={...old,radius:2};
  assert.equal(validateEditedOperation(op,old,{radius:2},edited),edited);
  const [warning]=legacySweepWarnings([{id:'s',op,params:old}]);
  for(const key of ['points',...Object.keys(pipeExtras)]){
    assert.ok(warning.fields.includes('params.'+key));
    assert.throws(()=>validateEditedOperation(op,old,{[key]:old[key]},old),e=>e.path==='params.'+key);
  }
});

test('new, edited and previewed sweep requests reject unused fields before commit',async()=>{
  const state={sessionId:'s',documentId:'d',documentInstanceId:'i',revision:1,
    kernelReady:true,busy:false,referenceSystem:createReferenceSystem(),
    flags:{dirty:false},history:[],selectedIds:['old'],
    features:[{id:'old',op:'box',refs:[],params:{width:3,depth:4,height:5}}],bodies:[{id:'old'}]};
  let calls=0;
  const service=createCommandService({allowAdvisory:true,snapshot:()=>structuredClone(state),
    execute:async()=>{calls++;}});
  const card=(params)=>({op:'curveSweep',refs:[],params,opVersion:getOperation('curveSweep').version,
    schemaHash:getOperation('curveSweep').schemaHash});
  const request=(action,args,options)=>service.execute({action,args,idempotencyKey:crypto.randomUUID(),
    context:{sessionId:'s',documentId:'d',documentInstanceId:'i',expectedRevision:state.revision}},options);
  for(const base of developmentInputs){
    assert.doesNotThrow(()=>validateOperationExample('curveSweep',base));
    state.features[1]={id:'sweep',op:'curveSweep',refs:[],params:base};
    const prior=structuredClone(state);
    const laws={widthLaw:{kind:'spline',samples:[[0,2],[.5,4],[1,2]]},depthLaw:4,rollLawDeg:20,lawSampling:'stations'};
    const ignored=base===sections?laws:{...laws,...pipeExtras,...(base===ring?{points}:{segments:ring.segments})};
    for(const [field,value] of Object.entries(ignored)){
      const params={[field]:value};
      const add=card({...base,...params});
      const edit={featureId:'sweep',params};
      const receipts=[
        await request('feature.add',add),
        await request('feature.edit',edit),
        await request('preview.start',add,{fromUI:true}),
        await request('preview.start',{featureEdit:edit},{fromUI:true}),
      ];
      for(const receipt of receipts){
        assert.equal(receipt.error?.code,'PARAM_SCHEMA_INVALID',JSON.stringify(receipt));
        assert.equal(receipt.error.path,'params.'+field);
        assert.ok(receipt.error.message.includes(base.pathType)&&receipt.error.message.includes('spine'));
      }
    }
    assert.deepEqual(state,prior);
  }
  const prior=structuredClone(state);
  const good={key:'first',...card(ring)};
  const bad={key:'second',...card({...ring,widthLaw:4})};
  const result=await request('feature.addMany',{features:[good,bad]});
  assert.equal(result.error?.path,'params.widthLaw',JSON.stringify(result));
  assert.equal(calls,0);
  assert.deepEqual(state,prior);
});
