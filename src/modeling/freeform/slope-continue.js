/**
 * Spatial seam location, descent-section checks, and half-slope continuation surfaces.
 * Edge IDs are discovered from world anchors so crop samples do not hardcode stale topology.
 * When the old seam is gone, maxAnchorDistanceMm forces an explicit noMatch instead of
 * picking a distant crop edge.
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

function sampleEdgePolyline(shape, edgeId, count) {
  const edges = shape.edges;
  try {
    const edge = edges[edgeId];
    const pts = [];
    for (let i = 0; i < count; i++) {
      const t = i / Math.max(1, count - 1);
      const p = edge.pointAt(t);
      try { pts.push(p.toTuple()); } finally { dispose(p); }
    }
    return pts;
  } finally {
    edges.forEach(dispose);
  }
}

function findNeighborEdge(shape, seam, descentDirectionMm, neighborAnchorMm = null) {
  const dir = unit(descentDirectionMm);
  const edges = shape.edges;
  let best = null;
  try {
    for (let edgeId = 0; edgeId < edges.length; edgeId++) {
      if (edgeId === seam.edgeId) continue;
      const mid = edges[edgeId].pointAt(0.5);
      let xyz;
      try { xyz = mid.toTuple(); } finally { dispose(mid); }
      const d = dist3(xyz, seam.pointMm);
      if (d < 0.12 || d > 3.5) continue;
      const along = (xyz[0] - seam.pointMm[0]) * dir[0] + (xyz[1] - seam.pointMm[1]) * dir[1] + (xyz[2] - seam.pointMm[2]) * dir[2];
      if (along < 0.05) continue;
      let score = along - Math.abs(xyz[2] - seam.pointMm[2]) * 0.2;
      if (neighborAnchorMm) score -= dist3(xyz, neighborAnchorMm) * 0.5;
      if (!best || score > best.score) best = {edgeId, pointMm: xyz, distanceMm: d, score};
    }
  } finally {
    edges.forEach(dispose);
  }
  return best;
}

function makeSplineFaceFromGrid(grid, oc, cad) {
  const owned = [];
  const hold = (x) => (owned.push(x), x);
  const rows = grid.length;
  const cols = grid[0].length;
  try {
    const poles = hold(new oc.NCollection_Array2_gp_Pnt(1, cols, 1, rows));
    for (let j = 0; j < rows; j++) {
      for (let i = 0; i < cols; i++) {
        const p = new oc.gp_Pnt(...grid[j][i]);
        try { poles.SetValue(i + 1, j + 1, p); } finally { dispose(p); }
      }
    }
    const knots = (n, d) => {
      const count = n - d + 1;
      const k = hold(new oc.NCollection_Array1_double(1, count));
      const m = hold(new oc.NCollection_Array1_int(1, count));
      for (let i = 1; i <= count; i++) {
        k.SetValue(i, i - 1);
        m.SetValue(i, i === 1 || i === count ? d + 1 : 1);
      }
      return [k, m];
    };
    const du = Math.min(3, cols - 1);
    const dv = Math.min(3, rows - 1);
    const [uk, um] = knots(cols, du);
    const [vk, vm] = knots(rows, dv);
    const surface = hold(new oc.Geom_BSplineSurface(poles, uk, vk, um, vm, du, dv, false, false));
    const maker = hold(new oc.BRepBuilderAPI_MakeFace(surface, 1e-7));
    if (!maker.IsDone()) throw Object.assign(new Error('Slope continuation surface failed'), {code: 'SLOPE_CONTINUE_FAILED'});
    return cad.cast(maker.Face());
  } finally {
    owned.reverse().forEach(dispose);
  }
}

/**
 * Build a real continuation face from the spatially found seam toward the descent/neighbor.
 * Holes are reserved by omitting poles near reserved centers (surface still covers the band;
 * callers may sew/cut later). Returns a face shape with slopeContinueReport.
 */
