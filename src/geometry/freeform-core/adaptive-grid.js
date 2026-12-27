import { edgeKey } from '../../subd-catmark.js';

// A station on one side of a tensor product also runs to the opposite side.
// Follow only those ribbons, stopping at an exactly cubic boundary. A common
// symmetric station set works for both orientations and exchanged U/V axes.
export function refinementPlan(cage, regular, initialGrid, tolerance, refineEnds = false) {
  const divisions = initialGrid - 1;
  const groups = Array.from({ length: regular.length * 2 }, (_, i) => i);
  function root(i) {
    while (groups[i] !== i) i = groups[i];
    return i;
  }
  const axis = (fi, edge) => 2 * fi + cage.faces[fi].findIndex((v, i, f) => edgeKey(v, f[(i+1)%4]) === edge) % 2;
  for (const [edge, [a, b]] of cage.edgeFaces) {
    if (!regular[a] && !regular[b]) groups[root(axis(a, edge))] = root(axis(b, edge));
  }
  const marked = new Map();
  let positionTriggered=false;
  function insert(fi,direction,span,offset=.5) {
    const id = root(2 * fi + direction);
    const midpoint = (span + offset) / divisions;
    if (!marked.has(id)) marked.set(id, new Set());
    marked.get(id).add(midpoint).add(1 - midpoint);
  }
  function mark(fi, u, v, distance) {
    if (regular[fi] || distance <= tolerance / 2) return;
    positionTriggered=true;
    if(initialGrid>=17)return;
    for (const [direction, t] of [u, v].entries())insert(fi,direction,Math.floor(t*divisions));
  }
  // A cubic boundary derivative uses a neighborhood of the failing span.
  // Refine the same span on both sides, plus the transverse end spans
  // that control D1. Reflection makes the plan independent of seam direction.
  function markNormal(edge,t) {
    if(initialGrid>=17)return;
    for(const fi of cage.edgeFaces.get(edge)){
      if(regular[fi])continue;
      const tangent=axis(fi,edge)%2;
      const first=Math.max(0,Math.min(divisions-3,Math.floor(t*divisions)-1));
      for(let i=0;i<3;i++){
        insert(fi,tangent,first+i);
        insert(fi,1-tangent,i);
      }
      // Near a star the peak can fall between arc-length witnesses.
      // Reserve two slots for the quarter-span pair by the corner.
      if(refineEnds){
        if(first===0||first===divisions-3)insert(fi,tangent,0,.25);
        insert(fi,1-tangent,0,.25);
      }
    }
  }
  function stations() {
    const ticks = Array.from({ length: initialGrid }, (_, i) => i / divisions);
    const sets = new Map([...marked].map(([key, extra]) => {
      // Position marks can also request the central spans. Keep those in
      // preference to the optional quarter spans if the budget is full.
      if(ticks.length+extra.size>17){
        extra.delete(.25/divisions);
        extra.delete(1-.25/divisions);
      }
      return [key,[...ticks, ...extra].sort((a,b) => a-b)];
    }));
    return regular.map((patch, fi) => {
      if (patch) return null;
      const u = sets.get(root(fi * 2)), v = sets.get(root(fi * 2 + 1));
      return u || v ? [u ?? ticks, v ?? ticks] : null;
    });
  }
  return { mark, markNormal, stations, refineEnds, get positionTriggered(){return positionTriggered;} };
}

// Clamped cubic interpolation in the updated local parameters. Cache the
// inverse collocation matrix for each station sequence for this build only.
function interpolationAxis(ticks) {
  const n = ticks.length;
  if (n < 5 || n > 17) throw new Error('SubD interpolation axis exceeds its station budget');
  const internal = ticks.slice(2, -2).map((x,i) => (ticks[i+1] + x + ticks[i+3]) / 3);
  const knots = [0,0,0,0,...internal,1,1,1,1];
  function basis(t, i, degree) {
    if (!degree) return Number(knots[i] <= t && t < knots[i+1]);
    const left = knots[i+degree] - knots[i], right = knots[i+degree+1] - knots[i+1];
    return (left ? (t-knots[i]) * basis(t,i,degree-1) / left : 0) +
      (right ? (knots[i+degree+1]-t) * basis(t,i+1,degree-1) / right : 0);
  }
  const matrix = ticks.map((t, i) => [
    ...ticks.map((_, j) => t === 1 ? Number(j === n-1) : basis(t, j, 3)),
    ...ticks.map((_, j) => Number(i === j))
  ]);
  for (let col = 0; col < n; col++) {
    let pivot = col;
    for (let i = col+1; i < n; i++) if (Math.abs(matrix[i][col]) > Math.abs(matrix[pivot][col])) pivot = i;
    [matrix[pivot], matrix[col]] = [matrix[col], matrix[pivot]];
    const scale = matrix[col][col];
    if (Math.abs(scale) < 1e-12) throw new Error('Singular SubD adaptive interpolation');
    for (let j = col; j < 2*n; j++) matrix[col][j] /= scale;
    for (let i = 0; i < n; i++) if (i !== col) {
      const w = matrix[i][col];
      for (let j = col; j < 2*n; j++) matrix[i][j] -= w * matrix[col][j];
    }
  }
  const inverse = matrix.map(row => row.slice(n));
  const fit = points => inverse.map(row => {
    const p = [0,0,0];
    for (let j = 0; j < n; j++) for (let k = 0; k < 3; k++) p[k] += row[j] * points[j][k];
    return p;
  });
  return { knots, fit };
}

export function adaptivePatch(sampler, fi, [uTicks,vTicks], cache) {
  const axis = ticks => {
    const key = ticks.join(',');
    if (!cache.has(key)) cache.set(key, interpolationAxis(ticks));
    return cache.get(key);
  };
  const u = axis(uTicks), v = axis(vTicks);
  const columns = vTicks.map(t => u.fit(uTicks.map(s => sampler.limitVertex(fi, s, t))));
  const poles = uTicks.map((_, i) => v.fit(columns.map(column => column[i])));
  return { version: 1, poles, uDegree: 3, vDegree: 3, uKnots: u.knots, vKnots: v.knots };
}
