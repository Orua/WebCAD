import { inspectIncidentContacts } from './incident-contacts.js';
import { edgeKey } from '../../subd-catmark.js';
import { cross, distance, dot, norm, scope, tuple, unit } from '../../modeling/freeform/exact-input.js';

// Input charts use a common [0,1] x [0,1] orientation. Sample both supports
// in opposite directions, including endpoints. This is a seam diagnostic,
// not a certificate of continuity between stations.
export function inspectPatchSeams(cage, faces, regular, cad, tolerance) {
  const oc = cad.getOC(), { hold, close } = scope();
  try {
    const surfaces = faces.map(face => hold(oc.BRep_Tool.Surface(face.wrapped)));
    const p = hold(new oc.gp_Pnt()), du = hold(new oc.gp_Vec()), dv = hold(new oc.gp_Vec());
    const read = (fi, edge, t) => {
      const [u, v] = [[t,0],[1,t],[1-t,1],[0,1-t]][edge];
      surfaces[fi].D1(u, v, p, du, dv);
      const normal = unit(cross(tuple(du), tuple(dv)));
      if (!normal) throw new Error(`Singular SubD seam on patch ${fi}`);
      return { point: tuple(p), normal };
    };
    const result = { seamCount: 0, mixedSeamCount: 0, sampleCount: 0, maxGapMm: 0, maxNormalDeg: 0, maxMixedNormalDeg: null };
    for (const [key, [a, b]] of cage.edgeFaces) {
      const edge = fi => cage.faces[fi].findIndex((v, i, f) => key === edgeKey(v, f[(i+1)%4]));
      const ea = edge(a), eb = edge(b), mixed = Boolean(regular[a]) !== Boolean(regular[b]);
      result.seamCount++;
      if (mixed) result.mixedSeamCount++;
      for (let i = 0; i <= 16; i++) {
        const x = read(a, ea, i / 16), y = read(b, eb, 1 - i / 16);
        const gap = distance(x.point, y.point), cosine = dot(x.normal, y.normal);
        if (!(gap <= tolerance && cosine > 0)) throw new Error(`Open or folded SubD seam ${key}, gap ${gap} mm, normal dot ${cosine}`);
        const angle = Math.atan2(norm(cross(x.normal, y.normal)), cosine) * 180 / Math.PI;
        result.sampleCount++;
        result.maxGapMm = Math.max(result.maxGapMm, gap);
        result.maxNormalDeg = Math.max(result.maxNormalDeg, angle);
        if (mixed) result.maxMixedNormalDeg = Math.max(result.maxMixedNormalDeg ?? 0, angle);
      }
    }
    return result;
  } finally { close(); }
}

// A watertight shell with the right number of faces can still have the wrong
// seams. Identify each chart by its support, then each side by its p-curve.
// Shared topology is checked by OCCT identity, never by proximity or hash.
export function verifySewnTopology(cage, solid, patches, cad, inspectContacts = false, onEdges) {
  const oc = cad.getOC(), { hold, close } = scope();
  try {
    const sewn = solid.faces.map(hold);
    if (sewn.length !== cage.faces.length) throw new Error('Sewing changed SubD patch count');
    const vertices = Array.from(cad.iterTopo(solid.wrapped,'vertex'), hold);
    if (vertices.length !== cage.vertices.length) throw new Error('Sewing changed SubD vertex count');
    const sources = patches.map(face => hold(oc.BRep_Tool.Surface(face.wrapped)));
    const ordered = [], seams = new Map(), uv = hold(new oc.gp_Pnt2d());
    for (const face of sewn) {
      const surface = hold(oc.BRep_Tool.Surface(face.wrapped));
      const fi = sources.findIndex(s => s.isAliasOf(surface));
      if (fi < 0 || ordered[fi]) throw new Error('Sewing changed SubD support correspondence');
      ordered[fi] = face;
      const quad = cage.faces[fi], edges = face.edges.map(hold), sides = new Set();
      if (edges.length !== 4) throw new Error(`Sewing split or removed a side of SubD patch ${fi}`);
      for (const edge of edges) {
        const curve = hold(new oc.BRepAdaptor_Curve2d(edge.wrapped, face.wrapped));
        curve.D0((curve.FirstParameter() + curve.LastParameter()) / 2, uv);
        const distances = [uv.Y(), 1 - uv.X(), 1 - uv.Y(), uv.X()].map(Math.abs);
        const side = distances.findIndex(d => d < 1e-7);
        if (side < 0 || sides.has(side)) throw new Error(`Sewing changed SubD chart sides on patch ${fi}`);
        sides.add(side);
        const key = edgeKey(quad[side], quad[(side + 1) % 4]), previous = seams.get(key);
        if (!previous) seams.set(key, edge);
        else if (!edge.isSame(previous)) throw new Error(`Mismatched sewn SubD adjacency at edge ${key}`);
      }
    }
    const sewnEdges=solid.edges.map(hold);
    if (seams.size !== cage.edgeFaces.size || sewnEdges.length !== seams.size) {
      throw new Error('Sewing changed SubD edge count');
    }
    const result = { faceCount: sewn.length, vertexCount: vertices.length, matchedEdges: seams.size };
    if (inspectContacts) result.incidentContacts = inspectIncidentContacts(cage, ordered, seams, cad);
    if(onEdges){
      const entries=[...seams];
      const keys=sewnEdges.map(edge=>entries.find(([,source])=>source.isSame(edge))?.[0]);
      if(keys.includes(undefined)||new Set(keys).size!==entries.length)throw new Error('Unresolved sewn SubD seam mapping');
      onEdges(keys);
    }
    return result;
  } finally { close(); }
}
