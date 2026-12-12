const CAPACITY = 16000;
const MIN_JACOBIAN = 1e-8;
const JOIN_TOL = 1e-6;
const ANGLE_LIMIT = 15;
const Z = [0, 0, 1];

const fail = (code, message) => { throw Object.assign(new Error(message), { code }); };
const need = (ok, code, message) => { if (!ok) fail(code, message); };
const tuple = p => [p.X(), p.Y(), p.Z()];
const add = (a, b) => a.map((x, i) => x + b[i]);
const sub = (a, b) => a.map((x, i) => x - b[i]);
const scale = (a, s) => a.map(x => x * s);
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a, b) => [
  a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]
];
const norm = a => Math.hypot(...a);
const unit = a => scale(a, 1 / norm(a));
const mix = (a, b, t) => a + (b - a) * t;

function axis(surface, letter) {
  const degree = surface[letter + 'Degree']();
  const count = surface['Nb' + letter + 'Poles']();
  const first = surface['First' + letter + 'KnotIndex']();
  const last = surface['Last' + letter + 'KnotIndex']();
  const breaks = [], knots = [];
  let clamped = !surface['Is' + letter + 'Periodic']() && first === 1 &&
    last === surface['Nb' + letter + 'Knots']();
  for (let i = first; i <= last; i++) {
    const value = surface[letter + 'Knot'](i);
    const multiplicity = surface[letter + 'Multiplicity'](i);
    if (i === first || i === last) clamped &&= multiplicity === degree + 1;
    breaks.push(value);
    for (let j = 0; j < multiplicity; j++) knots.push(value);
  }
  clamped &&= knots.length === count + degree + 1;
  need(breaks.length >= 2 && breaks.every((x, i) => Number.isFinite(x) && (!i || x > breaks[i - 1])),
    'E_CURVE', '光顺曲面结点或参数范围无效。');
  return { degree, count, breaks, knots, clamped };
}

function stations({ breaks }, density, perSpan) {
  const values = [breaks[0]];
  const length = breaks.at(-1) - breaks[0];
  for (let i = 1; i < breaks.length; i++) {
    const a = breaks[i - 1], b = breaks[i];
    const intervals = Math.max(perSpan, Math.ceil(density * (b - a) / length));
    for (let j = 1; j < intervals; j++) values.push(mix(a, b, j / intervals));
    values.push(b);
  }
  return values;
}

function evaluator(oc, hold) {
  const point = hold(new oc.gp_Pnt());
  const vectors = Array.from({ length: 5 }, () => hold(new oc.gp_Vec()));
  return {
    point(surface, u, v) {
      surface.D0(u, v, point);
      return tuple(point);
    },
    jet(surface, u, v) {
      surface.D2(u, v, point, ...vectors);
      const p = tuple(point);
      const [du, dv, duu, dvv, duv] = vectors.map(tuple);
      need([p, du, dv, duu, dvv, duv].every(a => a.every(Number.isFinite)),
        'E_CURVE', '光顺曲面的点或导数无效。');
      const jac = cross(du, dv);
      const jacLength = norm(jac);
      const immersion = jacLength / (norm(du) * norm(dv));
      if (!(immersion > MIN_JACOBIAN)) return { p, immersion: 0, jacLength };
      return { p, du, dv, duu, dvv, duv, jacLength, immersion, normal: scale(jac, 1 / jacLength) };
    }
  };
}

function grid(surface, u, v, evaluate) {
  return u.map(s => v.map(t => evaluate.jet(surface, s, t)));
}

function projectionFor(grids) {
  const normals = grids.map(g => g.flat().map(j => j.normal).filter(Boolean));
  const average = normals.reduce((sum, entries) => {
    if (!entries.length) return sum;
    const reference = entries[Math.floor(entries.length / 2)];
    return entries.reduce((acc, n) => add(acc, scale(n, dot(n, reference) < 0 ? -1 : 1)), sum);
  }, [0, 0, 0]);
  const axes = [Z, [1, 0, 0], [0, 1, 0], ...(norm(average) > 1e-9 ? [unit(average)] : [])];
  const scored = axes.map(direction => {
    let minimum = 1;
    for (const entries of normals) {
      const sign = Math.sign(dot(entries[Math.floor(entries.length / 2)] ?? Z, direction));
      for (const n of entries) minimum = Math.min(minimum, sign * dot(n, direction));
    }
    return { direction, minimum };
  });
  // Prefer the bridge pipeline's height direction when it has a healthy chart.
  return (scored[0].minimum >= 0.08 ? scored[0] :
    scored.reduce((best, trial) => trial.minimum > best.minimum ? trial : best)).direction;
}

