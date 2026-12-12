import { add, cross, distance, dot, fail, norm, scale, scope, sub, tuple, unit } from '../freeform/exact-input.js';

const clamp = (x, min, max) => Math.max(min, Math.min(max, x));
const wrap = t => t - Math.floor(t);
const railSamples = 512;
const fitTol = 1.5e-8;
const need = (ok, code, message) => { if (!ok) fail(code, message); };
const mix = (a, b, f) => add(scale(a, 1 - f), scale(b, f));

function rail(face, edge, reverse, closed, oc, hold) {
  const curve = hold(new oc.BRepAdaptor_Curve(edge.wrapped));
  const trim = hold(new oc.BRepAdaptor_Curve2d(edge.wrapped, face.wrapped));
  const surface = hold(new oc.BRepAdaptor_Surface(face.wrapped, false));
  const xyz = hold(new oc.gp_Pnt()), uv = hold(new oc.gp_Pnt2d());
  const dv = Array.from({ length: 5 }, () => hold(new oc.gp_Vec()));
  const lo = curve.FirstParameter(), size = curve.LastParameter() - lo;
  const trimLo = trim.FirstParameter(), trimSize = trim.LastParameter() - trimLo;
  need(Number.isFinite(size) && size > 0 && Number.isFinite(trimSize) && trimSize > 0,
    'E_EDGE', '补口边参数范围无效。');
  const native = t => reverse ? 1 - t : t;
  const normalized = t => closed ? wrap(t) : clamp(t, 0, 1);
  function rawPoint(t) {
    curve.D0(lo + size * native(t), xyz);
    return tuple(xyz);
  }
  const point = t => rawPoint(normalized(t));
  need((distance(rawPoint(0), rawPoint(1)) <= 1e-6) === closed,
    'E_ENDS', '选边的实际开闭状态与补面参考不一致。');
  function frame(t, pointOnRail, delta, order) {
    const order2 = order === 'G2';
    trim.D0(trimLo + trimSize * native(normalized(t)), uv);
    if (order2) surface.D2(uv.X(), uv.Y(), xyz, ...dv);
    else surface.D1(uv.X(), uv.Y(), xyz, dv[0], dv[1]);
    need(distance(pointOnRail, tuple(xyz)) <= 1e-6, 'E_EDGE', '原边与来源面的裁剪线参数不一致。');
    const a = tuple(dv[0]), b = tuple(dv[1]), det = cross(a, b)[2];
    need(Math.abs(det) > 1e-7 * norm(a) * norm(b), 'E_FOLD', '来源面接界处的 XY 投影不规则。');
    const [x, y] = delta;
    const u = (x * b[1] - y * b[0]) / det;
    const v = (y * a[0] - x * a[1]) / det;
    const first = add(scale(a, u), scale(b, v));
    let second = [0, 0, 0];
    if (order2) {
      const [uu, vv, mixed] = dv.slice(2).map(tuple);
      const q = add(add(scale(uu, u * u), scale(mixed, 2 * u * v)), scale(vv, v * v));
      const cu = (q[0] * b[1] - q[1] * b[0]) / det;
      const cv = (q[1] * a[0] - q[0] * a[1]) / det;
      second = [0, 0, q[2] - cu * a[2] - cv * b[2]];
    }
    return [[x, y, first[2]], second];
  }
  const lengths = [0];
  let previous = point(0);
  for (let i = 1; i <= railSamples; i++) {
    const next = point(i / railSamples);
    const step = distance(previous, next);
    need(step > 1e-10, 'E_EDGE', '补口边存在零长度参数段。');
    lengths.push(lengths.at(-1) + step);
    previous = next;
  }
  const length = lengths.at(-1);
  function arc(t) {
    const period = closed ? Math.floor(t) : 0;
    const index = normalized(t) * railSamples;
    const i = Math.min(Math.floor(index), railSamples - 1);
    return period + (lengths[i] + (index - i) * (lengths[i + 1] - lengths[i])) / length;
  }
  function parameter(f) {
    const period = closed ? Math.floor(f) : 0;
    const s = normalized(f) * length;
    let a = 0, b = railSamples;
    while (b - a > 1) {
      const m = (a + b) >> 1;
      if (lengths[m] > s) b = m;
      else a = m;
    }
    return period + (a + (s - lengths[a]) / (lengths[b] - lengths[a])) / railSamples;
  }
  function feature(t) {
    const f = arc(t), step = 1 / 96;
    const z = point(t), a = point(parameter(f - step)), b = point(parameter(f + step));
    const x = unit(sub(z, a)), y = unit(sub(b, z));
    const tangent = x && y ? unit(add(x, y)) : x ?? y;
    const turn = x && y ? sub(y, x) : [0, 0, 0];
    need(tangent, 'E_EDGE', '补口边切向不确定。');
    return { z, tangent, turn };
  }
  return { point, frame, arc, parameter, feature };
}

