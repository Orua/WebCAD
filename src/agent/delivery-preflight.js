import accepted from '../../contracts/accepted-capabilities.json' with {type:'json'};
import {validateSchema} from '../contracts/operation-schema.js';
import {errorRecovery} from '../error-recovery.js';
import {requestContext} from '../page-context.js';

const acceptedTools = new Set(accepted.tools);
const identityKeys = ['sessionId', 'documentId', 'documentInstanceId'];
const manifestKeys = ['buildId', 'apiVersion', 'pageApiVersion', 'catalogHash', 'docsHash'];
const sha256 = /^sha256:[a-f0-9]{64}$/;

export function sameDeliveryDocument(first, second) {
  return identityKeys.every(key => typeof first?.[key] === 'string' && first[key] && first[key] === second?.[key]);
}

export function deliveryIssue(code, message, {objects = [], path, details} = {}) {
  const error = {code, message, ...(path ? {path} : {}), ...(details ? {details} : {})};
  const recovery = errorRecovery(error, {commitState:'not_committed'});
  return {code, message, userMessage:recovery.userMessage, objects, ...(path ? {path} : {}), recovery};
}

function checkContext(pinned, current) {
  if (!sameDeliveryDocument(pinned, current)) {
    return deliveryIssue('INSTANCE_MISMATCH', '请重新读取目标工程实例的上下文。', {objects:[pinned?.documentInstanceId, current?.documentInstanceId]});
  }
  if (requestContext(pinned).expectedRevision !== requestContext(current).expectedRevision) {
    return deliveryIssue('REVISION_CONFLICT', '工程修订已变化，请重新获取目标和选择。', {path:'context.expectedRevision', objects:[pinned, current]});
  }
  return null;
}

function toolLevel(card) {
  if (!card || card.runtimeAvailability === 'unavailable' || card.implementationStatus === 'unavailable' ||
      card.executableOperation === false || card.mcpCall?.tool === 'host-only') return 'blocked';
  if (!acceptedTools.has(card.id) || card.strictContract === false && card.refsSchema || /experimental/i.test(card.contractStatus ?? '')) return 'experimental';
  return 'deliverable';
}

export async function preflightDelivery(api, {expected = {}, context, requiredTools = [], units = 'mm', allowExperimental = false} = {}) {
  const issues = [];
  const [connection, info, state] = await Promise.all([
    api.connect(), api.info(), api.getState({compact:true, include:['summary','selection'], fields:['summary','selection','preview','kernelStartup']}),
  ]);
  const identity = Object.fromEntries(manifestKeys.map(key => [key, info[key] ?? connection[key]]));
  const missingManifest = manifestKeys.filter(key => typeof identity[key] !== 'string' || !identity[key] || identity[key] === 'unreported');
  if (missingManifest.length || !sha256.test(identity.catalogHash) || !sha256.test(identity.docsHash)) {
    issues.push(deliveryIssue('CAPABILITY_UNAVAILABLE', '页面缺少可核对的构建、版本或文档散列，请加载目标构建。', {objects:missingManifest}));
  }
  for (const key of manifestKeys) {
    if ((connection[key] !== undefined && info[key] !== undefined && connection[key] !== info[key]) ||
        (expected[key] !== undefined && identity[key] !== expected[key])) {
      issues.push(deliveryIssue('CAPABILITY_UNAVAILABLE', `页面的 ${key} 与预期不一致，请重新打开目标构建。`,
        {path:key, objects:[identity[key], expected[key] ?? connection[key]]}));
    }
  }
  if (info.units?.length !== units || units !== 'mm') {
    issues.push(deliveryIssue('PARAM_SCHEMA_INVALID', '请先将明确的长度要求换算为毫米，再提交参数。', {path:'units.length', objects:[info.units?.length,units]}));
  }
  const mismatch = checkContext(context ?? connection.requestContext, state.requestContext);
  if (mismatch) issues.push(mismatch);
  const kernelReady = connection.ready === true && info.ready === true && state.summary?.kernelReady === true;
  const blockers = [...new Set([...(connection.blockers ?? []), ...(!kernelReady ? [state.kernelStartup?.errorCode ?? 'KERNEL_LOADING'] : [])])];
  for (const code of blockers) {
    issues.push(deliveryIssue(code, '当前工程尚不能执行，请按原状态完成、取消或等待该任务。',
      {objects:[state.context?.documentInstanceId, ...(state.preview?.previewId ? [state.preview.previewId] : [])]}));
  }
  const tools = await Promise.all([...new Set(requiredTools)].map(async id => {
    let card;
    try {card = await api.getTool({id});} catch (error) {
      if (!['UNKNOWN_OPERATION','CAPABILITY_UNAVAILABLE'].includes(error.code)) throw error;
    }
    const level = toolLevel(card);
    const deliverable = level === 'deliverable' || allowExperimental && level === 'experimental';
    return {id, level, ...(card ? {version:card.version, schemaHash:card.schemaHash, docs:card.docs} : {}),
      ...(!deliverable ? {issue:deliveryIssue('CAPABILITY_UNAVAILABLE', level === 'experimental'
        ? '该工具仍属试验能力，请先核对当前契约与本次试验范围。' : '当前页面没有可执行的所需工具，请核对工具编号及构建。', {objects:[id]})} : {})};
  }));
  issues.push(...tools.flatMap(tool => tool.issue ? [tool.issue] : []));
  return {status:issues.length ? 'blocked' : 'ready', identity, units:info.units,
    context:state.requestContext, selection:state.selection, kernel:{ready:kernelReady, startup:state.kernelStartup ?? null}, tools, issues};
}