function curvature(jet, orientation) {
  const normal = scale(jet.normal, orientation);
  const { du, dv, duu, dvv, duv, jacLength } = jet;
  const e = dot(du, du), f = dot(du, dv), g = dot(dv, dv);
  // Second fundamental form in the physical orthonormal frame along du.
  const a = dot(normal, duu) / e;
  const b = (dot(normal, duv) - f / e * dot(normal, duu)) / jacLength;
  const c = (dot(normal, dvv) * e - 2 * f * dot(normal, duv) + f * f / e * dot(normal, duu)) /
    (jacLength * jacLength);
  return { u: a, v: dot(normal, dvv) / g, peak: Math.abs((a + c) / 2) + Math.hypot((a - c) / 2, b) };
}

function gridMetrics(grids, direction) {
  const stats = {
    samples: 0, singularSamples: 0, reversedProjectionSamples: 0, foldedTriangles: 0, minImmersionSine: 1,
    minProjectionCosine: 1, maxAbsPrincipalCurvaturePerMm: 0,
    maxAbsCrossCurvaturePerMm: 0, maxNormalTurnDeg: 0, minHeightMm: Infinity, maxHeightMm: -Infinity,
    maxSectionPeakValleyMm: 0, maxInteriorSectionExtremumMm: 0,
    curvatureVariationRmsPerMm2: 0
  };
  let variation = 0, weight = 0;
  for (const g of grids) {
    const center = g[Math.floor(g.length / 2)][Math.floor(g[0].length / 2)];
    const orientation = Math.sign(dot(center.normal ?? direction, direction)) || 1;
    const k = g.map(row => row.map(j => j.normal ? curvature(j, orientation) : null));
    const h = g.map(row => row.map(j => dot(j.p, direction)));
    for (let i = 0; i < g.length; i++) for (let j = 0; j < g[i].length; j++) {
      const p = g[i][j], c = k[i][j];
      stats.samples++;
      stats.minImmersionSine = Math.min(stats.minImmersionSine, p.immersion);
      stats.minHeightMm = Math.min(stats.minHeightMm, h[i][j]);
      stats.maxHeightMm = Math.max(stats.maxHeightMm, h[i][j]);
      if (!c) { stats.singularSamples++; continue; }
      const cosine = orientation * dot(p.normal, direction);
      stats.minProjectionCosine = Math.min(stats.minProjectionCosine, cosine);
      if (cosine <= MIN_JACOBIAN) stats.reversedProjectionSamples++;
      stats.maxAbsPrincipalCurvaturePerMm = Math.max(stats.maxAbsPrincipalCurvaturePerMm, c.peak);
      stats.maxAbsCrossCurvaturePerMm = Math.max(stats.maxAbsCrossCurvaturePerMm, Math.abs(c.u));
      for (const [ii, jj] of [[i + 1, j], [i, j + 1]]) {
        const q = g[ii]?.[jj], d = k[ii]?.[jj];
        if (!d) continue;
        const length = norm(sub(p.p, q.p));
        if (length < 1e-10) continue;
        // Both section curvature components contribute along both grid directions.
        variation += ((c.u - d.u) ** 2 + (c.v - d.v) ** 2) / length;
        weight += 2 * length;
        stats.maxNormalTurnDeg = Math.max(stats.maxNormalTurnDeg, normalAngle(p.normal, q.normal));
      }
    }
    for (let i = 1; i < g.length; i++) for (let j = 1; j < g[0].length; j++) {
      const a = g[i - 1][j - 1].p, b = g[i][j - 1].p, c = g[i - 1][j].p, d = g[i][j].p;
      if (orientation * dot(cross(sub(b, a), sub(c, a)), direction) <= 0) stats.foldedTriangles++;
      if (orientation * dot(cross(sub(c, d), sub(b, d)), direction) <= 0) stats.foldedTriangles++;
    }
    for (const profile of [...h, ...h[0].map((_, j) => h.map(row => row[j]))]) {
      const low = Math.min(...profile), high = Math.max(...profile);
      stats.maxSectionPeakValleyMm = Math.max(stats.maxSectionPeakValleyMm, high - low);
      stats.maxInteriorSectionExtremumMm = Math.max(stats.maxInteriorSectionExtremumMm,
        high - Math.max(profile[0], profile.at(-1)), Math.min(profile[0], profile.at(-1)) - low);
    }
  }
  stats.curvatureVariationRmsPerMm2 = weight ? Math.sqrt(variation / weight) : 0;
  stats.peakValleyMm = stats.maxHeightMm - stats.minHeightMm;
  return stats;
}

