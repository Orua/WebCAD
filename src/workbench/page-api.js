import {listExamples,readExample} from './builtin-library.js';
import {boundedDiagnosticReport} from '../modeling/diagnostic-report.js';
import {listWorkbenches, readWorkbench, sourceHash, listDefinitionPacks, readDefinitionPack} from './service.js';
import {excerptForRange} from './provenance.js';
import {contractHash} from '../contracts/operation-schema.js';
import {WORKBENCH_IDENTITY_METHODS,WORKBENCH_METHOD_CONTRACTS,assertWorkbenchMethodsRegistered} from './contracts.js';
import {WORKBENCH_MODEL_LIMITS, workbenchModelOperations} from './model-program.js';

export function attachWorkbenchAPI(api, {host, check, guarded, fail, current, requestContext, rawFiles, withIdentityContext = method => method}) {
  const runId = () => `run_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
  const runs = new Map();
  let latestRunId = null;
  const checkPreviewContext = (context) => {
    const live = current().context;
    if (['sessionId', 'documentId', 'documentInstanceId', 'revision'].some(key => context[key] !== live[key])) {
      fail('REVISION_CONFLICT', '工作台预览对应的工程已变化，请重新预览。');
    }
  };

  // Both direct page calls and Agent jobs can be retried. Retain one promise
  // for each in-flight key and replay the original receipt, never a new run.
  const requests=new Map();
  function once(name,execute){
    return guarded(async input=>{
      const key=input.idempotencyKey;
      if(key===undefined)return execute(input); // legacy page callers
      if(typeof key!=='string'||!key.length||key.length>80)fail('PARAM_SCHEMA_INVALID','Invalid workbench idempotencyKey','idempotencyKey');
      check(input,WORKBENCH_METHOD_CONTRACTS[name].argumentKeys,'identity',true);
      const scope=JSON.stringify([current().context.documentInstanceId,name,key]);
      const fingerprint=contractHash(input),previous=requests.get(scope);
      if(previous){
        if(previous.fingerprint!==fingerprint)fail('IDEMPOTENCY_CONFLICT','相同工作台操作键必须使用原请求。','idempotencyKey');
        return structuredClone(await previous.promise);
      }
      if(requests.size>=64){
        const oldest=[...requests].find(([,entry])=>entry.done);
        if(!oldest)fail('RESOURCE_LIMIT','工作台运行中的请求已达上限。');
        requests.delete(oldest[0]);
      }
      const entry={fingerprint,done:false};
      const request=structuredClone(input);
      requests.set(scope,entry);
      entry.promise=Promise.resolve().then(()=>execute(request)).finally(()=>{entry.done=true;});
      return structuredClone(await entry.promise);
    });
  }
  const inDocument=(run,context)=>run?.context?.documentInstanceId===context.documentInstanceId;
  async function dropCandidate(){
    const run=runs.get(latestRunId);
    if(run?.status==='applying')fail('WORKBENCH_RUN_REQUIRED','工作台正在应用，须先核对应用回执。');
    if(run&&['running','succeeded'].includes(run.status)&&inDocument(run,current().context)){
      run.status='cancelling';
      latestRunId=null;
      try{
        const result=await host.cancelWorkbench({runId:run.runId});
        if(result?.cancelled!==true)fail('WORKBENCH_RUN_REQUIRED','当前预览已变化，请重新读取状态。');
        run.status='cancelled';
      }catch(error){
        run.status='failed';
        run.error={code:error.code||'WORKBENCH_BUILD_FAILED',stage:'cancel',message:error.message};
        throw error;
      }
    }
  }

  const workbench = {
    modelCapabilities: guarded(async input => {
      check(input, ['context'], 'identity', true);
      return {status: 'read', programVersion: 1, limits: WORKBENCH_MODEL_LIMITS, operations: workbenchModelOperations(), context: current().context};
    }),
    list: guarded(async input => {
      check(input, ['context'], 'identity', true);
      return {status: 'read', items: listWorkbenches(host.document()), context: current().context};
    }),
    read: guarded(async input => {
      // Draft read must work while a workbench canvas preview is active.
      check(input, ['context', 'workbenchId'], 'identity', true);
      return {status: 'read', ...readWorkbench(host.document(), input.workbenchId), context: current().context};
    }),
    putScript: guarded(async input => {
      // Allow hot script edits during preview; clear the candidate so the next preview replaces it.
      check(input, ['context', 'workbenchId', 'source', 'expectedSourceHash', 'title', 'idempotencyKey'], true, true);
      if (typeof input.source !== 'string' || !input.source.trim()) fail('PARAM_SCHEMA_INVALID', 'source required', 'source');
      await dropCandidate();
      check(input, ['context', 'workbenchId', 'source', 'expectedSourceHash', 'title', 'idempotencyKey']);
      const receipt = await host.mutateWorkbench({
        action: 'putScript',
        workbenchId: input.workbenchId,
        source: input.source,
        expectedSourceHash: input.expectedSourceHash,
        title: input.title,
        idempotencyKey: input.idempotencyKey,
      });
      return {...receipt, context: current().context, requestContext: requestContext(current().context)};
    }),
    setParameters: guarded(async input => {
      // Parameter edits while a candidate is on canvas: drop the old preview, then write drafts.
      check(input, ['context', 'workbenchId', 'parameters', 'patch', 'idempotencyKey'], true, true);
      if ((!input.parameters && !input.patch) || [input.parameters, input.patch].some(value => value != null && (typeof value !== 'object' || Array.isArray(value)))) {
        fail('PARAM_SCHEMA_INVALID', 'parameters or patch must be an object');
      }
      await dropCandidate();
      check(input, ['context', 'workbenchId', 'parameters', 'patch', 'idempotencyKey']);
      const receipt = await host.mutateWorkbench({
        action: 'setParameters',
        workbenchId: input.workbenchId,
        parameters: input.parameters,
        patch: input.patch,
        idempotencyKey: input.idempotencyKey,
      });
      return {...receipt, context: current().context, requestContext: requestContext(current().context)};
    }),
    preview: guarded(async input => {
      check(input, ['context', 'workbenchId', 'idempotencyKey'], true, true);
      const id = runId();
      const started = Date.now();
      const context = {...current().context};
      const previous=runs.get(latestRunId);
      if(previous?.status==='applying')fail('WORKBENCH_RUN_REQUIRED','请先等当前应用完成。');
      if(previous&&['running','succeeded'].includes(previous.status))previous.status='superseded';
      latestRunId = id;
      if (runs.size >= 32) runs.delete(runs.keys().next().value);
      runs.set(id, {status:'running',runId:id,workbenchId:input.workbenchId,started,context});
      try {
        const result = await host.previewWorkbench({workbenchId: input.workbenchId, runId: id});
        checkPreviewContext(context);
        if (latestRunId !== id) fail('WORKBENCH_CANCELLED', '工作台预览已取消或替换。');
        const receipt = {
          status: 'preview',
          runId: id,
          workbenchId: input.workbenchId,
          sourceHash: result.sourceHash,
          parameterHash: sourceHash(JSON.stringify(result.values)),
          outputs: result.outputs.map(o => ({
            key: o.key,
            color: o.color,
            name: o.name,
            volume: o.volume,
            bounds: o.bounds,
            solidCount: o.solidCount,
            provenance: o.provenance || null,
            ...(o.inputIds ? {inputIds: o.inputIds, replaceInputs: o.replaceInputs} : {}),
            ...(o.modelReport ? {modelReport: o.modelReport} : {}),
          })),
          rebuiltBodyIds: result.rebuiltBodyIds,
          fields: result.fields,
          context,
          requestContext: requestContext(context),
        };
        runs.set(id, {...structuredClone(receipt), status:'succeeded',started});
        return receipt;
      } catch (error) {
        const details=boundedDiagnosticReport(error.details);
        const failReceipt = {
          status: 'failed',
          runId: id,
          workbenchId: input.workbenchId,
          error: {
            code: error.code || 'WORKBENCH_BUILD_FAILED',
            message: error.message,
            stage: error.stage || 'build',
            path: error.path ?? null,
            line: error.line ?? null,
            column: error.column ?? null,
            ...(details ? {details} : {}),
          },
          context: current().context,
        };
        if(runs.get(id)?.status==='running')runs.set(id,{...structuredClone(failReceipt),context,started});
        return failReceipt;
      }
    }),
    status: guarded(async input => {
      check(input, ['context', 'runId', 'workbenchId'], 'identity', true);
      const state=current(),live=state.context;
      const run=input.runId!==undefined?runs.get(input.runId):[...runs.values()].reverse()
        .find(row=>inDocument(row,live)&&(!input.workbenchId||row.workbenchId===input.workbenchId));
      if(!run&&input.runId===undefined)return {status:'read',run:null,active:false,context:live};
      if(!inDocument(run,live)||(input.workbenchId&&run.workbenchId!==input.workbenchId))fail('RESOURCE_EXPIRED','Unknown runId');
      const {applyRequest,...summary}=run;
      const active=run.runId===latestRunId&&['running','succeeded','applying'].includes(run.status)&&run.context.revision===live.revision
        &&(run.status!=='succeeded'||!Object.hasOwn(state,'previewInfo')||state.previewInfo?.previewId===run.runId);
      return {status:'read',run:structuredClone(summary),active,context:live};
    }),
    cancel: guarded(async input => {
      check(input, ['context', 'runId', 'workbenchId'], true, true);
      const context=current().context,id=input.runId??latestRunId,run=runs.get(id);
      if(input.runId!==undefined&&!inDocument(run,context))fail('RESOURCE_EXPIRED','Unknown runId');
      if(!inDocument(run,context)||!run)return {status:'no_change',runId:null,cancelled:false,context};
      if(input.workbenchId&&run.workbenchId!==input.workbenchId){
        if(input.runId!==undefined)fail('PARAM_SCHEMA_INVALID','runId belongs to another workbench');
        return {status:'no_change',runId:null,cancelled:false,context};
      }
      if(id!==latestRunId||!['running','succeeded'].includes(run.status))
        return {status:'no_change',runId:id,runStatus:run.status,cancelled:false,context};
      await dropCandidate();
      return {status:'cancelled',runId:id,cancelled:true,context:current().context};
    }),
    apply: guarded(async input => {
      // Applying the active workbench candidate is the intended next step; host clears preview.
      const keys = ['context', 'workbenchId', 'runId', 'expectedSourceHash', 'expectedParameterHash', 'idempotencyKey'];
      const run = runs.get(input.runId);
      if (run?.applyRequest && input.idempotencyKey === run.applyRequest.key) {
        check(input, keys, 'identity', true);
        if (run.context.documentInstanceId !== current().context.documentInstanceId) fail('INSTANCE_MISMATCH', 'Preview belongs to another document instance');
        if (run.workbenchId !== input.workbenchId || run.applyRequest.sourceHash !== input.expectedSourceHash || run.applyRequest.parameterHash !== input.expectedParameterHash) {
          fail('IDEMPOTENCY_CONFLICT', 'The same apply key requires the original workbench and hashes.');
        }
        return run.applyRequest.promise;
      }
      check(input, keys, true, true);
      if (run?.context) checkPreviewContext(run.context);
      if (!run || run.status !== 'succeeded') fail('WORKBENCH_RUN_REQUIRED', 'Apply needs a successful preview runId');
      if (run.workbenchId !== input.workbenchId) fail('PARAM_SCHEMA_INVALID', 'runId belongs to another workbench');
      if (input.expectedSourceHash && input.expectedSourceHash !== run.sourceHash) fail('WORKBENCH_SOURCE_CONFLICT', 'source hash mismatch');
      if (input.expectedParameterHash && input.expectedParameterHash !== run.parameterHash) fail('WORKBENCH_PARAM_CONFLICT', 'parameter hash mismatch');
      if (input.runId !== latestRunId) fail('WORKBENCH_RUN_REQUIRED', '请应用最新的工作台预览。');
      const draft = readWorkbench(host.document(), input.workbenchId);
      if (draft.draftSourceHash !== run.sourceHash) fail('WORKBENCH_SOURCE_CONFLICT', '草稿脚本已修改，请重新预览。');
      if (sourceHash(JSON.stringify(draft.parameters)) !== run.parameterHash) fail('WORKBENCH_PARAM_CONFLICT', '草稿参数已修改，请重新预览。');
      if (run.applyRequest) fail('WORKBENCH_RUN_REQUIRED', 'Apply is already running for this preview.');
      if (input.idempotencyKey !== undefined && (typeof input.idempotencyKey !== 'string' || !input.idempotencyKey || input.idempotencyKey.length > 128)) {
        fail('PARAM_SCHEMA_INVALID', 'Invalid workbench apply idempotencyKey.');
      }
      run.status='applying';
      const promise = (async () => {
        try {
          const receipt = await host.applyWorkbench({workbenchId: input.workbenchId, runId: input.runId,
            sourceHash: run.sourceHash, parameterHash: run.parameterHash, idempotencyKey: input.idempotencyKey});
          run.status = 'committed';
          run.commitReceipt = {...receipt, context: current().context, requestContext: requestContext(current().context)};
          return run.commitReceipt;
        } catch (error) {
          run.status = 'failed';
          run.error = {code: error.code || 'WORKBENCH_BUILD_FAILED', message: error.message};
          throw error;
        }
      })();
      if (input.idempotencyKey) run.applyRequest = {key: input.idempotencyKey, sourceHash: input.expectedSourceHash, parameterHash: input.expectedParameterHash, promise};
      return promise;
    }),

    /**
     * Resolve a selected body/feature to generating script range + parameter path.
     * Loop petals sharing one source line still return distinct outputKey + parameterPath.
     */
    resolveSelection: guarded(async input => {
      check(input, ['context', 'bodyId', 'featureId', 'workbenchId', 'outputKey']);
      if (!input.bodyId && !input.featureId && !(input.workbenchId && input.outputKey != null)) {
        fail('PARAM_SCHEMA_INVALID', 'bodyId, featureId, or workbenchId+outputKey required');
      }
      const resolved = host.resolveWorkbenchSelection({
        bodyId: input.bodyId,
        featureId: input.featureId,
        workbenchId: input.workbenchId,
        outputKey: input.outputKey,
      });
      return {
        status: resolved.status,
        reason: resolved.reason,
        primary: resolved.primary,
        candidates: resolved.candidates,
        context: current().context,
      };
    }),

    /** Return source excerpt for a body/output; recompute when stale if requested. */
    locateSource: guarded(async input => {
      check(input, ['context', 'bodyId', 'featureId', 'workbenchId', 'outputKey', 'recompute']);
      let resolved = host.resolveWorkbenchSelection({
        bodyId: input.bodyId,
        featureId: input.featureId,
        workbenchId: input.workbenchId,
        outputKey: input.outputKey,
      });
      if ((resolved.status === 'stale' || resolved.status === 'missing') && input.recompute !== false) {
        const wbId = resolved.primary?.instanceId || input.workbenchId || resolved.candidates[0]?.instanceId;
        const outKey = resolved.primary?.outputKey || input.outputKey || resolved.candidates[0]?.outputKey;
        if (wbId) {
          const recomputed = await host.recomputeWorkbenchProvenance({workbenchId: wbId, outputKey: outKey});
          resolved = {
            status: recomputed.status === 'recomputed' ? (recomputed.primary?.status || recomputed.status) : recomputed.status,
            reason: recomputed.reason,
            primary: recomputed.primary,
            candidates: recomputed.candidates,
          };
        }
      }
      if (resolved.status === 'ambiguous') {
        return {
          status: 'ambiguous',
          reason: resolved.reason,
          candidates: resolved.candidates,
          context: current().context,
        };
      }
      const primary = resolved.primary;
      if (!primary) {
        return {status: 'missing', reason: resolved.reason || 'NO_MATCH', context: current().context};
      }
      const doc = host.document();
      const wb = doc.workbenches?.[primary.instanceId];
      const source = wb ? (wb.source ?? wb.draftSource ?? '') : '';
      const excerpt = primary.sourceExcerpt || excerptForRange(source, primary.sourceRange).excerpt;
      return {
        status: primary.status,
        reason: primary.reason,
        workbenchId: primary.instanceId,
        outputKey: primary.outputKey,
        sourceHash: primary.sourceHash,
        sourceRange: primary.sourceRange,
        sourceExcerpt: excerpt,
        parameterPath: primary.parameterPath,
        bodyId: primary.bodyId,
        featureId: primary.featureId,
        candidates: resolved.candidates.length > 1 ? resolved.candidates : undefined,
        context: current().context,
      };
    }),

    /**
     * Locate the parameter record for a body/output.
     * Optionally focuses page selection onto that body (identity-level UI change).
     */
    locateParameters: guarded(async input => {
      check(input, ['context', 'bodyId', 'featureId', 'workbenchId', 'outputKey', 'selectBody', 'parameterPath', 'recompute']);
      const resolved = host.resolveWorkbenchSelection({
        bodyId: input.bodyId,
        featureId: input.featureId,
        workbenchId: input.workbenchId,
        outputKey: input.outputKey,
      });
      if (resolved.status === 'ambiguous') {
        return {
          status: 'ambiguous',
          reason: resolved.reason,
          candidates: resolved.candidates,
          context: current().context,
        };
      }
      let primary = resolved.primary;
      if (!primary && input.parameterPath && input.workbenchId) {
        // Direct path lookup when body unknown.
        const wb = host.document().workbenches?.[input.workbenchId];
        if (wb) {
          primary = {
            instanceId: input.workbenchId,
            outputKey: input.outputKey != null ? String(input.outputKey) : (input.parameterPath.itemId || null),
            parameterPath: input.parameterPath,
            parameterRecord: null,
            bodyId: null,
            featureId: null,
            status: 'ok',
          };
        }
      }
      if (!primary) {
        return {status: 'missing', reason: resolved.reason || 'NO_MATCH', context: current().context};
      }
      if (primary.status === 'stale' && input.recompute !== false) {
        const recomputed = await host.recomputeWorkbenchProvenance({
          workbenchId: primary.instanceId,
          outputKey: primary.outputKey,
        });
        primary = recomputed.primary || primary;
      }
      const wb = host.document().workbenches?.[primary.instanceId];
      const parameters = wb ? (wb.draftParameters ?? wb.parameters ?? {}) : {};
      const path = primary.parameterPath || input.parameterPath;
      let record = primary.parameterRecord || null;
      if (!record && path?.fieldKey && path?.itemId != null) {
        const items = Array.isArray(parameters[path.fieldKey]) ? parameters[path.fieldKey] : [];
        record = items.find(entry => String(entry?.[path.itemKey || 'id']) === String(path.itemId)) || null;
      }
      if (input.selectBody !== false && primary.bodyId && typeof host.selectBodies === 'function') {
        host.selectBodies([primary.bodyId]);
      } else if (input.selectBody !== false && primary.bodyId && api.setView) {
        // Prefer formal selection via setView when host helper absent.
        try {
          await api.setView({context: input.context, selectedIds: [primary.bodyId], selectionMode: 'body'});
        } catch {
          /* selection is best-effort for locate */
        }
      }
      return {
        status: primary.status || 'ok',
        reason: primary.reason || null,
        workbenchId: primary.instanceId,
        outputKey: primary.outputKey,
        parameterPath: path,
        parameterRecord: record,
        bodyId: primary.bodyId,
        featureId: primary.featureId,
        sourceRange: primary.sourceRange || null,
        selected: input.selectBody !== false && !!primary.bodyId,
        context: current().context,
      };
    }),
    listDefinitions: guarded(async input => {
      check(input,['context','query','library'],'identity',true);
      if(input.library!==undefined&&!['project','builtin'].includes(input.library))fail('PARAM_SCHEMA_INVALID','请选择 project 或 builtin','library');
      if(input.query!==undefined&&(typeof input.query!=='string'||input.query.length>120))fail('PARAM_SCHEMA_INVALID','query 须为最多 120 字的检索词');
      return {status:'read',items:input.library==='builtin'?listExamples(input.query):listDefinitionPacks(host.document(),input.query),context:current().context};
    }),
    readDefinition: guarded(async input => {
      check(input,['context','definitionId','version','library'],'identity',true);
      if(input.library!==undefined&&!['project','builtin'].includes(input.library))fail('PARAM_SCHEMA_INVALID','请选择 project 或 builtin','library');
      if(typeof input.definitionId!=='string'||!input.definitionId.trim())fail('PARAM_SCHEMA_INVALID','需要定义编号');
      return {status:'read',pack:input.library==='builtin'?readExample(input.definitionId,input.version):readDefinitionPack(host.document(),input.definitionId,input.version),context:current().context};
    }),
    exportDefinition: guarded(async input => {
      check(input, ['context', 'workbenchId', 'version', 'definitionId', 'fieldUnits']);
      const pack = host.exportWorkbenchDefinition({
        workbenchId: input.workbenchId,
        version: input.version || '1',
        definitionId: input.definitionId,
        fieldUnits: input.fieldUnits,
      });
      return {status: 'read', pack, context: current().context};
    }),
    importDefinition: guarded(async input => {
      check(input, ['context', 'pack', 'workbenchId', 'title', 'parameters', 'idempotencyKey']);
      if (!input.pack) fail('PARAM_SCHEMA_INVALID', 'pack required', 'pack');
      const receipt = await host.importWorkbenchDefinition({
        pack: input.pack,
        workbenchId: input.workbenchId,
        title: input.title,
        parameters: input.parameters,
        idempotencyKey: input.idempotencyKey,
      });
      return {...receipt, context: current().context, requestContext: requestContext(current().context)};
    }),
    previewUpgrade: guarded(async input => {
      check(input, ['context', 'workbenchId', 'pack', 'renameMap', 'unitMapFrom', 'unitMapTo']);
      if (!input.pack) fail('PARAM_SCHEMA_INVALID', 'pack required', 'pack');
      const preview = host.previewDefinitionUpgrade({
        workbenchId: input.workbenchId,
        pack: input.pack,
        renameMap: input.renameMap || {},
        unitMapFrom: input.unitMapFrom || {},
        unitMapTo: input.unitMapTo || {},
      });
      return {...preview, context: current().context};
    }),
    applyUpgrade: guarded(async input => {
      check(input, ['context', 'workbenchId', 'pack', 'renameMap', 'unitMapFrom', 'unitMapTo', 'unitConverters', 'accept', 'idempotencyKey']);
      if (!input.pack) fail('PARAM_SCHEMA_INVALID', 'pack required', 'pack');
      const receipt = await host.applyDefinitionUpgrade({
        workbenchId: input.workbenchId,
        pack: input.pack,
        renameMap: input.renameMap || {},
        unitMapFrom: input.unitMapFrom || {},
        unitMapTo: input.unitMapTo || {},
        unitConverters: input.unitConverters || {},
        accept: input.accept !== false,
      });
      return {...receipt, context: current().context, requestContext: requestContext(current().context)};
    }),

    listExtensions: guarded(async input => {
      check(input, ['context', 'workbenchId']);
      const listed = host.listWorkbenchExtensions({workbenchId: input.workbenchId || null});
      return {...listed, context: current().context};
    }),

    getExtension: guarded(async input => {
      check(input, ['context', 'workbenchId', 'extensionId', 'scope']);
      if (!input.extensionId) fail('PARAM_SCHEMA_INVALID', 'extensionId required', 'extensionId');
      const got = host.getWorkbenchExtension({
        workbenchId: input.workbenchId || null,
        extensionId: input.extensionId,
        scope: input.scope || null,
      });
      return {...got, context: current().context};
    }),

    invokeExtension: guarded(async input => {
      check(input, ['context', 'workbenchId', 'extensionId', 'args', 'idempotencyKey', 'expectedSourceHash']);
      if (!input.workbenchId) fail('PARAM_SCHEMA_INVALID', 'workbenchId required', 'workbenchId');
      if (!input.extensionId) fail('PARAM_SCHEMA_INVALID', 'extensionId required', 'extensionId');
      try {
        const receipt = await host.invokeWorkbenchExtension({
          workbenchId: input.workbenchId,
          extensionId: input.extensionId,
          args: input.args || {},
          expectedSourceHash: input.expectedSourceHash,
        });
        return {...receipt, context: current().context, requestContext: requestContext(current().context)};
      } catch (error) {
        return {
          status: 'failed',
          workbenchId: input.workbenchId,
          extensionId: input.extensionId,
          error: {
            code: error.code || 'WORKBENCH_EXTENSION_NOT_FOUND',
            message: error.message,
            stage: error.stage || 'extension',
            path:error.path??null,line:error.line??null,column:error.column??null,
          },
          context: current().context,
        };
      }
    }),
  };

  for(const name of ['putScript','setParameters','preview','importDefinition','applyUpgrade','invokeExtension']){
    workbench[name]=once(name,workbench[name]);
  }
  for(const name of WORKBENCH_IDENTITY_METHODS)workbench[name]=withIdentityContext(workbench[name]);
  assertWorkbenchMethodsRegistered(Object.keys(workbench));
  api.workbench = Object.freeze(workbench);
  return workbench;
}
