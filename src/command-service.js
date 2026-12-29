import {tapDimensions} from './modeling/manufacturing/tap-tool.js';
import {normalizeChainSize} from './quick-models/chain-size.js';
import {restoreGrooveParams} from './modeling/feature-references/groove.js';
import { assertOperationContract, normalizeOperationParams, normalizeOperationPatch, validateOperationRefs, migratedOperationIds, getOperation, validateOperationExample, validateEditedOperation } from './operation-registry.js';
import { EDITOR_ACTIONS, INTERNAL_EDITOR_ACTIONS, validateEditorAction } from './editor-actions.js';
import {REFERENCE_ACTIONS,applyReferenceAction} from './reference-contracts.js';
import {resolvePlacement,describeResolvedPlacement,newFeaturePlacement,SPATIAL_MODE_PLACEMENT_MESSAGE} from './work-frame.js';
import {featureImpact} from './feature-dependencies.js';
import {describeSuppression,suppressionPlan} from './feature-suppression.js';
import { assertHistoryEditSafe } from './history-edit-safety.js';
import {assertFeatureCapacity} from './document-limits.js';
import {compileFeaturePlan} from './feature-plan.js';
import {fileByteBudget} from './browser-file-contracts.js';
import {binaryHash} from './contracts/operation-schema.js';
import {assertPatternExecution,PATTERN_OPERATIONS,uiPatternIntent} from './machining-intent.js';
import {boundedDiagnosticReport} from './modeling/diagnostic-report.js';
import {archiveReceiptResult,unresolvedReceipt} from './receipt-archive.js';
import {withErrorRecovery} from './error-recovery.js';
import {commitFacts} from './commit-facts.js';
import {compactWriteReceipt} from './receipt-compact.js';
import {validateStateProjection,projectStateRows} from './state-projection.js';
import {scopeOperationWarnings} from './body-state.js';

const clone=structuredClone;
const uid=()=>crypto.randomUUID();
const canonical=value=>JSON.stringify(value,(_k,v)=>v&&typeof v==='object'&&!Array.isArray(v)?Object.fromEntries(Object.keys(v).sort().map(k=>[k,v[k]])):v);
export function sameFeatureEdit(before,after){
  const fields=({params,name,placement,semanticsVersion})=>({params,name,placement,semanticsVersion});
  return canonical(fields(before))===canonical(fields(after));
}

// Projection only: matching, counts, tokens and cursors are unchanged.
// includeSpline:false keeps only spline.poleCount* so long section edge lists stay small.
export const QUERY_GEOMETRY_ITEM_FIELDS=Object.freeze([
  'kind','topologyId','faceId','edgeId','geomType','surfaceType','surfaceClass','curveType',
  'areaMm2','lengthMm','center','axis','radiusMm','normal','normalConvention','outwardGuaranteed',
  'planar','wireCount','outerLoopIndex','innerLoopCount','pointOnFace','closestPoint','centerDistanceToFaceMm','centerOnSurface',
  'periodicSeamAvoided','periodicSeam','startPoint','endPoint','lengthMidpoint','midpoint',
  'spline','poleCount','poleCountU','poleCountV','cylinder','edgeIds','adjacentFaceIds',
  'adjacentSurfaceTypes','bounds','boundaryLoopIndices','degenerate','normalAngleDeg','sharp'
]);
const QUERY_FIELD_HINT='没有 convexity（用 sharp 与 normalAngleDeg）；圆边半径用 radiusMm，柱面请取 cylinder 并读 cylinder.radiusMm；长度是 lengthMm；圆心或面心是 center（仅圆边和面）。';
export function queryUniqueDefault(filter){return !!(filter&&typeof filter==='object'&&!Array.isArray(filter)&&Object.keys(filter).length);}
export function slimQueryItems(items,fields,includeSpline=true){
  return items.map(item=>{
    let out=item;
    if(includeSpline===false&&item.spline){const {spline,...rest}=item;out={...rest,...(spline.poleCount!==undefined?{poleCount:spline.poleCount}:{}),...(spline.poleCountU!==undefined?{poleCountU:spline.poleCountU,poleCountV:spline.poleCountV}:{})};}
    if(Array.isArray(fields)){const keep=new Set(['kind','topologyId',...fields]);if(includeSpline===false){if(keep.has('spline'))['poleCount','poleCountU','poleCountV'].forEach(k=>keep.add(k));}out=Object.fromEntries(Object.entries(out).filter(([key])=>keep.has(key)));}
    return out;
  });
}
export function domainError(code,path,message,recoveryAction='NONE') {
  return Object.assign(new Error(message),{code,path,retryable:false,recoveryAction});
}
function fail(code,path,message,recovery){throw domainError(code,path,message,recovery);}
function object(value,keys,path){
  if(!value||typeof value!=='object'||Array.isArray(value))fail('PARAM_SCHEMA_INVALID',path,'Expected an object');
  for(const k of Object.keys(value))if(!keys.includes(k)){
    const expected=k==='generation'&&keys.includes('expectedGeneration')?'expectedGeneration':undefined;
    const error=domainError('PARAM_SCHEMA_INVALID',`${path}.${k}`,expected?`Unknown field "${k}". Use ${expected}. preview.start returns generation; commit, update and cancel require expectedGeneration.`:`Unknown field "${k}". Expected: ${keys.join(', ')}.`);
    error.details={unknownField:k,...(expected?{expected}:{}),expectedFields:keys};
    throw error;
  }
}
function requireCurrentPreview(info,args){
  if(!info||info.previewId!==args.previewId)fail('STALE_REFERENCE','args.previewId','Preview identity changed','READ_STATE_AND_REPLAN');
  if(info.generation!==args.expectedGeneration)fail('STALE_REFERENCE','args.expectedGeneration','Preview generation changed','READ_STATE_AND_REPLAN');
}
function aliasPreviewGeneration(args){
  if(!args||typeof args!=='object'||args.generation===undefined)return;
  if(args.expectedGeneration===undefined){args.expectedGeneration=args.generation;delete args.generation;return;}
  if(args.generation!==args.expectedGeneration){
    const error=domainError('PARAM_SCHEMA_INVALID','args.generation','generation 与 expectedGeneration 不一致。preview.start 返回 generation，commit/update/cancel 使用 expectedGeneration。');
    error.details={unknownField:'generation',expected:'expectedGeneration'};
    throw error;
  }
  delete args.generation;
}
function string(value,path,max=150){if(typeof value!=='string'||!value.length||value.length>max)fail('PARAM_SCHEMA_INVALID',path,`Expected nonempty string (max ${max})`);}
function finiteTree(v,path='args'){if(typeof v==='number'&&!Number.isFinite(v))fail('PARAM_SCHEMA_INVALID',path,'Number must be finite');if(v&&typeof v==='object')for(const[k,x]of Object.entries(v))finiteTree(x,`${path}.${k}`);}
function integer(v,path,min=0,max=Number.MAX_SAFE_INTEGER){if(!Number.isSafeInteger(v)||v<min||v>max)fail('PARAM_RANGE_INVALID',path,`Expected integer ${min}..${max}`);}
function ids(v,path,nonempty=false){if(!Array.isArray(v)||v.length>200||(nonempty&&!v.length))fail('PARAM_SCHEMA_INVALID',path,'Expected bounded ID array');v.forEach(x=>string(x,path));if(new Set(v).size!==v.length)fail('PARAM_SCHEMA_INVALID',path,'Duplicate references');}
const contextOf=s=>({sessionId:s.sessionId,documentId:s.documentId,documentInstanceId:s.documentInstanceId,revision:s.revision});
function errorResult(e,requestId,s){return withErrorRecovery({status:e.status==='unknown'||e.commitState==='unknown'?'unknown':'failed',requestId,error:{code:e.code||(/no material|remove material|无.*材料|未.*材料/i.test(e.message)?'NO_MATERIAL_REMOVED':'GEOMETRY_INVALID'),path:e.path||'args',message:e.message||String(e),retryable:false,recoveryAction:e.recoveryAction||'NONE',...(e.jobId?{jobId:e.jobId}:{}),...(e.idempotencyKey?{idempotencyKey:e.idempotencyKey}:{}),...(e.stage?{stage:e.stage}:{}),...(e.diagnosticsRef?{diagnosticsRef:e.diagnosticsRef}:{}),...(e.supportBinding?{supportBinding:boundedDiagnosticReport(e.supportBinding)}:{}),...(e.routingDecision?{routingDecision:e.routingDecision}:{}),...(e.commitState?{serviceCommitState:e.commitState}:{}),...(e.featureId?{featureId:e.featureId}:{}),...(e.featureFailure?{featureFailure:boundedDiagnosticReport(e.featureFailure)}:{}),...(e.details?{details:boundedDiagnosticReport(e.details)}:{}),...(e.report?{report:boundedDiagnosticReport(e.report)}:{}),...(e.affectedFeatureIds?{affectedFeatureIds:e.affectedFeatureIds,changedFeatureIds:e.changedFeatureIds}:{})},commitState:e.status==='unknown'||e.commitState==='unknown'?'unknown':'not_committed',currentRevision:s?.revision});}