function normalAngle(a, b) {
  return Math.atan2(norm(cross(a, b)), dot(a, b)) * 180 / Math.PI;
}

// Local nonzero basis jets by recurrence. Multiplication and differentiation
// are performed on the exact knot vector, including repeated knots.
function basis({ degree, count, knots }, t) {
  let span = count - 1;
  if (t < knots[count]) {
    let lo = degree, hi = count;
    while (hi - lo > 1) {
      const m = (lo + hi) >> 1;
      if (t < knots[m]) hi = m; else lo = m;
    }
    span = lo;
  }
  let prev = [[1, 0, 0]];
  for (let d = 1; d <= degree; d++) {
    const next = [];
    for (let k = 0; k <= d; k++) {
      const i = span - d + k, a = knots[i + d] - knots[i], b = knots[i + d + 1] - knots[i + 1];
      const left = prev[k - 1], right = prev[k];
      const result = [0, 0, 0];
      if (left && a > 0) {
        const w = (t - knots[i]) / a;
        result[0] += w * left[0];
        result[1] += w * left[1] + left[0] / a;
        result[2] += w * left[2] + 2 * left[1] / a;
      }
      if (right && b > 0) {
        const w = (knots[i + d + 1] - t) / b;
        result[0] += w * right[0];
        result[1] += w * right[1] - right[0] / b;
        result[2] += w * right[2] - 2 * right[1] / b;
      }
      next.push(result);
    }
    prev = next;
  }
  return prev.map((derivatives, i) => [span - degree + i, derivatives]);
}

function sensitivities(net, uBasis, vBasis, jet, direction, orientation) {
  const sums = [0, 0, 0, 0, 0], free = [];
  for (const [i, a] of uBasis) for (const [j, b] of vBasis) {
    const { weight, id } = net[i][j];
    const wn = [a[0] * b[0], a[1] * b[0], a[0] * b[1], a[2] * b[0], a[0] * b[2]]
      .map(x => x * weight);
    wn.forEach((x, k) => { sums[k] += x; });
    if (id >= 0) free.push([id, wn]);
  }
  const { du, dv, duu, dvv, jacLength } = jet;
  const oriented = scale(jet.normal, orientation), nd = dot(oriented, direction);
  const dualU = scale(cross(dv, jet.normal), 1 / jacLength);
  const dualV = scale(cross(jet.normal, du), 1 / jacLength);
  const formulas = [[du, duu], [dv, dvv]].map(([t, tt], k) => {
    const speed2 = dot(t, t), bend = dot(oriented, tt) / speed2;
    return { value: bend, gradient: [
      -nd * dot(dualU, tt) / speed2 - (k === 0 ? 2 * bend * dot(t, direction) / speed2 : 0),
      -nd * dot(dualV, tt) / speed2 - (k === 1 ? 2 * bend * dot(t, direction) / speed2 : 0),
      nd / speed2
    ], terms: [] };
  });
  for (const [id, [f, fu, fv, fuu, fvv]] of free) {
    const [w, wu, wv, wuu, wvv] = sums;
    const r = f / w, ru = (fu - r * wu) / w, rv = (fv - r * wv) / w;
    const ruu = (fuu - 2 * ru * wu - r * wuu) / w, rvv = (fvv - 2 * rv * wv - r * wvv) / w;
    for (const [k, rkk] of [ruu, rvv].entries()) {
      const value = dot(formulas[k].gradient, [ru, rv, rkk]);
      if (value) formulas[k].terms.push([id, value]);
    }
  }
  return formulas;
}

function makeNet(surface, u, v, free) {
  return Array.from({ length: u.count }, (_, i) => Array.from({ length: v.count }, (_, j) => {
    const weight = surface.Weight(i + 1, j + 1);
    need(Number.isFinite(weight) && weight > 0, 'E_CURVE', '光顺需要有限正权重。');
    if (i < 3 || i >= u.count - 3 || j < 3 || j >= v.count - 3) return { weight, id: -1 };
    const pole = surface.Pole(i + 1, j + 1);
    try {
      const id = free.length;
      free.push({ surface, i: i + 1, j: j + 1, point: tuple(pole) });
      return { weight, id };
    } finally { pole.delete(); }
  }));
}

