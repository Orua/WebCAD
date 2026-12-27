import {IDENTITY_CONTEXT_SCHEMA} from '../contracts/identity-context.js';

/**
 * Single registration source for workbench.* page API cards and the versioned
 * CAD/runtime extension surface available inside build().
 * Cards are generated from this table so a new attached method cannot ship silent.
 */
export const WORKBENCH_API_VERSION = 1;

const commonErrors = Object.freeze([
  'PARAM_SCHEMA_INVALID',
  'INSTANCE_MISMATCH',
  'REVISION_CONFLICT',
  'WORKBENCH_NOT_FOUND',
  'CAPABILITY_UNAVAILABLE',
]);

const writeErrors = Object.freeze([
  ...commonErrors,
  'WORKBENCH_SOURCE_CONFLICT',
  'WORKBENCH_PARAM_CONFLICT',
  'WORKBENCH_SCRIPT_INVALID',
  'WORKBENCH_API_VERSION',
  'WORKBENCH_TIMEOUT',
  'WORKBENCH_INTERPRETER_UNAVAILABLE',
  'WORKBENCH_INTERPRETER_FAILED',
  'IDEMPOTENCY_CONFLICT',
  'RESOURCE_LIMIT',
]);

/** @type {Record<string, {
 *  title: string,
 *  synonyms: string[],
 *  purpose: string,
 *  input: string,
 *  output: string,
 *  argumentKeys: string[],
 *  contextPolicy: 'identity'|'revision',
 *  errorCodes: string[],
 *  minimalExample?: object,
 *  inputSchema?: object,
 * }>} */
