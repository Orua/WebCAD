import * as cad from 'replicad';
import {exactSourceBytes} from '../../exact-source.js';
import {stabilizeSphereLoops} from './step-export.js';

function stale() {
  throw Object.assign(new Error('旧工程的球面修正改变了拓扑，无法唯一还原加工位置。请重新导入原始 STEP 并重新选边或选面。'),
    {code:'UNSAFE_LEGACY_REFERENCE'});
}

function point(edge,t) {
  const p = edge.pointAt(t);
  try { return p.toTuple(); } finally { p.delete(); }
}

// Only remap straight edges. Both endpoints must match in either orientation
// and exactly one equivalent edge must exist in the corrected model.
function matchLine(edge,candidates) {
  if (!edge || edge.geomType !== 'LINE') stale();
  const a = point(edge,0), b = point(edge,1);
  const near = (p,q) => Math.hypot(...p.map((v,i) => v-q[i])) < 1e-7;
  let match;
  for (const [i,candidate] of candidates.entries()) {
    if (candidate.geomType !== 'LINE') continue;
    const c = point(candidate,0), d = point(candidate,1);
    if ((near(a,c) && near(b,d)) || (near(a,d) && near(b,c))) {
      if (match !== undefined) stale();
      match = i;
    }
  }
  if (match === undefined) stale();
  return match;
}

// Operate on the freshly decoded candidate only, before any history replay.
// The source asset and its hash must remain unchanged across save/reopen.
export async function upgradeSphereSelections(doc) {
  if (!Array.isArray(doc?.features)) return doc;
  const legacy = new Map();
  for (const feature of doc.features) {
    if (feature?.op !== 'import') continue;
    const item = doc.imports?.[feature.params?.key];
    if (item?.format !== 'step' || item.sphereLoopVersion === 1) continue;
    if (!legacy.has(item)) legacy.set(item,new Set());
    legacy.get(item).add(feature.id);
  }
  for (const [item,ids] of legacy) {
    const original = exactSourceBytes(item,doc.binaryAssets);
    const corrected = stabilizeSphereLoops(original);
    if (original === corrected) continue;
    item.sphereLoopVersion = 1;
    const children = doc.features.filter(f => f.refs?.some(id => ids.has(id)));
    if (!children.length) continue;
    const derived = new Set(children.map(f => f.id));
    if (doc.features.some(f => f.refs?.some(id => derived.has(id)))) stale();
    for (const {op,params,refs,compiledCheckpoint} of children) {
      if (!['fillet','chamfer'].includes(op) || refs.length !== 1 || compiledCheckpoint ||
          !params?.edgeIds?.length || params.faceIds || params.allEdges) stale();
    }
    let before, after, oldEdges, newEdges;
    try {
      before = await cad.importSTEP(new Blob([original]));
      after = await cad.importSTEP(new Blob([corrected]));
      oldEdges = before.edges;
      newEdges = after.edges;
      for (const {params} of children)
        params.edgeIds = params.edgeIds.map(id => matchLine(oldEdges[id],newEdges));
    } finally {
      oldEdges?.forEach(edge => edge.delete());
      newEdges?.forEach(edge => edge.delete());
      before?.delete();
      after?.delete();
    }
  }
  return doc;
}