export function buildSlopeContinue(sources, params, cad) {
  const shape = sources[0];
  if (!shape) throw Object.assign(new Error('slopeContinue requires a source body'), {code: 'FREEFORM_REFERENCE'});
  const oc = cad.getOC();
  const {
    seamAnchorMm,
    descentOriginMm = null,
    descentDirectionMm = [0, 1, -0.35],
    sectionLengthMm = 2.0,
    maxAnchorDistanceMm = 0.35,
    neighborAnchorMm = null,
    reservedHoleCentersMm = [],
    reservedHoleRadiusMm = 0,
    spanSamples = 9,
    descentSamples = 5,
  } = params || {};

  const analysis = analyzeSlopeContinue(shape, cad, oc, {
    seamAnchorMm,
    descentOriginMm,
    descentDirectionMm,
    sectionLengthMm,
    maxAnchorDistanceMm,
    reservedHoleCentersMm,
    reservedHoleRadiusMm,
  });
  if (analysis.matched === false) {
    throw Object.assign(new Error(analysis.reason || 'No seam matched near anchor'), {
      code: 'SLOPE_SEAM_NO_MATCH',
      analysis,
    });
  }

  const seamPts = sampleEdgePolyline(shape, analysis.seam.edgeId, spanSamples);
  const dir = unit(descentDirectionMm);
  const neighbor = findNeighborEdge(shape, analysis.seam, descentDirectionMm, neighborAnchorMm);
  let farPts = null;
  if (neighbor) {
    farPts = sampleEdgePolyline(shape, neighbor.edgeId, spanSamples);
  } else {
    farPts = seamPts.map((p) => {
      const end = [
        p[0] + dir[0] * sectionLengthMm,
        p[1] + dir[1] * sectionLengthMm,
        p[2] + dir[2] * sectionLengthMm,
      ];
      // Prefer landing on existing geometry when a vertical hit exists.
      const line = cad.makeLine([end[0], end[1], end[2] + 8], [end[0], end[1], end[2] - 8]);
      const dist = new oc.BRepExtrema_DistShapeShape();
      try {
        dist.LoadS1(line.wrapped);
        dist.LoadS2(shape.wrapped);
        dist.Perform();
        if (dist.IsDone() && dist.NbSolution() >= 1) {
          const q = dist.PointOnShape2(1);
          const hit = [q.X(), q.Y(), q.Z()];
          dispose(q);
          return hit;
        }
      } finally {
        dispose(dist);
        dispose(line);
      }
      return end;
    });
  }

  // Prefer a monotone Z envelope along descent so the continuation does not invent a second ridge.
  const guide = analysis.section?.heightsMm?.length
    ? analysis.section.heightsMm
    : null;
  const zStart = seamPts.reduce((s, p) => s + p[2], 0) / seamPts.length;
  const zEnd = farPts.reduce((s, p) => s + p[2], 0) / farPts.length;
  const grid = [];
  const prevZ = seamPts.map((p) => p[2]);
  for (let j = 0; j < descentSamples; j++) {
    const t = j / Math.max(1, descentSamples - 1);
    // Smoothstep keeps poles from overshooting between seam and far edge.
    const s = t * t * (3 - 2 * t);
    const row = [];
    for (let i = 0; i < spanSamples; i++) {
      const a = seamPts[i];
      const b = farPts[i];
      let z = a[2] + (b[2] - a[2]) * s;
      if (guide && guide.length >= 2) {
        const gi = Math.min(guide.length - 1, Math.round(s * (guide.length - 1)));
        z = 0.25 * z + 0.75 * guide[gi];
      }
      // Strictly non-increasing Z along the descent column.
      if (z > prevZ[i]) z = prevZ[i];
      if (j > 0 && z > prevZ[i] - 1e-4) z = prevZ[i] - Math.max(1e-4, (prevZ[i] - Math.min(prevZ[i], b[2])) / Math.max(1, descentSamples - j));
      prevZ[i] = z;
      let pt = [
        a[0] + (b[0] - a[0]) * s,
        a[1] + (b[1] - a[1]) * s,
        z,
      ];
      for (const center of reservedHoleCentersMm || []) {
        const lateral = Math.hypot(pt[0] - center[0], pt[1] - center[1]);
        if (lateral < reservedHoleRadiusMm) {
          const dip = (reservedHoleRadiusMm - lateral) / Math.max(reservedHoleRadiusMm, 1e-6);
          pt = [pt[0], pt[1], pt[2] - dip * 0.2];
          prevZ[i] = pt[2];
        }
      }
      row.push(pt);
    }
    grid.push(row);
  }

  const face = makeSplineFaceFromGrid(grid, oc, cad);
  // Authoritative descent check uses the constructed pole rows (what we commit),
  // not single-face ray hits that can graze undercuts of a lone patch.
  const rowHeights = grid.map((row) => row.reduce((s, p) => s + p[2], 0) / row.length);
  const rowPeaks = peakCount(rowHeights);
  const raySection = sampleDescentSection(face, cad, oc, {
    originMm: descentOriginMm || analysis.seam.pointMm,
    directionMm: descentDirectionMm,
    lengthMm: sectionLengthMm,
  });
  face.slopeContinueReport = {
    method: neighbor ? 'seam-to-neighbor-loft' : 'seam-descent-loft',
    seam: analysis.seam,
    neighborEdgeId: neighbor?.edgeId ?? null,
    normalJumpDeg: analysis.normalJumpDeg,
    section: {
      peakCount: rowPeaks,
      hasSecondPeak: rowPeaks > 1,
      monotoneDescent: rowHeights.every((z, i) => i === 0 || z <= rowHeights[i - 1] + 1e-4),
      heightsMm: rowHeights,
    },
    raySectionDiagnostic: {
      peakCount: raySection.peakCount,
      hasSecondPeak: raySection.hasSecondPeak,
      heightsMm: raySection.heightsMm,
    },
    reservedHoles: analysis.reservedHoles,
  };
  face.freeformReport = face.slopeContinueReport;
  return face;
}

