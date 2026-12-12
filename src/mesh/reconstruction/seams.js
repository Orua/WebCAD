import {cross, distance, dot, scale, scope, tuple, unit, validShape} from '../../modeling/freeform/exact-input.js';

const sampleFractions = [0.13, 0.37, 0.63, 0.87];

function evaluator(edge, face, oc, hold) {
  const uvEdge = hold(new oc.BRepAdaptor_Curve2d(edge.wrapped, face.wrapped));
  const surface = hold(new oc.BRepAdaptor_Surface(face.wrapped, false));
  const point = hold(new oc.gp_Pnt()), u = hold(new oc.gp_Vec()), v = hold(new oc.gp_Vec());
  const uu = hold(new oc.gp_Vec()), vv = hold(new oc.gp_Vec()), uv = hold(new oc.gp_Vec());
  const orientation = face.orientation === 'backward' ? -1 : 1;
  return (fraction, tangent) => {
    const uvPoint = uvEdge.Value(uvEdge.FirstParameter() + fraction * (uvEdge.LastParameter() - uvEdge.FirstParameter()));
    try {
      let curvatureAvailable = true;
      try { surface.D2(uvPoint.X(), uvPoint.Y(), point, u, v, uu, vv, uv); }
      catch (error) {
        if (error instanceof WebAssembly.RuntimeError) throw error;
        curvatureAvailable = false;
        surface.D1(uvPoint.X(), uvPoint.Y(), point, u, v);
      }
      const du = tuple(u), dv = tuple(v), rawNormal = unit(cross(du, dv));
      if (!rawNormal) return {point: tuple(point)};
      const normal = scale(rawNormal, orientation), across = unit(cross(normal, tangent));
      let curvature = null;
      const E = dot(du, du), F = dot(du, dv), G = dot(dv, dv), D = E * G - F * F;
      if (curvatureAvailable && across && D > 1e-16) {
        const p = dot(across, du), q = dot(across, dv), a = (G * p - F * q) / D, b = (E * q - F * p) / D;
        curvature = a * a * dot(tuple(uu), normal) + 2 * a * b * dot(tuple(uv), normal) + b * b * dot(tuple(vv), normal);
      }
      return {point: tuple(point), normal, curvature};
    } finally { uvPoint.delete(); }
  };
}

function inspectSeam(edge, ids, faces, oc) {
  const {hold, close} = scope();
  try {
    const [evaluateA, evaluateB] = ids.map(id => evaluator(edge, faces[id], oc, hold));
    const rows = [];
    for (const fraction of sampleFractions) {
      const vector = edge.tangentAt(fraction);
      let tangent;
      try { tangent = unit(vector.toTuple()); }
      finally { vector.delete(); }
      if (!tangent) continue;
      const a = evaluateA(fraction, tangent), b = evaluateB(fraction, tangent);
      if (!a.normal || !b.normal) continue;
      rows.push({pointMm: a.point, gapMm: distance(a.point, b.point),
        angleDeg: Math.acos(Math.min(1, Math.max(-1, dot(a.normal, b.normal)))) * 180 / Math.PI,
        curvatureDeltaPerMm: a.curvature === null || b.curvature === null ? null : Math.abs(a.curvature - b.curvature)});
    }
    if (!rows.length) return {classification: 'unresolved'};
    const g0MaxMm = Math.max(...rows.map(row => row.gapMm)), g1MaxDeg = Math.max(...rows.map(row => row.angleDeg));
    const smoothCandidate = g1MaxDeg <= 5;
    return {classification: smoothCandidate ? 'smooth-candidate' : 'crease-or-tangent-mismatch',
      g0MaxMm, g1MaxDeg,
      g2CrossSeamDeltaPerMm: smoothCandidate && rows.every(row => row.curvatureDeltaPerMm !== null)
        ? Math.max(...rows.map(row => row.curvatureDeltaPerMm)) : null,
      samples: rows.length, pointMm: rows[0].pointMm};
  } catch (error) {
    if (error instanceof WebAssembly.RuntimeError) throw error;
    return {classification: 'unresolved'};
  } finally { close(); }
}

export function inspectBRepQuality(shape, cad) {
  const {hold, close} = scope(), oc = cad.getOC();
  try {
    const faces = shape.faces.map(hold), edges = shape.edges.map(hold), solids = shape.solids.map(hold);
    const shells = Array.from(cad.iterTopo(shape.wrapped, 'shell'), hold);
    const faceTypes = {};
    const adjacency = new Map();
    for (const [faceId, face] of faces.entries()) {
      const type = face.geomType;
      faceTypes[type] = (faceTypes[type] || 0) + 1;
      const faceEdges = face.edges;
      try {
        for (const edge of faceEdges) {
          if (!adjacency.has(edge.hashCode)) adjacency.set(edge.hashCode, new Set());
          adjacency.get(edge.hashCode).add(faceId);
        }
      } finally { faceEdges.forEach(edge => edge.delete()); }
    }
    const seams = [];
    const shared = edges.map((edge, edgeId) => ({edge, edgeId, ids: [...(adjacency.get(edge.hashCode) ?? [])]}))
      .filter(row => row.ids.length === 2);
    for (const {edge, edgeId, ids} of shared.slice(0, 32))
      seams.push({edgeId, faceIds: ids, ...inspectSeam(edge, ids, faces, oc)});
    return {validBrep: validShape(shape, oc), solidCount: solids.length, shellCount: shells.length,
      closedShellCount: shells.filter(shell => oc.BRep_Tool.IsClosed(shell)).length,
      faceTypes, volumeMm3: cad.measureVolume(shape),
      sharedEdgeCount: shared.length, sampledSharedEdges: seams,
      classificationBasis: 'measured angle; confirm intended creases separately',
      selfIntersection: 'not-certified', betweenSolidsOverlap: 'not-checked',
      thickness: 'use surfaceAnalysis thickness or inspectThickness',
      draft: 'use inspectDraft with the requested pull direction'};
  } finally { close(); }
}