function pairCost(a, b, gapScale) {
  const d = Math.hypot(a.z[0] - b.z[0], a.z[1] - b.z[1]) / gapScale;
  return d * d + 0.35 * (1 - dot(a.tangent, b.tangent)) + 0.8 * distance(a.turn, b.turn) ** 2;
}

function anchorsFor(first, second, p, loop, gapScale) {
  const matches = p.matches ?? [];
  need(Array.isArray(matches) && matches.length <= 7, 'E_PARAMS', '匹配点须是最多七组参数对。');
  const anchors = [];
  for (const match of matches) {
    need(Array.isArray(match) && match.length === 2 && match.every(t => Number.isFinite(t) && t > 0 && t < 1),
      'E_PARAMS', '匹配点须使用两边的归一化内点参数。');
    let [a, b] = match;
    const last = anchors.at(-1);
    if (loop && last && b < last[1]) b += 1;
    need(!last || a > last[0] && b > last[1], 'E_INTERVAL', '匹配点须沿两条边递增。');
    anchors.push([a, b]);
  }
  if (!loop) return [[0, 0], ...anchors, [1, 1]];
  let start = 0, stop = 1;
  if (anchors.length) {
    start = anchors.at(-1)[1] - 1 + 1e-4;
    stop = anchors[0][1] - 1e-4;
    need(stop > start, 'E_INTERVAL', '闭环匹配点无法按选定方向绕行一圈。');
    start = second.arc(start);
    stop = second.arc(stop);
  }

  const samples = Array.from({ length: 32 }, (_, i) => first.feature(first.parameter(i / 32)));
  const score = f => samples.reduce((sum, a, i) =>
    sum + pairCost(a, second.feature(second.parameter(f + i / samples.length)), gapScale), 0);
  let best = start, cost = score(start);
  for (let i = 1; i <= 96; i++) {
    const f = start + (stop - start) * i / 96;
    const value = score(f);
    if (value < cost) { best = f; cost = value; }
  }
  let step = (stop - start) / 96;
  for (let i = 0; i < 17; i++, step /= 2) {
    for (const f of [best - step, best + step]) {
      if (anchors.length && (f < start || f > stop)) continue;
      const value = score(f);
      if (value < cost) { best = f; cost = value; }
    }
  }
  const phase = second.parameter(anchors.length ? best : wrap(best));
  return [[0, phase], ...anchors, [1, phase + 1]];
}

// Match ordered arc samples with a bounded step. Each explicit pair is a hard
// endpoint of its own optimization interval.
function optimize(first, second, a, b, gapScale) {
  const [a0, a1] = [first.arc(a[0]), first.arc(b[0])];
  const [b0, b1] = [second.arc(a[1]), second.arc(b[1])];
  const rows = Math.max(1, Math.ceil((a1 - a0) * 10 - 1e-10));
  const columns = rows * 12;
  const of = (lo, hi, i, n) => lo + (hi - lo) * i / n;
  const right = Array.from({ length: columns + 1 }, (_, j) =>
    second.feature(second.parameter(of(b0, b1, j, columns))));
  let costs = new Float64Array(columns + 1).fill(Infinity);
  const links = [];
  costs[0] = 0;
  for (let i = 1; i <= rows; i++) {
    const left = first.feature(first.parameter(of(a0, a1, i, rows)));
    const next = new Float64Array(columns + 1).fill(Infinity);
    const link = new Int16Array(columns + 1).fill(-1);
    const start = i === rows ? columns : 1, stop = i === rows ? columns : columns - 1;
    for (let j = start; j <= stop; j++) {
      const mismatch = pairCost(left, right[j], gapScale) + 0.20 * (j / columns - i / rows) ** 2;
      for (let step = 6; step <= 20 && j >= step; step++) {
        const cost = costs[j - step] + mismatch + 0.065 * ((step - 12) / 12) ** 2;
        if (cost < next[j]) { next[j] = cost; link[j] = j - step; }
      }
    }
    costs = next;
    links.push(link);
  }
  const values = [b];
  let j = columns;
  for (let i = rows - 1; i > 0; i--) {
    j = links[i][j];
    values.push([first.parameter(of(a0, a1, i, rows)), second.parameter(of(b0, b1, j, columns))]);
  }
  return values.reverse();
}