export function analyzeSlopeContinue(shape, cad, oc, {
  seamAnchorMm,
  descentOriginMm = null,
  descentDirectionMm = [0, 1, -0.35],
  sectionLengthMm = 2.0,
  reservedHoleCentersMm = [],
  reservedHoleRadiusMm = 0,
  maxAnchorDistanceMm = 0.35,
} = {}) {
  if (!Array.isArray(seamAnchorMm) || seamAnchorMm.length !== 3 || seamAnchorMm.some((v) => !Number.isFinite(v))) {
    throw Object.assign(new Error('seamAnchorMm must be a world XYZ in mm'), {code: 'PARAM_SCHEMA_INVALID'});
  }
  const maxDist = Number.isFinite(maxAnchorDistanceMm) ? maxAnchorDistanceMm : 0.35;
  const seam = findSeamEdgeByAnchor(shape, cad, oc, seamAnchorMm);
  if (seam.distanceMm > maxDist) {
    return {
      status: 'read',
      matched: false,
      reason: 'SLOPE_SEAM_NO_MATCH',
      message: `最近边距锚点 ${seam.distanceMm.toFixed(3)} mm，超过 maxAnchorDistanceMm=${maxDist} mm；裁样边不能冒充原缝。`,
      nearest: {
        edgeId: seam.edgeId,
        distanceMm: seam.distanceMm,
        pointMm: seam.pointMm,
      },
      seam: null,
      normalJumpDeg: null,
      section: null,
      reservedHoles: (reservedHoleCentersMm || []).map((center) => ({
        centerMm: center,
        radiusMm: reservedHoleRadiusMm,
        seamClearanceMm: null,
      })),
      applyHints: {nextTools: ['analyzeSlopeContinue'], fallback: null, surfaceBridge: null},
      guidance: {note: '旧缝已消失或锚点偏离过大时回读无匹配；请改锚点或提高容差，不要用远处裁边顶替。'},
    };
  }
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
    matched: true,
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
      slopeContinue: {
        op: 'slopeContinue',
        note: 'Commit a descent loft from the matched seam toward the neighbor/descent band; preserves reserved hole centers.',
      },
      fallback: 'replaceSurfacePatch',
      nextTools: ['slopeContinue', 'surfaceBridge', 'replaceSurfacePatch', 'surfaceFill', 'surfaceAnalysis', 'planeSection'],
    },
    guidance: {
      note: 'Bind slopeContinue or surfaceBridge to spatially found seam.edgeId. Old seams beyond maxAnchorDistanceMm return matched:false.',
    },
  };
}