export const WORKBENCH_METHOD_CONTRACTS = Object.freeze({
  modelCapabilities: {
    title: '读取脚本工作台组合建模操作',
    synonyms: ['组合建模', '动态三维代码', '局部曲面接补', '刀具自交预检', '补片贴合', '边缘贴合', '修顺裁线', 'matchRims', '周期边局部修正', '裁线同参修正', '变半径', '浮雕裁剪', 'cad.model', '模型配方'],
    purpose: '读取 build 内的精确建模操作、参数和输入数量，包括 replaceFaceRegion.matchRims 补片边缘贴合、周期边局部修正、变半径过渡和保形裁剪。工程来源 ID 从 getState 读取。',
    input: 'workbench.modelCapabilities({context})',
    output: 'status:read, programVersion, limits, operations[{op,paramsSchema,minInputs,maxInputs}], context',
    argumentKeys: ['context'],
    contextPolicy: 'identity',
    errorCodes: [...commonErrors],
    minimalExample: {context: {sessionId:'<live sessionId>',documentId:'<live documentId>',documentInstanceId:'<live documentInstanceId>'}},
  },
  list: {
    title: '列出脚本工作台实例',
    synonyms: ['工作台列表', 'workbench list', '脚本实例'],
    purpose: '列出当前工程中的脚本工作台实例及源码/参数哈希与输出键。',
    input: 'workbench.list({context})',
    output: 'status:read, items[{workbenchId,title,sourceHash,draftSourceHash,parameterHash,status,outputKeys,error}], context',
    argumentKeys: ['context'],
    contextPolicy: 'identity',
    errorCodes: [...commonErrors],
    minimalExample: {context: {sessionId:'<live sessionId>',documentId:'<live documentId>',documentInstanceId:'<live documentInstanceId>'}},
    inputSchema: {type: 'object', additionalProperties: false, required: ['context'], properties: {context: {type: 'object'}}},
  },
  read: {
    title: '读取脚本工作台',
    synonyms: ['工作台读取', 'workbench read', '源码参数'],
    purpose: '按 workbenchId 读取源码、字段、参数、输出映射、provenance 与最近回执。组合输出另含 inputIds、replaceInputs。直接接面与组合建模的 outputs[].modelReport 为提交时的报告，旧件可重新预览取得。',
    input: 'workbench.read({context,workbenchId})',
    output: 'status:read, workbenchId, title, apiVersion, source, activeSource, definitionId, definitionVersion, definitionSourceHash, sourceHash, draftSourceHash, parameters, committedParameters, parameterHash, fields, outputs, provenance, status, error, lastReceipt, context',
    argumentKeys: ['context', 'workbenchId'],
    contextPolicy: 'identity',
    errorCodes: [...commonErrors],
    minimalExample: {context: {sessionId:'<live sessionId>',documentId:'<live documentId>',documentInstanceId:'<live documentInstanceId>'}, workbenchId: '<wb_…>'},
    inputSchema: {type: 'object', additionalProperties: false, required: ['context', 'workbenchId'], properties: {context: {type: 'object'}, workbenchId: {type: 'string', minLength: 1}}},
  },
  putScript: {
    title: '写入或替换工作台脚本',
    synonyms: ['写脚本', 'putScript', '热改源码'],
    purpose: '创建或整段替换草稿源码；首次可省略 workbenchId。与正式 apply 分离。',
    input: 'workbench.putScript({context,workbenchId?,source,expectedSourceHash?,title?,idempotencyKey})',
    output: 'status:committed, workbenchId, sourceHash, draftSourceHash, title, fields, context, requestContext',
    argumentKeys: ['context', 'workbenchId', 'source', 'expectedSourceHash', 'title', 'idempotencyKey'],
    contextPolicy: 'revision',
    errorCodes: [...writeErrors],
    minimalExample: {context: {sessionId:'<live sessionId>',documentId:'<live documentId>',documentInstanceId:'<live documentInstanceId>',expectedRevision:0}, source: 'defineWorkbench({apiVersion:1,title:"…",fields(){return []},build(){}})', expectedSourceHash: '', idempotencyKey: '<uuid>'},
  },
  setParameters: {
    title: '设置工作台参数',
    synonyms: ['改参数', 'setParameters', '字段值'],
    purpose: '替换草稿参数对象或按顶层键合并 patch。按条目 ID 在当前列表中找到要更新的记录后提交新列表。',
    input: 'workbench.setParameters({context,workbenchId,parameters?,patch?,idempotencyKey})',
    output: 'status:committed, workbenchId, parameters, parameterHash, fields?, context, requestContext',
    argumentKeys: ['context', 'workbenchId', 'parameters', 'patch', 'idempotencyKey'],
    contextPolicy: 'revision',
    errorCodes: [...writeErrors],
    minimalExample: {context: {sessionId:'<live sessionId>',documentId:'<live documentId>',documentInstanceId:'<live documentInstanceId>',expectedRevision:0}, workbenchId: '<wb_…>', parameters: {petalCount: 1, petals: []}, idempotencyKey: '<uuid>'},
  },
  preview: {
    title: '预览工作台构建',
    synonyms: ['预览', 'preview', '试跑', '接缝间隙', '法曲率差', '保护区', '双瓣接谷', '五瓣接缝', '保留中段', '谷深', '接谷保形', '固定截面', '谷底高度', '截面下陷'],
    purpose: '在浏览器隔离解释器中运行草稿，再用 CAD Worker 在原画布生成候选。只有当前成功预览可以应用。径向内窗检查 removedVolumeMm3 和 seamShift。新建样条原坯用 cylinder 连续切孔或切拱，孔口修正见 modelReport.checks[].rims 和 strictValid。严格检查未通过但原结果闭合且常规有效时，保留原结果并返回 reviewReason。接补启用 matchRims 时读 modelReport.checks[].rimMatch 的实际位移上界、贴合前后偏差和受保护 V 范围，超限查 error.details。cad.makeBridgedSolid 的 outputs[].modelReport.checks 给出 seams 接缝间隙、法向夹角、法曲率差、protectedRegions 保护区偏移和 profiles 对 G1 中段的同参偏差及可选 sections 固定截面下陷，详见 api.workbench。组合建模输出可从 modelReport.reusedSteps 读取本次重建复用的前序步骤数，末尾变换和孔规仍重算。',
    input: 'workbench.preview({context,workbenchId,idempotencyKey})',
    output: 'status:preview|failed, runId, sourceHash, parameterHash, outputs[{key,color,name,volume,bounds,solidCount,provenance,inputIds?,replaceInputs?,modelReport?}], rebuiltBodyIds, fields, error{code,message,path,details?}?。输出或上游特征被抑制时，error.details.suppressedOutputs 提供特征和阻塞来源。',
    argumentKeys: ['context', 'workbenchId', 'idempotencyKey'],
    contextPolicy: 'revision',
    errorCodes: [...writeErrors, 'PARAM_RANGE_INVALID', 'STALE_REFERENCE', 'HISTORY_INVALID', 'UNSAFE_LEGACY_REFERENCE', 'GEOMETRY_INVALID', 'BLEND_BUILD_FAILED', 'SCOPE_EXPANSION_REQUIRED', 'SELECTOR_EMPTY', 'WORKBENCH_CLEARANCE_FAILED', 'FREEFORM_INSPECTION', 'WORKBENCH_PATCH_INVALID', 'WORKBENCH_PCURVE_REPAIR_FAILED', 'WORKBENCH_BUILD_FAILED', 'WORKBENCH_DUPLICATE_OUTPUT', 'WORKBENCH_OUTPUT', 'WORKBENCH_OUTPUT_SUPPRESSED', 'WORKBENCH_CANCELLED', 'KERNEL_BUSY'],
    minimalExample: {context: {sessionId:'<live sessionId>',documentId:'<live documentId>',documentInstanceId:'<live documentInstanceId>',expectedRevision:0}, workbenchId: '<wb_…>', idempotencyKey: '<uuid>'},
  },
  status: {
    title: '查询预览运行状态',
    synonyms: ['运行状态', 'run status'],
    purpose: '查询当前工程的预览回执。省略 runId 时返回指定工作台或当前工程的最近一次运行，尚无运行时 run 为 null。',
    input: 'workbench.status({context,runId?,workbenchId?})',
    output: 'status:read, active, run:null|{runId,workbenchId,status:running|succeeded|applying|committed|failed|cancelling|cancelled|superseded,started,context,outputs?,error?,commitReceipt?}, context',
    argumentKeys: ['context', 'runId', 'workbenchId'],
    contextPolicy: 'identity',
    errorCodes: [...commonErrors, 'RESOURCE_EXPIRED'],
  },
  cancel: {
    title: '取消工作台预览',
    synonyms: ['取消预览', 'cancel'],
    purpose: '取消当前预览并恢复已应用的模型。进行中的脚本计算由解释器 Worker 终止。',
    input: 'workbench.cancel({context,runId?,workbenchId?})',
    output: 'status:cancelled|no_change, cancelled, runId, runStatus?, context',
    argumentKeys: ['context', 'runId', 'workbenchId'],
    contextPolicy: 'revision',
    errorCodes: [...commonErrors, 'WORKBENCH_CANCELLED','RESOURCE_EXPIRED','WORKBENCH_RUN_REQUIRED'],
  },
  apply: {
    title: '应用成功预览',
    synonyms: ['提交', 'apply', '应用工作台'],
    purpose: 'outputs[].modelReport 保留接面实测。核对源码/参数哈希后原位应用输出并重建依赖加工。一次撤销恢复已提交的几何，草稿单独撤销。',
    input: 'workbench.apply({context,workbenchId,runId,expectedSourceHash?,expectedParameterHash?,idempotencyKey})',
    output: 'status:committed, validation.geometry:passed for rebuilt outputs, createdBodyIds, createdFeatureIds, rebuiltBodyIds, outputs, sourceHash, parameterHash, context, requestContext',
    argumentKeys: ['context', 'workbenchId', 'runId', 'expectedSourceHash', 'expectedParameterHash', 'idempotencyKey'],
    contextPolicy: 'revision',
    errorCodes: [...writeErrors, 'WORKBENCH_RUN_REQUIRED'],
  },
  resolveSelection: {
    title: '解析选中实体到来源',
    synonyms: ['溯源', 'resolveSelection', '点选定位'],
    purpose: '把 bodyId/featureId 解析为 {instanceId,outputKey,sourceHash,sourceRange,parameterPath,revision}；不唯一时返回 candidates。',
    input: 'workbench.resolveSelection({context,bodyId?,featureId?,workbenchId?,outputKey?})',
    output: 'status:ok|stale|missing|ambiguous, primary?, candidates[], reason?, context',
    argumentKeys: ['context', 'bodyId', 'featureId', 'workbenchId', 'outputKey'],
    contextPolicy: 'identity',
    errorCodes: [...commonErrors],
  },
  locateSource: {
    title: '定位生成源码',
    synonyms: ['查看生成代码', 'locateSource'],
    purpose: '返回实体对应的 cad.output 源码区间与摘录；过期可 recompute。',
    input: 'workbench.locateSource({context,bodyId?,featureId?,workbenchId?,outputKey?,recompute?})',
    output: 'status, workbenchId, outputKey, sourceHash, sourceRange, sourceExcerpt, parameterPath, bodyId, featureId, candidates?, context',
    argumentKeys: ['context', 'bodyId', 'featureId', 'workbenchId', 'outputKey', 'recompute'],
    contextPolicy: 'identity',
    errorCodes: [...commonErrors],
  },
  locateParameters: {
    title: '定位参数记录',
    synonyms: ['定位参数', 'locateParameters'],
    purpose: '返回稳定条目 ID 索引的参数路径与记录，并可选选中该实体。',
    input: 'workbench.locateParameters({context,bodyId?,featureId?,workbenchId?,outputKey?,selectBody?,parameterPath?,recompute?})',
    output: 'status, workbenchId, outputKey, parameterPath, parameterRecord, bodyId, featureId, sourceRange?, selected, context',
    argumentKeys: ['context', 'bodyId', 'featureId', 'workbenchId', 'outputKey', 'selectBody', 'parameterPath', 'recompute'],
    contextPolicy: 'identity',
    errorCodes: [...commonErrors],
  },
  listDefinitions: {
    title:'搜索脚本库和内置示例',synonyms:['脚本库','listDefinitions'],
    purpose:'按名称、版本和编号检索。library 默认 project 只查当前工程，builtin 只查内置示例（双瓣接谷、自由五瓣花、周期边局部修正、裁线同参修正），读取不会安装。',input:'workbench.listDefinitions({context,query?,library?})',
    output:'status:read, items[{definitionId,title,version,apiVersion,latest}], context',
    argumentKeys:['context','query','library'],contextPolicy:'identity',errorCodes:commonErrors,
  },
  readDefinition: {
    title:'读取库中脚本定义',synonyms:['脚本定义读取','readDefinition'],
    purpose:'按编号和版本读取定义包。library 默认 project；builtin 读取内置示例。将 pack 传入 importDefinition 新建实例，预览后再应用。',input:'workbench.readDefinition({context,definitionId,version?,library?})',
    output:'status:read, pack, context',argumentKeys:['context','definitionId','version','library'],contextPolicy:'identity',
    errorCodes:[...commonErrors,'WORKBENCH_DEFINITION_NOT_FOUND','WORKBENCH_DEFINITION_SCHEMA','WORKBENCH_DEFINITION_HASH'],
  },
  exportDefinition: {
    title: '导出工作台定义包',
    synonyms: ['导出定义', 'exportDefinition'],
    purpose: '导出最小可移植定义包（schema、源码哈希、字段定义）。',
    input: 'workbench.exportDefinition({context,workbenchId,version?,definitionId?,fieldUnits?})',
    output: 'status:read, pack, context',
    argumentKeys: ['context', 'workbenchId', 'version', 'definitionId', 'fieldUnits'],
    contextPolicy: 'identity',
    errorCodes: [...commonErrors, 'WORKBENCH_DEFINITION_INVALID'],
  },
  importDefinition: {
    title: '导入工作台定义包',
    synonyms: ['导入定义', 'importDefinition'],
    purpose: '导入已验收定义并创建/更新实例；参数可不同。',
    input: 'workbench.importDefinition({context,pack,workbenchId?,title?,parameters?,idempotencyKey})',
    output: 'status:committed, workbenchId, definitionId, definitionVersion, sourceHash, context, requestContext',
    argumentKeys: ['context', 'pack', 'workbenchId', 'title', 'parameters', 'idempotencyKey'],
    contextPolicy: 'revision',
    errorCodes: [...writeErrors, 'WORKBENCH_DEFINITION_INVALID', 'WORKBENCH_DEFINITION_SCHEMA', 'WORKBENCH_DEFINITION_HASH'],
  },
  previewUpgrade: {
    title: '预览定义升级差异',
    synonyms: ['升级预览', 'previewUpgrade', '字段差异'],
    purpose: '预览新增/改名/单位/类型冲突；不提交。类型冲突 canApply=false。',
    input: 'workbench.previewUpgrade({context,workbenchId,pack,renameMap?,unitMapFrom?,unitMapTo?})',
    output: 'status:preview, diff, parametersPreview, canApply, fromVersion, toVersion, context',
    argumentKeys: ['context', 'workbenchId', 'pack', 'renameMap', 'unitMapFrom', 'unitMapTo'],
    contextPolicy: 'identity',
    errorCodes: [...commonErrors, 'WORKBENCH_DEFINITION_TYPE_CONFLICT'],
  },
  applyUpgrade: {
    title: '应用或拒绝定义升级',
    synonyms: ['应用升级', 'applyUpgrade', '拒绝升级'],
    purpose: '只升级所选实例；accept:false 拒绝；成功后可用 history.undo 撤销。',
    input: 'workbench.applyUpgrade({context,workbenchId,pack,renameMap?,unitMapFrom?,unitMapTo?,unitConverters?,accept?,idempotencyKey})',
    output: 'status:committed|rejected, definitionId?, definitionVersion?, diff?, parameters?, context, requestContext',
    argumentKeys: ['context', 'workbenchId', 'pack', 'renameMap', 'unitMapFrom', 'unitMapTo', 'unitConverters', 'accept', 'idempotencyKey'],
    contextPolicy: 'revision',
    errorCodes: [...writeErrors, 'WORKBENCH_DEFINITION_TYPE_CONFLICT', 'HISTORY_INVALID'],
  },
  listExtensions: {
    title: '列出工作台扩展函数',
    synonyms: ['扩展目录', 'listExtensions', '动态函数'],
    purpose: '列出平台 CAD/runtime 扩展与当前实例脚本声明的扩展；绑定 sourceHash/revision，过期标 stale。',
    input: 'workbench.listExtensions({context,workbenchId?})',
    output: 'status:read, apiVersion, sourceHash?, revision?, runtime[], script[], stale?, context',
    argumentKeys: ['context', 'workbenchId'],
    contextPolicy: 'identity',
    errorCodes: [...commonErrors],
  },
  getExtension: {
    title: '读取扩展函数契约',
    synonyms: ['扩展卡片', 'getExtension'],
    purpose: '按 extensionId 读取完整扩展卡（参数 schema、可调用性、阻塞原因）。',
    input: 'workbench.getExtension({context,workbenchId?,extensionId,scope?})',
    output: 'status:read|missing|stale, card, context',
    argumentKeys: ['context', 'workbenchId', 'extensionId', 'scope'],
    contextPolicy: 'identity',
    errorCodes: [...commonErrors, 'WORKBENCH_EXTENSION_NOT_FOUND', 'WORKBENCH_EXTENSION_STALE'],
  },
  invokeExtension: {
    title: '调用脚本扩展函数',
    synonyms: ['调用扩展', 'invokeExtension'],
    purpose: '按扩展卡的 inputSchema 校验 args 后，在隔离解释器中调用脚本声明的同步纯函数。CAD 运行时扩展仅在 build 内可用。',
    input: 'workbench.invokeExtension({context,workbenchId,extensionId,args?,idempotencyKey,expectedSourceHash?})',
    output: 'status:read|failed, extensionId, sourceHash, result?, error?, context, requestContext?',
    argumentKeys: ['context', 'workbenchId', 'extensionId', 'args', 'idempotencyKey', 'expectedSourceHash'],
    contextPolicy: 'revision',
    errorCodes: [...writeErrors, 'WORKBENCH_EXTENSION_NOT_FOUND', 'WORKBENCH_EXTENSION_STALE', 'WORKBENCH_EXTENSION_NOT_CALLABLE'],
  },
});


