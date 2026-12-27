import {canonicalJson, contractHash} from '../contracts/operation-schema.js';
import {errorRecovery} from '../error-recovery.js';
import {requestContext} from '../page-context.js';
import {preflightPreview, sameDeliveryDocument} from './delivery-preflight.js';

const sameRevision = (a, b) => sameDeliveryDocument(a, b) && requestContext(a).expectedRevision === requestContext(b).expectedRevision;
const fail = (code, message) => {throw Object.assign(new Error(message), {code});};
const unknown = result => ['unknown','queued','running'].includes(result?.status) || result?.facts?.commitState === 'unknown' ||
  result?.serviceCommitState === 'unknown' ||
  result?.commitState === 'unknown' || result?.error?.commitState === 'unknown' || result?.error?.serviceCommitState === 'unknown' ||
  Boolean(result?.results?.some(step => unknown(step.result)));
const getStep = (outcome,id) => outcome.receipt?.results?.find(step => step.id === id)?.result;
const sameValue = (a,b) => canonicalJson(a) === canonicalJson(b);
const rejectResume = () => fail('PREVIOUS_ATTEMPT_UNKNOWN','原回执、修订或续接步骤不一致。请核对原作业，只按原计划续接未完成步骤。');

// The batch and job channels may format recovery advice differently. Compare
// the execution evidence, including the failed step, before trusting either.
function receiptEvidence(receipt) {
  const {idempotencyKey,status,context,progress,error,results} = receipt;
  return {idempotencyKey,status,context:requestContext(context),progress,code:error?.code,path:error?.path,
    commitState:error?.commitState,steps:results?.map(({id,inputFingerprint,result})=>({
      id,inputFingerprint,status:result?.status,commitState:result?.commitState,code:result?.error?.code,path:result?.error?.path,
    }))};
}

function confirmedFailure(receipt, result) {
  return result?.status === 'failed' && result.commitState === 'not_committed' &&
    [result.facts?.commitState,result.serviceCommitState,result.error?.commitState,result.error?.serviceCommitState,
      receipt.error?.commitState].every(value=>value === undefined || value === 'not_committed');
}

function unresolvedMutation(plan, receipt) {
  const {failedStepId,unattemptedStepIds} = receipt.progress ?? {};
  if (!failedStepId || unattemptedStepIds?.includes(failedStepId)) return false;
  const step = plan.find(candidate=>candidate.id===failedStepId);
  return ['add','addMany','execute','files.import'].includes(step?.method) &&
    !confirmedFailure(receipt,getStep({receipt},failedStepId));
}

function dependenciesAvailable(value, earlier) {
  if (!value || typeof value !== 'object') return true;
  if (Object.hasOwn(value,'$ref')) return typeof value.$ref === 'string' && earlier.has(value.$ref.split('.')[0]);
  return Object.values(value).every(item => dependenciesAvailable(item,earlier));
}

// Only a failed add may replace a missing literal body ID in place. Keep live
// operands, $ref dependencies, operation, placement and every parameter intact.
function repairsStaleRefs(before, after, failure, current) {
  const refs = before.args?.refs, replacements = after.args?.refs;
  if (before.method !== 'add' || failure?.error?.code !== 'STALE_REFERENCE' || failure.error.path !== 'args.refs' ||
      !Array.isArray(refs) || !Array.isArray(replacements) || refs.length !== replacements.length ||
      !Array.isArray(current.bodies) || current.coverageDetails?.bodies?.complete !== true ||
      !sameValue({...before,args:{...before.args,refs:replacements}},after)) return false;
  const live = new Set(current.bodies.map(body => body.id));
  return refs.every((id,index) => {
    const replacement = replacements[index];
    if (typeof id !== 'string') return sameValue(id,replacement);
    return typeof replacement === 'string' && live.has(replacement) && (id === replacement || !live.has(id));
  });
}

