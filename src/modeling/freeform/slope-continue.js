/**
 * Spatial seam location and descent-section checks for petal half-slope continuation.
 * Edge IDs are discovered from world anchors so crop samples do not hardcode stale topology.
 */
import {topologyDetails} from '../rounding/topology.js';

const dispose = (v) => { try { v?.delete?.(); } catch {} };

function dist3(a, b) {
  return Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
}

function peakCount(zs, eps = 1e-4) {
  let peaks = 0;
  for (let i = 1; i < zs.length - 1; i++) {
    if (zs[i] > zs[i - 1] + eps && zs[i] > zs[i + 1] + eps) peaks++;
  }
  return peaks;
}

function unit(v) {
  const len = Math.hypot(...v) || 1;
  return v.map((x) => x / len);
}

export function findSeamEdgeByAnchor(shape, cad, oc, anchorMm, {sampleCount = 32} = {}) {
  const edges = Array.from(cad.iterTopo(shape.wrapped, 'edge'), (item) => cad.cast(item));
  let best = null;
  try {
    for (let edgeId = 0; edgeId < edges.length; edgeId++) {
      const edge = edges[edgeId];
      let curve;
      try {
        curve = new oc.BRepAdaptor_Curve(edge.wrapped);
        const first = curve.FirstParameter();
        const last = curve.LastParameter();
        for (let i = 0; i <= sampleCount; i++) {
          const p = curve.Value(first + (last - first) * (i / sampleCount));
          const xyz = [p.X(), p.Y(), p.Z()];
          dispose(p);
          const d = dist3(xyz, anchorMm);
          if (!best || d < best.distanceMm) best = {edgeId, distanceMm: d, pointMm: xyz};
        }
      } finally {
        dispose(curve);
      }
    }
  } finally {
    edges.forEach(dispose);
  }
  if (!best) throw Object.assign(new Error('No edge near seam anchor'), {code: 'FREEFORM_REFERENCE'});
  return best;
}

export function sampleEdgeNormals(shape, cad, oc, edgeId, {samples = 7} = {}) {
  const topology = topologyDetails(shape, {strictNativeNormals: true});
  const row = topology.find((item) => item.edgeId === edgeId);
  if (!row) throw Object.assign(new Error('edgeId out of range for topology'), {code: 'FREEFORM_REFERENCE'});
  const stations = Array.from({length: samples}, (_, i) => i / Math.max(1, samples - 1));
  const edges = shape.edges;
  const faces = shape.faces;
  try {
    const edge = edges[edgeId];
    const adjacentFaceIds = [...(row.adjacentFaceIds || [])];
    const sampleRows = [];
    for (const t of stations) {
      const point = edge.pointAt(t);
      let xyz;
      try { xyz = point.toTuple(); } finally { dispose(point); }
      const sides = [];
      for (const faceId of adjacentFaceIds) {
        try {
          const nRaw = faces[faceId].normalAt(xyz);
          let normal;
          try { normal = unit(nRaw.toTuple()); } finally { dispose(nRaw); }
          sides.push({faceId, normal, pointMm: xyz});
        } catch {
          // Keep other side measurements; mark gap in receipt below.
        }
      }
      let angleDeg = null;
      if (sides.length >= 2) {
        const n0 = sides[0].normal, n1 = sides[1].normal;
        const dot = Math.max(-1, Math.min(1, n0[0] * n1[0] + n0[1] * n1[1] + n0[2] * n1[2]));
        angleDeg = Math.acos(dot) * 180 / Math.PI;
      } else if (Number.isFinite(row.normalAngleDeg) && sides.length === 1) {
        angleDeg = row.normalAngleDeg;
      }
      sampleRows.push({t, pointMm: xyz, adjacentFaceIds, sideNormals: sides, normalJumpDeg: angleDeg});
    }
    const jumps = sampleRows.map((s) => s.normalJumpDeg).filter((v) => v != null);
    return {
      edgeId,
      adjacentFaceIds,
      topologyNormalAngleDeg: row.normalAngleDeg ?? null,
      sharp: !!row.sharp,
      samples: sampleRows,
      normalJumpDeg: {
        samples: jumps,
        max: jumps.length ? Math.max(...jumps) : null,
        mean: jumps.length ? jumps.reduce((a, b) => a + b, 0) / jumps.length : null,
      },
    };
  } finally {
    edges.forEach(dispose);
    faces.forEach(dispose);
  }
}