function objectiveRow(rows, samples, factors, weight) {
  const terms = new Map();
  let value = 0;
  samples.forEach((sample, i) => {
    const factor = factors[i] * weight;
    value += factor * sample.value;
    for (const [id, c] of sample.terms) terms.set(id, (terms.get(id) ?? 0) + factor * c);
  });
  if (terms.size) rows.push({ value, terms: [...terms] });
}

function solve(rows, count) {
  const rhs = new Float64Array(count), diagonal = new Float64Array(count);
  for (const { terms, value } of rows) for (const [i, a] of terms) {
    rhs[i] -= a * value;
    diagonal[i] += a * a;
  }
  // Scale the small Tikhonov penalty to each control's physical leverage.
  const penalty = diagonal.map(d => Math.max(d * 0.001, 1e-20));
  const x = new Float64Array(count), r = rhs.slice();
  const p = r.map((v, i) => v / (diagonal[i] + penalty[i]));
  const hp = new Float64Array(count);
  const sum = (a, b) => a.reduce((s, v, i) => s + v * b[i], 0);
  let state = sum(r, p);
  const target = state * 1e-12;
  for (let iteration = 0; iteration < 240 && state > target; iteration++) {
    for (let i = 0; i < count; i++) hp[i] = penalty[i] * p[i];
    for (const { terms } of rows) {
      let value = 0;
      for (const [i, a] of terms) value += a * p[i];
      for (const [i, a] of terms) hp[i] += a * value;
    }
    const step = state / sum(p, hp);
    if (!Number.isFinite(step)) break;
    for (let i = 0; i < count; i++) { x[i] += step * p[i]; r[i] -= step * hp[i]; }
    const next = r.reduce((s, v, i) => s + v * v / (diagonal[i] + penalty[i]), 0);
    for (let i = 0; i < count; i++) p[i] = r[i] / (diagonal[i] + penalty[i]) + next / state * p[i];
    state = next;
  }
  return x;
}
const borderParameter = (data, side, t, inset = 0) => {
  const acrossU = side < 2;
  const a = side % 2 ? 1 - inset : inset;
  const u = data.u.breaks, v = data.v.breaks;
  return [mix(u[0], u.at(-1), acrossU ? a : t), mix(v[0], v.at(-1), acrossU ? t : a)];
};

function findJoins(models, evaluate) {
  const stations = [0, 0.125, 0.25, 0.375, 0.5, 0.625, 0.75, 0.875, 1];
  const borders = models.flatMap((model, patch) => Array.from({ length: 4 }, (_, side) => ({
    patch, side, points: stations.map(t => evaluate.point(model.source, ...borderParameter(model, side, t)))
  })));
  const joins = [];
  for (const [i, a] of borders.entries()) for (const b of borders.slice(i + 1)) {
    if (a.patch === b.patch && (a.side >> 1) !== (b.side >> 1)) continue;
    for (const reversed of [false, true]) {
      const match = a.points.every((p, k) => norm(sub(p, b.points[reversed ? stations.length - 1 - k : k])) <= JOIN_TOL);
      if (match) { joins.push({ a, b, reversed }); break; }
    }
  }
  return joins;
}

function seamAudit(models, joins, evaluate, field, continuity) {
  const stats = { joins: joins.length, samples: 0, singularSamples: 0, maxGapMm: 0,
    maxNormalAngleDeg: 0, maxCurvatureDifferencePerMm: 0, passes: true };
  for (const { a, b, reversed } of joins) for (let i = 0; i <= 32; i++) {
    const t = i / 32;
    const p = evaluate.jet(models[a.patch][field], ...borderParameter(models[a.patch], a.side, t));
    const q = evaluate.jet(models[b.patch][field], ...borderParameter(models[b.patch], b.side, reversed ? 1 - t : t));
    stats.samples++;
    stats.maxGapMm = Math.max(stats.maxGapMm, norm(sub(p.p, q.p)));
    if (!p.normal || !q.normal) { stats.singularSamples++; continue; }
    const aligned = dot(p.normal, q.normal) < 0 ? scale(q.normal, -1) : q.normal;
    stats.maxNormalAngleDeg = Math.max(stats.maxNormalAngleDeg, normalAngle(p.normal, aligned));
    const x = unit(p.du), y = cross(p.normal, x);
    const form = ({ du, dv, duu, duv, dvv, normal, jacLength }, n, d) => {
      const u = dot(d, cross(dv, normal)) / jacLength;
      const v = dot(d, cross(normal, du)) / jacLength;
      return dot(n, duu) * u ** 2 + 2 * dot(n, duv) * u * v + dot(n, dvv) * v ** 2;
    };
    const error = d => form(p, p.normal, d) - form(q, aligned, d);
    const xx = error(x), yy = error(y), xy = (error(add(x, y)) - xx - yy) / 2;
    stats.maxCurvatureDifferencePerMm = Math.max(stats.maxCurvatureDifferencePerMm,
      Math.abs((xx + yy) / 2) + Math.hypot((xx - yy) / 2, xy));
  }
  stats.passes = !stats.singularSamples && stats.maxGapMm <= 1e-5 && stats.maxNormalAngleDeg <= 0.05 &&
    (continuity === 'G1' || stats.maxCurvatureDifferencePerMm <= 0.001);
  return stats;
}

