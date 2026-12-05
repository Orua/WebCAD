import {putScript, setParameters, ensureWorkbenches, sourceHash} from './service.js';

const clone = v => typeof structuredClone === 'function' ? structuredClone(v) : JSON.parse(JSON.stringify(v));

function createInterpreter() {
  if (typeof Worker === 'undefined') return null;
  try {
    return new Worker(new URL('./interpreter-worker.js', import.meta.url), {type: 'module'});
  } catch {
    return null;
  }
}

export function createWorkbenchHost({getDocument, setDocument, pushUndo, refresh, markDirty, bumpRevision, request, setStatus}) {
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
      w.postMessage({requestId, type: 'evaluate', source, values, apiVersion: 1});
    });
    return {
      title: result.title,
      apiVersion: result.apiVersion,
      fields: result.fields,
      sourceHash: result.sourceHash,
      // Lightweight definition stub for putScript metadata (build stays in CAD worker).
      definition: {apiVersion: result.apiVersion, title: result.title, fields: true, build: true},
    };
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
        });
        receipt.fields = interpreted.fields;
        receipt.draftSourceHash = receipt.draftSourceHash || interpreted.sourceHash;
      } else if (input.action === 'setParameters') {
        receipt = setParameters(next, input);
        const wb = next.workbenches[input.workbenchId];
        if (wb?.draftSource || wb?.source) {
          try {
            const interpreted = await interpret(wb.draftSource ?? wb.source, wb.draftParameters ?? wb.parameters ?? {});
            wb.fields = interpreted.fields;
            receipt.fields = interpreted.fields;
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
      setStatus?.(`工作台预览 ${result.outputs.length} 个输出`);
      return result;
    },
    async applyWorkbench({workbenchId, outputs, sourceHash: srcHash, parameterHash}) {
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
        createdFeatureIds.push(id);
        createdBodyIds.push(id);
        if (item.color) {
          next.colors = next.colors || {};
          next.colors[id] = item.color;
        }
      }
      wb.outputs = createdBodyIds.map((id, i) => ({key: list[i].key, featureId: id, color: list[i].color}));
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
      return {cancelled: true, runId};
    },
  };
}
