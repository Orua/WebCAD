import { edgeKey } from '../../subd-catmark.js';
import { ownNativeBoolean } from '../../modeling/io/native-boolean-lifetime.js';
import { distance, scope, tuple } from '../../modeling/freeform/exact-input.js';

const corners = [[0,0],[1,0],[1,1],[0,1]];
const contactToleranceMm = 1e-6;

// OCCT may return the common edge itself or pieces of that edge. Restrict
// any new section fragments to the intended boundary, not merely its plane.
function inspectPair(cage, faces, seams, i, j, shared, cad, stats) {
  const oc = cad.getOC(), { hold, close } = scope();
  try {
    const edges = [];
    const quad = cage.faces[i], surface = hold(oc.BRep_Tool.Surface(faces[i].wrapped));
    const points = shared.map(v => tuple(hold(surface.Value(...corners[quad.indexOf(v)]))));
    for (let k = 0; k < 4; k++) {
      const key = edgeKey(quad[k], quad[(k+1)%4]);
      if (cage.edgeFaces.get(key)?.includes(j)) edges.push(seams.get(key));
    }
    if (edges.length) stats.edgePairs++;
    else stats.vertexPairs++;
    const op = ownNativeBoolean(new oc.BRepAlgoAPI_Section(faces[i].wrapped, faces[j].wrapped, false), hold);
    op.SetNonDestructive(true);
    op.Build();
    if (!op.IsDone() || op.HasErrors()) throw new Error(`SubD incident section inconclusive for patches ${i},${j}`);
    const result = hold(op.Shape());
    const check = point => {
      if (points.some(p => distance(p, point) <= contactToleranceMm)) return;
      if (edges.length) {
        const vertex = hold(cad.makeVertex(point));
        if (edges.some(edge => cad.measureDistanceBetween(vertex, edge) <= contactToleranceMm)) return;
      }
      throw new Error(`SubD intersection outside shared ${edges.length ? 'edge' : 'vertex'} of patches ${i},${j}`);
    };
    for (const raw of cad.iterTopo(result, 'vertex')) {
      check(tuple(hold(oc.BRep_Tool.Pnt(hold(raw)))));
    }
    for (const raw of cad.iterTopo(result, 'edge')) {
      const edge = hold(cad.cast(raw));
      if (edges.some(e => e.isSame(edge))) continue;
      stats.checkedFragments++;
      for (let k = 1; k < 8; k++) check(hold(edge.pointAt(k / 8)).toTuple());
    }
  } finally { close(); }
}

// Only called on eligible adaptive results. Does not certify single-chart
// injectivity or rule out contacts missed by OCCT and fragment sampling.
export function inspectIncidentContacts(cage, faces, seams, cad) {
  const start = performance.now();
  const stats = { edgePairs: 0, vertexPairs: 0, checkedFragments: 0, contactToleranceMm };
  for (let i = 0; i < faces.length; i++) for (let j = i+1; j < faces.length; j++) {
    const shared = cage.faces[i].filter(v => cage.faces[j].includes(v));
    if (!shared.length) continue;
    try { inspectPair(cage, faces, seams, i, j, shared, cad, stats); }
    catch (error) {
      if (error instanceof Error && Object.isExtensible(error)) {
        error.incidentContacts = { ...stats, failedPatches: [i,j], elapsedMs: performance.now() - start };
      }
      throw error;
    }
  }
  return { ...stats, elapsedMs: performance.now() - start };
}