function optimizeNet(models, joins, direction, evaluate, free) {
  const rows = [];
  for (const model of models) {
    const { candidate, u, v } = model;
    const us = stations(u, 18, 2), vs = stations(v, 20, 2);
    const ub = us.map(t => basis(u, t)), vb = vs.map(t => basis(v, t));
    const jets = grid(candidate, us, vs, evaluate);
    if (jets.some(row => row.some(j => !j.normal))) return null;
    model.net = makeNet(candidate, u, v, free);
    model.orientation = Math.sign(dot(jets[Math.floor(us.length / 2)][Math.floor(vs.length / 2)].normal, direction));
    const k = jets.map((line, i) => line.map((jet, j) =>
      sensitivities(model.net, ub[i], vb[j], jet, direction, model.orientation)));
    // Physical arclength weights penalize rapid curvature swings and an
    // area term controls the absolute size of the bends in both directions.
    for (let i = 0; i < us.length; i++) for (let j = 0; j < vs.length; j++) {
      const p = jets[i][j];
      const du = (us[Math.min(i + 1, us.length - 1)] - us[Math.max(0, i - 1)]) / 2;
      const dv = (vs[Math.min(j + 1, vs.length - 1)] - vs[Math.max(0, j - 1)]) / 2;
      const w = Math.sqrt(p.jacLength * du * dv);
      const peakWeight = Math.sqrt(1 + k[i][j][0].value ** 2 + k[i][j][1].value ** 2);
      for (const component of k[i][j]) objectiveRow(rows, [component], [1], w * 1.5 * peakWeight);
      for (const [ii, jj, width] of [[i + 1, j, norm(p.dv) * dv], [i, j + 1, norm(p.du) * du]]) {
        const q = jets[ii]?.[jj];
        if (!q) continue;
        const length = norm(sub(q.p, p.p));
        if (length < 1e-10) continue;
        for (let d = 0; d < 2; d++) {
          objectiveRow(rows, [k[i][j][d], k[ii][jj][d]], [-1, 1], Math.sqrt(width / length));
        }
      }
    }
  }
  const localRows = rows.length;
  for (const { a, b, reversed } of joins) {
    // This stencil crosses the joint and couples free controls on both sides.
    // It matches slopes of normal curvature in physical distance off the seam.
    for (let j = 1; j < 12; j++) {
      const t = j / 12;
      const samples = [a, b].map(({ patch, side }, index) => {
        const model = models[patch];
        const tau = index && reversed ? 1 - t : t;
        const seam = evaluate.jet(model.candidate, ...borderParameter(model, side, tau));
        const uv = borderParameter(model, side, tau, 0.16);
        const inside = evaluate.jet(model.candidate, ...uv);
        const component = side < 2 ? 0 : 1;
        const off = sensitivities(model.net, basis(model.u, uv[0]), basis(model.v, uv[1]),
          inside, direction, model.orientation)[component];
        const edge = { value: curvature(seam, model.orientation)[component ? 'v' : 'u'], terms: [] };
        const d = Math.max(norm(sub(seam.p, inside.p)), 1e-8);
        return { off, edge, d };
      });
      const [p, q] = samples;
      objectiveRow(rows, [p.off, p.edge, q.off, q.edge], [1 / p.d, -1 / p.d, 1 / q.d, -1 / q.d],
        Math.sqrt((p.d + q.d) * 0.5) * 0.45);
    }
  }
  return { rows, couplingRows: rows.length - localRows };
}