function validateRemainder(plan, receipt, steps, current) {
  const {completedStepIds,failedStepId,unattemptedStepIds} = receipt.progress ?? {};
  if (!Array.isArray(completedStepIds) || !Array.isArray(unattemptedStepIds) || !Array.isArray(steps) || !steps.length) rejectResume();
  const remaining = plan.slice(completedStepIds.length);
  const failed = failedStepId && !unattemptedStepIds.includes(failedStepId);
  const attempted = failed ? [...completedStepIds,failedStepId] : completedStepIds;
  if (!sameValue(plan.map(step=>step.id),[...attempted,...unattemptedStepIds]) ||
      !sameValue(receipt.results?.map(step=>step.id),attempted) ||
      receipt.results.some((step,i)=>i<completedStepIds.length && step.result?.status==='failed')) rejectResume();
  const failure = failed && receipt.results.at(-1).result;
  if (failed && !confirmedFailure(receipt,failure)) rejectResume();

  const earlier = new Set();
  let cursor = 0;
  for (const step of steps) {
    while (cursor < remaining.length && remaining[cursor].id !== step?.id) cursor++;
    const before = remaining[cursor++];
    if (!before || !dependenciesAvailable(step.args,earlier) ||
        !sameValue(before,step) && !(step.id === failedStepId && repairsStaleRefs(before,step,failure,current))) rejectResume();
    earlier.add(step.id);
  }
}

