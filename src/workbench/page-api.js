import {listWorkbenches, readWorkbench, putScript, setParameters, runWorkbenchBuild, sourceHash, uid} from './service.js';

export function attachWorkbenchAPI(api, {host, check, guarded, fail, current, requestContext, rawFiles}) {
  const runId = () => `run_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
  const runs = new Map();

  const workbench = {
    list: guarded(async input => {
      check(input, ['context']);
      return {status: 'read', items: listWorkbenches(host.document()), context: current().context};
    }),
    read: guarded(async input => {
      check(input, ['context', 'workbenchId']);
      return {status: 'read', ...readWorkbench(host.document(), input.workbenchId), context: current().context};
    }),
    putScript: guarded(async input => {
      check(input, ['context', 'workbenchId', 'source', 'expectedSourceHash', 'title', 'idempotencyKey']);
      if (typeof input.source !== 'string' || !input.source.trim()) fail('PARAM_SCHEMA_INVALID', 'source required', 'source');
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
      runs.set(id, {status: 'running', workbenchId: input.workbenchId, started});
      try {
        const result = await host.previewWorkbench({workbenchId: input.workbenchId, runId: id});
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
          })),
          fields: result.fields,
          context: current().context,
          requestContext: requestContext(current().context),
        };
        runs.set(id, {...receipt, status: 'succeeded', shapes: result.outputs});
        return receipt;
      } catch (error) {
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
          },
          context: current().context,
        };
        runs.set(id, failReceipt);
        return failReceipt;
      }
    }),
    status: guarded(async input => {
      check(input, ['context', 'runId', 'workbenchId']);
      const run = runs.get(input.runId);
      if (!run) fail('RESOURCE_EXPIRED', 'Unknown runId');
      return {status: 'read', run, context: current().context};
    }),
    cancel: guarded(async input => {
      check(input, ['context', 'runId', 'workbenchId'], true, true);
      const run = runs.get(input.runId);
      if (run && run.status === 'running') {
        run.status = 'cancelled';
        await host.cancelWorkbench?.({runId: input.runId});
      }
      return {status: 'cancelled', runId: input.runId, context: current().context};
    }),
    apply: guarded(async input => {
      check(input, ['context', 'workbenchId', 'runId', 'expectedSourceHash', 'expectedParameterHash', 'idempotencyKey']);
      const run = runs.get(input.runId);
      if (!run || run.status !== 'succeeded') fail('WORKBENCH_RUN_REQUIRED', 'Apply needs a successful preview runId');
      if (run.workbenchId !== input.workbenchId) fail('PARAM_SCHEMA_INVALID', 'runId belongs to another workbench');
      if (input.expectedSourceHash && input.expectedSourceHash !== run.sourceHash) fail('WORKBENCH_SOURCE_CONFLICT', 'source hash mismatch');
      if (input.expectedParameterHash && input.expectedParameterHash !== run.parameterHash) fail('WORKBENCH_PARAM_CONFLICT', 'parameter hash mismatch');
      const receipt = await host.applyWorkbench({
        workbenchId: input.workbenchId,
        runId: input.runId,
        outputs: run.shapes,
        sourceHash: run.sourceHash,
        parameterHash: run.parameterHash,
        idempotencyKey: input.idempotencyKey,
      });
      return {...receipt, context: current().context, requestContext: requestContext(current().context)};
    }),
  };

  api.workbench = Object.freeze(workbench);
  return workbench;
}