function projectedOverlap(models, joins, evaluate, direction, field) {
  const xAxis = unit(cross(direction, Math.abs(direction[2]) > 0.9 ? [0, 1, 0] : Z));
  const yAxis = cross(direction, xAxis);
  const project = p => [dot(p, xAxis), dot(p, yAxis)];
  const boundary = models.map((model, index) => {
    const borders = Array.from({ length: 4 }, (_, side) => {
      const breaks = (side < 2 ? model.v : model.u).breaks;
      const first = breaks[0], length = breaks.at(-1) - first;
      return stations({ breaks: breaks.map(t => (t - first) / length) }, 32, 3);
    });
    return { index, borders };
  });
  // Sample both sides of recognized joints at matching physical stations.
  for (const { a, b, reversed } of joins) {
    const left = boundary[a.patch].borders[a.side], right = boundary[b.patch].borders[b.side];
    const aligned = [...left, ...right.map(t => reversed ? 1 - t : t)].sort((x, y) => x - y)
      .filter((t, i, arr) => !i || t - arr[i - 1] > 1e-12);
    boundary[a.patch].borders[a.side] = aligned;
    boundary[b.patch].borders[b.side] = reversed ? aligned.map(t => 1 - t).reverse() : aligned;
  }
  const polygons = boundary.map(({ index, borders }) => {
    const model = models[index], surface = model[field];
    const points = [2, 1, 3, 0].flatMap((side, i) => {
      const samples = borders[side].map(t => project(evaluate.point(surface, ...borderParameter(model, side, t))));
      if (i >= 2) samples.reverse();
      return samples.slice(0, -1);
    });
    const interior = Array.from({ length: 5 }, (_, i) => Array.from({ length: 5 }, (_, j) =>
      project(evaluate.point(surface, ...borderParameter(model, 0, (j + 1) / 6, (i + 1) / 6))))).flat();
    const segments = points.map((a, i) => [a, points[(i + 1) % points.length]]);
    return { points, segments, interior };
  });
  const determinant = (a, b, p) => (b[0] - a[0]) * (p[1] - a[1]) - (b[1] - a[1]) * (p[0] - a[0]);
  const side = (a, b, p) => {
    const area = determinant(a, b, p);
    const tolerance = JOIN_TOL * Math.hypot(b[0] - a[0], b[1] - a[1]);
    return Math.abs(area) <= tolerance ? 0 : Math.sign(area);
  };
  const on = (p, a, b) => side(a, b, p) === 0 && p.every((x, i) =>
    Math.min(a[i], b[i]) - JOIN_TOL <= x && x <= Math.max(a[i], b[i]) + JOIN_TOL);
  const winding = (p, segments) => {
    let count = 0;
    for (const [a, b] of segments) {
      if (on(p, a, b)) return 0;
      if (a[1] <= p[1] && b[1] > p[1] && side(a, b, p) > 0) count++;
      if (a[1] > p[1] && b[1] <= p[1] && side(a, b, p) < 0) count--;
    }
    return count;
  };
  const multiplyCoveredSamples = polygons.reduce((sum, a) => sum +
    a.interior.filter(p => Math.abs(winding(p, a.segments)) > 1).length, 0);
  let properCrossings = 0, overlaps = 0;
  for (const [i, a] of polygons.entries()) for (let j = i; j < polygons.length; j++) {
    const b = polygons[j];
    for (const [k, [p, q]] of a.segments.entries()) for (let l = i === j ? k + 1 : 0; l < b.segments.length; l++) {
      const [r, s] = b.segments[l];
      if (side(p, q, r) * side(p, q, s) < 0 && side(r, s, p) * side(r, s, q) < 0) properCrossings++;
    }
    if (i !== j && ([...a.interior, ...a.points].some(p => winding(p, b.segments) !== 0) ||
      [...b.interior, ...b.points].some(p => winding(p, a.segments) !== 0))) overlaps++;
  }
  return { method: 'sampled-projected-boundaries-and-jacobians', properCrossings, overlaps, multiplyCoveredSamples,
    boundarySegments: polygons.reduce((n, p) => n + p.segments.length, 0) };
}

