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
      const edge = fi => cage.faces[fi].findIndex((v, i, f) => {
        const w = f[(i+1)%4];
        return key === (v < w ? `${v}:${w}` : `${w}:${v}`);
      });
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