export function createDeliverySession(api, {context:origin, timeoutMs=25000, allowFitGridAdjustment=false} = {}) {
  const originContext = requestContext(origin);
  const entries = new Map();
  let adjustmentUsed = false;
  const state = () => api.getState({compact:true, include:['summary','selection'], fields:['summary','selection','preview']});

  const uncertain = (entry, observed, job, error) => {
    const reason = {code:error?.code ?? 'JOB_TIMEOUT', message:'请按原作业编号与幂等键核对提交结果。'};
    return {status:'unknown', commitState:'unknown', jobId:entry.jobId, idempotencyKey:entry.input.idempotencyKey,
      context:observed?.requestContext, jobStatus:job?.status, recovery:errorRecovery(reason,{status:'unknown'})};
  };
  async function readOriginal(entry, {wait=0} = {}) {
    const observed = await state();
    if (!sameDeliveryDocument(originContext, observed.requestContext)) {
      return uncertain(entry, observed, null, {code:'INSTANCE_MISMATCH'});
    }
    const receiptArgs = {idempotencyKey:entry.input.idempotencyKey, documentInstanceId:originContext.documentInstanceId};
    // Discovery of a missing job or batch receipt cannot prove that nothing ran.
    const [batch, job] = await Promise.allSettled([api.getBatchReceipt(receiptArgs),
      wait ? api.awaitJob({jobId:entry.jobId,timeoutMs:wait}) : api.getJob({jobId:entry.jobId})]);
    const verified = await state();
    const pageJob = job.value;
    if (!sameDeliveryDocument(originContext, verified.requestContext) ||
      pageJob && (!sameDeliveryDocument(originContext,pageJob.context) || pageJob.jobId !== entry.jobId)) {
      return uncertain(entry, verified, pageJob, {code:'INSTANCE_MISMATCH'});
    }
    const receipt = batch.value?.receipt ?? pageJob?.result;
    if (unknown(pageJob) || unknown(pageJob?.result) || pageJob?.status === 'cancelled' && receipt ||
        pageJob?.result && batch.value?.receipt && !sameValue(receiptEvidence(pageJob.result),receiptEvidence(receipt))) {
      return uncertain(entry, verified, pageJob, pageJob?.result?.error);
    }
    if (['completed','partial','failed'].includes(receipt?.status) && receipt.idempotencyKey === entry.input.idempotencyKey &&
        sameDeliveryDocument(originContext, receipt.context) && !unknown(receipt) && !unresolvedMutation(entry.input.steps,receipt)) {
      return structuredClone({status:receipt.status, jobId:entry.jobId, context:verified.requestContext, receipt});
    }
    if (pageJob?.status === 'cancelled' && !receipt) {
      return {status:'cancelled', commitState:'not_committed', jobId:entry.jobId, context:verified.requestContext};
    }
    return uncertain(entry, verified, pageJob, receipt?.error);
  }

  async function reconcile(idempotencyKey, {wait=0} = {}) {
    const entry = entries.get(idempotencyKey);
    if (!entry) fail('JOB_NOT_FOUND','请使用此会话中原命令的幂等键。');
    if (entry.pending) await entry.pending;
    const result = await readOriginal(entry, {wait}).catch(error => uncertain(entry, null, null, error));
    entry.outcome = result;
    return structuredClone(result);
  }

  const run = input => submit(input);
  async function submit(input, priorKey) {
    const snapshot = structuredClone(input);
    if (typeof snapshot.idempotencyKey !== 'string' || !snapshot.idempotencyKey.length || snapshot.idempotencyKey.length > 70 ||
      !Array.isArray(snapshot.steps) || !snapshot.steps.length) fail('PARAM_SCHEMA_INVALID','需要 1–70 字符的幂等键和至少一个步骤。');
    const {context,idempotencyKey} = snapshot;
    if (!sameDeliveryDocument(originContext, context)) fail('INSTANCE_MISMATCH','请使用此会话绑定的工程实例。');
    const hash = contractHash(JSON.stringify(snapshot));
    const existing = entries.get(idempotencyKey);
    if (existing) {
      if (priorKey !== undefined && existing.priorKey !== priorKey) rejectResume();
      if (existing.hash !== hash) fail('IDEMPOTENCY_KEY_REUSED','此幂等键已绑定不同请求。');
      if (existing.pending) await existing.pending;
      return structuredClone(existing.outcome);
    }
    if ([...entries.values()].some(entry => entry.pending || entry.outcome?.status === 'unknown')) {
      fail('PREVIOUS_ATTEMPT_UNKNOWN','先按原作业及幂等键确认前一项，再提交新作业。');
    }
    // Reserve the resumed steps synchronously with the key. A new key cannot
    // restart a step already handed to a child batch, even at the same revision.
    if (priorKey !== undefined) {
      const ids = new Set(snapshot.steps.map(step=>step.id));
      for (const prior of entries.values()) {
        if (prior.priorKey === priorKey && prior.input.steps.some(step=>ids.has(step.id))) rejectResume();
      }
    }
    const entry = {hash, priorKey, input:snapshot, jobId:`delivery:${idempotencyKey}`};
    entries.set(idempotencyKey, entry);
    entry.pending = (async () => {
      try {
        await api.submit({method:'run', args:structuredClone(snapshot), jobId:entry.jobId});
      } catch (error) {
        if (['PARAM_SCHEMA_INVALID','RESOURCE_LIMIT','IDEMPOTENCY_KEY_REUSED'].includes(error.code)) {
          entries.delete(idempotencyKey);
          throw error;
        }
        // The submit response may have been lost after the original job began.
      }
      entry.outcome = await readOriginal(entry, {wait:timeoutMs}).catch(error => uncertain(entry, null, null, error));
    })();
    try {await entry.pending;} finally {entry.pending = null;}
    return structuredClone(entry.outcome);
  }

  async function execute(context, idempotencyKey, action, args) {
    const outcome = await run({context,idempotencyKey,steps:[{id:'operation',method:'execute',args:{action,args}}]});
    return {...outcome, result:getStep(outcome,'operation')};
  }

  async function preview({context,idempotencyKey,args}) {
    const entry = entries.get(idempotencyKey);
    if (!entry) {
      const preparation = await preflightPreview(api, {context,args});
      if (preparation.status !== 'ready') return preparation;
    }
    return execute(context,idempotencyKey,'preview.start',args);
  }

  async function finishPreview({context,idempotencyKey,previewKey,action='commit'}) {
    const owner = entries.get(previewKey);
    const token = getStep(owner?.outcome ?? {},'operation')?.preview;
    if (!token?.previewId || !Number.isInteger(token.generation) || !['commit','cancel'].includes(action)) {
      fail('PREVIEW_CANCELLED','缺少此会话原预览的有效回执。');
    }
    if (requestContext(context).expectedRevision !== token.baseRevision) fail('REVISION_CONFLICT','预览基于旧修订，请重新预检。');
    return execute(context,idempotencyKey,`preview.${action}`,{previewId:token.previewId,expectedGeneration:token.generation});
  }

  async function resume({priorKey, context, idempotencyKey, steps}) {
    const previous = entries.get(priorKey);
    const original = previous?.outcome?.receipt;
    if (!['partial','failed'].includes(original?.status) || !sameRevision(context,original.context)) rejectResume();
    const input = structuredClone({context,idempotencyKey,steps});
    if (entries.has(idempotencyKey)) return submit(input,priorKey);
    const current = await api.getState({compact:true,include:['bodiesLite'],fields:['bodies','coverageDetails']});
    if (previous.outcome.receipt !== original || !sameRevision(input.context,current.requestContext)) rejectResume();
    validateRemainder(previous.input.steps,original,input.steps,current);
    return submit(input,priorKey);
  }

  async function adjustFitGrid({previewKey,idempotencyKey,fitGrid}) {
    const original = entries.get(previewKey);
    const result = getStep(original?.outcome ?? {}, 'operation');
    const args = original?.input?.steps[0]?.args?.args;
    const report = result?.error?.report;
    const deviation = report?.finalSurfaceDeviation;
    const from = args?.params?.fitGrid;
    const tolerance = args?.params?.fittingTolerance;
    if (!allowFitGridAdjustment || adjustmentUsed || result?.status !== 'failed' || result.commitState !== 'not_committed' ||
      result.error?.code !== 'GEOMETRY_INVALID' || args?.op !== 'subdBody' || !Number.isInteger(from) || from < 5 ||
      !Number.isInteger(fitGrid) || fitGrid <= from || fitGrid > 17 || !Number.isFinite(tolerance) ||
      !deviation?.sampleCount || deviation.failedSamples !== 0 || !(deviation.maxDeviation > tolerance) ||
      !sameRevision(original.input.context,(await state()).requestContext)) {
      fail('RECOVERY_NOT_ALLOWED','没有同修订且明确证明拟合网格不足的几何回执，或一次调整预算已用完。');
    }
    adjustmentUsed = true;
    const adjusted = await preview({context:original.input.context,idempotencyKey,args:{...args,params:{...args.params,fitGrid}}});
    return {...adjusted, adjustment:{parameter:'fitGrid',before:from,after:fitGrid,originalJobId:original.jobId,
      diagnostic:{maxDeviationMm:deviation.maxDeviation, toleranceMm:tolerance, sampleCount:deviation.sampleCount}}};
  }

  return Object.freeze({state, run, reconcile, preview, finishPreview, resume, adjustFitGrid});
}