function measureChange(models, before, after) {
  const stats = { sampledDriftMm: 0, maxNormalChangeDeg: 0, maxBoundaryPositionDeltaMm: 0,
    maxBoundaryNormalizedD1DeltaMm: 0, maxBoundaryNormalizedD2DeltaMm: 0 };
  for (const [k, original] of before.entries()) {
    const next = after[k], model = models[k];
    const u = model.u.breaks.at(-1) - model.u.breaks[0], v = model.v.breaks.at(-1) - model.v.breaks[0];
    for (const [i, row] of original.entries()) for (const [j, a] of row.entries()) {
      const b = next[i][j], drift = norm(sub(a.p, b.p));
      stats.sampledDriftMm = Math.max(stats.sampledDriftMm, drift);
      if (a.normal && b.normal) stats.maxNormalChangeDeg = Math.max(stats.maxNormalChangeDeg, normalAngle(a.normal, b.normal));
      if (i && j && i < original.length - 1 && j < row.length - 1) continue;
      stats.maxBoundaryPositionDeltaMm = Math.max(stats.maxBoundaryPositionDeltaMm, drift);
      if (!a.normal || !b.normal) continue;
      for (const [name, s] of [['du', u], ['dv', v]]) {
        stats.maxBoundaryNormalizedD1DeltaMm = Math.max(stats.maxBoundaryNormalizedD1DeltaMm, norm(sub(a[name], b[name])) * s);
      }
      for (const [name, s] of [['duu', u * u], ['duv', u * v], ['dvv', v * v]]) {
        stats.maxBoundaryNormalizedD2DeltaMm = Math.max(stats.maxBoundaryNormalizedD2DeltaMm, norm(sub(a[name], b[name])) * s);
      }
    }
  }
  return stats;
}

function applyPoles(edits, point, direction, ratio, originalFor) {
  for (const edit of edits) {
    const surface = originalFor?.get(edit.surface) ?? edit.surface;
    point.SetCoord(...add(edit.point, scale(direction, edit.distance * ratio)));
    surface.SetPole(edit.i, edit.j, point);
  }
}

function audit(models, grids, joins, evaluate, direction, field, continuity) {
  const quality = gridMetrics(grids, direction);
  const intersection = projectedOverlap(models, joins, evaluate, direction, field);
  const regular = !quality.singularSamples && !quality.reversedProjectionSamples && !quality.foldedTriangles;
  quality.selfIntersection = { ...intersection, status: intersection.properCrossings || intersection.overlaps || intersection.multiplyCoveredSamples
    ? 'possible-overlap' : regular ? 'clear-at-samples' : 'inconclusive' };
  quality.sharedSeams = seamAudit(models, joins, evaluate, field, continuity);
  return quality;
}

function acceptable(before, after, drift, limit) {
  if (after.selfIntersection.status !== 'clear-at-samples' ||
    after.minProjectionCosine < before.minProjectionCosine * 0.75) return 'fold-or-overlap';
  if (!after.sharedSeams.passes) return 'seam-continuity';
  if (drift.sampledDriftMm > limit || drift.maxBoundaryPositionDeltaMm > 1e-8 ||
    drift.maxBoundaryNormalizedD1DeltaMm > 1e-7 || drift.maxBoundaryNormalizedD2DeltaMm > 1e-6) return 'drift-or-boundary';
  if (drift.maxNormalChangeDeg > ANGLE_LIMIT ||
    after.maxInteriorSectionExtremumMm > before.maxInteriorSectionExtremumMm + Math.max(1e-7, limit * 0.1)) {
    return 'shape-change';
  }
  if (after.curvatureVariationRmsPerMm2 >= before.curvatureVariationRmsPerMm2 * 0.995 ||
    after.maxAbsPrincipalCurvaturePerMm > before.maxAbsPrincipalCurvaturePerMm * 1.005 + 1e-8 ||
    after.maxNormalTurnDeg > before.maxNormalTurnDeg * 1.05 + 1e-6) return 'no-net-improvement';
  return null;
}

/**
 * Audit or fair the generated bridge surfaces in place, before B-rep face
 * construction. Each surface remains caller-owned. The temporary OCCT
 * handles are disposed here, independently of the caller's ownership scope.
 */
