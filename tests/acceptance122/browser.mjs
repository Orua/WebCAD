export async function browserCases({ cases, pass, sources }) {
  const a = webcad.api,
    ctx = () => a.createRequestContext(),
    state = () => a.getState(),
    time = () => performance.now();
  const go = async (op, params, refs) => {
    const r = await a.run({
      context: ctx(),
      idempotencyKey: crypto.randomUUID(),
      steps: [{ id: 'created', method: 'add', args: { op, params, refs } }],
    });
    if (r.status !== 'completed')
      throw Error(
        op +
          ': ' +
          (r.error?.code || r.status) +
          ' ' +
          (r.error?.message || JSON.stringify(r).slice(0, 300)),
      );
    return state().features.at(-1)?.id;
  };
  const inspect = () => {
    const s = state();
    return {
      features: s.features.map((f) => [f.id, f.op]),
      bodies: s.bodies.map((b) => ({
        id: b.id,
        solids: b.solidCount,
        faces: b.faceCount,
        edges: b.edgeCount,
        volume: b.volume,
        bounds: b.bounds,
        kind: b.geometryType,
        triangles: b.triangleCount,
        hash: b.geometryHash,
        valid: b.valid,
      })),
      heap: s.kernelPerformance?.wasmHeapBytes,
      js: performance.memory?.usedJSHeapSize,
    };
  };
  const save = async (f) => {
    try {
      return await a.files.read({ resourceId: f.resourceId, as: 'bytes' });
    } finally {
      await a.files.release({ resourceId: f.resourceId });
    }
  };
  const open = async (name, data) => {
    const r = await a.files.register({ name: name + '.webcad', data });
    try {
      await a.files.open({ context: ctx(), resourceId: r.resourceId, unsaved: 'discard' });
    } finally {
      await a.files.release({ resourceId: r.resourceId });
    }
  };
  if (state().summary.dirty || state().features.length || state().bodies.length)
    throw Error('Use an empty isolated page');
  const outputs = (window.outcomes = {}),
    bytes = (window.files122 = {});
  for (const [name, recipe] of Object.entries(cases)) {
    const t = time(),
      row = (outputs[name] = { name, pass, stage: 'new' }),
      trace = kernelTrace.length;
    window.current122 = name;
    try {
      await a.files.new({ context: ctx(), unsaved: 'discard' });
      row.stage = 'build';

      const build = async (node) => {
        const refs = [];
        for (const input of node.refs) refs.push(await build(input));
        const { op } = node,
          params = structuredClone(node.params);
        if (node === recipe) {
          row.before = inspect();
          row.started = time();
        }
        let id;
        const execute = (action, args = {}) =>
          a.execute({ action, args, context: ctx(), idempotencyKey: crypto.randomUUID() });
        if (node.file) {
          const data = Uint8Array.from(atob(sources[node.file]), (x) => x.charCodeAt(0));
          const f = await a.files.register({ name: node.file, data });
          try {
            const r =
              op === 'open'
                ? await a.files.open({ context: ctx(), resourceId: f.resourceId, unsaved: 'discard' })
                : await a.files.import({
                    context: ctx(),
                    resourceId: f.resourceId,
                    idempotencyKey: crypto.randomUUID(),
                    ...(node.file.endsWith('stl') ? { units: 'mm' } : {}),
                  });
            if (r.status === 'failed') throw Error(r.error.message);
          } finally {
            await a.files.release({ resourceId: f.resourceId });
          }
          id = state().bodies.at(-1)?.id;
        } else if (op === 'remove') {
          const r = await execute('feature.remove', { bodyIds: refs });
          row.removeStatus = r.status;
          if (r.status !== 'committed' || state().bodies.length !== 0)
            throw Error('removal ' + JSON.stringify(r).slice(0, 180));
          id = state().features.at(-1)?.id;
          await execute('history.undo');
          if (state().bodies.at(-1)?.id !== refs[0]) throw Error('undo');
          await execute('history.redo');
          if (state().bodies.length) throw Error('redo');
          row.undoRedo = true;
        } else if (op === 'jsWorkbenchSolid') {
          const d = await a.workbench.putScript({
            context: ctx(),
            source: params.source,
            idempotencyKey: crypto.randomUUID(),
          });
          const workbenchId = d.workbenchId ?? d.result?.workbenchId;
          if (!workbenchId) throw Error(JSON.stringify(d).slice(0, 260));
          const p = await a.workbench.preview({
            context: ctx(),
            workbenchId,
            idempotencyKey: crypto.randomUUID(),
          });
          if (p.status !== 'preview') throw Error(JSON.stringify(p).slice(0, 260));
          const r = await a.workbench.apply({
            context: ctx(),
            workbenchId,
            runId: p.runId,
            expectedSourceHash: p.sourceHash,
            expectedParameterHash: p.parameterHash,
            idempotencyKey: crypto.randomUUID(),
          });
          if (!state().bodies.length) throw Error(JSON.stringify(r).slice(0, 270));
          id = state().bodies.at(-1).id;
        } else {
          if (op === 'meshReconstruct') {
            const d = await a.inspectMeshReconstruction({ context: ctx(), bodyId: refs[0] });
            params.geometryHash = d.geometryHash;
            row.mesh = d.geometryHash;
          }
          if (op === 'meshReliefEdit') {
            const b = state().bodies.at(-1);
            params.inputGeometryHash = b.meshReport?.geometryHash;
            row.mesh = Object.keys(b).filter((k) => k.includes('esh'));
          }
          if (op === 'surfaceFairing')
            params.field.sourceSha256 = Array.from(
              new Uint8Array(
                await crypto.subtle.digest(
                  'SHA-256',
                  Uint8Array.from(atob(sources['relief.step']), (c) => c.charCodeAt(0)),
                ),
              ),
            )
              .map((n) => n.toString(16).padStart(2, '0'))
              .join('');
          id = await go(op, params, refs);
        }
        return id;
      };
      const id = await build(recipe);
      row.ms = time() - row.started;
      row.id = id;
      row.output = inspect();
      for (const b of row.output.bodies)
        if (b.solids && b.volume == null) {
          const m = await a.measure({ context: ctx(), bodyId: b.id });
          b.volume = m.volume;
          row.initialDeferred = true;
          if (!Number.isFinite(b.volume)) throw Error('no volume');
        }
      const body = row.output.bodies.find((b) => b.id === id);
      if (!body && name !== 'remove') throw Error('missing result body');
      if (!row.output.features.some(([k, op]) => k === id && op === name))
        throw Error('feature operation mismatch');
      row.stage = 'undo';
      const history = async (action) => {
        const r = await a.execute({
          action,
          context: ctx(),
          args: {},
          idempotencyKey: crypto.randomUUID(),
        });
        if (r.status !== 'committed') throw Error(action + ': ' + r.status + ' ' + r.error?.message);
      };
      if (name !== 'remove') {
        await history('history.undo');
        if (state().bodies.some((b) => b.id === id)) throw Error('undo retained result');
        await history('history.redo');
        if (!state().bodies.some((b) => b.id === id)) throw Error('redo lost result');
        row.undoRedo = true;
      }
      row.stage = 'save';
      const project = await save(
        await a.files.save({ context: ctx(), mode: 'editable', name: name + '.webcad' }),
      );
      bytes[name + '.webcad'] = project;
      row.stage = 'reopen';
      await a.files.new({ context: ctx(), unsaved: 'discard' });
      await open(name, project);
      row.reopened = inspect();
      if (
        name === 'remove' &&
        (!row.undoRedo || row.reopened.bodies.length || row.reopened.features.at(-1)?.[1] !== 'remove')
      )
        throw Error('remove reopen');
      for (const b of row.reopened.bodies)
        if (b.solids && b.volume == null) {
          const m = await a.measure({ context: ctx(), bodyId: b.id });
          b.volume = m.volume;
          row.measure = m.status;
        }

      const snap = (b) =>
        JSON.stringify(b, (_, v) => (typeof v === 'number' ? Math.round(v * 1e7) / 1e7 : v));
      if (snap(row.reopened.bodies) !== snap(row.output.bodies)) throw Error('geometry mismatch');
      if (name !== 'remove') {
        row.stage = 'measure';
        const m = await a.measure({ context: ctx(), bodyId: id });
        if (m.status !== 'read') throw Error('measure: ' + JSON.stringify(m.error).slice(0, 140));
        row.exact = {
          area: m.area,
          volume: m.volume,
          length: m.length,
          bounds: m.bounds,
          solids: m.solidCount,
          source: m.source,
        };
        if (body.solids && !(m.volume > 0)) throw Error('nonpositive material');
        row.stage = 'export';
        const format = name.startsWith('mesh') && name !== 'meshReconstruct' ? 'stl' : 'step';
        const f = await a.files.export({ context: ctx(), format, ids: [id] });
        bytes[name + '.' + format] = await save(f);
        row.file = { format, size: f.size, sha256: f.sha256 };
      }
      row.stage = 'done';
    } catch (e) {
      row.error = String(e.message ?? e).slice(0, 300);
      row.debug = inspect();
    }
    row.elapsed = time() - t;
    row.phases = kernelTrace
      .slice(trace)
      .map((s) => s[1])
      .filter((s, i, l) => s && l.indexOf(s) === i)
      .slice(-15);
  }
  window.current122 = 'done';
}