// Positive Bernstein derivative coefficients give a strictly increasing C2 map.
function correspondence(anchors, loop) {
  const spans = anchors.slice(1).map(([x, y], i) => {
    const h = x - anchors[i][0], speed = (y - anchors[i][1]) / h;
    need(h > 1e-5 && Number.isFinite(speed) && speed > 1e-5,
      'E_INTERVAL', '匹配参数过密或产生逆行。');
    return { h, speed };
  });
  const limited = (a, b) => Math.min(2 * a * b / (a + b), 1.2 * Math.min(a, b));
  const edge = loop ? limited(spans.at(-1).speed, spans[0].speed) : undefined;
  const pieces = spans.map(({ h, speed }, i) => {
    const d0 = i ? limited(spans[i - 1].speed, speed) : edge ?? speed;
    const d1 = i < spans.length - 1 ? limited(speed, spans[i + 1].speed) : edge ?? speed;
    const y0 = anchors[i][1], y1 = anchors[i + 1][1];
    return [y0, y0 + h * d0 / 5, y0 + 2 * h * d0 / 5, y1 - 2 * h * d1 / 5, y1 - h * d1 / 5, y1];
  });
  return t => {
    const period = loop ? Math.floor(t) : 0;
    const f = t - period;
    let i = 0;
    while (i < pieces.length - 1 && f >= anchors[i + 1][0]) i++;
    const v = (f - anchors[i][0]) / spans[i].h, r = 1 - v;
    const [a, b, c, d, e, g] = pieces[i];
    return period + a * r ** 5 + 5 * b * v * r ** 4 + 10 * c * v ** 2 * r ** 3
      + 10 * d * v ** 3 * r ** 2 + 5 * e * v ** 4 * r + g * v ** 5;
  };
}

function divisions(first, second, map, p, loop, matches) {
  const fixed = [0, ...matches.map(([t]) => t), ...(p.divisions ?? []), 1].sort((a, b) => a - b);
  const unique = fixed.filter((t, i) => !i || t !== fixed[i - 1]);
  need(unique.length <= 9 && unique.slice(1).every((t, i) => Number.isFinite(t) && t - unique[i] >= 0.01 - 1e-12),
    'E_INTERVAL', '分界与匹配点合计最多七个内点，相邻参数至少相差 0.01。');
  if (p.divisions) return unique;
  const density = [0];
  let prior, priorTangents;
  for (let i = 0; i <= 96; i++) {
    const t = i / 96;
    const a = first.feature(t), b = second.feature(map(t));
    if (prior) {
      const ds = Math.max(distance(a.z, prior[0]), distance(b.z, prior[1]));
      const gap = Math.hypot(b.z[0] - a.z[0], b.z[1] - a.z[1]);
      const turning = Math.max(distance(a.tangent, priorTangents[0]), distance(b.tangent, priorTangents[1]));
      density.push(density.at(-1) + ds / Math.max(0.1, gap) + 3 * turning);
    }
    prior = [a.z, b.z];
    priorTangents = [a.tangent, b.tangent];
  }
  const panels = Math.max(loop ? 4 : 2, Math.min(8, Math.ceil(density.at(-1) / 6)));
  for (let i = 1; i < panels && unique.length < 9; i++) {
    const at = density.findIndex(value => value >= density.at(-1) * i / panels) / 96;
    if (unique.every(t => Math.abs(t - at) >= 0.01)) unique.push(at);
  }
  return unique.sort((a, b) => a - b);
}
function controls(first, second, map, order) {
  return t => {
    const s = map(t);
    const a = first.point(t), b = second.point(s);
    if (order === 'G0') return [a, b];
    const delta = sub(b, a);
    const [d0, dd0] = first.frame(t, a, delta, order);
    const [d1, dd1] = second.frame(s, b, delta, order);
    if (order === 'G1') return [a, add(a, scale(d0, 1 / 3)), sub(b, scale(d1, 1 / 3)), b];
    return [a, add(a, scale(d0, 1 / 5)), add(add(a, scale(d0, 2 / 5)), scale(dd0, 1 / 20)),
      add(sub(b, scale(d1, 2 / 5)), scale(dd1, 1 / 20)), sub(b, scale(d1, 1 / 5)), b];
  };
}