export function fairBridge(patches, options, oc, own) {
  const { mode, maxDriftMm, continuity } = options ?? {};
  need(['audit', 'optimize'].includes(mode) && ['G1', 'G2'].includes(continuity) &&
    Number.isFinite(maxDriftMm) && maxDriftMm >= 0, 'E_PARAMS', '光顺选项无效。');
  need(oc?.Geom_BSplineSurface && typeof own === 'function', 'E_RUNTIME', '需要已初始化的 OCCT 与调用方资源范围。');
  need(Array.isArray(patches) && patches.length > 0 && [...patches].every(p => p instanceof oc.Geom_BSplineSurface),
    'E_SOURCE', '光顺需要生成的 B 样条补面数组。');
  need(patches.length <= 16, 'E_CAPACITY', '光顺补面数量超过 16。');
  need(patches.every((p, i) => patches.slice(0, i).every(q => p !== q && !p.isAliasOf?.(q))),
    'E_SOURCE', '光顺补面不能重复。');
  const owned = [];
  const hold = value => { owned.push(value); return value; };
  try {
    const evaluate = evaluator(oc, hold);
    const models = patches.map(source => {
      const u = axis(source, 'U'), v = axis(source, 'V');
      need(u.degree <= 14 && v.degree <= 14 && u.count * v.count <= CAPACITY,
        'E_CAPACITY', '补面曲面次数或控制点超过光顺容量。');
      return { source, u, v, us: stations(u, 38, 3), vs: stations(v, 40, 3) };
    });
    need(models.reduce((sum, m) => sum + m.us.length * m.vs.length, 0) <= CAPACITY * 2,
      'E_CAPACITY', '光顺采样网超过容量。');
    const beforeGrid = models.map(m => grid(m.source, m.us, m.vs, evaluate));
    const direction = options.projectionAxis ?? projectionFor(beforeGrid);
    const joins = findJoins(models, evaluate);
    const before = audit(models, beforeGrid, joins, evaluate, direction, 'source', continuity);
    const report = { mode, continuity, applied: false, before, after: before, maxDriftMm,
      sampledDriftMm: 0, driftUpperBoundMm: 0, sampledOnly: true, projectionDirection: direction,
      patchCount: patches.length, joins: joins.map(({ a, b, reversed }) =>
        ({ patches: [a.patch, b.patch], sides: [a.side, b.side], reversed })) };
    const keep = reason => ({ ...report, reason });
    if (mode === 'audit') return keep('audit');
    if (!maxDriftMm) return keep('zero-drift-budget');
    if (before.selfIntersection.status !== 'clear-at-samples') return keep('unsafe-baseline');
    if (!before.sharedSeams.passes) return keep('seam-continuity');
    if (models.some(m => !m.u.clamped || !m.v.clamped || m.source.HasEvalRepresentation?.())) {
      return keep('unsupported-representation');
    }
    for (const model of models) {
      model.candidate = hold(new oc.Geom_BSplineSurface(model.source));
      // Three fixed strips leave three free rows at degree eight, the bridge edge limit.
      model.candidate.IncreaseDegree(Math.max(model.u.degree, 8), Math.max(model.v.degree, 8));
      model.u = axis(model.candidate, 'U');
      model.v = axis(model.candidate, 'V');
    }
    need(models.reduce((sum, m) => sum + m.u.count * m.v.count, 0) <= CAPACITY,
      'E_CAPACITY', '升阶后的控制网超过光顺容量。');
    const free = [];
    const objective = optimizeNet(models, joins, direction, evaluate, free);
    if (!objective) return keep('unsafe-solve-chart');
    const { rows, couplingRows } = objective;
    const active = solve(rows, free.length);
    let largest = 0;
    for (const [i, edit] of free.entries()) {
      edit.distance = active[i];
      largest = Math.max(largest, Math.abs(edit.distance));
    }
    need(Number.isFinite(largest), 'E_CURVE', '光顺求解得到非有限控制点位移。');
    if (largest <= 1e-10) return keep('no-net-improvement');
    const ratio = Math.min(1, maxDriftMm * 0.999999 / largest);
    const point = hold(new oc.gp_Pnt());
    applyPoles(free, point, direction, ratio);
    const afterGrid = models.map(m => grid(m.candidate, m.us, m.vs, evaluate));
    const after = audit(models, afterGrid, joins, evaluate, direction, 'candidate', continuity);
    const measured = measureChange(models, beforeGrid, afterGrid);
    const failure = acceptable(before, after, measured, maxDriftMm);
    const driftUpperBoundMm = largest * ratio;
    const trial = { after, ...measured, driftUpperBoundMm, couplingRows, freePoles: free.length };
    if (failure) return { ...keep(failure), candidate: trial };
    // All geometric gates ran on copies. Exact elevation is deterministic;
    // restoring the old elevated poles also restores geometry if a write fails.
    const originals = new Map(models.map(m => [m.candidate, m.source]));
    for (const { source, u, v } of models) source.IncreaseDegree(u.degree, v.degree);
    try {
      applyPoles(free, point, direction, ratio, originals);
    } catch (error) {
      applyPoles(free, point, direction, 0, originals);
      throw error;
    }
    return { ...report, ...trial, applied: true, reason: 'improved' };
  } catch (error) {
    if (error?.code) throw error;
    fail('E_OCCT', error instanceof Error ? error.message : 'OCCT exception ' + String(error));
  } finally {
    for (const value of owned.reverse()) value.delete();
  }
}