export function sampleDescentSection(shape, cad, oc, {originMm, directionMm, lengthMm = 2.0, samples = 21}) {
  const dir = unit(directionMm);
  const zs = [];
  const pts = [];
  for (let i = 0; i < samples; i++) {
    const s = (i / Math.max(1, samples - 1)) * lengthMm;
    const xy = [originMm[0] + dir[0] * s, originMm[1] + dir[1] * s];
    const z0 = originMm[2] || 0;
    const line = cad.makeLine([xy[0], xy[1], z0 + 20], [xy[0], xy[1], z0 - 20]);
    const dist = new oc.BRepExtrema_DistShapeShape();
    try {
      dist.LoadS1(line.wrapped);
      dist.LoadS2(shape.wrapped);
      dist.Perform();
      let best = null;
      if (dist.IsDone()) {
        for (let k = 1; k <= dist.NbSolution(); k++) {
          const q = dist.PointOnShape2(k);
          const hit = [q.X(), q.Y(), q.Z()];
          dispose(q);
          const lateral = Math.hypot(hit[0] - xy[0], hit[1] - xy[1]);
          if (lateral > 0.15) continue;
          if (!best || hit[2] > best[2]) best = hit;
        }
      }
      if (best) {
        pts.push(best);
        zs.push(best[2]);
      } else {
        pts.push([xy[0], xy[1], z0]);
        zs.push(null);
      }
    } finally {
      dispose(dist);
      dispose(line);
    }
  }
  const finite = zs.map((z, i) => (z == null ? (zs.slice(0, i).reverse().find((v) => v != null) ?? originMm[2] ?? 0) : z));
  const peaks = peakCount(finite);
  const deltas = finite.slice(1).map((z, i) => z - finite[i]);
  const nonMonotoneUps = deltas.filter((d) => d > 1e-3).length;
  return {
    points: pts,
    heightsMm: finite,
    peakCount: peaks,
    hasSecondPeak: peaks > 1,
    ascentSteps: nonMonotoneUps,
    monotoneDescent: nonMonotoneUps === 0 && finite[finite.length - 1] <= finite[0] + 1e-3,
  };
}

export function analyzeSlopeContinue(shape, cad, oc, {
  seamAnchorMm,
  descentOriginMm = null,
  descentDirectionMm = [0, 1, -0.35],
  sectionLengthMm = 2.0,
  reservedHoleCentersMm = [],
  reservedHoleRadiusMm = 0,
} = {}) {
  if (!Array.isArray(seamAnchorMm) || seamAnchorMm.length !== 3 || seamAnchorMm.some((v) => !Number.isFinite(v))) {
    throw Object.assign(new Error('seamAnchorMm must be a world XYZ in mm'), {code: 'PARAM_SCHEMA_INVALID'});
  }
  const seam = findSeamEdgeByAnchor(shape, cad, oc, seamAnchorMm);
  const normals = sampleEdgeNormals(shape, cad, oc, seam.edgeId, {samples: 7});
  const section = sampleDescentSection(shape, cad, oc, {
    originMm: descentOriginMm || seam.pointMm,
    directionMm: descentDirectionMm,
    lengthMm: sectionLengthMm,
  });
  const holes = (reservedHoleCentersMm || []).map((center) => ({
    centerMm: center,
    radiusMm: reservedHoleRadiusMm,
    seamClearanceMm: Math.hypot(seam.pointMm[0] - center[0], seam.pointMm[1] - center[1]) - reservedHoleRadiusMm,
  }));
  return {
    status: 'read',
    seam: {
      edgeId: seam.edgeId,
      distanceMm: seam.distanceMm,
      pointMm: seam.pointMm,
      adjacentFaceIds: normals.adjacentFaceIds,
    },
    normalJumpDeg: normals.normalJumpDeg,
    topologyNormalAngleDeg: normals.topologyNormalAngleDeg,
    section,
    reservedHoles: holes,
    applyHints: {
      surfaceBridge: normals.adjacentFaceIds.length >= 2 ? {
        a: {edgeId: seam.edgeId, faceId: normals.adjacentFaceIds[0], continuity: 'G1'},
        b: {edgeId: seam.edgeId, faceId: normals.adjacentFaceIds[1], continuity: 'G1'},
        note: 'Prefer pairing a neighboring slope edge toward the hole as side B; same-edge dual-face bridge is only a continuity probe.',
      } : null,
      fallback: 'replaceSurfacePatch',
      nextTools: ['surfaceBridge', 'replaceSurfacePatch', 'surfaceFill', 'surfaceAnalysis', 'planeSection'],
    },
    guidance: {
      note: 'Bind surfaceBridge to spatially found seam.edgeId and adjacent faceIds (G1). Fixed-R blend failures should fall back to replaceSurfacePatch; do not report fillet/bottom-seal as slope continuation.',
    },
  };
}