// Each jet describes the entire transverse Bezier section and its longitudinal
// derivatives in the common t coordinate. Adjacent panels read the same jet.
function jetReader(profile, loop) {
  const memo = new Map();
  const h = 1 / 8192;
  const central = { step: [-2, -1, 0, 1, 2], d1: [1, -8, 0, 8, -1], d2: [-1, 16, -30, 16, -1] };
  const endpoint = { step: [0, 1, 2, 3, 4], d1: [-25, 48, -36, 16, -3], d2: [35, -104, 114, -56, 11] };
  return value => {
    const t = loop && value === 1 ? 0 : value;
    if (memo.has(t)) return memo.get(t);
    const centered = loop || (t >= 2 * h && t <= 1 - 2 * h);
    const direction = !centered && t > 0.5 ? -1 : 1;
    const stencil = centered ? central : endpoint;
    const point = profile(t);
    const points = stencil.step.map(i => i === 0 ? point : profile(t + i * h * direction));
    const differentiate = (coeffs, factor) => point.map((base, j) =>
      points.reduce((sum, row, i) => add(sum, scale(sub(row[j], base), coeffs[i])), [0, 0, 0]).map(x => x * factor));
    const result = { point, first: differentiate(stencil.d1, direction / (12 * h)),
      second: differentiate(stencil.d2, 1 / (12 * h * h)) };
    memo.set(t, result);
    return result;
  };
}

function bezier(a, b, size) {
  return a.point.map((p, j) => {
    const q = b.point[j], d = size / 5, dd = size * size / 20;
    return [p, add(p, scale(a.first[j], d)),
      add(add(p, scale(a.first[j], 2 * d)), scale(a.second[j], dd)),
      add(sub(q, scale(b.first[j], 2 * d)), scale(b.second[j], dd)),
      sub(q, scale(b.first[j], d)), q];
  });
}

function bezierPoint(control, t) {
  const r = 1 - t;
  const weights = [r ** 5, 5 * t * r ** 4, 10 * t ** 2 * r ** 3, 10 * t ** 3 * r ** 2, 5 * t ** 4 * r, t ** 5];
  return control.reduce((p, q, i) => add(p, scale(q, weights[i])), [0, 0, 0]);
}

function fitSpans(start, stop, breaks, profile, jet) {
  const sections = [start, ...breaks.filter(x => x > start + 1e-10 && x < stop - 1e-10), stop];
  const pieces = [];
  function fit(a, b, depth) {
    const h = b - a, net = bezier(jet(a), jet(b), h);
    let error = 0;
    for (const f of [0.125, 0.25, 0.375, 0.5, 0.625, 0.75, 0.875]) {
      const target = profile(a + h * f);
      for (let j = 0; j < net.length; j++) error = Math.max(error, distance(target[j], bezierPoint(net[j], f)));
    }
    if (error <= fitTol) {
      pieces.push({ stop: b, net, error });
      need(pieces.length <= 80, 'E_CAPACITY', '单片补面超出局部样条容量。');
    } else {
      need(depth < 12 && h > 2e-5, 'E_CURVE', '局部补面无法在保留原边的公差内重建。');
      const mid = (a + b) / 2;
      fit(a, mid, depth + 1);
      fit(mid, b, depth + 1);
    }
  }
  for (let i = 1; i < sections.length; i++) fit(sections[i - 1], sections[i], 0);
  return pieces;
}

function surfaceOf(pieces, start, stop, oc) {
  const local = scope(), hold = local.hold;
  let result;
  try {
    const rows = pieces[0].net.length, size = stop - start;
    const poles = hold(new oc.NCollection_Array2_gp_Pnt(1, rows, 1, 1 + 5 * pieces.length));
    const point = hold(new oc.gp_Pnt());
    for (let k = 0; k < pieces.length; k++) {
      for (const [i, row] of pieces[k].net.entries()) {
        for (let j = k ? 1 : 0; j < row.length; j++) {
          point.SetCoord(...row[j]);
          poles.SetValue(i + 1, 5 * k + j + 1, point);
        }
      }
    }
    const array = (Type, values) => {
      const data = hold(new Type(1, values.length));
      values.forEach((x, i) => data.SetValue(i + 1, x));
      return data;
    };
    const real = oc.NCollection_Array1_double, int = oc.NCollection_Array1_int;
    const vKnots = [0, ...pieces.slice(0, -1).map(piece => (piece.stop - start) / size), 1];
    result = new oc.Geom_BSplineSurface(poles, array(real, [0, 1]), array(real, vKnots),
      array(int, [rows, rows]), array(int, vKnots.map((_, i) => i && i < vKnots.length - 1 ? 5 : 6)),
      rows - 1, 5, false, false);
    // Bernstein pieces were built with identical second-order jets. Recover
    // their degree-5 C2 B-spline representation for native D2 evaluation.
    for (let i = 2; i < vKnots.length; i++) {
      need(result.RemoveVKnot(i, 3, 1e-10), 'E_CURVE', '局部样条未能恢复二阶连续结点。');
    }
    return result;
  } catch (error) {
    result?.delete();
    throw error;
  } finally {
    local.close();
  }
}