const string = {type: 'string', minLength: 1};
const record = {type: 'object'};
const bool = {type: 'boolean'};
const fields = {
  library: {type:'string',enum:['project','builtin'],default:'project'},
  source: string, expectedSourceHash: {type: 'string'}, expectedParameterHash: string,
  idempotencyKey: {...string, maxLength: 80}, outputKey: {type: ['string', 'number']},
  parameters: record, patch: record, pack: record, args: record, fieldUnits: record,
  parameterPath: record, renameMap: record, unitMapFrom: record, unitMapTo: record, unitConverters: record,
  accept: bool, selectBody: bool, recompute: bool,
  scope: {enum: ['runtime', 'script']},
};
const requiredFields = {
  read: ['workbenchId'], putScript: ['source', 'idempotencyKey'], setParameters: ['workbenchId', 'idempotencyKey'],
  preview: ['workbenchId', 'idempotencyKey'], apply: ['workbenchId', 'runId', 'idempotencyKey'],
  readDefinition: ['definitionId'], exportDefinition: ['workbenchId'], importDefinition: ['pack', 'idempotencyKey'], previewUpgrade: ['workbenchId', 'pack'],
  applyUpgrade: ['workbenchId', 'pack', 'idempotencyKey'], getExtension: ['extensionId'],
  invokeExtension: ['workbenchId', 'extensionId', 'idempotencyKey'],
};
for (const [name, spec] of Object.entries(WORKBENCH_METHOD_CONTRACTS)) {
  const context = spec.contextPolicy === 'identity' ? IDENTITY_CONTEXT_SCHEMA
    : {...IDENTITY_CONTEXT_SCHEMA, required: [...IDENTITY_CONTEXT_SCHEMA.required, 'expectedRevision']};
  spec.inputSchema = {
    type: 'object', additionalProperties: false,
    required: ['context', ...(requiredFields[name] || [])],
    properties: Object.fromEntries(spec.argumentKeys.map(key => [key, key === 'context' ? context : fields[key] || string])),
    ...(name === 'setParameters' ? {anyOf: [{required:['parameters']}, {required:['patch']}]} : {}),
  };
}
export const WORKBENCH_METHODS = Object.freeze(Object.keys(WORKBENCH_METHOD_CONTRACTS));
export const WORKBENCH_DOCUMENT_EDITS = Object.freeze(['putScript', 'setParameters', 'apply', 'importDefinition', 'applyUpgrade']);

