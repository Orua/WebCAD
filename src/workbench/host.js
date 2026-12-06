import {putScript, setParameters, ensureWorkbenches, sourceHash, attachProvenanceToWorkbench, saveDefinitionPack, readDefinitionPack, exportDefinitionPack, bindWorkbenchDefinition, diffFieldDefinitions, upgradeInstanceParameters, ensureDefinitions} from './service.js';
import {resolveBodyProvenance, refreshProvenance, excerptForRange} from './provenance.js';
import {WORKBENCH_RUNTIME_EXTENSIONS, WORKBENCH_API_VERSION} from './contracts.js';

const clone = v => typeof structuredClone === 'function' ? structuredClone(v) : JSON.parse(JSON.stringify(v));

function createInterpreter() {
  if (typeof Worker === 'undefined') return null;
  try {
    return new Worker(new URL('./interpreter-worker.js', import.meta.url), {type: 'module'});
  } catch {
    return null;
  }
}

export function createWorkbenchHost({getDocument, setDocument, pushUndo, refresh, markDirty, bumpRevision, request, setStatus, showDocumentPreview, clearDocumentPreview}) {
  let worker = createInterpreter();
  let seq = 0;
  const pending = new Map();

  function ensureWorker() {
    if (worker) return worker;
    worker = createInterpreter();
    if (!worker) throw Object.assign(new Error('Workbench interpreter Worker unavailable'), {code: 'WORKBENCH_INTERPRETER_UNAVAILABLE'});
    worker.onmessage = ({data}) => {
      const wait = pending.get(data.requestId);
      if (!wait) return;
      pending.delete(data.requestId);
      if (data.ok) wait.resolve(data);
      else wait.reject(Object.assign(new Error(data.error || 'Interpreter failed'), {code: data.code || 'WORKBENCH_SCRIPT_INVALID', stage: data.stage || 'script', path: data.path || null}));
    };
    worker.onerror = (event) => {
      for (const [, wait] of pending) wait.reject(Object.assign(new Error(event.message || 'Interpreter worker error'), {code: 'WORKBENCH_INTERPRETER_FAILED', stage: 'script'}));
      pending.clear();
      try { worker.terminate(); } catch {}
      worker = null;
    };
    return worker;
  }

  async function interpret(source, values = {}) {
    const w = ensureWorker();
    if (!w.onmessage) {
      w.onmessage = ({data}) => {
        const wait = pending.get(data.requestId);
        if (!wait) return;
        pending.delete(data.requestId);
        if (data.ok) wait.resolve(data);
        else wait.reject(Object.assign(new Error(data.error || 'Interpreter failed'), {code: data.code || 'WORKBENCH_SCRIPT_INVALID', stage: data.stage || 'script', path: data.path || null}));
      };
    }
    const requestId = `wb_interp_${++seq}`;
    const result = await new Promise((resolve, reject) => {
      pending.set(requestId, {resolve, reject});
      w.postMessage({requestId, type: 'evaluate', source, values, apiVersion: 1, timeoutMs: 8000});
    });
    return {
      title: result.title,
      apiVersion: result.apiVersion,
      fields: result.fields,
      extensions: Array.isArray(result.extensions) ? result.extensions : [],
      sourceHash: result.sourceHash,
      // Lightweight definition stub for putScript metadata (build stays in CAD worker).
      definition: {apiVersion: result.apiVersion, title: result.title, fields: true, build: true},
    };
  }

  async function invokeExtensionInWorker(source, extensionId, args = {}) {
    const w = ensureWorker();
    if (!w.onmessage) {
      w.onmessage = ({data}) => {
        const wait = pending.get(data.requestId);
        if (!wait) return;
        pending.delete(data.requestId);
        if (data.ok) wait.resolve(data);
        else wait.reject(Object.assign(new Error(data.error || 'Interpreter failed'), {code: data.code || 'WORKBENCH_SCRIPT_INVALID', stage: data.stage || 'script', path: data.path || null}));
      };
    }
    const requestId = `wb_ext_${++seq}`;
    return new Promise((resolve, reject) => {
      pending.set(requestId, {resolve, reject});
      w.postMessage({requestId, type: 'invokeExtension', source, extensionId, args, apiVersion: WORKBENCH_API_VERSION});
    });
  }

  return {
    document: () => getDocument(),
    async mutateWorkbench(input) {
      const next = clone(getDocument());
      ensureWorkbenches(next);
      let receipt;
      if (input.action === 'putScript') {
        const interpreted = await interpret(input.source, {});
        receipt = putScript(next, {
          ...input,
          title: input.title || interpreted.title,
          definition: interpreted.definition,
          fields: interpreted.fields,
          extensions: interpreted.extensions,
        });
        receipt.fields = interpreted.fields;
        receipt.extensions = interpreted.extensions;
        receipt.draftSourceHash = receipt.draftSourceHash || interpreted.sourceHash;
      } else if (input.action === 'setParameters') {
        receipt = setParameters(next, input);
        const wb = next.workbenches[input.workbenchId];
        if (wb?.draftSource || wb?.source) {
          try {
            const interpreted = await interpret(wb.draftSource ?? wb.source, wb.draftParameters ?? wb.parameters ?? {});
            wb.fields = interpreted.fields;
            wb.extensions = interpreted.extensions;
            receipt.fields = interpreted.fields;
            receipt.extensions = interpreted.extensions;
          } catch {
            /* keep previous fields on describe failure */
          }
        }
      } else {
        throw Object.assign(new Error('Unknown workbench mutation'), {code: 'PARAM_SCHEMA_INVALID'});
      }
      pushUndo(next, '脚本工作台');
      setDocument(next);
      markDirty();
      bumpRevision();
      refresh();
      return {status: 'committed', commitState: 'committed', ...receipt};
    },
    async previewWorkbench({workbenchId}) {
      const doc = getDocument();
      const wb = ensureWorkbenches(doc)[workbenchId];
      if (!wb) throw Object.assign(new Error('Workbench not found'), {code: 'WORKBENCH_NOT_FOUND'});
      const workbench = {
        ...wb,
        draftSource: wb.draftSource ?? wb.source,
        draftParameters: wb.draftParameters ?? wb.parameters ?? {},
        source: wb.draftSource ?? wb.source,
        parameters: wb.draftParameters ?? wb.parameters ?? {},
      };
      const result = await request('workbenchBuild', {workbenchId, workbench});
      // Build a temporary document so the live canvas shows candidate solids before apply.
      if (typeof showDocumentPreview === 'function' && Array.isArray(result.outputs)) {
        const next = clone(doc);
        ensureWorkbenches(next);
        const outputIds = new Set((wb.outputs || []).map(o => o.featureId).filter(Boolean));
        next.features = (next.features || []).filter(f => {
          const id = String(f.id || '');
          if (id.startsWith(workbenchId + '__')) return false;
          if (outputIds.has(id)) return false;
          if (f.op === 'jsWorkbenchSolid' && f.params?.workbenchId === workbenchId) return false;
          return true;
        });
        for (const item of result.outputs) {
          if (!item?.net?.top || !item?.net?.wall) continue;
          const id = `${workbenchId}__${item.key}`;
          next.features.push({
            id,
            op: 'jsWorkbenchSolid',
            name: item.name || `P${item.key}`,
            refs: [],
            params: {
              workbenchId,
              outputKey: item.key,
              color: item.color,
              mirror: !!item.net?.mirror,
              top: item.net.top,
              wall: item.net.wall,
              placement: item.placement || {rotationDeg: 0, xMm: 0, yMm: 0, zMm: 0},
              name: item.name || `P${item.key}`,
            },
          });
          if (item.color) {
            next.colors = next.colors || {};
            next.colors[id] = item.color;
          }
        }
        await showDocumentPreview(next, {owner: 'workbench', workbenchId});
      }
      setStatus?.(`工作台预览 ${result.outputs.length} 个输出（画布未提交）`);
      return result;
    },
    async applyWorkbench({workbenchId, outputs, sourceHash: srcHash, parameterHash}) {
      if (typeof clearDocumentPreview === 'function') {
        try { await clearDocumentPreview({owner: 'workbench', keepViewport: true}); } catch {}
      }
      const next = clone(getDocument());
      ensureWorkbenches(next);
      const wb = next.workbenches[workbenchId];
      if (!wb) throw Object.assign(new Error('Workbench not found'), {code: 'WORKBENCH_NOT_FOUND'});
      wb.source = wb.draftSource ?? wb.source;
      wb.sourceHash = wb.draftSourceHash ?? wb.sourceHash;
      wb.parameters = clone(wb.draftParameters ?? wb.parameters ?? {});
      wb.parameterHash = parameterHash;
      wb.status = 'applied';
      wb.error = null;
      const outputIds = new Set((wb.outputs || []).map(o => o.featureId).filter(Boolean));
      next.features = (next.features || []).filter(f => {
        const id = String(f.id || '');
        if (id.startsWith(workbenchId + '__')) return false;
        if (outputIds.has(id)) return false;
        if (f.op === 'jsWorkbenchSolid' && f.params?.workbenchId === workbenchId) return false;
        return true;
      });
      let list = outputs;
      if (!list?.every(o => o.net?.top && o.net?.wall)) {
        const rebuilt = await request('workbenchBuild', {
          workbenchId,
          workbench: {...wb, draftSource: wb.source, draftParameters: wb.parameters, source: wb.source, parameters: wb.parameters},
        });
        list = rebuilt.outputs;
      }
      const createdFeatureIds = [];
      const createdBodyIds = [];
      for (const item of list) {
        const id = `${workbenchId}__${item.key}`;
        const provenance = item.provenance
          ? {...item.provenance, instanceId: workbenchId, outputKey: String(item.key), sourceHash: srcHash}
          : null;
        next.features.push({
          id,
          op: 'jsWorkbenchSolid',
          name: item.name || `P${item.key}`,
          refs: [],
          params: {
            workbenchId,
            outputKey: item.key,
            color: item.color,
            mirror: !!item.net?.mirror,
            top: item.net.top,
            wall: item.net.wall,
            placement: item.placement || {rotationDeg: 0, xMm: 0, yMm: 0, zMm: 0},
            name: item.name || `P${item.key}`,
            ...(provenance ? {provenance} : {}),
          },
        });
        createdFeatureIds.push(id);
        createdBodyIds.push(id);
        if (item.color) {
          next.colors = next.colors || {};
          next.colors[id] = item.color;
        }
      }
      wb.outputs = createdBodyIds.map((id, i) => ({
        key: list[i].key,
        featureId: id,
        color: list[i].color,
        provenance: list[i].provenance
          ? {...list[i].provenance, instanceId: workbenchId, outputKey: String(list[i].key), sourceHash: srcHash, featureId: id, bodyId: id}
          : null,
      }));
      wb.provenanceRevision = srcHash;
      wb.lastReceipt = {sourceHash: srcHash, parameterHash, createdBodyIds, createdFeatureIds};
      pushUndo(next, '应用脚本工作台');
      setDocument(next);
      markDirty();
      bumpRevision();
      await refresh({rebuild: true});
      return {
        status: 'committed',
        commitState: 'committed',
        workbenchId,
        sourceHash: srcHash,
        parameterHash,
        createdFeatureIds,
        createdBodyIds,
        outputs: wb.outputs,
      };
    },
    async cancelWorkbench({runId} = {}) {
      if (worker && runId) {
        try { worker.terminate(); } catch {}
        worker = null;
        for (const [, wait] of pending) wait.reject(Object.assign(new Error('Workbench cancelled'), {code: 'WORKBENCH_CANCELLED', stage: 'cancel'}));
        pending.clear();
      }
      if (typeof clearDocumentPreview === 'function') {
        try { await clearDocumentPreview({owner: 'workbench'}); } catch {}
      }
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
      const next = clone(getDocument());
      ensureWorkbenches(next);
      ensureDefinitions(next);
      const saved = saveDefinitionPack(next, pack);
      const source = pack.source;
      const interpreted = await interpret(source, parameters || {});
      let receipt;
      if (workbenchId) {
        receipt = putScript(next, {
          workbenchId,
          source,
          expectedSourceHash: next.workbenches[workbenchId]?.draftSourceHash || next.workbenches[workbenchId]?.sourceHash,
          title: title || pack.title || interpreted.title,
          definition: interpreted.definition,
          fields: interpreted.fields,
          extensions: interpreted.extensions,
        });
      } else {
        receipt = putScript(next, {
          source,
          title: title || pack.title || interpreted.title,
          definition: interpreted.definition,
          fields: interpreted.fields,
          extensions: interpreted.extensions,
        });
      }
      const wb = next.workbenches[receipt.workbenchId];
      bindWorkbenchDefinition(wb, saved);
      if (parameters) {
        setParameters(next, {workbenchId: receipt.workbenchId, parameters});
      }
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
      const valid = pack;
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
      const current = getDocument();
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
      const next = clone(current);
      ensureWorkbenches(next);
      ensureDefinitions(next);
      const saved = saveDefinitionPack(next, pack);
      const wb = next.workbenches[workbenchId];
      const interpreted = await interpret(pack.source, upgraded.parameters || {});
      putScript(next, {
        workbenchId,
        source: pack.source,
        expectedSourceHash: wb.draftSourceHash ?? wb.sourceHash,
        title: pack.title || wb.title,
        definition: interpreted.definition,
        fields: interpreted.fields,
        extensions: interpreted.extensions,
      });
      setParameters(next, {workbenchId, parameters: upgraded.parameters});
      bindWorkbenchDefinition(next.workbenches[workbenchId], saved);
      next.workbenches[workbenchId].fields = interpreted.fields;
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
      const result = await invokeExtensionInWorker(source, extensionId, args);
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
      const rebuilt = await request('workbenchBuild', {
        workbenchId,
        workbench: {
          ...wb,
          draftSource: wb.draftSource ?? wb.source,
          draftParameters: wb.draftParameters ?? wb.parameters ?? {},
          source: wb.draftSource ?? wb.source,
          parameters: wb.draftParameters ?? wb.parameters ?? {},
        },
      });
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