export function panelBridge(patch, sources, edges, p, loop, oc, own, g) {
  const local = scope(), hold = local.hold, panels = [];
  try {
    need(Array.isArray(sources) && sources.length === 2 && Array.isArray(edges) && edges.length === 2 &&
      sources.every(face => face?.wrapped) && edges.every(edge => edge?.wrapped) && typeof loop === 'boolean',
    'E_SOURCE', '补面需要两张来源面和对应的两条原边。');
    const order = p.continuity ?? 'G0';
    need(['G0', 'G1', 'G2'].includes(order), 'E_PARAMS', '补面连续性无效。');
    need(!Object.hasOwn(p, 'divisions') || Array.isArray(p.divisions) && p.divisions.length > 0 &&
      p.divisions.every((v, i, a) => Number.isFinite(v) && v > 0 && v < 1 && (!i || v > a[i - 1])),
    'E_INTERVAL', '分界须使用递增的归一化内点参数。');
    const [first, second] = sources.map((source, i) =>
      rail(source, edges[i], i === 1 && p.reverseSecond, loop, oc, hold));
    const reference = hold(new oc.gp_Pnt());
    // The supplied ruled patch is the orientation/reference check only.
    for (const i of [0, 1]) {
      patch.D0(i, 0, reference);
      need(distance((i ? second : first).point(0), tuple(reference)) <= 1e-6,
        'E_EDGE', '补面参考与原选边方向不一致。');
    }
    need(Number.isFinite(p.minGapMm) && Number.isFinite(p.maxGapMm) && p.minGapMm > 0 && p.maxGapMm > p.minGapMm,
      'E_PARAMS', '补面间距范围无效。');
    const gapScale = Math.sqrt(p.minGapMm * p.maxGapMm);
    const anchors = anchorsFor(first, second, p, loop, gapScale);
    const matches = anchors.slice(1, -1);
    const pairs = [anchors[0], ...anchors.slice(1).flatMap((b, i) =>
      optimize(first, second, anchors[i], b, gapScale))];
    const map = correspondence(pairs, loop);
    const bounds = divisions(first, second, map, p, loop, matches);
    const profile = controls(first, second, map, order);
    const jet = jetReader(profile, loop);
    const sections = bounds.map(t => {
      const parameter = map(t);
      return { parameter: t, endsMm: [first.point(t), second.point(parameter)],
        secondParameter: loop ? wrap(parameter) : parameter,
        ...(loop ? { secondUnwrappedParameter: parameter } : {}) };
    });
    let minGapMm = Infinity, maxGapMm = 0, fitErrorMm = 0;
    const gapStations = [...bounds, ...pairs.map(pair => pair[0]),
      ...Array.from({ length: 513 }, (_, i) => i / 512)];
    for (const t of gapStations) {
      const a = first.point(t), b = second.point(map(t));
      const gap = Math.hypot(a[0] - b[0], a[1] - b[1]);
      minGapMm = Math.min(minGapMm, gap);
      maxGapMm = Math.max(maxGapMm, gap);
    }
    need(minGapMm >= p.minGapMm - 1e-9 && maxGapMm <= p.maxGapMm + 1e-9,
      'E_GAP', '自适应配对后的投影间距超出允许范围。');
    const breaks = pairs.map(pair => pair[0]);
    const spans = [];
    for (let i = 1; i < bounds.length; i++) {
      const pieces = fitSpans(bounds[i - 1], bounds[i], breaks, profile, jet);
      panels.push(surfaceOf(pieces, bounds[i - 1], bounds[i], oc));
      fitErrorMm = Math.max(fitErrorMm, ...pieces.map(piece => piece.error));
      spans.push(pieces.length);
    }
    panels.forEach(own);
    return { bounds, sections, panels, spans, fitErrorMm, minGapMm, maxGapMm,
      correspondence: pairs, secondParameterAt: t => loop ? wrap(map(t)) : map(t) };
  } catch (error) {
    for (const panel of panels.reverse()) panel.delete();
    if (error?.code) throw error;
    fail('E_OCCT', error instanceof Error ? error.message : 'OCCT exception ' + String(error));
  } finally {
    local.close();
  }
}