const toHash = async bytes => Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes)), value=>value.toString(16).padStart(2,'0')).join('');

export async function finishDelivery(api, {context,bodyIds,name,measure,writeArtifact,reopen}) {
  if (!bodyIds?.length || typeof measure !== 'function' || typeof writeArtifact !== 'function' || typeof reopen !== 'function') {
    fail('PARAM_SCHEMA_INVALID','交付必须包含明确对象、独立量测、写盘校验和冷回读方法。');
  }
  const ensureCurrent = async () => {
    const current = await api.getState({compact:true, fields:['context']});
    if (!sameRevision(context,current.requestContext)) fail('REVISION_CONFLICT','交付期间工程已变化，请核对已单独写盘的文件。');
  };
  await ensureCurrent();
  const measurement = await measure({context,bodyIds});
  if (measurement?.status !== 'PASS') return {status:'unverified', measurement, artifacts:[]};
  const artifacts = [];
  for (const kind of ['editable','final','step']) {
    await ensureCurrent();
    const descriptor = kind === 'step' ? await api.files.export({context,ids:bodyIds,format:'step',name}) :
      await api.files.save({context,mode:kind,name:`${name}-${kind}`});
    const mode = descriptor.report?.saveMode;
    if (descriptor.status !== 'generated' || !descriptor.resourceId ||
      kind === 'editable' && mode !== kind || kind === 'final' && mode !== undefined && mode !== kind) {
      return {status:'unverified', measurement, artifacts, failure:{kind,descriptor}};
    }
    const bytes = Uint8Array.from(await api.files.read({resourceId:descriptor.resourceId,as:'bytes'}));
    const sha256 = await toHash(bytes);
    if (bytes.byteLength !== descriptor.size || sha256 !== descriptor.sha256) fail('HASH_MISMATCH','生成文件与资源回执的字节或散列不一致。');
    const written = await writeArtifact({kind,descriptor,bytes});
    if (written?.size !== descriptor.size || written.sha256 !== sha256) fail('HASH_MISMATCH','回读已写入文件时，字节或散列不一致。');
    artifacts.push({kind,descriptor,written});
  }
  await ensureCurrent();
  const readback = await reopen({context,measurement,artifacts});
  if (readback?.status !== 'PASS') return {status:'unverified', measurement,artifacts,readback};
  await ensureCurrent();
  const saved = artifacts[1].descriptor;
  const confirmation = await api.files.confirmWritten({resourceId:saved.resourceId,size:saved.size,sha256:saved.sha256});
  return {status:confirmation?.status === 'client_write_confirmed' ? 'delivered' : 'unverified', measurement, artifacts,readback,confirmation};
}