// A single browser document remains authoritative. No DOM, UI selection or kernel copy.
export function createCommandService(adapter) {
  let tail=Promise.resolve(),instance=null;
  const receipts=new Map(),archivedReceipts=new Map(),tokens=new Map(),cursors=new Map(),referenceTokens=new Map();
  const receiptHash=fingerprint=>binaryHash(new TextEncoder().encode(fingerprint));
  function lookupReceipt(key,fingerprint){const full=receipts.get(key);if(full)return full;const old=archivedReceipts.get(key);if(!old)return;if(old.fingerprint!==receiptHash(fingerprint))fail('IDEMPOTENCY_KEY_REUSED','idempotencyKey','Archived key belongs to a different payload');return {fingerprint,result:old.result};}
  function makeReceiptRoom(){if(receipts.size<1000)return true;for(const [key,value]of receipts)if(!unresolvedReceipt(value.result)){archivedReceipts.set(key,{fingerprint:receiptHash(value.fingerprint),result:archiveReceiptResult(value.result)});receipts.delete(key);return true;}return false;}
  let referenceTokenRevision=-1;
  function contract(op,args){
    if(!adapter.allowAdvisory||migratedOperationIds.includes(op))return assertOperationContract(op,args);
    const card=getOperation(op);
    if(['import','remove'].includes(op))fail('CAPABILITY_UNAVAILABLE','args.op','Use the document/file operations');
    if(args.opVersion!==card.version)fail('OPERATION_VERSION_UNSUPPORTED','args.opVersion','Read current tool card');
    if(args.schemaHash!==card.schemaHash)fail('SCHEMA_MISMATCH','args.schemaHash','Read current tool card');
    return card;
  }
  function parameters(op,params,{creation=true,previous,patch}={}){
    if(op==='quickModel'){
      params=normalizeChainSize(params,{creation});
      if(creation&&params?.kind==='twoPieceEyelet')params={faceStyle:'flat',assemblyGapMm:0,explodedOffsetMm:0,...params};
    }
    if(creation&&op==='curveSweep'&&params?.pathType==='spine'){
      const law=params.profileLaw;
      const ellipseSections=law===undefined||Array.isArray(law)&&law.every(station=>station?.[1]?.kind==='ellipse');
      params={rollMode:'absolute',...(ellipseSections?{autoAlign:false}:{}),...params};
    }
    if(creation&&op==='bumpSet'&&params){
      params={requireConnected:true,requireExposed:true,...params};
    }
    if(migratedOperationIds.includes(op))return normalizeOperationParams(op,params);
    finiteTree(params);
    if(previous)validateEditedOperation(op,previous,patch,params);
    else validateOperationExample(op,params);
    return clone(params);
  }
  function snapshot(){const s=adapter.snapshot();if(instance!==s.documentInstanceId){instance=s.documentInstanceId;receipts.clear();archivedReceipts.clear();tokens.clear();cursors.clear();referenceTokens.clear();referenceTokenRevision=-1;}return s;}
  function context(input,s,{revision=true}={}){
    object(input,['sessionId','documentId','documentInstanceId','expectedRevision'],'context');
    for(const k of ['sessionId','documentId','documentInstanceId'])string(input[k],`context.${k}`);
    integer(input.expectedRevision,'context.expectedRevision');
    if(input.sessionId!==s.sessionId)fail('INSTANCE_MISMATCH','context.sessionId','Browser session changed','READ_STATE_AND_REPLAN');
    if(input.documentId!==s.documentId)fail('DOCUMENT_MISMATCH','context.documentId','Different document','READ_STATE_AND_REPLAN');
    if(input.documentInstanceId!==s.documentInstanceId)fail('INSTANCE_MISMATCH','context.documentInstanceId','Document was reloaded','READ_STATE_AND_REPLAN');
    if(revision&&input.expectedRevision!==s.revision)fail('REVISION_CONFLICT','context.expectedRevision','Model revision changed; no change performed','READ_STATE_AND_REPLAN');
  }
  function available(s,allowPreview=false){if(!s.kernelReady)fail('CAPABILITY_UNAVAILABLE','context','Kernel is not ready');if((s.preview&&!allowPreview)||s.previewComputing)fail('PREVIEW_ACTIVE','context','Apply or cancel the UI preview');if(s.busy)fail('CAPABILITY_UNAVAILABLE','context','Worker is busy');}
  function token(value,s,bodyId,kind){
    string(value,'selectionToken',2048);const t=tokens.get(value);
    if(!t||t.documentInstanceId!==s.documentInstanceId||t.revision!==s.revision)fail('STALE_REFERENCE','selectionToken','Selection is not in the current snapshot','QUERY_GEOMETRY_AGAIN');
    if(t.bodyId!==bodyId||t.kind!==kind)fail('SELECTION_CONFLICT','selectionToken','Selection kind/body does not match references');
    return t;
  }
  async function verifyToken(t){const result=await adapter.query({bodyId:t.bodyId,kind:t.kind,filter:{}});if(result.geometryFingerprint!==t.geometryFingerprint)fail('STALE_REFERENCE','selectionToken','Geometry fingerprint changed','QUERY_GEOMETRY_AGAIN');}
  function registerReferenceCandidates(contextValue,items){const s=snapshot();context(contextValue,s);if(referenceTokenRevision!==s.revision){referenceTokens.clear();referenceTokenRevision=s.revision;}if(referenceTokens.size+items.length>1000)fail('RESOURCE_LIMIT','queryReferences','Reference token cache is full');for(const item of items)referenceTokens.set(item.referenceId,clone(item));}
  async function verifiedReference(referenceId,s){string(referenceId,'args.referenceId',128);const item=referenceTokens.get(referenceId);if(!item||item.context.documentInstanceId!==s.documentInstanceId||item.context.revision!==s.revision)fail('STALE_REFERENCE','args.referenceId','Reference belongs to an older model snapshot','QUERY_REFERENCES_AGAIN');const source=item.source;if(source?.bodyId){if(!s.bodies.some(body=>body.id===source.bodyId))fail('STALE_REFERENCE','args.referenceId','Source body is missing','QUERY_REFERENCES_AGAIN');if(source.geometryFingerprint){const kind=source.topologyKind==='face'?'face':'edge',current=await adapter.query({bodyId:source.bodyId,kind,filter:{}});if(current.geometryFingerprint!==source.geometryFingerprint)fail('STALE_REFERENCE','args.referenceId','Source geometry has changed','QUERY_REFERENCES_AGAIN');}}return item;}
  async function verifyNamedPlacement(placement,s,refs){const a=placement?.sourceAnchor;if(a?.kind!=='named')return;const anchor=s.referenceSystem?.bodyAnchors?.find(item=>item.anchorId===a.anchorId&&item.status==='valid');if(!anchor||!refs.includes(anchor.bodyId)||!s.bodies.some(body=>body.id===anchor.bodyId))fail('STALE_REFERENCE','args.placement.sourceAnchor','Named source anchor is not on the current source body');const current=await adapter.query({bodyId:anchor.bodyId,kind:'edge',filter:{}});if(current.geometryFingerprint!==anchor.geometryFingerprint)fail('STALE_REFERENCE','args.placement.sourceAnchor','Named source anchor geometry changed','QUERY_REFERENCES_AGAIN');}
  function getState(input={}){
    const requestId=uid();let s;
    try{s=snapshot();object(input,['sessionId','include','compact','featureIds','featureFields','bodyIds','bodyFields'],'input');string(input.sessionId,'sessionId');if(input.sessionId!==s.sessionId)fail('INSTANCE_MISMATCH','sessionId','Unknown current session');
      if(input.compact!==undefined&&typeof input.compact!=='boolean')fail('PARAM_SCHEMA_INVALID','compact','Expected boolean');
      // compact=true: identity + summary + body id/name/kind only. Agents reuse requestContext for the next write.
      const include=input.include??(input.compact?['summary','bodiesLite','selection']:['summary','bodies','capabilities']);
      const allowed=['summary','features','bodies','bodiesLite','selection','capabilities','references','reliefDesigns'];
      if(!Array.isArray(include)||include.some(x=>!allowed.includes(x)))fail('PARAM_SCHEMA_INVALID','include','Unknown state field');
      const ctx=contextOf(s);
      const r={status:'read',context:ctx,requestContext:{sessionId:ctx.sessionId,documentId:ctx.documentId,documentInstanceId:ctx.documentInstanceId,expectedRevision:ctx.revision},persistence:s.persistence,preview:{active:!!s.preview,computing:!!s.previewComputing}};
      if(include.includes('summary'))r.summary={name:s.documentName,featureCount:s.features.length,bodyCount:s.bodies.length,busy:s.busy,kernelReady:s.kernelReady,dirty:!!s.dirty,...(s.restoredFrom?{restoredFrom:clone(s.restoredFrom)}:{})};
      if(include.includes('reliefDesigns'))r.reliefDesigns=clone(s.reliefDesigns||[]);
      validateStateProjection(input);
      if(include.includes('features')){
        let features=describeSuppression(s.features);
        if(input.featureFields?.some(field=>field==='impact'||field.startsWith('impact.'))){
          // Computing every transitive closure is unbounded for long histories.
          if(!input.featureIds)fail('PARAM_SCHEMA_INVALID','featureIds','读取影响范围时请指定目标特征。');
          const selected=new Set(input.featureIds);
          features=features.filter(row=>selected.has(row.id)).map(row=>({...row,impact:featureImpact(s.features,row.id)}));
        }
        r.features=projectStateRows(features,input.featureIds,input.featureFields);
      }
      if(include.includes('bodies'))r.bodies=projectStateRows(s.bodies,input.bodyIds,input.bodyFields);
      if(include.includes('bodiesLite'))r.bodies=(s.bodies||[]).map(({id,name,kind,bounds,metricsDeferred})=>({id,...(name?{name}:{}),...(kind?{kind}:{}),...(bounds?{bounds:clone(bounds)}:{}),...(metricsDeferred===true?{metricsDeferred:true}:{})}));
      r.coverageDetails={
        bodies:Array.isArray(r.bodies)?{profile:include.includes('bodiesLite')?'lite':'full',complete:true,totalCount:s.bodies.length,returnedCount:r.bodies.length,fields:include.includes('bodiesLite')?['id','name','kind','bounds']:[...new Set(r.bodies.flatMap(body=>Object.keys(body)))]}:{complete:false,reason:'not_requested'},
        features:Array.isArray(r.features)?{profile:'full',complete:true,totalCount:s.features.length,returnedCount:r.features.length,fields:[...new Set(r.features.flatMap(feature=>Object.keys(feature)))]}:{complete:false,reason:'not_requested'}
      };
      for(const [key,ids,fields] of [['features',input.featureIds,input.featureFields],['bodies',input.bodyIds,input.bodyFields]])if(Array.isArray(r[key])&&(ids||fields)){
        if(key==='bodies'&&include.includes('bodiesLite'))r.bodies=projectStateRows(r.bodies,ids,fields);
        r.coverageDetails[key]={profile:fields?'lite':'full',complete:!ids,totalCount:key==='features'?s.features.length:s.bodies.length,returnedCount:r[key].length,fields:fields?['id',...fields]:[...new Set(r[key].flatMap(row=>Object.keys(row)))]};
        if(ids)r[key+'Read']={requestedIds:ids,missingIds:ids.filter(id=>!r[key].some(row=>row.id===id))};
      }
      if(include.includes('selection'))r.selection={bodyIds:clone(s.selectedIds),topology:clone(s.selectedTopology)};
      if(include.includes('references'))r.references=clone(s.referenceSystem);
      if(include.includes('capabilities'))r.capabilities={runtimeAvailability:s.kernelReady&&!s.busy&&!s.preview&&!s.previewComputing?'available':'not_ready',executeV2Operations:[...migratedOperationIds],geometryQuery:{faces:['plane'],edges:['line','circle'],loopRole:false,bounds:true,adjacentSurfaceTypes:true,boundaryLoopIndices:true,expectedCount:true,pointOnFace:true,surfaceClass:true},idempotencyGuarantee:'same document runtime instance; memory only; no cross-reload guarantee'};
      return r;
    }catch(e){return errorResult(e,requestId,s);}
  }
  async function queryGeometry(input){
    const requestId=uid();let s;
    try{s=snapshot();object(input,['context','bodyId','kind','filter','requireUnique','expectedCount','limit','cursor','fields','includeSpline'],'input');context(input.context,s);available(s);
      string(input.bodyId,'bodyId');if(!s.bodies.some(b=>b.id===input.bodyId))fail('STALE_REFERENCE','bodyId','Body is not current');
      if(input.kind==='ffdControlEnvelope'||input.kind==='tapSchematic'){
        const envelope=input.kind==='ffdControlEnvelope';
        object(input,envelope?['context','bodyId','kind']:['context','bodyId','kind','filter'],'input');
        const read=async kind=>{
          const result=await adapter.query({bodyId:input.bodyId,kind,filter:{}});
          const latest=snapshot();
          context(input.context,latest);
          available(latest);
          if(result.bodyId!==input.bodyId)fail('STALE_REFERENCE','bodyId','查询来源已改变');
          return result;
        };
        const receipt={status:'read',context:contextOf(s),bodyId:input.bodyId,kind:input.kind};
        if(envelope){
          const {boundsMm,pointCount,frame}=await read(input.kind);
          if(frame!=='world'||!Number.isSafeInteger(pointCount)||pointCount<=0||
             !Array.isArray(boundsMm)||boundsMm.length!==2||
             !boundsMm.every(row=>Array.isArray(row)&&row.length===3&&row.every(Number.isFinite))||
             boundsMm[0].some((x,i)=>x>=boundsMm[1][i]))
            fail('GEOMETRY_INVALID','bodyId','控制点包络无效');
          return {...receipt,frame,pointCount,boundsMm};
        }
        const f=input.filter;
        object(f,['selectionToken','point','threadSize','depthMm'],'filter');
        const t=token(f.selectionToken,s,input.bodyId,'face');
        if(t.ids.length!==1)fail('AMBIGUOUS_SELECTION','filter.selectionToken','请选择唯一平面');
        const supportedSizes=getOperation('tap').inputSchema.properties.threadSize.enum;
        if(!supportedSizes.includes(f.threadSize))
          fail('PARAM_SCHEMA_INVALID','filter.threadSize',`攻牙规格须为 ${supportedSizes.join('、')}。`);
        let dims;
        try{dims=tapDimensions(f);}catch(error){
          const field=error.code==='TAP_DEPTH_INVALID'?'depthMm':error.code==='TAP_POINT_INVALID'?'point':'threadSize';
          fail('PARAM_SCHEMA_INVALID','filter.'+field,error.message);
        }
        const {geometryFingerprint,items}=await read('face');
        if(t.geometryFingerprint!==geometryFingerprint)
          fail('STALE_REFERENCE','filter.selectionToken','选面几何已变化');
        const face=items.find(item=>item.topologyId===t.ids[0]);
        if(!face?.planar||face.normal?.length!==3||!face.normal.every(Number.isFinite))
          fail('PARAM_SCHEMA_INVALID','filter.selectionToken','攻牙示意需要平面');
        return {...receipt,materialChecked:false,faceId:t.ids[0],point:[...dims.point],
          inward:face.normal.map(x=>-x),threadSize:dims.size,depthMm:dims.depth,
          diameterMm:dims.diameterMm,boreDiameterMm:2*dims.radius,pitchMm:dims.pitchMm};
      }
      if(!['face','edge'].includes(input.kind))fail('PARAM_SCHEMA_INVALID','kind','Expected face, edge, ffdControlEnvelope or tapSchematic');
      if(input.requireUnique!==undefined&&typeof input.requireUnique!=='boolean')fail('PARAM_SCHEMA_INVALID','requireUnique','Expected boolean');
      if(input.expectedCount!==undefined)integer(input.expectedCount,'expectedCount',1,100000);
      const requireUnique=input.requireUnique??queryUniqueDefault(input.filter);
      const pageLimit = 100;
      const limit = input.limit ?? (requireUnique ? 20 : pageLimit);
      if (!Number.isSafeInteger(limit) || limit < 1 || limit > pageLimit) {
        throw Object.assign(domainError('PARAM_RANGE_INVALID','limit',
          'queryGeometry 的 limit 须为 1–100 的整数。需要更多候选时，用返回的 nextCursor 请求下一页。','CORRECT_PARAMETERS'), {
          details: { operation:'queryGeometry', requestedValue:Number.isFinite(limit) ? limit : null, minimum:1, maximum:pageLimit }
        });
      }
      if(input.includeSpline!==undefined&&typeof input.includeSpline!=='boolean')fail('PARAM_SCHEMA_INVALID','includeSpline','Expected boolean');
      if(input.fields!==undefined&&(!Array.isArray(input.fields)||!input.fields.length||input.fields.length>32||input.fields.some(f=>typeof f!=='string'||!/^[A-Za-z][A-Za-z0-9]{0,47}$/.test(f))))fail('PARAM_SCHEMA_INVALID','fields','Expected 1-32 item field names');
      if(input.fields){const unknown=input.fields.filter(field=>!QUERY_GEOMETRY_ITEM_FIELDS.includes(field));if(unknown.length)fail('PARAM_SCHEMA_INVALID','fields',`未知字段 ${unknown.join(', ')}。允许：${QUERY_GEOMETRY_ITEM_FIELDS.join(', ')}。${QUERY_FIELD_HINT}`);}
      const slim=items=>slimQueryItems(items,input.fields,input.includeSpline);
      const filter=clone(input.filter??{});finiteTree(filter,'filter');
      object(filter,input.kind==='face'?['surfaceType','normal','atExtreme','bounds']:['curveType','lengthRangeMm','radiusRangeMm','onFaceToken','bounds','adjacentSurfaceTypes','loopIndex'],'filter');
      if(filter.onFaceToken!==undefined){const t=token(filter.onFaceToken,s,input.bodyId,'face');if(t.ids.length!==1)fail('AMBIGUOUS_SELECTION','filter.onFaceToken','One face is required');await verifyToken(t);filter.onFaceId=t.ids[0];delete filter.onFaceToken;}
      const result=await adapter.query({bodyId:input.bodyId,kind:input.kind,filter});
      context(input.context,snapshot());available(snapshot());
      if(result.matchCount===0||input.expectedCount!==undefined&&input.expectedCount!==result.matchCount){const e=domainError(result.matchCount===0?'NO_MATCH':'SELECTION_COUNT_CHANGED','filter',result.matchCount===0?'No geometry matches':'Geometry match count differs from expectedCount','QUERY_GEOMETRY_AGAIN');e.report={stage:'selection',attemptCount:0,matchCount:result.matchCount,expectedCount:input.expectedCount??null,filter:clone(input.filter??{})};throw e;}
      const listingFingerprint=canonical({context:input.context,bodyId:input.bodyId,kind:input.kind,filter,requireUnique:false,limit});
      if(requireUnique&&result.matchCount>1){const shown=Math.min(limit,result.matchCount),kindLabel=input.kind==='face'?'面':'边';const r=errorResult(domainError('AMBIGUOUS_SELECTION','filter',`匹配到 ${result.matchCount} 个${kindLabel}。带筛选条件时查询默认要求唯一结果；无筛选列出全部候选时默认 requireUnique:false。要列出候选请传 requireUnique:false，或收窄 filter。本次仍返回前 ${shown} 项供查看，没有生成 selectionToken。`,'REFINE_QUERY'),requestId,s);let nextCursor=null;if(shown<result.matchCount){if(cursors.size>=1000)fail('RESOURCE_LIMIT','query','Selection cache is full; reload to start a new instance');nextCursor=uid();cursors.set(nextCursor,{fingerprint:listingFingerprint,offset:shown});}return {...r,matchCount:result.matchCount,items:slim(result.items.slice(0,limit)),ambiguous:true,requireUnique:true,listingHint:'requireUnique:false',defaultLimit:limit,nextCursor,context:contextOf(s)};}
      const fingerprint=canonical({context:input.context,bodyId:input.bodyId,kind:input.kind,filter,requireUnique,expectedCount:input.expectedCount,limit});
      let offset=0;
      if(input.cursor!==undefined){string(input.cursor,'cursor',2048);const c=cursors.get(input.cursor);if(!c||c.fingerprint!==fingerprint)fail('STALE_REFERENCE','cursor','Cursor does not match this snapshot/query');offset=c.offset;}
      if(tokens.size>=1000||cursors.size>=1000)fail('RESOURCE_LIMIT','query','Selection cache is full; reload to start a new instance');
      const selectionToken=uid();tokens.set(selectionToken,{documentInstanceId:s.documentInstanceId,revision:s.revision,bodyId:input.bodyId,kind:input.kind,ids:result.items.map(x=>x.topologyId),geometryFingerprint:result.geometryFingerprint});
      let nextCursor=null;if(offset+limit<result.matchCount){nextCursor=uid();cursors.set(nextCursor,{fingerprint,offset:offset+limit});}
      return {status:'read',context:contextOf(s),bodyId:input.bodyId,kind:input.kind,matchCount:result.matchCount,items:slim(result.items.slice(offset,offset+limit)),...(input.fields||input.includeSpline===false?{itemProjection:{fields:input.fields?['kind','topologyId',...input.fields.filter(f=>!['kind','topologyId'].includes(f))]:'all',includeSpline:input.includeSpline!==false}}:{}),selectionToken,nextCursor,ambiguous:result.matchCount>1,geometryFingerprint:result.geometryFingerprint};
    }catch(e){return errorResult(e,requestId,s);}
  }
  async function executeOnce(input,options){
    const requestId=options.requestId??uid();let s,key,fingerprint,revisionBefore,featurePlan;
    try{
      s=snapshot();object(input,['context','idempotencyKey','action','args'],'input');context(input.context,s,{revision:false});
      string(input.idempotencyKey,'idempotencyKey',128);key=input.idempotencyKey;
      if(Object.hasOwn(INTERNAL_EDITOR_ACTIONS,input.action)&&options.referenceResourceValidated!==true)fail('PARAM_SCHEMA_INVALID','action','Use the registered-resource reliefDesignReference page method');
      const bytePreview=input.action==='preview.start'&&input.args?.fileImport?.data instanceof Uint8Array;
      const byteReference=input.action==='document.reliefDesignReference'&&input.args?.source?.bytes instanceof Uint8Array;
      const signatureInput=bytePreview?{...input,args:{...input.args,fileImport:{...input.args.fileImport,data:{sha256:binaryHash(input.args.fileImport.data),bytes:input.args.fileImport.data.length}}}}:byteReference?{...input,args:{...input.args,source:{...input.args.source,bytes:{sha256:binaryHash(input.args.source.bytes),bytes:input.args.source.bytes.length}}}}:input;
      fingerprint=canonical({...signatureInput,context:{...input.context,sessionId:undefined}});
      const previous=lookupReceipt(key,fingerprint);
      if(previous){if(previous.fingerprint!==fingerprint)fail('IDEMPOTENCY_KEY_REUSED','idempotencyKey','Key has a different payload');return clone(previous.result);}
      const allowPreview=['preview.update','preview.commit','preview.cancel'].includes(input.action);
      context(input.context,s);available(s,allowPreview);finiteTree(signatureInput);
      // A workbench candidate has not received its editable recipe bindings yet.
      if(allowPreview&&s.previewInfo?.owner==='workbench')
        fail('WORKBENCH_RUN_REQUIRED','action','脚本工作台预览请使用 workbench.status、workbench.apply 或 workbench.cancel。');
      if(!makeReceiptRoom())fail('RESOURCE_LIMIT','idempotencyKey','1000 unresolved receipts; reconcile the original operation before another write');
      if(options.signal?.aborted)fail('CANCELLED','context','Cancelled before commit');
      const a=bytePreview?{...clone({...input.args,fileImport:{...input.args.fileImport,data:undefined}}),fileImport:{...input.args.fileImport}}:clone(input.args);let command,args,op,refs=[];
      switch(input.action){
        case 'feature.addMany':{
          assertFeatureCapacity(s.features,Array.isArray(a?.features)?a.features.length:0);
          featurePlan=await compileFeaturePlan(a,s,{uid,verifyPlacement:verifyNamedPlacement,validateContract:contract,normalizeParams:parameters});
          command='add_features';args=featurePlan;break;
        }
        case 'preview.start':{
          if(a?.featureEdit!==undefined){
            object(a,['featureEdit'],'args');object(a.featureEdit,['featureId','params','name'],'args.featureEdit');const edit=a.featureEdit;string(edit.featureId,'args.featureEdit.featureId');const feature=s.features.find(f=>f.id===edit.featureId);if(!feature)fail('STALE_REFERENCE','args.featureEdit.featureId','Unknown feature');op=feature.op;const params=migratedOperationIds.includes(op)?normalizeOperationPatch(op,feature.params,edit.params):parameters(op,{...feature.params,...edit.params},{creation:false,previous:feature.params,patch:edit.params});if(edit.name!==undefined)string(edit.name,'args.featureEdit.name',120);
            command='preview_feature_edit';args={featureId:feature.id,params,name:edit.name,previewIdentity:{previewId:uid(),generation:1,baseRevision:s.revision,owner:options.fromUI?'ui':'api',featureId:feature.id}};break;
          }
          if(a?.fileImport!==undefined){object(a,['fileImport'],'args');object(a.fileImport,['resourceId','name','mime','data','placement','partIds'],'args.fileImport');for(const key of ['resourceId','name'])string(a.fileImport[key],'args.fileImport.'+key,255);if(a.fileImport.data instanceof Uint8Array){if(!a.fileImport.data.length||a.fileImport.data.length>fileByteBudget(a.fileImport.name))fail('SIZE_LIMIT','args.fileImport.data','Exact source exceeds its byte budget');}else string(a.fileImport.data,'args.fileImport.data',28*1024*1024);const sculta=/\.sculta$/i.test(a.fileImport.name);if(!sculta&&!/\.(step|stp|brep|brp)$/i.test(a.fileImport.name))fail('FORMAT_UNSUPPORTED','args.fileImport.name','File preview requires STEP, BREP or Sculta');if(sculta?a.fileImport.placement!==undefined:a.fileImport.placement===undefined)fail('FRAME_INVALID','args.fileImport.placement','Sculta retains source coordinates, STEP/BREP require explicit placement');if(!sculta&&a.fileImport.partIds!==undefined)fail('PARAM_SCHEMA_INVALID','args.fileImport.partIds','partIds requires Sculta');command='preview_file';args={fileImport:{...a.fileImport,...(sculta?{}:{placement:resolvePlacement(a.fileImport.placement,s.referenceSystem,'import',{})})},previewIdentity:{previewId:uid(),generation:1,baseRevision:s.revision,owner:options.fromUI?'ui':'api'}};break;}
        }
        // Ordinary preview and add share the same feature contract.
        case 'feature.add':{
          object(a,['op','opVersion','schemaHash','params','refs','name','selectionToken','placement'],'args');string(a.op,'args.op',60);op=a.op;
          contract(op,a);ids(a.refs,'args.refs');validateOperationRefs(op,a.refs);refs=a.refs;
          if(refs.some(id=>!s.bodies.some(b=>b.id===id)))fail('STALE_REFERENCE','args.refs','该 id 不是当前实体。特征替换来源后旧 body id 失效，请改用回执的 createdBodyIds 或 replacements.after，不要沿用被消耗的来源。');
          if(a.selectionToken!==undefined){
            if(!['fillet','chamfer','shell','tap','faceHole','smoothTransition'].includes(op))fail('SELECTION_CONFLICT','args.selectionToken','Operation does not accept a token');
            if(!a.params||['edgeIds','faceIds','faceId','allEdges'].some(k=>Object.hasOwn(a.params,k)))fail('SELECTION_CONFLICT','args.params','Token conflicts with explicit topology');
            // Validate user input before injecting trusted topology indices.
            normalizeOperationParams(op,a.params,{phase:'input',selectionToken:a.selectionToken});
            const t=token(a.selectionToken,s,refs[0],['fillet','chamfer'].includes(op)?'edge':'face');await verifyToken(t);
            if(['tap','faceHole'].includes(op)&&t.ids.length!==1)fail('AMBIGUOUS_SELECTION','selectionToken','One face is required');
            if(['fillet','chamfer'].includes(op))a.params.edgeIds=t.ids;else if(['shell','smoothTransition'].includes(op))a.params.faceIds=t.ids;else a.params.faceId=t.ids[0];
          }
          if(PATTERN_OPERATIONS.includes(op)&&options.fromUI&&!a.params?.machiningIntent){
            a.params={...a.params,machiningIntent:uiPatternIntent(op,a.params)};
          }
          assertPatternExecution(op,a.params,{required:true});
          a.params=parameters(op,a.params);if(['transform','copy'].includes(op)&&a.params.mode&&a.placement===undefined)fail('FRAME_INVALID','args.placement',SPATIAL_MODE_PLACEMENT_MESSAGE);if(a.name!==undefined)string(a.name,'args.name',120);await verifyNamedPlacement(a.placement,s,refs);
          command=input.action==='preview.start'?'preview_feature':'add_feature';args={op,params:a.params,refs,name:a.name,placement:resolvePlacement(newFeaturePlacement(a.placement,s.referenceSystem,op),s.referenceSystem,op,a.params),placementExplicit:a.placement!==undefined,...(input.action==='preview.start'?{previewIdentity:{previewId:uid(),generation:1,baseRevision:s.revision,owner:options.fromUI?'ui':'api'}}:{})};break;
        }
        case 'preview.update':{
          aliasPreviewGeneration(a);
          object(a,['previewId','expectedGeneration','patch'],'args');string(a.previewId,'args.previewId',128);integer(a.expectedGeneration,'args.expectedGeneration',1);
          requireCurrentPreview(s.previewDraft&&s.previewInfo,a);
          object(a.patch,['params','placement'],'args.patch');if(!Object.keys(a.patch).length)fail('PARAM_SCHEMA_INVALID','args.patch','Preview patch must change params or placement');
          const draft=s.previewDraft;op=draft.op;
          if(op==='import'){if(a.patch.params!==undefined||a.patch.placement===undefined)fail('PARAM_SCHEMA_INVALID','args.patch','File preview update only accepts placement');const placement=resolvePlacement(a.patch.placement,s.referenceSystem,'import',{});command='preview_file_update';args={placement,previewIdentity:{...s.previewInfo,generation:s.previewInfo.generation+1}};break;}
          const merged={...draft.params,...(a.patch.params??{})};
          const params=migratedOperationIds.includes(op)?normalizeOperationPatch(op,draft.params,a.patch.params??{}):parameters(op,merged,{creation:false,previous:draft.params,patch:a.patch.params});
          const rawPlacement=a.patch.placement??(draft.placement?{version:1,frame:{kind:'snapshot',origin:draft.placement.frameSnapshot.origin,quaternion:draft.placement.frameSnapshot.quaternion},sourceAnchor:draft.placement.sourceAnchor}:undefined);
          await verifyNamedPlacement(rawPlacement,s,draft.refs||[]);
          const placement=resolvePlacement(rawPlacement,s.referenceSystem,op,params);
          command=s.previewInfo.featureId?'preview_feature_edit_update':'preview_update';args={op,params,refs:draft.refs,name:draft.name,placement,...(s.previewInfo.featureId?{featureId:s.previewInfo.featureId}:{}),previewIdentity:{...s.previewInfo,generation:s.previewInfo.generation+1}};break;
        }
        case 'feature.edit':{
          object(a,['featureId','opVersion','schemaHash','params','name','placement','suppressed'],'args');string(a.featureId,'args.featureId');
          const index=s.features.findIndex(f=>f.id===a.featureId);if(index<0)fail('STALE_REFERENCE','args.featureId','Unknown feature');
          const feature=s.features[index];op=feature.op;
          // Same as run/add: omit opVersion/schemaHash and the edited operation's current card fills them.
          // An explicit mismatch is still rejected.
          if(a.opVersion===undefined||a.schemaHash===undefined){const card=getOperation(op);if(a.opVersion===undefined)a.opVersion=card.version;if(a.schemaHash===undefined)a.schemaHash=card.schemaHash;}
          try{contract(op,a);}catch(e){if(['SCHEMA_MISMATCH','OPERATION_VERSION_UNSUPPORTED'].includes(e.code))throw Object.assign(e,{message:`feature.edit 需要被编辑特征的 ${op} 工具卡的 opVersion/schemaHash（不是 feature.edit 卡）；请 getTool({id:'${op}'}) 后重试。`,details:{featureId:a.featureId,op,toolId:op,field:e.path}});throw e;}
          if(Object.hasOwn(a,'suppressed')){
            if(typeof a.suppressed!=='boolean'||a.name!==undefined||a.placement!==undefined)
              fail('PARAM_SCHEMA_INVALID','args.suppressed','Set a boolean switch separately from parameter, placement and name edits.');
            object(a.params,[],'args.params');
            command='set_feature_suppression';
            args={featureId:a.featureId,suppressed:a.suppressed};
            break;
          }
          const previous=op==='projectedGroove'?restoreGrooveParams(feature.params):feature.params;
          const merged=['transform','copy'].includes(op)&&a.params?.mode&&!feature.params.mode?a.params:{...previous,...a.params};
          const params=migratedOperationIds.includes(op)?normalizeOperationPatch(op,feature.params,a.params):parameters(op,merged,{creation:false,previous:feature.params,patch:a.params});if(['transform','copy'].includes(op)&&params.mode&&a.placement===undefined&&!feature.placement)fail('FRAME_INVALID','args.placement',SPATIAL_MODE_PLACEMENT_MESSAGE);if(a.name!==undefined)string(a.name,'args.name',120);await verifyNamedPlacement(a.placement,s,feature.refs||[]);
          command='edit_feature';args={featureId:a.featureId,params,name:a.name,...(Object.hasOwn(a,'placement')?{placement:resolvePlacement(a.placement,s.referenceSystem,op,params)}:{})};break;
        }
        case 'document.parameters':
          object(a,['parameters','bindings'],'args');object(a.parameters,Object.keys(a.parameters||{}),'args.parameters');finiteTree(a.parameters);
          if(a.bindings!==undefined){object(a.bindings,Object.keys(a.bindings||{}),'args.bindings');finiteTree(a.bindings);}
          command='set_parameters';args=clone(a);break;
        case 'feature.remove':object(a,['bodyIds'],'args');ids(a.bodyIds,'args.bodyIds',true);if(a.bodyIds.some(id=>!s.bodies.some(b=>b.id===id)))fail('STALE_REFERENCE','args.bodyIds','Body is not current');refs=a.bodyIds;command='remove';args={ids:refs};break;
        case 'history.undo':case 'history.redo':case 'document.refresh':object(a,[],'args');command=input.action.split('.')[1];args={};break;
        case 'preview.commit':case 'preview.cancel':{
          aliasPreviewGeneration(a);
          if(s.previewInfo){object(a,['previewId','expectedGeneration'],'args');string(a.previewId,'args.previewId',128);integer(a.expectedGeneration,'args.expectedGeneration',1);requireCurrentPreview(s.previewInfo,a);}
          else object(a,[],'args');command=input.action;args=clone(a);break;
        }
        default:if(REFERENCE_ACTIONS.includes(input.action)){let proof;if(input.action==='reference.setWorkFrame'&&a?.referenceId!==undefined){const item=await verifiedReference(a.referenceId,s);if(item.kind!=='point'||!item.worldPoint?.every((v,i)=>Math.abs(v-a.origin?.[i])<=1e-6))fail('SOURCE_ANCHOR_INVALID','args.referenceId','Reference point does not match requested origin');delete a.referenceId;}if(input.action==='reference.setBodyAnchor'){if(!s.bodies.some(body=>body.id===a?.bodyId))fail('STALE_REFERENCE','args.bodyId','Body is not current');const item=await verifiedReference(a.referenceId,s);if(item.kind!=='point'||item.source?.bodyId!==a.bodyId||!item.source.geometryFingerprint)fail('SOURCE_ANCHOR_INVALID','args.referenceId','Exact point on the specified body required');proof={bodyId:a.bodyId,worldPoint:item.worldPoint,geometryFingerprint:item.source.geometryFingerprint};}args={action:input.action,referenceSystem:applyReferenceAction(s.referenceSystem,input.action,a,proof)};command='reference_action';break;}if(Object.hasOwn(EDITOR_ACTIONS,input.action)||Object.hasOwn(INTERNAL_EDITOR_ACTIONS,input.action)){({command,args}=validateEditorAction(input.action,a,s));break;}fail('PARAM_SCHEMA_INVALID','action','Unsupported action');
      }
      if(command==='edit_feature')assertHistoryEditSafe(s,{features:s.features.map(feature=>feature.id===args.featureId?{...feature,params:args.params,...(args.placement?{placement:args.placement}: {})}:feature)});
      if(['add_feature','preview_feature','preview_update','preview_file','preview_file_update'].includes(command)||command==='preview.commit'&&s.preview)assertFeatureCapacity(s.features,1);
      if(command==='editor_action'&&input.action==='body.align')assertFeatureCapacity(s.features,args.values.bodyIds.length);
      if(command==='editor_action'&&input.action==='body.explode')assertFeatureCapacity(s.features,s.bodies.find(body=>body.id===args.values.bodyId).solidCount);
      context(input.context,snapshot());available(snapshot(),allowPreview);revisionBefore=s.revision;
      await adapter.execute(command,args,{signal:options.signal,expectedRevision:s.revision,origin:options.fromUI?'user':'agent',fromUI:options.fromUI===true});
      const after=snapshot();let result;
      if(after.revision===revisionBefore){const afterCtx0=contextOf(after);result={status:'no_change',requestId,context:afterCtx0,requestContext:{sessionId:afterCtx0.sessionId,documentId:afterCtx0.documentId,documentInstanceId:afterCtx0.documentInstanceId,expectedRevision:afterCtx0.revision},commitState:'not_committed'};}
      else{
        const createdFeatureIds=after.features.filter(f=>!s.features.some(x=>x.id===f.id)).map(f=>f.id);
        const createdBodyIds=after.bodies.filter(b=>!s.bodies.some(x=>x.id===b.id)).map(b=>b.id);
        const removedIds=new Set(s.bodies.filter(b=>!after.bodies.some(x=>x.id===b.id)).map(b=>b.id));
        const replacements=after.features.filter(f=>createdFeatureIds.includes(f.id)&&createdBodyIds.includes(f.id)).flatMap(f=>(f.refs||[]).filter(id=>removedIds.has(id)).map(id=>({before:id,after:f.id})));
        const afterCtx=contextOf(after);result={status:'committed',requestId,transactionId:uid(),documentId:after.documentId,documentInstanceId:after.documentInstanceId,revisionBefore,revisionAfter:after.revision,context:afterCtx,requestContext:{sessionId:afterCtx.sessionId,documentId:afterCtx.documentId,documentInstanceId:afterCtx.documentInstanceId,expectedRevision:after.revision},createdFeatureIds,createdBodyIds,replacements,validation:{geometry:'passed',...(args?.placement?{placement:'passed'}:{}),...(command==='add_feature'&&['hole','multiHole','multiPocket','faceHole','slot','holeWizard','tap','outerTurn','innerTurn','faceGroove','groupedCut'].includes(op)?{materialRemoved:true}:{}),...(command==='add_feature'&&op==='multiBoss'?{materialAdded:true}:{})},persistence:after.persistence,warnings:scopeOperationWarnings(after.warnings,{createdBodyIds,replacements,deletedBodyIds:[...removedIds],refs,editedBodyIds:command==='edit_feature'&&args.featureId?[args.featureId]:[]})};
      }
      if(result.status==='committed')result.deletedBodyIds=s.bodies.filter(body=>!after.bodies.some(next=>next.id===body.id)).map(body=>body.id);
      if(command==='set_feature_suppression'){
        const before=suppressionPlan(s.features).disabled,now=suppressionPlan(after.features).disabled;
        result.suppression={featureId:args.featureId,suppressed:args.suppressed,
          blockedBy:now.get(args.featureId)?.blockedBy??[],
          paused:[...now.keys()].filter(id=>!before.has(id)),
          resumed:[...before.keys()].filter(id=>!now.has(id))};
      }
      if(command==='editor_action')result.validation={geometry:result.status==='committed'&&['body.explode','body.align','history.restore'].includes(input.action)?'passed':'unchanged',editor:'passed'};
      if(command==='add_features')result.featurePlan={atomic:true,featureCount:args.features.length,featureIds:clone(args.featureIds)};
      if(command==='reference_action'){result.validation={geometry:'unchanged',reference:'passed'};result.referenceSystem=clone(after.referenceSystem);}
      if(args?.placement)result.resolvedPlacement={...describeResolvedPlacement(op,args.params,args.placement),geometryValidated:result.status==='committed',referenceQuality:'provided-coordinates',binding:'snapshot'};
      if(args?.params&&op){const effective=after.previewDraft?.params&&input.action.startsWith('preview.')?after.previewDraft.params:after.features.find(feature=>feature.id===(args.featureId||result.createdFeatureIds?.[0]))?.params;result.numericInput={policy:'exact',requestedParams:clone(input.args?.params||input.args?.patch?.params||input.args?.featureEdit?.params||{}),effectiveParams:clone(effective||args.params),quantizationWarnings:[]};}
      if(args?.fileImport?.placement)result.resolvedPlacement={...describeResolvedPlacement('import',{},args.fileImport.placement),geometryValidated:false,referenceQuality:'provided-coordinates',binding:'snapshot'};
      if(input.action.startsWith('preview.')){if(['preview.start','preview.update'].includes(input.action))result={...result,status:after.preview?'previewing':'no_change',commitState:'not_committed',validation:{geometry:after.preview?'previewed':'cancelled',placement:args.placement||args.fileImport?.placement?'passed':'not_applicable'}};result.preview={active:!!after.preview,computing:!!after.previewComputing,...(after.previewInfo?{previewId:after.previewInfo.previewId,generation:after.previewInfo.generation,baseRevision:after.previewInfo.baseRevision}: {}),...(after.previewScope?{scope:clone(after.previewScope)}:{})};if(result.preview.previewId){result.previewId=result.preview.previewId;result.generation=result.preview.generation;result.baseRevision=result.preview.baseRevision;}}
      if(result.status==='committed'){
        if(['add_feature','edit_feature','preview.commit'].includes(command)){
          const id=args.featureId??s.previewInfo?.featureId??result.createdFeatureIds[0];
          const report=after.bodies.find(body=>body.id===id)?.freeformReport;
          if(['fittedSurface','gordonSurface','variableBridge'].includes(report?.kind))result.freeformReport=clone(report);
        }
        const reviews=after.features.filter(feature=>feature.reconstruction?.mode==='stl'&&
          (result.createdFeatureIds.includes(feature.id)||JSON.stringify(s.features.find(previous=>previous.id===feature.id)?.reconstruction)!==JSON.stringify(feature.reconstruction)))
          .map(({id,reconstruction})=>({bodyId:id,...reconstruction.assessment,candidateAccepted:reconstruction.candidateAccepted}));
        if(reviews.length)result.reconstruction=reviews;
        const details=after.bodies.filter(b=>result.createdBodyIds.includes(b.id)&&b.detailReport).map(b=>({
          bodyId:b.id,revision:after.revision,operation:b.detailReport.operation,
          ...(b.detailReport.groups?{groups:b.detailReport.groups.map(({group,toolNumbers,booleanMs,validationMs,removedVolumeMm3})=>
            ({group,toolNumbers,booleanMs,validationMs,removedVolumeMm3})),elapsedMs:b.detailReport.elapsedMs}:{}),
        }));
        if(details.length)result.detailOperations=details;
        result.facts=commitFacts(s,after,result);
      }
      result=compactWriteReceipt(result);
      receipts.set(key,{fingerprint,result:clone(result)});return result;
    }catch(e){
      const now=snapshot();let result=errorResult(e,requestId,now);
      if(e.commitState==='unknown'||e.status==='unknown'){result.status='unknown';result.commitState='unknown';result.error.recoveryAction='INSPECT_STATE_BEFORE_RETRY';}
      if(featurePlan&&e.featureId)result.error.featureKey=Object.keys(featurePlan.featureIds).find(key=>featurePlan.featureIds[key]===e.featureId);
      if(e.commitState!=='not_committed'&&revisionBefore!==undefined&&now.documentInstanceId===s.documentInstanceId&&now.revision!==revisionBefore)result={status:'unknown',requestId,idempotencyKey:key,commitState:'unknown',error:{code:'RESULT_UNKNOWN',path:'result',message:e.message||String(e),retryable:false,recoveryAction:'READ_STATE_AND_REPLAN'}};
      // Preserve an existing receipt even on a conflicting reuse.
      result=compactWriteReceipt(withErrorRecovery(result));
      if(key&&fingerprint&&!receipts.has(key)&&!archivedReceipts.has(key)&&makeReceiptRoom())receipts.set(key,{fingerprint,result:clone(result)});
      return result;
    }
  }
  function execute(input,options={}){const job=tail.then(()=>executeOnce(input,options));tail=job.catch(()=>{});return job;}
  function fileCommand(input,options={}){
    const run=async()=>{
      const requestId=options.requestId??uid();let before,key,fingerprint;
      try{
        before=snapshot();object(input,['context','action','args'],'input');context(input.context,before,{revision:false});
        if(!['new','open','import','inspectInsert','save','export'].includes(input.action))fail('PARAM_SCHEMA_INVALID','action','Unknown file action');
        if(input.action==='import'&&(input.args?.replaceFeatureId!==undefined||input.args?.placement!==undefined||input.args?.idempotencyKey!==undefined||/\.(stl|mesh|webcad|sculta)$/i.test(input.args?.name||''))){
          key=input.args.idempotencyKey;string(key,'args.idempotencyKey',128);
          const data=new TextEncoder().encode(canonical({action:input.action,args:input.args?.data instanceof Uint8Array?{...input.args,data:{sha256:binaryHash(input.args.data),bytes:input.args.data.length}}:input.args,context:{sessionId:input.context.sessionId,documentId:input.context.documentId,documentInstanceId:input.context.documentInstanceId}}));
          fingerprint=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',data)),v=>v.toString(16).padStart(2,'0')).join('');
          const previous=lookupReceipt(key,fingerprint);if(previous){if(previous.fingerprint!==fingerprint)fail('IDEMPOTENCY_KEY_REUSED','args.idempotencyKey','Key has a different payload');return clone(previous.result);}
          if(!makeReceiptRoom())fail('RESOURCE_LIMIT','args.idempotencyKey','Unresolved receipt cache full; reconcile original requests');
        }
        context(input.context,before);if(input.action!=='save')available(before);
        if(input.action==='import'&&input.args?.replaceFeatureId===undefined)assertFeatureCapacity(before.features,1);
        const placement=input.args?.placement??(/\.webcad$/i.test(input.args?.name||'')?
          {version:1,frame:{kind:'world'},sourceAnchor:{kind:'model-origin'}}:undefined);
        const sculta=/\.sculta$/i.test(input.args?.name||'');
        if(sculta&&placement!==undefined)fail('PARAM_SCHEMA_INVALID','args.placement','Sculta file import retains source coordinates.');
        const args=input.action==='import'&&!sculta&&input.args?.replaceFeatureId===undefined?{...input.args,placement:newFeaturePlacement(placement,before.referenceSystem,'import')}:input.args??{};
        const result=await adapter.execute(`file_${input.action}`,args,{...options,expectedRevision:before.revision});
        const after=snapshot(),readOnly=['save','export','inspectInsert'].includes(input.action),receipt={status:readOnly?'read':'committed',requestId,context:contextOf(readOnly?before:after),...result};
        if(input.action==='import'&&receipt.status==='committed'){
          receipt.createdBodyIds=after.bodies.filter(body=>!before.bodies.some(previous=>previous.id===body.id)).map(body=>body.id);
          receipt.validation={...receipt.validation,geometry:'passed'};receipt.facts=commitFacts(before,after,receipt);
        }
        if(key)receipts.set(key,{fingerprint,result:clone(receipt)});return receipt;
      }catch(error){
        const after=snapshot();
        const receipt=before&&(before.revision!==after.revision||before.documentInstanceId!==after.documentInstanceId)?{status:'unknown',commitState:'unknown',requestId,error:{code:'RESULT_UNKNOWN',path:'result',message:error.message,retryable:false,recoveryAction:'READ_STATE_AND_REPLAN'}}:errorResult(error,requestId,after);
        const explained=withErrorRecovery(receipt);if(key&&fingerprint&&!receipts.has(key))receipts.set(key,{fingerprint,result:clone(explained)});return explained;
      }
    };
    // A save reads the last committed snapshot even while a geometry job is pending.
    if(input?.action==='save')return run();
    const job=tail.then(run);tail=job.catch(()=>{});return job;
  }
  return {getState,queryGeometry,registerReferenceCandidates,execute,fileCommand};
}