export const WORKBENCH_ARGUMENT_KEYS = Object.freeze(Object.fromEntries(
  WORKBENCH_METHODS.map(name => [name, Object.freeze([...(WORKBENCH_METHOD_CONTRACTS[name].argumentKeys || [])])])
));

export const WORKBENCH_ERROR_CODES = Object.freeze(Object.fromEntries(
  WORKBENCH_METHODS.map(name => [name, Object.freeze([...(WORKBENCH_METHOD_CONTRACTS[name].errorCodes || [])])])
));

export const WORKBENCH_IDENTITY_METHODS = Object.freeze(
  WORKBENCH_METHODS.filter(name => WORKBENCH_METHOD_CONTRACTS[name].contextPolicy === 'identity')
);

/** Versioned CAD helpers available inside build(values, cad). Documented for AI; not free-standing geometry commits. */
export const WORKBENCH_RUNTIME_EXTENSIONS = Object.freeze([
  {
    id: 'cad.input', scope: 'runtime', callable: false, callSite: 'build',
    title: '引用工程已有精确几何',
    description: 'cad.input(bodyId) → shape。传入 getState 的当前来源 ID，通常从 ui.body 字段取值。工作台保存历史依赖。',
    inputSchema: {type: 'object', additionalProperties: false, required: ['bodyId'], properties: {bodyId: {type: 'string', minLength: 1, maxLength: 150}}},
    apiVersion: WORKBENCH_API_VERSION,
  },
  {
    id: 'cad.model', scope: 'runtime', callable: false, callSite: 'build',
    title: '组合精确 BRep 操作',
    description: 'cad.model(op, params, inputs) → shape。用 workbench.modelCapabilities 读取可用操作和字段；inputs 是有序工作台句柄，曲线、面和刀具体可为中间结果。',
    inputSchema: {type: 'object', additionalProperties: false, required: ['op'], properties: {op: {type: 'string'}, params: {type: 'object'}, inputs: {type: 'array', maxItems: 12}}},
    apiVersion: WORKBENCH_API_VERSION,
  },
  {
    id:'cad.makeRimSolid',scope:'runtime',callable:false,callSite:'build',
    title:'沿环形主面分段接合',
    description:'cad.makeRimSolid({center,rings,attachments,part?,baseZ:0}) → shape。环形核心同 makeRadialSolid。各接件从第 start 列开始，区间跨度为控制行点数减一，按环向递增排列，不可重叠或跨闭合缝，至少隔一跨。rows 自根向外，首行不含共边，所有接件合计不超过 10000 点。part=0 单出主体，1 起单出接件，省略生成整件。trim=0 留锐接，否则按原参数退让。handle 调节主体侧切向长度。限有序单平背。预览 outputs[].modelReport.checks 读取 seams 与 protectedRegions。无效接界返回 PARAM_SCHEMA_INVALID，须先验局部过渡和各片轮廓，自交检查另做。',
    inputSchema:{type:'object',additionalProperties:false,required:['center','rings','attachments'],
      properties:{
        center:{type:'array',minItems:3,maxItems:3,items:{type:'number',unit:'mm',minimum:-1e6,maximum:1e6}},
        rings:{type:'array',minItems:3,maxItems:48,items:{type:'array',minItems:8,maxItems:160,
          items:{type:'array',minItems:3,maxItems:3,items:{type:'number',unit:'mm',minimum:-1e6,maximum:1e6}}}},
        attachments:{type:'array',minItems:1,maxItems:8,items:{type:'object',additionalProperties:false,required:['start','rows'],
          properties:{start:{type:'integer',minimum:0,maximum:157},trim:{oneOf:[{const:0},{type:'number',minimum:.01,maximum:.45}],default:.2},handle:{type:'number',minimum:.01,maximum:1,default:.35},
            rows:{type:'array',minItems:4,maxItems:80,items:{type:'array',minItems:4,maxItems:79,
              items:{type:'array',minItems:3,maxItems:3,items:{type:'number',minimum:-1e6,maximum:1e6,unit:'mm'}}}}}}},
        part:{type:'integer',minimum:0,maximum:8},
        baseZ:{type:'number',unit:'mm',default:0,minimum:-1e6,maximum:1e6},
      },
    },
    apiVersion:WORKBENCH_API_VERSION,
  },
  {
    id:'cad.makeBridgedSolid',scope:'runtime',callable:false,callSite:'build',
    title:'平背主面局部接续与闭环',
    description:'cad.makeBridgedSolid({grids,joins,baseZ:0}) → shape。2–6 片同列数的有序主面点阵沿行方向串接，总计不超过 10000 点，相邻端行同序重合。每个接界的 before 和 after 是两侧原 U 参数的退让比例，tension 是切向长度系数，不是固定半径。每道接界可选 continuity 为 G1（默认，三次相切）或 G2（五次曲率连续）。G2 各端速度取该端退让比例的两倍乘 tension，保留区不变，过渡内谷深可变。G2 可设 preserveCenter:true 保留同退让与张力 G1 的 U=0.35–0.65 中段，两端分段五次接续，曲率峰值可能增加。每道 joins 可选 sections:{angleDeg:126,offsetsMm:[3.5,5,6.5]}，按构造坐标 XY 方向的递增偏距量垂直截面，profiles[].sections.cuts 读当前与 G1 最低点和 deltaZMm。无法唯一求交时返回 unavailable，详见 api.workbench。提供 capCenter:[x,y,z] 时最后一道 joins 从末片接回首片，接界数量等于主面数；要求所有根部与中心等高，每圈同向绕中心一次，4–48 列，每圈去重后 8–160 点。内缘与平底各封一张平面。可在平台内布置至多 16 个互不相交的 capReliefs，每项 {center,rings} 使用径向控制圈，最外两圈与平台等高，主面和浮面合计至多 10000 点。无效接界返回 PARAM_SCHEMA_INVALID，预览核对实体数及接界再应用。',
    inputSchema:{type:'object',additionalProperties:false,required:['grids','joins'],
      properties:{
        grids:{type:'array',minItems:2,maxItems:6,items:{type:'array',minItems:4,maxItems:81,
          items:{type:'array',minItems:4,maxItems:81,
            items:{type:'array',minItems:3,maxItems:3,items:{type:'number',unit:'mm',minimum:-1e6,maximum:1e6}}}}},
        capCenter:{type:'array',minItems:3,maxItems:3,items:{type:'number',unit:'mm',minimum:-1e6,maximum:1e6}},
        capReliefs:{type:'array',maxItems:16,items:{type:'object',additionalProperties:false,required:['center','rings'],
          properties:{
            center:{type:'array',minItems:3,maxItems:3,items:{type:'number',unit:'mm',minimum:-1e6,maximum:1e6}},
            rings:{type:'array',minItems:3,maxItems:48,items:{type:'array',minItems:8,maxItems:160,
              items:{type:'array',minItems:3,maxItems:3,items:{type:'number',unit:'mm',minimum:-1e6,maximum:1e6}}}},
          }}},

        joins:{type:'array',minItems:1,maxItems:6,items:{type:'object',additionalProperties:false,required:['before','after'],
          properties:{before:{type:'number',minimum:.001,maximum:.45},after:{type:'number',minimum:.001,maximum:.45},
            sections:{type:'object',additionalProperties:false,required:['angleDeg','offsetsMm'],properties:{
              angleDeg:{type:'number',minimum:-3600,maximum:3600},
              offsetsMm:{type:'array',minItems:1,maxItems:5,items:{type:'number',unit:'mm',minimum:-1e6,maximum:1e6}},
            }},
            preserveCenter:{type:'boolean',default:false},continuity:{type:'string',enum:['G1','G2'],default:'G1'},tension:{type:'number',minimum:.1,maximum:1,default:.72}}}},
        baseZ:{type:'number',unit:'mm',default:0,minimum:-1e6,maximum:1e6},
      },
    },
    apiVersion:WORKBENCH_API_VERSION,
  },
  {
    id:'cad.makeRadialSolid',scope:'runtime',callable:false,callSite:'build',
    title:'环形控制网封平背',
    description:'cad.makeRadialSolid({center,rings,baseZ=0}) → shape。控制点按从内到外、每圈同向一周排列，不重复首点；第一圈与中心等高，环向三次样条光滑闭合。不是过点插值。以第一列为径向接线，检查实际轮廓与尺寸。点高于底面。环次序或高度无效返回 PARAM_SCHEMA_INVALID；预览失败不提交。',
    inputSchema:{
      type:'object',additionalProperties:false,required:['center','rings'],
      properties:{
        center:{type:'array',minItems:3,maxItems:3,items:{type:'number',unit:'mm',minimum:-1e6,maximum:1e6}},
        rings:{type:'array',minItems:3,maxItems:48,
          items:{type:'array',minItems:8,maxItems:160,
            items:{type:'array',minItems:3,maxItems:3,items:{type:'number',unit:'mm',minimum:-1e6,maximum:1e6}}}},
        baseZ:{type:'number',unit:'mm',default:0,minimum:-1e6,maximum:1e6},
      },
    },
    apiVersion:WORKBENCH_API_VERSION,
  },
  {
    id: 'cad.makeFlatBackSolid', scope:'runtime', callable:false, callSite:'build',
    title: '有序曲面点阵封平背',
    description: 'cad.makeFlatBackSolid({points,baseZ=0}) → shape。按均匀参数双三次插值，四边沿 Z 方向落到同一平面。仅在 build 内使用；不支持折回、倒扣、孔和多片拼接。先用 workbench.preview 确认体积和范围。无效点阵返回 PARAM_SCHEMA_INVALID，缝合失败不提交。',
    inputSchema: {
      type:'object', additionalProperties:false, required:['points'],
      properties:{
        points:{type:'array',minItems:4,maxItems:81,description:'4–81 行列的矩形点阵，XY 投影有序无重叠。点的 Z 必须高于 baseZ。',
          items:{type:'array',minItems:4,maxItems:81,
            items:{type:'array',minItems:3,maxItems:3,items:{type:'number',unit:'mm',minimum:-1e6,maximum:1e6}}}},
        baseZ:{type:'number',unit:'mm',default:0,minimum:-1e6,maximum:1e6},
      },
    },
    apiVersion:WORKBENCH_API_VERSION,
  },
  {
    id: 'cad.makeBSplineSolid',
    scope: 'runtime',
    callable: false,
    callSite: 'build',
    title: '由控制网缝合 B 样条实体',
    description: 'cad.makeBSplineSolid({top,wall,mirror?}) → shape；仅在 build 内使用。',
    inputSchema: {
      type: 'object',
      additionalProperties: false,
      required: ['top', 'wall'],
      properties: {
        top: {type: 'object'},
        wall: {type: 'object'},
        mirror: {type: 'boolean'},
      },
    },
    apiVersion: WORKBENCH_API_VERSION,
  },
  {
    id: 'cad.place',
    scope: 'runtime',
    callable: false,
    callSite: 'build',
    title: '放置实体',
    description: 'cad.place(shape,{rotationDeg,xMm,yMm,zMm}) → shape',
    inputSchema: {
      type: 'object',
      additionalProperties: false,
      properties: {
        rotationDeg: {type: 'number'},
        xMm: {type: 'number'},
        yMm: {type: 'number'},
        zMm: {type: 'number'},
      },
    },
    apiVersion: WORKBENCH_API_VERSION,
  },
  {
    id: 'cad.rotate',
    scope: 'runtime',
    callable: false,
    callSite: 'build',
    title: '绕 Z 旋转',
    description: 'cad.rotate(shape, deg) → shape',
    inputSchema: {type: 'object', required: ['deg'], properties: {deg: {type: 'number'}}},
    apiVersion: WORKBENCH_API_VERSION,
  },
  {
    id: 'cad.translate',
    scope: 'runtime',
    callable: false,
    callSite: 'build',
    title: '平移',
    description: 'cad.translate(shape,[x,y,z]) → shape',
    inputSchema: {type: 'object', required: ['xyz'], properties: {xyz: {type: 'array', minItems: 3, maxItems: 3, items: {type: 'number'}}}},
    apiVersion: WORKBENCH_API_VERSION,
  },
  {
    id: 'cad.output',
    scope: 'runtime',
    callable: false,
    callSite: 'build',
    title: '输出稳定实体',
    description: 'cad.output({key,shape,color?,name?,parameterPath?,replaceInputs?})。保持 key 可在原特征更新；replaceInputs 只允许本输出实际引用的工程 ID，并从最终画布移除其独立显示。',
    inputSchema: {
      type: 'object',
      additionalProperties: false,
      required: ['key', 'shape'],
      properties: {
        key: {type: 'string', minLength: 1},
        shape: {type: 'object'},
        color: {type: 'string'},
        name: {type: 'string'},
        parameterPath: {type: 'object'},
        replaceInputs: {type: 'array', maxItems: 16, uniqueItems: true, items: {type: 'string'}},
      },
    },
    apiVersion: WORKBENCH_API_VERSION,
  },
]);

