const scalarKinds = new Map([['edgeId', 'edge'], ['faceId', 'face'], ['neutralFaceId', 'face']]);
const listKinds = new Map([['edgeIds', 'edge'], ['faceIds', 'face'], ['protectedFaceIds', 'face']]);
const chosenId = value => Number.isInteger(value) && value >= 0;
const pathKey = path => JSON.stringify(path);
export const signedFaceOperations = new Set(['logo', 'faceGroove', 'innerTurn', 'outerTurn']);
const singleFaceOperations = new Set(['badge', 'thickenFace', 'offsetSurface', 'relief', 'curvedLogo',
  'surfaceTrim', 'faceBoundary', 'faceExtrude', 'tap', 'thread', 'surfaceSculpt']);
const faceListOperations = new Set(['shell', 'extractFaces', 'draftByPlane', 'smoothTransition']);
const nestedFaceOperations = new Set(['splitSurface', 'curveOnSurface', 'isoCurve', 'flattenFace', 'reflectLines', 'waterlines']);

export function readReferenceSelectors(params) {
  const found = [];
  function walk(value, path) {
    if (!value || typeof value !== 'object') return true;
    for (const [key, item] of Object.entries(value)) {
      // Array entries can contain nested selector objects.
      const next = [...path, Array.isArray(value) ? Number(key) : key];
      if (scalarKinds.has(key)) {
        if (!chosenId(item)) return false;
        found.push({ path: next, kind: scalarKinds.get(key), id: item });
      } else if (listKinds.has(key)) {
        if (!Array.isArray(item) || !item.every(chosenId) || new Set(item).size !== item.length) return false;
        found.push(...item.map((id, index) => ({ path: [...next, index], kind: listKinds.get(key), id })));
      } else if (!walk(item, next)) return false;
    }
    return true;
  }
  return walk(params, []) ? found : null;
}

function supportedFeature(feature) {
  const { op, refs, params } = feature || {};
  if (!Array.isArray(refs) || refs.length !== (op === 'surfaceTrim' ? 2 : 1) || typeof refs[0] !== 'string' || !refs[0] ||
      !params || Array.isArray(params) || typeof params !== 'object') return null;

  const selected = readReferenceSelectors(params);
  if (!selected?.length) return null;
  if (op === 'faceHole') {
    if (selected.length !== 1 || pathKey(selected[0].path) !== '["faceId"]' ||
        !Array.isArray(params.point) || params.point.length !== 3 || !params.point.every(Number.isFinite)) return null;
    return selected;
  }
  const signedFace = signedFaceOperations.has(op) && (op !== 'logo' ||
    (params.placementVersion === 2 && params.projectionMode !== 'connectedFaces'));
  if (singleFaceOperations.has(op) || signedFace) {
    return selected.length === 1 && pathKey(selected[0].path) === '["faceId"]' ? selected : null;
  }
  if (faceListOperations.has(op)) {
    return selected.every(({path}) => path.length === 2 && path[0] === 'faceIds') ? selected : null;
  }
  if (op === 'draftFaces') {
    return selected.every(({path}) => path.length === 2 && path[0] === 'faceIds' ||
      path.length === 1 && path[0] === 'neutralFaceId') ? selected : null;
  }
  if (op === 'round' || op === 'roundEnd') {
    if (params.allEdges === true || params.directionEdgeId != null) return null;
    const key = selected[0].path[0];
    return ['edgeIds', 'faceIds'].includes(key) &&
      selected.every(({path}) => path.length === 2 && path[0] === key) ? selected : null;
  }
  if (op === 'rounding' && params.mode === 'constant' && params.scope?.excludeEdgeIds === undefined) {
    const key = { edges: 'edgeIds', 'face-boundaries': 'faceIds' }[params.scope?.kind];
    return key && selected.every(({path}) => path.length === 3 && path[0] === 'scope' && path[1] === key) ? selected : null;
  }
  if (nestedFaceOperations.has(op)) {
    return params.target?.refIndex === 0 && selected.length === 1 &&
      pathKey(selected[0].path) === '["target","faceId"]' ? selected : null;
  }
  if (op === 'splitCurve' || op === 'extendCurve') {
    return params.source?.refIndex === 0 && selected.length === 1 &&
      pathKey(selected[0].path) === '["source","edgeId"]' ? selected : null;
  }
  if (op === 'joinCurves') {
    const {curves} = params;
    return Array.isArray(curves) && curves.length === selected.length && curves.every(curve => curve?.refIndex === 0) &&
      selected.every(({path}) => path.length === 3 && path[0] === 'curves' && path[2] === 'edgeId') ? selected : null;
  }
  if (op === 'surfaceFill' && params.boundary?.kind === 'edges') {
    const {edges} = params.boundary;
    return Array.isArray(edges) && edges.length === selected.length && edges.every(edge => edge?.kind === 'G0' && edge.refIndex === 0) &&
      selected.every(({path}) => path.length === 4 && path[0] === 'boundary' && path[1] === 'edges' && path[3] === 'edgeId')
      ? selected : null;
  }
  if (op === 'boundedFillet') {
    return params.edgeIds?.length && selected.every(({path}) =>
      path.length === 2 && ['edgeIds', 'protectedFaceIds'].includes(path[0])) ? selected : null;
  }
  const amount = params[op === 'fillet' ? 'radius' : 'distance'];
  if (!['fillet', 'chamfer'].includes(op) || params.allEdges === true || params.selector != null || params.blendLaw != null ||
      !Number.isFinite(amount) || amount <= 0) return null;
  return selected.every(item => item.path.length === 2 && item.path[0] === 'edgeIds') ? selected : null;
}

