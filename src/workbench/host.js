import {assertHistoryEditSafe} from '../history-edit-safety.js';
import {suppressionPlan} from '../feature-suppression.js';
import {canonicalJson} from '../contracts/operation-schema.js';
import {assertWorkbenchRecipes, putScript, setParameters, ensureWorkbenches, saveDefinitionPack, exportDefinitionPack, validateDefinitionPack, bindWorkbenchDefinition, diffFieldDefinitions, upgradeInstanceParameters, ensureDefinitions} from './service.js';
import {resolveBodyProvenance, refreshProvenance, excerptForRange, buildProvenanceRecord} from './provenance.js';
import {WORKBENCH_RUNTIME_EXTENSIONS, WORKBENCH_API_VERSION} from './contracts.js';
import {checkWorkbenchProgram, WORKBENCH_MODEL_LIMITS, workbenchSolidGeometry} from './model-program.js';

// Only compare a retained main patch with the same output, placement and
// untrimmed source. A changed patch still has its current source drift.
function outputReport(report,previous,current){
  if(!report || current?.wall?.kind!=='bridge-v1')return report;
  const result=structuredClone(report);
  const check=result.checks.find(c=>c.op==='makeBridgedSolid');
  if(!check || previous?.wall?.kind!=='bridge-v1')return result;
  const sameFrame=!!previous.mirror===!!current.mirror &&
    canonicalJson(previous.placement??{})===canonicalJson(current.placement??{});
  const {grids,joins,capCenter}=previous.top;
  for(const row of check.protectedRegions){
    const i=row.gridIndex;
    const lower=(i||capCenter)?joins.at(i-1)?.after:0;
    const upper=i<joins.length?1-joins[i].before:1;
    row.sameSourceAsPrevious=Boolean(sameFrame && grids[i] &&
      lower<=row.uRange[0] && upper>=row.uRange[1] &&
      canonicalJson(grids[i])===canonicalJson(current.top.grids[i]));
  }
  return result;
}

function assertWorkbenchParameters(values,fields){
  for(const field of fields||[]){
    if(field.type==='group'){assertWorkbenchParameters(values,field.fields);continue;}
    const value=values?.[field.key];
    if(value===undefined)continue;
    const invalid=['number','integer'].includes(field.type)&&(!Number.isFinite(value)||field.type==='integer'&&!Number.isInteger(value)||
      Number.isFinite(field.min)&&value<field.min||Number.isFinite(field.max)&&value>field.max)||
      field.type==='boolean'&&typeof value!=='boolean'||
      field.type==='body'&&(typeof value!=='string'||value.length>150)||
      field.type==='enum'&&Array.isArray(field.options)&&!field.options.some(option=>(option?.value??option)===value);
    if(invalid)throw Object.assign(new Error('工作台参数超出字段约束：'+field.key),{code:'PARAM_SCHEMA_INVALID',path:'parameters.'+field.key});
  }
}

const clone = v => typeof structuredClone === 'function' ? structuredClone(v) : JSON.parse(JSON.stringify(v));

function createInterpreter() {
  if (typeof Worker === 'undefined') return null;
  try {
    return new Worker(new URL('./interpreter-worker.js', import.meta.url), {type: 'module'});
  } catch {
    return null;
  }
}

