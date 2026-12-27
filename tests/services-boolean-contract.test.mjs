import test from 'node:test';
import assert from 'node:assert/strict';
import {binaryHash} from '../src/contracts/operation-schema.js';
import {assertCompilableFeature,compiledSemanticVersion,geometryRecipeFingerprint,installCompiledCandidate,compiledCheckpointBytes,VERIFIED_NATIVE_KERNELS,GEOMETRY_CODEC} from '../src/services/geometry-exchange.js';
import {encodeProjectV3,decodeProject} from '../src/project-container.js';
const bytes=text=>new TextEncoder().encode(text),sha=buffer=>binaryHash(buffer).slice(7);
const inputs=[bytes('target'),bytes('first tool'),bytes('second tool')];
const context={documentId:'boolean-contract',documentInstanceId:'instance',expectedRevision:1};
const fixture=()=>({version:2,documentId:context.documentId,imports:{},features:[
 {id:'target',op:'box',params:{x:80,y:80,z:10},refs:[]},
 {id:'tool-a',op:'cylinder',params:{radius:2.5,height:12},refs:[]},
 {id:'tool-b',op:'cylinder',params:{radius:3,height:12},refs:[]},
 {id:'cut',op:'cut',params:{keepTools:true},refs:['target','tool-a','tool-b']}
]});
const manifestFor=doc=>({featureId:'cut',...context,operation:'cut',semanticVersion:'boolean.cut-1.0',codec:GEOMETRY_CODEC,units:'mm',coordinateSystem:'world-xyz-right-handed',kernelBuildId:[...VERIFIED_NATIVE_KERNELS][0],recipeFingerprint:geometryRecipeFingerprint(doc,'cut'),sourceSha256:sha(inputs[0]),inputSha256:inputs.map(sha),strategy:'multi-source-boolean',topologyBinding:{kind:'whole-sources',matchCount:3,numericIndicesTransferred:false},geometryArtifact:{sha256:sha(bytes('exact-test-container')),bytes:bytes('exact-test-container').length,format:GEOMETRY_CODEC,brepVersion:3},validation:{valid:true,solidCount:1}});
test('cut checkpoints bind every ordered input and survive the v3 container',async()=>{
 const doc=fixture(),manifest=manifestFor(doc),data=bytes('exact-test-container');
 const installed=installCompiledCandidate(doc,{manifest,bytes:data,context,recipeFingerprint:manifest.recipeFingerprint});
 const reopened=await decodeProject(encodeProjectV3(installed,{includeTimeline:false})),feature=reopened.features.at(-1);
 assert.deepEqual(compiledCheckpointBytes(reopened,feature,inputs),data);
 assert.equal(feature.params.keepTools,true);assert.deepEqual(feature.refs,['target','tool-a','tool-b']);
 assert.equal(compiledCheckpointBytes(reopened,feature,[inputs[0],inputs[1],bytes('changed second tool')]),null);
 assert.equal(compiledCheckpointBytes(reopened,feature,[inputs[0],inputs[2],inputs[1]]),null);
 const changed=structuredClone(reopened);changed.features[2].params.radius=4;
 assert.equal(compiledCheckpointBytes(changed,changed.features.at(-1),inputs),null);
 const damaged=structuredClone(feature);delete damaged.compiledCheckpoint.inputSha256;
 assert.throws(()=>compiledCheckpointBytes(reopened,damaged),{code:'ARTIFACT_CORRUPT'});
 const incomplete={...manifest,inputSha256:manifest.inputSha256.slice(0,2)};
 assert.throws(()=>installCompiledCandidate(doc,{manifest:incomplete,bytes:data,context,recipeFingerprint:manifest.recipeFingerprint}),{code:'RESULT_MISMATCH'});
});

test('installing a small Services checkpoint preserves v4 source assets and keeps the independent 20 MiB result gate',()=>{
 const source=bytes('retained exact source'),sourceHash=sha(source),doc={...fixture(),version:4,binaryAssets:{[sourceHash]:source}};
 doc.imports={source:{format:'step',assetHash:sourceHash}};
 doc.features[0]={id:'target',op:'import',params:{key:'source'},refs:[]};
 const data=bytes('exact-test-container'),manifest=manifestFor(doc);
 const installed=installCompiledCandidate(doc,{manifest,bytes:data,context,recipeFingerprint:manifest.recipeFingerprint});
 assert.equal(installed.version,4);
 assert.equal(installed.binaryAssets,doc.binaryAssets);
 assert.equal(installed.binaryAssets[sourceHash],source);
 assert.deepEqual(compiledCheckpointBytes(installed,installed.features.at(-1),inputs),data);
 const oversized=new Uint8Array(20*1024*1024+1);
 const oversizedManifest={...manifest,geometryArtifact:{...manifest.geometryArtifact,sha256:sha(oversized),bytes:oversized.length}};
 assert.throws(()=>installCompiledCandidate(doc,{manifest:oversizedManifest,bytes:oversized,context,recipeFingerprint:manifest.recipeFingerprint}),{code:'RESULT_TOO_LARGE_FOR_CLIENT'});
 assert.equal(doc.features.at(-1).compiledCheckpoint,undefined,'rejected result leaves source document untouched');
});
