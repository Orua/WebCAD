import {test} from 'node:test';
import assert from 'node:assert/strict';
import {preflightDelivery, preflightPreview} from '../src/agent/delivery-preflight.js';

const fingerprint = `sha256:${'a'.repeat(64)}`;
const identity = {buildId:'candidate', apiVersion:'2.0', pageApiVersion:'2.1.14', catalogHash:fingerprint, docsHash:fingerprint};
const context = {sessionId:'session', documentId:'document', documentInstanceId:'instance', expectedRevision:3};
function page() {
  return {
    connect:async () => ({...identity, requestContext:context, ready:true, blockers:[]}),
    info:async () => ({...identity, ready:true, units:{length:'mm'}}),
    getState:async () => ({requestContext:context, summary:{kernelReady:true}, selection:{bodyIds:['source']}, bodies:[{id:'source'}]}),
    getTool:async ({id}) => ({id, version:1, schemaHash:fingerprint, strictContract:true,
      refsSchema:{type:'array', minItems:1, items:{type:'string'}}, inputSchema:{type:'object', required:['radius'], additionalProperties:false,
        properties:{radius:{type:'number', exclusiveMinimum:0}}}}),
    prepareOperation:async () => ({status:'prepared'}),
  };
}

test('pins the running build, revision, units and current selection while classifying tools',async () => {
  const api = page();
  const card = api.getTool;
  api.getTool = async input => input.id === 'absent' ? {id:input.id, runtimeAvailability:'unavailable'} : card(input);
  const result = await preflightDelivery(api, {expected:identity, context, requiredTools:['hole','novel','absent']});
  assert.equal(result.status, 'blocked');
  assert.deepEqual(result.tools.map(x=>x.level), ['deliverable','experimental','blocked']);
  assert.deepEqual(result.selection.bodyIds, ['source']);
  assert.equal((await preflightDelivery(api, {requiredTools:['hole']})).status, 'ready');
  assert.equal((await preflightDelivery(api, {requiredTools:['novel'], allowExperimental:true})).status, 'ready');
  const incompatible = await preflightDelivery(api, {expected:{buildId:'wrong'}, context:{...context, expectedRevision:2}, units:'inch'});
  assert.deepEqual(incompatible.issues.map(issue=>issue.code), ['CAPABILITY_UNAVAILABLE','PARAM_SCHEMA_INVALID','REVISION_CONFLICT']);
});

test('preflight reports invalid quantities and the exact stale source before planning the preview',async () => {
  const api = page();
  let reads = 0;
  api.prepareOperation = async () => {reads++; return {status:'prepared'};};
  const args = {op:'hole', opVersion:1, schemaHash:fingerprint, params:{radius:1}, refs:['source']};
  const stale = await preflightPreview(api, {context, args:{...args,refs:['deleted']}});
  assert.equal(stale.issues[0].code, 'STALE_REFERENCE');
  assert.deepEqual(stale.issues[0].objects, ['deleted']);
  const invalid = await preflightPreview(api, {context, args:{...args,params:{radius:-1}}});
  assert.match(invalid.issues[0].path, /radius/);
  assert.match(invalid.issues[0].userMessage, /[\u4e00-\u9fff]/);
  assert.equal(reads, 0);
  assert.equal((await preflightPreview(api, {context,args})).status, 'ready');
  assert.equal(reads, 1);
});

test('rejects changes while semantic preflight reads the source',async () => {
  const api = page();
  let expectedRevision = context.expectedRevision;
  api.getState = async () => ({requestContext:{...context, expectedRevision}, bodies:[{id:'source'}]});
  api.prepareOperation = async () => {expectedRevision++; return {status:'prepared'};};
  const result = await preflightPreview(api,{context, args:{op:'hole', opVersion:1, schemaHash:fingerprint, params:{radius:1}, refs:['source']}});
  assert.equal(result.status, 'blocked');
  assert.equal(result.issues.at(-1).code, 'REVISION_CONFLICT');
});
