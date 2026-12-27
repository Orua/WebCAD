import {featureReferencesCover, signedFaceOperations} from './modeling/feature-references/contract.js';
import { canonicalJson } from './contracts/operation-schema.js';
import { workbenchSolidGeometry } from './workbench/model-program.js';

// Numeric selectors are revision-local. Follow actual source refs, not history order.
const selectors = new Set(['faceId', 'faceIds', 'edgeId', 'edgeIds', 'neutralFaceId', 'protectedFaceIds', 'removeFaceIds',
  'referenceFaceId', 'supportFaceId', 'directionEdgeId', 'excludeEdgeIds', 'faceAIds', 'faceBIds', 'solidIndex', 'shellIndex']);
function selectorPaths(value, path = [], found = []) {
  if (!value || typeof value !== 'object') return found;
  for (const [key, item] of Object.entries(value)) {
    const next = [...path, Array.isArray(value) ? Number(key) : key];
    if (!selectors.has(key)) selectorPaths(item, next, found);
    else if (Array.isArray(item)) item.forEach((_,i)=>found.push([...next,i]));
    else found.push(next);
  }
  return found;
}
// Logo and face machining store a face signature plus a point. A later rebuild
// remaps faceId from that signature, so an upstream edit must not be blocked
// just because a numeric face index exists on an unaffected face.
export function canRemapIndexedTopology(feature) {
  if (!signedFaceOperations.has(feature?.op) && feature?.op !== 'projectedGroove') return false;
  const paths = selectorPaths(feature.params);
  if (paths.length !== 1 || paths[0].length !== 1 || paths[0][0] !== 'faceId' ||
      feature.params.faceIds !== undefined) return false;
  const signature = feature.params?.targetFaceSignature;
  return typeof signature === 'string' && signature.length > 0 && Number.isInteger(feature.params.faceId);
}
function geometry(feature) {
  let params = feature.params;
  if (feature.op === 'jsWorkbenchSolid') params = workbenchSolidGeometry(params);
  return {op:feature.op, params, refs:feature.refs||[], placement:feature.placement};
}

export function assertHistoryEditSafe(previous, next) {
  const prior = new Map(previous.features.map(feature => [feature.id, feature]));
  const changed = next.features.filter(feature => prior.has(feature.id) &&
    canonicalJson(geometry(prior.get(feature.id))) !== canonicalJson(geometry(feature)));
  const children = new Map();
  for (const feature of next.features) for (const ref of feature.refs || []) {
    if (!children.has(ref)) children.set(ref, []);
    children.get(ref).push(feature);
  }
  const affected = new Set(), roots = [];
  for (const root of changed) {
    const seen = new Set([root.id]), queue = [...(children.get(root.id) || [])];
    let unsafe = false;
    while (queue.length) {
      const feature = queue.shift();
      if (seen.has(feature.id)) continue;
      seen.add(feature.id);
      const paths=selectorPaths(feature.params);
      const stored=prior.get(feature.id)?.topologyReferences;
      // Older records may cover the primary edge but omit its support face.
      // Keep them readable and require complete coverage only on upstream edits.
      const bound=stored&&featureReferencesCover(feature,stored)&&
        canonicalJson(stored)===canonicalJson(feature.topologyReferences??null)&&
        stored.bindings.length===paths.length&&coversAllPaths(stored,paths);
      if (paths.length && !bound && !canRemapIndexedTopology(feature)) {
        affected.add(feature.id); unsafe = true;
      }
      queue.push(...(children.get(feature.id) || []));
    }
    if (unsafe) roots.push(root.id);
  }
  const descriptions=[...affected].map(id=>next.features.find(feature=>feature.id===id)?.name||id);
  if (affected.size) throw Object.assign(new Error(`上游修改会使下游面/边编号失效：${descriptions.join(', ')}。请重新选择对应几何。`), {
    code: 'UNSAFE_LEGACY_REFERENCE', path: 'features', recoveryAction: 'RESELECT_TOPOLOGY',
    featureId: roots[0], changedFeatureIds: roots, affectedFeatureIds: [...affected],
  });
}

function coversAllPaths(record,paths) {
  const covered=new Set(record.bindings.map(binding=>JSON.stringify(binding.path)));
  return paths.every(path=>covered.has(JSON.stringify(path)));
}