export function createWorkbenchHost({getDocument, getRevision, setDocument, pushUndo, refresh, markDirty, bumpRevision, commitDocument, setStatus, showDocumentPreview, clearDocumentPreview}) {
  let worker;
  let seq = 0;
  let activePreview;
  const pending = new Map();

  function stopInterpreter(error) {
    worker?.terminate();
    worker = null;
    for (const wait of pending.values()) wait.reject(error);
    pending.clear();
  }

  function ensureWorker() {
    if (worker) return worker;
    const next = createInterpreter();
    if (!next) throw Object.assign(new Error('Workbench interpreter Worker unavailable'), {code: 'WORKBENCH_INTERPRETER_UNAVAILABLE'});
    next.onmessage = ({data}) => {
      const wait = pending.get(data.requestId);
      if (!wait) return;
      pending.delete(data.requestId);
      if (data.ok) wait.resolve(data);
      else wait.reject(Object.assign(new Error(data.error || 'Interpreter failed'), {
        code: data.code || 'WORKBENCH_SCRIPT_INVALID', stage: data.stage || 'script',
        path: data.path ?? null, line: data.line ?? null, column: data.column ?? null,
      }));
    };
    next.onerror = event => {
      if (worker === next) stopInterpreter(Object.assign(new Error(event.message || 'Interpreter worker error'), {code: 'WORKBENCH_INTERPRETER_FAILED', stage: 'script'}));
    };
    worker = next;
    return next;
  }

  function interpret(type, source, inputs = {}) {
    const w = ensureWorker();
    const requestId = `wb_interp_${++seq}`;
    return new Promise((resolve, reject) => {
      pending.set(requestId, {resolve, reject, type});
      try { w.postMessage({requestId, type, source, ...inputs, apiVersion: WORKBENCH_API_VERSION}); }
      catch (error) { pending.delete(requestId); reject(error); }
    });
  }

  function assertUnchanged(doc, revision) {
    if (getDocument() !== doc || getRevision() !== revision) {
      throw Object.assign(new Error('工作台对应的工程已变化，请重新读取并运行。'), {code: 'REVISION_CONFLICT'});
    }
  }

  async function planBuild(wb) {
    const source = wb.draftSource ?? wb.source;
    const values = wb.draftParameters ?? wb.parameters ?? {};
    const plan = await interpret('build', source, {values});
    assertWorkbenchParameters(values, plan.fields);
    let programNodes = 0;
    const outputs = plan.outputs.map(({key, stack, parameterPath, sourceHint, ...recipe}) => {
      const refs = recipe.program ? checkWorkbenchProgram(recipe.program, `outputs.${key}.program`) : [];
      programNodes += recipe.program?.nodes.length || 0;
      if (programNodes > WORKBENCH_MODEL_LIMITS.totalNodes) {
        throw Object.assign(new Error('本次预览的组合建模步骤超出容量。'), {code: 'PARAM_RANGE_INVALID', stage: 'build'});
      }
      let provenance = buildProvenanceRecord({
        instanceId: wb.workbenchId, outputKey: key, sourceHash: plan.sourceHash, source, stack,
        fields: plan.fields, values, parameterPath: parameterPath || sourceHint?.parameterPath,
        revision: plan.sourceHash,
      });
      if (sourceHint?.sourceRange && provenance.status !== 'ok') {
        provenance = {...provenance, sourceRange: sourceHint.sourceRange, status: 'ok', reason: null};
      }
      return {key, ...recipe, refs, provenance};
    });
    return {sourceHash: plan.sourceHash, values, fields: plan.fields, extensions: plan.extensions, outputs};
  }

  function buildCandidate(doc, wb, plan) {
    const next = clone(doc);
    const owned = next.features.filter(f => f.op === 'jsWorkbenchSolid' && f.params?.workbenchId === wb.workbenchId);
    const priorByKey = new Map(owned.map(f => [String(f.params.outputKey), f]));
    const priorIds = new Set(owned.map(f => f.id));
    assertWorkbenchRecipes(doc,[wb]);
    const replacements = new Map();
    const added = [];
    const changed = new Set();
    const outputIds = new Map();
    for (const item of plan.outputs) {
      const prior = priorByKey.get(item.key);
      const id = prior?.id ?? (wb.workbenchId + '__' + item.key);
      const originalName = item.name || ('P' + item.key);
      const name = prior && prior.name !== prior.params.name ? prior.name : originalName;
      const params = {
        workbenchId: wb.workbenchId, outputKey: item.key, name: originalName, ...(item.color === undefined ? {} : {color: item.color}),
        ...(item.program ? {program: item.program} : {mirror: !!item.net.mirror, top: item.net.top, wall: item.net.wall, ...(item.placement === undefined ? {} : {placement: item.placement})}),
        provenance: item.provenance,
      };
      const feature = {...prior, id, op: 'jsWorkbenchSolid', name, refs: item.refs, params};
      if (prior) {
        replacements.set(id, feature);
        if (canonicalJson([workbenchSolidGeometry(prior.params), prior.refs || []]) !==
            canonicalJson([workbenchSolidGeometry(params), feature.refs])) changed.add(id);
      } else {
        added.push(feature);
        changed.add(id);
      }
      outputIds.set(item.key, id);
      if (!Object.hasOwn(next.colors || {}, id) || next.colors[id] === prior?.params.color) {
        if (item.color) (next.colors ??= {})[id] = item.color;
        else if (next.colors) delete next.colors[id];
      }
    }
    const removed = new Set([...priorIds].filter(id => !replacements.has(id)));
    const dependents = next.features.filter(f => f.refs?.some(ref => removed.has(ref)));
    if (dependents.length) {
      const labels = dependents.map(f => f.name || f.id).join('、');
      throw Object.assign(new Error('脚本删除了下游加工仍引用的输出：' + labels), {code: 'UNSAFE_LEGACY_REFERENCE'});
    }
    const tail = owned.at(-1)?.id;
    const features = next.features.flatMap(f => {
      if (!priorIds.has(f.id)) return [f];
      const replacement = replacements.get(f.id);
      const items = replacement ? [replacement] : [];
      return f.id === tail ? [...items, ...added] : items;
    });
    if (!tail) features.push(...added);
    const retained = new Set(features.map(f => f.id));
    const seen = new Set();
    for (const f of features) {
      if (f.refs?.some(ref => !retained.has(ref))) {
        throw Object.assign(new Error('找不到工作台配方引用的工程来源。请重新选择输入。'), {code: 'STALE_REFERENCE', path: 'features.refs'});
      }
      if (seen.has(f.id) || f.refs?.some(ref => !seen.has(ref))) {
        throw Object.assign(new Error('工作台输出与加工顺序无法对应，请重新核对引用。'), {code: 'HISTORY_INVALID'});
      }
      seen.add(f.id);
      if (f.refs?.some(ref => changed.has(ref))) changed.add(f.id);
      if (changed.has(f.id)) delete f.compiledCheckpoint;
    }
    next.features = features;
    assertHistoryEditSafe(doc, next);
    return {next, outputIds, changed};
  }

  return {
    document: () => getDocument(),
    async mutateWorkbench(input) {
      const doc = getDocument(), revision = getRevision();
      const next = clone(doc);
      ensureWorkbenches(next);
      let receipt;
      if (input.action === 'putScript') {
        const wb = next.workbenches[input.workbenchId];
        const interpreted = await interpret('evaluate', input.source, {values: wb?.draftParameters ?? wb?.parameters ?? {}});
        receipt = putScript(next, {
          ...input, title: input.title || interpreted.title, definition: interpreted,
          fields: interpreted.fields, extensions: interpreted.extensions,
        });
      } else if (input.action === 'setParameters') {
        receipt = setParameters(next, input);
        const wb = next.workbenches[input.workbenchId];
        const interpreted = await interpret('evaluate', wb.draftSource ?? wb.source, {values: receipt.parameters});
        assertWorkbenchParameters(receipt.parameters,interpreted.fields);
        wb.fields = receipt.fields = interpreted.fields;
        wb.extensions = receipt.extensions = interpreted.extensions;
      } else {
        throw Object.assign(new Error('Unknown workbench mutation'), {code: 'PARAM_SCHEMA_INVALID'});
      }
      assertUnchanged(doc, revision);
      pushUndo(next, input.action === 'putScript' ? '编辑工作台脚本' : '修改工作台参数');
      setDocument(next);
      markDirty();
      bumpRevision();
      refresh();
      return {status: 'committed', commitState: 'committed', ...receipt};
    },
    async previewWorkbench({workbenchId, runId}) {
      const doc = getDocument(), revision = getRevision();
      const wb = doc.workbenches?.[workbenchId];
      if (!wb) throw Object.assign(new Error('Workbench not found'), {code: 'WORKBENCH_NOT_FOUND'});
      const preview = {runId, doc, revision};
      const priorPreview = activePreview;
      activePreview = preview;
      const checkPreview = () => {
        if (activePreview !== preview) throw Object.assign(new Error('工作台预览已取消或替换。'), {code: 'WORKBENCH_CANCELLED'});
        assertUnchanged(doc, revision);
      };
      try {
        if (priorPreview) await clearDocumentPreview({owner: 'workbench', previewId: priorPreview.runId});
        checkPreview();
        const plan = await planBuild(wb);
        checkPreview();
        const {next, outputIds, changed} = buildCandidate(doc, wb, plan);
        const ids = [...outputIds.values()];
        if (next.features.some(feature => feature.suppression !== undefined)) {
          const {disabled} = suppressionPlan(next.features);
          const suppressedOutputs = ids.filter(id => disabled.has(id)).map(featureId => ({featureId, ...disabled.get(featureId)}));
          if (suppressedOutputs.length) {
            throw Object.assign(new Error('工作台输出或其上游特征已被抑制。请恢复相应特征后重新预览。'), {
              code: 'WORKBENCH_OUTPUT_SUPPRESSED', details: {suppressedOutputs},
            });
          }
        }
        const candidate = await showDocumentPreview(next, {
          owner: 'workbench', workbenchId, previewId: runId,
          outputIds: ids,
        });
        checkPreview();
        if (!candidate) throw Object.assign(new Error('工作台画布预览已取消。'), {code: 'WORKBENCH_CANCELLED'});
        preview.next = next;
        preview.plan = plan;
        preview.outputIds = outputIds;
        const featureBodies = Array.isArray(candidate) ? candidate : candidate.outputs;
        const finalBodies = Array.isArray(candidate) ? candidate : candidate.bodies;
        preview.rebuiltBodyIds = finalBodies.filter(body => changed.has(body.id)).map(body => body.id);
        preview.visibleIds = new Set(finalBodies.map(body => body.id));
        const byId = new Map(featureBodies.map(body => [body.id, body]));
        const outputs = plan.outputs.map(({key, name, color, provenance, refs, program}) => {
          const body = byId.get(outputIds.get(key));
          if (!(body?.solidCount===1 && body.volume>0)) {
            throw Object.assign(new Error('工作台输出未生成有效实体。'), {code: 'WORKBENCH_OUTPUT'});
          }
          const previous=doc.features.find(f=>f.id===body.id)?.params;
          const current=next.features.find(f=>f.id===body.id)?.params;
          const modelReport=outputReport(body.workbenchReport,previous,current);
          return {key, name, color, provenance, volume: body.volume, bounds: body.bounds, solidCount: body.solidCount,
            ...(program ? {inputIds: refs, replaceInputs: program.replaceInputs} : {}),
            ...(modelReport ? {modelReport} : {})};
        });
        preview.outputs = outputs;
        setStatus?.(`工作台预览 ${outputs.length} 个输出（画布未提交）`);
        return {...plan, outputs, rebuiltBodyIds:preview.rebuiltBodyIds};
      } catch (error) {
        if (activePreview === preview) {
          activePreview = null;
          await clearDocumentPreview({owner: 'workbench', previewId: runId});
        }
        throw error;
      }
    },
    async applyWorkbench({workbenchId, runId, sourceHash: srcHash, parameterHash}) {
      const candidate = activePreview;
      if (candidate?.runId !== runId || !candidate.next) {
        throw Object.assign(new Error('请预览当前工作台后再应用。'), {code: 'WORKBENCH_RUN_REQUIRED'});
      }
      const {next, plan, doc, revision, outputIds, visibleIds, rebuiltBodyIds, outputs} = candidate;
      assertUnchanged(doc, revision);
      activePreview = null;
      const wb = next.workbenches[workbenchId];
      wb.source = wb.draftSource ?? wb.source;
      wb.sourceHash = srcHash;
      wb.parameters = clone(plan.values);
      wb.parameterHash = parameterHash;
      wb.fields = plan.fields;
      wb.extensions = plan.extensions;
      wb.status = 'applied';
      wb.error = null;
      wb.outputs = outputs.map(({key, color, provenance, inputIds, replaceInputs, modelReport}) => {
        const featureId = outputIds.get(key);
        return {key, ...(color === undefined ? {} : {color}), featureId, provenance: {...provenance, featureId, bodyId: featureId},
          ...(inputIds ? {inputIds, replaceInputs} : {}), ...(modelReport ? {modelReport} : {})};
      });
      const createdFeatureIds = wb.outputs.map(item => item.featureId);
      const createdBodyIds = createdFeatureIds.filter(id => visibleIds.has(id));
      wb.provenanceRevision = srcHash;
      wb.lastReceipt = {sourceHash: srcHash, parameterHash, createdBodyIds, createdFeatureIds};
      try { await commitDocument(next, {expectedRevision: revision, previewId: runId}); }
      catch (error) { await clearDocumentPreview({owner: 'workbench', previewId: runId}); throw error; }
      return {
        status: 'committed', commitState: 'committed', workbenchId, sourceHash: srcHash,
        parameterHash, createdFeatureIds, createdBodyIds, rebuiltBodyIds, outputs: wb.outputs,
        ...(createdFeatureIds.length ? {validation:{geometry:'passed'}} : {}),
      };
    },
    async cancelWorkbench({runId} = {}) {
      if (runId && activePreview?.runId !== runId) return {cancelled: false, runId};
      activePreview = null;
      if ([...pending.values()].some(wait => wait.type === 'build')) {
        stopInterpreter(Object.assign(new Error('Workbench cancelled'), {code: 'WORKBENCH_CANCELLED', stage: 'cancel'}));
      }
      await clearDocumentPreview({owner: 'workbench', previewId: runId});
      return {cancelled: true, runId};
    },
    exportWorkbenchDefinition({workbenchId, version = '1', definitionId = null, fieldUnits = null} = {}) {
      const doc = getDocument();
      const wb = ensureWorkbenches(doc)[workbenchId];
      if (!wb) throw Object.assign(new Error('Workbench not found'), {code: 'WORKBENCH_NOT_FOUND'});
      const pack = exportDefinitionPack({
        title: wb.title,
        source: wb.source ?? wb.draftSource,
        fields: wb.fields || [],
        apiVersion: wb.apiVersion || 1,
        definitionId: definitionId || wb.definitionId || null,
        version,
        fieldUnits: fieldUnits || wb.fieldUnits || {},
      });
      return pack;
    },
    async importWorkbenchDefinition({pack, workbenchId = null, title = null, parameters = null, idempotencyKey = null} = {}) {
      const doc=getDocument(),revision=getRevision();
      const next=clone(doc);
      ensureWorkbenches(next);
      ensureDefinitions(next);
      const saved = saveDefinitionPack(next, pack);
      const source = pack.source;
      const interpreted = await interpret('evaluate', source, {values: parameters || {}});
      let receipt;
      if (workbenchId) {
        receipt = putScript(next, {
          workbenchId,
          source,
          expectedSourceHash: next.workbenches[workbenchId]?.draftSourceHash || next.workbenches[workbenchId]?.sourceHash,
          title: title || pack.title || interpreted.title,
          definition: interpreted,
          fields: interpreted.fields,
          extensions: interpreted.extensions,
        });
      } else {
        receipt = putScript(next, {
          source,
          title: title || pack.title || interpreted.title,
          definition: interpreted,
          fields: interpreted.fields,
          extensions: interpreted.extensions,
        });
      }
      const wb = next.workbenches[receipt.workbenchId];
      bindWorkbenchDefinition(wb, saved);
      if (parameters) {
        assertWorkbenchParameters(parameters,interpreted.fields);
        setParameters(next, {workbenchId: receipt.workbenchId, parameters});
      }
      assertUnchanged(doc,revision);
      pushUndo(next, '导入工作台定义');
      setDocument(next);
      markDirty();
      bumpRevision();
      refresh();
      return {status: 'committed', ...receipt, definitionId: saved.definitionId, definitionVersion: saved.version, sourceHash: saved.sourceHash};
    },
    previewDefinitionUpgrade({workbenchId, pack, renameMap = {}, unitMapFrom = {}, unitMapTo = {}} = {}) {
      const doc = getDocument();
      const wb = ensureWorkbenches(doc)[workbenchId];
      if (!wb) throw Object.assign(new Error('Workbench not found'), {code: 'WORKBENCH_NOT_FOUND'});
      const valid = validateDefinitionPack(pack);
      const diff = diffFieldDefinitions(wb.fields || [], valid.fields || [], {
        renameMap,
        unitMapFrom: unitMapFrom || wb.fieldUnits || {},
        unitMapTo: unitMapTo || valid.fieldUnits || {},
        values: wb.draftParameters ?? wb.parameters ?? {},
      });
      const upgraded = diff.status === 'ok'
        ? upgradeInstanceParameters(wb.draftParameters ?? wb.parameters ?? {}, diff, {
            renameMap,
            listKey: 'petals',
            itemParameterKey: 'parameters',
          })
        : {parameters: wb.draftParameters ?? wb.parameters ?? {}, status: 'blocked'};
      return {
        status: 'preview',
        workbenchId,
        fromVersion: wb.definitionVersion || null,
        toVersion: String(valid.version),
        fromSourceHash: wb.sourceHash,
        toSourceHash: valid.sourceHash,
        diff,
        parametersPreview: upgraded.parameters,
        canApply: diff.status === 'ok',
      };
    },
    async applyDefinitionUpgrade({workbenchId, pack, renameMap = {}, unitMapFrom = {}, unitMapTo = {}, unitConverters = {}, accept = true} = {}) {
      if (!accept) {
        return {status: 'rejected', workbenchId};
      }
      const current = getDocument(), revision=getRevision();
      pack=validateDefinitionPack(pack);
      const currentWb = ensureWorkbenches(current)[workbenchId];
      if (!currentWb) throw Object.assign(new Error('Workbench not found'), {code: 'WORKBENCH_NOT_FOUND'});
      const diff = diffFieldDefinitions(currentWb.fields || [], pack.fields || [], {
        renameMap,
        unitMapFrom: unitMapFrom || currentWb.fieldUnits || {},
        unitMapTo: unitMapTo || pack.fieldUnits || {},
        values: currentWb.draftParameters ?? currentWb.parameters ?? {},
      });
      if (diff.status !== 'ok') {
        throw Object.assign(new Error('Upgrade requires explicit migration for type conflicts'), {code: 'WORKBENCH_DEFINITION_TYPE_CONFLICT', diff});
      }
      const upgraded = upgradeInstanceParameters(currentWb.draftParameters ?? currentWb.parameters ?? {}, diff, {
        renameMap,
        unitConverters,
        listKey: 'petals',
        itemParameterKey: 'parameters',
      });
      if(upgraded.applied.some(change=>change.kind==='unitChange'&&change.converted===false)){
        throw Object.assign(new Error('单位改变需要提供已核对的转换系数。'),{code:'WORKBENCH_DEFINITION_TYPE_CONFLICT'});
      }
      const next = clone(current);
      ensureWorkbenches(next);
      ensureDefinitions(next);
      const saved = saveDefinitionPack(next, pack);
      const wb = next.workbenches[workbenchId];
      const interpreted = await interpret('evaluate', pack.source, {values: upgraded.parameters || {}});
      putScript(next, {
        workbenchId,
        source: pack.source,
        expectedSourceHash: wb.draftSourceHash ?? wb.sourceHash,
        title: pack.title || wb.title,
        definition: interpreted,
        fields: interpreted.fields,
        extensions: interpreted.extensions,
      });
      assertWorkbenchParameters(upgraded.parameters,interpreted.fields);
      setParameters(next, {workbenchId, parameters: upgraded.parameters});
      bindWorkbenchDefinition(next.workbenches[workbenchId], saved);
      next.workbenches[workbenchId].fields = interpreted.fields;
      assertUnchanged(current,revision);
      pushUndo(next, '升级工作台定义');
      setDocument(next);
      markDirty();
      bumpRevision();
      refresh();
      return {
        status: 'committed',
        workbenchId,
        definitionId: saved.definitionId,
        definitionVersion: saved.version,
        sourceHash: saved.sourceHash,
        diff,
        parameters: upgraded.parameters,
      };
    },
    listWorkbenchExtensions({workbenchId = null} = {}) {
      const doc = getDocument();
      const revision = doc.revision ?? doc.meta?.revision ?? null;
      const runtime = WORKBENCH_RUNTIME_EXTENSIONS.map(card => ({
        ...card,
        status: 'available',
        blockingReasons: card.callable ? [] : ['BUILD_ONLY'],
      }));
      if (!workbenchId) {
        return {
          status: 'read',
          apiVersion: WORKBENCH_API_VERSION,
          revision,
          runtime,
          script: [],
          stale: false,
        };
      }
      const wb = ensureWorkbenches(doc)[workbenchId];
      if (!wb) throw Object.assign(new Error('Workbench not found'), {code: 'WORKBENCH_NOT_FOUND'});
      const sourceHashNow = wb.draftSourceHash ?? wb.sourceHash ?? null;
      const script = (wb.extensions || []).map(card => ({
        ...card,
        status: 'available',
        sourceHash: sourceHashNow,
        revision,
        blockingReasons: card.callable ? [] : ['NOT_CALLABLE'],
      }));
      return {
        status: 'read',
        apiVersion: WORKBENCH_API_VERSION,
        workbenchId,
        sourceHash: sourceHashNow,
        revision,
        runtime,
        script,
        stale: false,
      };
    },
    getWorkbenchExtension({workbenchId = null, extensionId, scope = null} = {}) {
      const listed = this.listWorkbenchExtensions({workbenchId});
      const id = String(extensionId || '');
      const pools = [];
      if (scope !== 'script') pools.push(...listed.runtime);
      if (scope !== 'runtime') pools.push(...listed.script);
      const card = pools.find(item => item.id === id) || null;
      if (!card) {
        return {status: 'missing', card: null, reason: 'WORKBENCH_EXTENSION_NOT_FOUND', ...listed};
      }
      return {status: 'read', card, ...listed};
    },
    async invokeWorkbenchExtension({workbenchId, extensionId, args = {}, expectedSourceHash = null} = {}) {
      const doc = getDocument();
      const wb = ensureWorkbenches(doc)[workbenchId];
      if (!wb) throw Object.assign(new Error('Workbench not found'), {code: 'WORKBENCH_NOT_FOUND'});
      const source = wb.draftSource ?? wb.source ?? '';
      const currentHash = wb.draftSourceHash ?? wb.sourceHash;
      if (expectedSourceHash && expectedSourceHash !== currentHash) {
        throw Object.assign(new Error('expectedSourceHash conflict for extension invoke'), {
          code: 'WORKBENCH_EXTENSION_STALE',
          sourceHash: currentHash,
        });
      }
      const runtimeHit = WORKBENCH_RUNTIME_EXTENSIONS.find(item => item.id === extensionId);
      if (runtimeHit) {
        throw Object.assign(new Error(`${extensionId} is build-only; call it inside build(values, cad)`), {
          code: 'WORKBENCH_EXTENSION_NOT_CALLABLE',
          stage: 'extension',
        });
      }
      const descriptor = (wb.extensions || []).find(item => item.id === extensionId);
      if (!descriptor) {
        throw Object.assign(new Error(`Unknown extension ${extensionId}`), {code: 'WORKBENCH_EXTENSION_NOT_FOUND', stage: 'extension'});
      }
      if (!descriptor.callable) {
        throw Object.assign(new Error(`Extension ${extensionId} is not callable via invokeExtension`), {
          code: 'WORKBENCH_EXTENSION_NOT_CALLABLE',
          stage: 'extension',
        });
      }
      const result = await interpret('invokeExtension', source, {extensionId, args, argumentSchema: descriptor.inputSchema});
      return {
        status: 'read',
        workbenchId,
        extensionId,
        sourceHash: result.sourceHash || currentHash,
        result: result.result,
      };
    },
    resolveWorkbenchSelection(input = {}) {
      return resolveBodyProvenance(getDocument(), input);
    },
    async recomputeWorkbenchProvenance({workbenchId, outputKey, persist = false} = {}) {
      const doc = getDocument();
      ensureWorkbenches(doc);
      const wb = doc.workbenches[workbenchId];
      if (!wb) throw Object.assign(new Error('Workbench not found'), {code: 'WORKBENCH_NOT_FOUND'});
      const revision = getRevision();
      const rebuilt = await planBuild(wb);
      assertUnchanged(doc, revision);
      const wanted = outputKey != null ? rebuilt.outputs.filter(o => String(o.key) === String(outputKey)) : rebuilt.outputs;
      const byKey = new Map(wanted.map(o => [String(o.key), o.provenance]));
      const candidates = wanted.map(o => {
        const featureId = (wb.outputs || []).find(x => String(x.key) === String(o.key))?.featureId || `${workbenchId}__${o.key}`;
        const provenance = {
          ...(o.provenance || {}),
          instanceId: workbenchId,
          outputKey: String(o.key),
          sourceHash: rebuilt.sourceHash,
          featureId,
          bodyId: featureId,
        };
        const source = wb.draftSource ?? wb.source ?? '';
        const excerpt = excerptForRange(source, provenance.sourceRange);
        return {
          ...provenance,
          parameterRecord: null,
          title: wb.title || null,
          sourceExcerpt: excerpt.excerpt,
        };
      });
      if (persist) {
        const next = typeof structuredClone === 'function' ? structuredClone(doc) : JSON.parse(JSON.stringify(doc));
        ensureWorkbenches(next);
        const target = next.workbenches[workbenchId];
        target.outputs = (target.outputs || []).map(o => {
          const prov = byKey.get(String(o.key));
          if (!prov) return o;
          return {...o, provenance: {...prov, featureId: o.featureId, bodyId: o.featureId}};
        });
        for (const feature of next.features || []) {
          if (feature.op !== 'jsWorkbenchSolid' || feature.params?.workbenchId !== workbenchId) continue;
          const prov = byKey.get(String(feature.params.outputKey));
          if (!prov) continue;
          feature.params = {...feature.params, provenance: {...prov, featureId: feature.id, bodyId: feature.id}};
        }
        target.provenanceRevision = rebuilt.sourceHash;
        pushUndo(next, '重建工作台源码定位');
        setDocument(next);
        markDirty();
        bumpRevision();
        refresh();
        const resolved = resolveBodyProvenance(next, {workbenchId, outputKey});
        return {status: 'recomputed', persisted: true, sourceHash: rebuilt.sourceHash, ...resolved};
      }
      const primary = outputKey != null
        ? candidates.find(c => String(c.outputKey) === String(outputKey)) || candidates[0] || null
        : candidates[0] || null;
      return {
        status: 'recomputed',
        persisted: false,
        sourceHash: rebuilt.sourceHash,
        primary,
        candidates,
        reason: primary ? null : 'NO_MATCH',
      };
    },
  };
}