// Reads live sources and the same tool/normalization contract used by Page API
// before the shared command service receives a preview. Keep its explicit args.
export async function preflightPreview(api, {context, args}) {
  const state = await api.getState({compact:true, include:['bodiesLite','selection'], fields:['bodies','selection']});
  const mismatch = checkContext(context, state.requestContext);
  if (mismatch) return {status:'blocked', issues:[mismatch]};
  const issues = [];
  let prepared;
  try {
    if (args.featureEdit) {
      prepared = await api.prepareToolCall({context, toolId:'feature.edit', args:args.featureEdit});
    } else {
      const {op, opVersion, schemaHash, params, refs, name, placement} = args;
      const card = await api.getTool({id:op});
      if (toolLevel(card) === 'blocked' || !card.refsSchema || !card.inputSchema) {
        return {status:'blocked', issues:[deliveryIssue('CAPABILITY_UNAVAILABLE', '当前工具不能按建模参数预览。', {objects:[op]})]};
      }
      if (opVersion !== card.version || schemaHash !== card.schemaHash) {
        return {status:'blocked', issues:[deliveryIssue('OPERATION_VERSION_UNSUPPORTED', '请使用当前工具卡的操作版本和参数散列。', {objects:[op]})]};
      }
      validateSchema(card.refsSchema, refs, 'args.refs');
      validateSchema(card.inputSchema, params, 'args.params');
      const missing = refs.filter(id => !state.bodies?.some(body => body.id === id));
      if (missing.length) {
        return {status:'blocked', issues:[deliveryIssue('STALE_REFERENCE', '请从当前工程重新选择这次操作所需的实体。', {path:'args.refs', objects:missing})]};
      }
      prepared = await api.prepareOperation({context, op, refs, params, ...(name === undefined ? {} : {name}), ...(placement === undefined ? {} : {placement})});
    }
    if (prepared.status !== 'prepared') {
      const focus = args.featureEdit?.featureId ? [args.featureEdit.featureId] : [args.op, ...(args.refs ?? [])];
      if (prepared.questions?.length) {
        for (const question of prepared.questions) {
          issues.push({...deliveryIssue(question.issue?.code ?? 'PARAM_SCHEMA_INVALID',
            '请按当前工具卡核对标出的目标或参数。', {path:question.answerPath, objects:focus}), question});
        }
      } else {
        issues.push(deliveryIssue(prepared.error?.code ?? prepared.reason ?? 'PARAM_SCHEMA_INVALID',
          '预检未就绪，请核对当前工具、选择与参数。', {path:prepared.error?.path, objects:focus}));
      }
    }
  } catch (error) {
    if (!error.code) throw error;
    issues.push(deliveryIssue(error.code, '请核对当前工具卡标出的字段和引用。',
      {path:error.path, objects:args.featureEdit?.featureId ? [args.featureEdit.featureId] : [args.op]}));
  }
  // Preparation can perform asynchronous readback, so check the revision again.
  const current = await api.getState({compact:true, fields:['context']});
  const changed = checkContext(context, current.requestContext);
  if (changed) issues.push(changed);
  return {status:issues.length ? 'blocked' : 'ready', context, issues};
}