export function surfaceBridgeReferenceSlots(feature) {
  const { op, refs, params } = feature ?? {};
  if (op !== 'surfaceBridge' || !Array.isArray(refs) || refs.length !== 2 || refs[0] === refs[1] ||
      refs.some(id => typeof id !== 'string' || !id) || !params || params.match !== undefined ||
      params.sharedTrim !== undefined) return null;
  const { a, b } = params;
  if (![a, b].every(item => [0, 1].includes(item?.refIndex) && ['G0', 'G1', 'G2'].includes(item.continuity)) ||
      a.refIndex === b.refIndex) return null;
  const selected = readReferenceSelectors(params);
  if (!selected) return null;
  const slots = [];
  for (const key of ['a', 'b']) {
    const side = params[key], sourceFeatureId = refs[side.refIndex];
    if (!chosenId(side.faceId)) return null;
    slots.push({path:[key,'faceId'], kind:'face', id:side.faceId, sourceFeatureId});
    if (Object.hasOwn(side,'edgeIds')) {
      if (Object.hasOwn(side,'edgeId') || !Array.isArray(side.edgeIds) || !side.edgeIds.length ||
          side.edgeIds.length > 16 || !Array.from(side.edgeIds).every(chosenId)) return null;
      side.edgeIds.forEach((id,index) => slots.push({path:[key,'edgeIds',index], kind:'edge', id, sourceFeatureId}));
    } else {
      if (!chosenId(side.edgeId)) return null;
      slots.push({path:[key,'edgeId'], kind:'edge', id:side.edgeId, sourceFeatureId});
    }
  }
  // Reject selectors outside the two known supports. Never bind a partial chain.
  return selected.length === slots.length ? slots : null;
}

function points(value, count) {
  return Array.isArray(value) && value.length === count && Array.from(value).every(point =>
    Array.isArray(point) && point.length === 3 && Array.from(point).every(Number.isFinite));
}

function curveWitness(value) {
  return value === undefined || (!!value && ['CIRCLE', 'BSPLINE_CURVE'].includes(value.type) &&
    typeof value.basis === 'string' && value.basis.startsWith('sha256:') && points(value.points, 7) && points(value.bounds, 2) &&
    typeof value.singleFace === 'boolean' && typeof value.support?.type === 'string' &&
    ['forward', 'backward'].includes(value.support.orientation) &&
    Number.isSafeInteger(value.support.wireCount) && value.support.wireCount >= 1);
}

export function surfaceBridgeReferencesCover(feature, record) {
  const slots = surfaceBridgeReferenceSlots(feature);
  if (!slots || record?.version !== 2 || !Array.isArray(record.sourceFeatureIds) ||
      record.sourceFeatureIds.length !== feature.refs.length ||
      !feature.refs.every((id, i) => record.sourceFeatureIds[i] === id) ||
      !Array.isArray(record.bindings) || record.bindings.length !== slots.length) return false;
  return slots.every((slot, i) => {
    const item = record.bindings[i], snapshot = item?.selection, anchor = snapshot?.anchors?.[0];
    return Array.isArray(item?.path) && pathKey(item.path) === pathKey(slot.path) &&
      snapshot?.version === 1 && snapshot.sourceFeatureId === slot.sourceFeatureId && snapshot.kind === slot.kind &&
      Array.isArray(snapshot.anchors) && snapshot.anchors.length === 1 && anchor?.id === slot.id &&
      typeof anchor.exact === 'string' && !!anchor.exact &&
      (slot.kind === 'face' ? (item.direction === undefined && item.curve === undefined) :
        (Array.isArray(item.direction) && item.direction.length === 3 &&
        Array.from(item.direction).every(Number.isFinite) && Math.abs(Math.hypot(...item.direction) - 1) <= 1e-7 && curveWitness(item.curve)));
  });
}

/** Null keeps the legacy topology guard active for every unsupported feature. */
export function supportedReferencePaths(feature) {
  return (surfaceBridgeReferenceSlots(feature) ?? supportedFeature(feature))?.map(item => item.path) ?? null;
}

export function validFeatureReferenceRecord(params, record, sourceFeatureId) {
  const current = readReferenceSelectors(params);
  if (!current?.length || record?.version !== 1 || record.sourceFeatureId !== sourceFeatureId ||
      !Array.isArray(record.bindings) || current.length !== record.bindings.length) return false;
  const expected = new Map(current.map(item => [pathKey(item.path), item]));
  const found = new Set();
  return record.bindings.every(binding => {
    if (!Array.isArray(binding?.path)) return false;
    const key = pathKey(binding.path), item = expected.get(key), snapshot = binding.selection;
    if (found.has(key) || !item || snapshot?.version !== 1 || snapshot.kind !== item.kind ||
        snapshot.sourceFeatureId !== sourceFeatureId || !Array.isArray(snapshot.anchors) || snapshot.anchors.length !== 1 ||
        snapshot.anchors[0]?.id !== item.id || typeof snapshot.anchors[0].exact !== 'string' || !snapshot.anchors[0].exact) return false;
    found.add(key);
    return true;
  });
}

export function featureReferencesCover(feature, record) {
  if (feature?.op === 'surfaceBridge') return surfaceBridgeReferencesCover(feature, record);
  if (record?.roundMode !== undefined && (feature?.op !== 'round' || !['edge', 'end'].includes(record.roundMode))) return false;
  return supportedFeature(feature) !== null && validFeatureReferenceRecord(feature.params, record, feature.refs[0]);
}