export function normalizeScriptExtensions(raw, apiVersion = 1) {
  if (!raw) return [];
  const list = Array.isArray(raw)
    ? raw
    : (typeof raw === 'object' ? Object.entries(raw).map(([id, spec]) => ({id, ...spec})) : []);
  const out = [];
  const seen = new Set();
  for (const item of list) {
    if (!item || typeof item !== 'object') continue;
    const id = String(item.id || '').trim();
    if (!id || seen.has(id)) {
      throw Object.assign(new Error(`Invalid or duplicate extension id ${id || '(empty)'}`), {
        code: 'WORKBENCH_EXTENSION_INVALID',
        stage: 'script',
        path: `extensions.${id || '?'}`,
      });
    }
    if (id.startsWith('cad.')) {
      throw Object.assign(new Error('Script extensions cannot use reserved cad.* ids'), {
        code: 'WORKBENCH_EXTENSION_INVALID',
        stage: 'script',
        path: `extensions.${id}`,
      });
    }
    seen.add(id);
    const callable = item.callable !== false && typeof item.run === 'function';
    out.push({
      id,
      scope: 'script',
      callable,
      callSite: callable ? 'invokeExtension' : (item.callSite || 'build'),
      title: item.title || id,
      description: item.description || '',
      inputSchema: item.inputSchema && typeof item.inputSchema === 'object' ? item.inputSchema : {type: 'object'},
      apiVersion,
      run: typeof item.run === 'function' ? item.run : null,
    });
  }
  return out;
}

export function assertWorkbenchMethodsRegistered(liveNames) {
  const live = new Set(liveNames || []);
  const missing = WORKBENCH_METHODS.filter(name => !live.has(name));
  const extra = [...live].filter(name => !WORKBENCH_METHOD_CONTRACTS[name]);
  if (missing.length || extra.length) {
    throw Object.assign(new Error(`Workbench API/catalog drift: missing=[${missing}] extra=[${extra}]`), {
      code: 'WORKBENCH_CATALOG_DRIFT',
      missing,
      extra,
    });
  }
  return true;
}

export function workbenchToolId(name) {
  return `workbench.${name}`;
}
