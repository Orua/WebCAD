export function includedAngle(a, b) {
  if (!a || !b) return null;
  const norm = Math.hypot(...a) * Math.hypot(...b);
  if (!(norm > 1e-12)) return null;
  const cosine = Math.abs(a.reduce((sum, value, index) => sum + value * b[index], 0)) / norm;
  return Math.acos(Math.min(1, cosine)) * 180 / Math.PI;
}

const sameContext = (a, b) => b && a.documentId === b.documentId
  && a.documentInstanceId === b.documentInstanceId && a.revision === b.revision;

function wanted(state) {
  const {topology, bodyIds} = state.selection;
  if (topology?.ids?.length && topology.ids.length <= 2 && ['face', 'edge'].includes(topology.type)) {
    return [...new Set(topology.ids)].map(topologyId => ({bodyId: topology.bodyId, kind: topology.type, topologyId}));
  }
  if (!topology?.ids?.length && bodyIds.length === 1) return [{bodyId: bodyIds[0], kind: 'body'}];
  return [];
}

export function createInstantMeasure({api, readState, findBody, publish}) {
  let issued = 0;
  let lastKey;
  let lastBodies = [];
  let pointsSession;

  function snapshot() {
    const state = readState();
    const selectionKey = JSON.stringify([state.selection.bodyIds, state.selection.topology?.bodyId,
      state.selection.topology?.type, state.selection.topology?.ids]);
    const refs = wanted(state);
    return {state, selectionKey, refs, bodies: refs.map(ref => findBody(ref.bodyId))};
  }

  function matches(snapshotBefore, after, id) {
    return issued === id && !after.state.blocked && sameContext(snapshotBefore.state.context, after.state.context)
      && snapshotBefore.selectionKey === after.selectionKey
      && snapshotBefore.bodies.every((body, index) => body && body === after.bodies[index]);
  }

  async function inspectTopology(context, refs, accept) {
    const {bodyId, kind} = refs[0];
    const fields = kind === 'edge' ? ['geomType', 'curveType', 'startPoint', 'endPoint', 'center', 'radiusMm']
      : ['geomType', 'surfaceType', 'normal'];
    const found = new Map();
    const wantedIds = new Set(refs.map(ref => ref.topologyId));
    let cursor;
    do {
      const reply = await api.queryGeometry({context, bodyId, kind, fields, includeSpline: false, limit: 100,
        ...(cursor ? {cursor} : {})});
      if (!accept(reply)) return [];
      for (const item of reply.items) if (wantedIds.has(item.topologyId)) found.set(item.topologyId, item);
      cursor = reply.nextCursor;
    } while (cursor && found.size < wantedIds.size);
    return refs.map(ref => found.get(ref.topologyId));
  }

  async function inspect(before, id) {
    const {context} = before.state;
    const {refs} = before;
    const current = () => matches(before, snapshot(), id);
    const accept = reply => {
      if (!current() || !sameContext(context, reply?.context)) return false;
      if (reply.status !== 'read') throw new Error(reply.error?.message || '当前选择无法量测');
      return true;
    };
    try {
      if (refs.length === 2) {
        const [first, second] = refs;
        const shortest = await api.measureRelation({context, mode: 'shortest', first, second});
        if (!accept(shortest)) return;
        const [a, b] = await inspectTopology(context, refs, accept);
        if (!current()) return;
        const direction = edge => edge?.curveType === 'line' && edge.startPoint && edge.endPoint
          ? edge.endPoint.map((number, index) => number - edge.startPoint[index]) : null;
        const angleDeg = first.kind === 'edge' ? includedAngle(direction(a), direction(b)) : includedAngle(a?.normal, b?.normal);
        publish({status: 'read', source: shortest.source, kind: 'pair', distance: shortest.distanceMm,
          angleDeg, witnessPoints: shortest.witnessPoints, context});
        return;
      }
      const ref = refs[0];
      const result = await api.measure({context, ...ref});
      if (!accept(result)) return;
      if (result.source !== 'exact-brep') throw new Error('当前对象没有精确 B-Rep 量测');
      if (ref.kind === 'body') {
        const dimensions = result.bounds?.max?.map((max, index) => max - result.bounds.min[index]);
        publish({...result, kind: 'body', dimensions});
      } else if (ref.kind === 'edge' && Number.isFinite(result.radius)) {
        const [circle] = await inspectTopology(context, refs, accept);
        if (!current()) return;
        const fullCircle = Math.abs(result.length - 2 * Math.PI * result.radius) <= Math.max(1e-6, result.length * 1e-9);
        publish({...result, kind: fullCircle ? 'circle' : 'arc', center: circle?.center});
      } else {
        publish({...result, kind: ref.kind});
      }
    } catch (error) {
      if (current()) publish({status: 'unavailable', message: error.message, context});
    }
  }

  function update() {
    const before = snapshot();
    const {context, blocked} = before.state;
    if (pointsSession && sameContext(pointsSession.context, context) && pointsSession.key === before.selectionKey
      && before.state.measuring) return;
    pointsSession = undefined;
    const change = JSON.stringify([context, before.selectionKey, blocked]);
    if (change === lastKey && before.bodies.every((body, index) => body === lastBodies[index])) return;
    lastKey = change;
    lastBodies = before.bodies;
    const id = ++issued;
    publish(null);
    if (blocked || !before.refs.length || before.bodies.some(body => !body)) return;
    void inspect(before, id);
  }

  async function measurePoints(points) {
    const before = snapshot();
    const {context} = before.state;
    const id = ++issued;
    lastKey = undefined;
    pointsSession = {context, key: before.selectionKey};
    try {
      const result = await api.measure({context, points});
      if (result.status === 'read' && matches(before, snapshot(), id) && sameContext(context, result.context)) {
        publish({...result, kind: 'points'});
      }
    } catch {
      if (issued === id) publish(null);
    }
  }

  return {update, measurePoints, dispose() { issued++; publish(null); }};
}
