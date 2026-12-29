// Each grid line contributes all its unscaled second differences, including
// triples touching the perimeter. The energy is discrete, in squared mm.
function bendingEnergy(points, rows, cols, accumulate) {
  let energy = 0;
  function triple(a, b, c) {
    const diff = points[b].map((v, k) => (points[a][k] - v) + (points[c][k] - v));
    for (const d of diff) energy += d * d;
    accumulate?.(a, b, c, diff);
  }
  for (let i = 0; i < rows; i++) for (let j = 0; j < cols; j++) {
    const p = i * cols + j;
    if (i > 0 && i < rows - 1) triple(p - cols, p, p + cols);
    if (j > 0 && j < cols - 1) triple(p - 1, p, p + 1);
  }
  if (!Number.isFinite(energy)) throw new Error('fairCubic 二阶差分能量溢出');
  return energy;
}

// I + fairness D_free^T D_free is positive definite (at most 100 unknowns).
// Factor its lower triangle once for all three coordinate channels.
function solveCholesky(matrix, rhs) {
  const n = matrix.length;
  for (let i = 0; i < n; i++) {
    for (let j = 0; j <= i; j++) {
      let value = matrix[i][j];
      for (let k = 0; k < j; k++) value -= matrix[i][k] * matrix[j][k];
      if (i === j && !(value > 0)) throw new Error('fairCubic 修顺方程分解失败');
      matrix[i][j] = i === j ? Math.sqrt(value) : value / matrix[j][j];
    }
    for (let k = 0; k < 3; k++) {
      for (let j = 0; j < i; j++) rhs[i][k] -= matrix[i][j] * rhs[j][k];
      rhs[i][k] /= matrix[i][i];
    }
  }
  for (let i = n - 1; i >= 0; i--) for (let k = 0; k < 3; k++) {
    for (let j = i + 1; j < n; j++) rhs[i][k] -= matrix[j][i] * rhs[j][k];
    rhs[i][k] /= matrix[i][i];
  }
}

export function solveFairGrid(points, { fairness = 0.1, lockedNodes = [] } = {}) {
  if (!Number.isFinite(fairness) || fairness <= 0 || fairness > 100)
    throw new Error('fairness 必须为大于 0 且不超过 100 的有限数');
  const rows = points?.length, cols = points?.[0]?.length;
  if (!Array.isArray(points) || rows < 3 || rows > 12 || !Number.isInteger(cols) || cols < 3 || cols > 12)
    throw new Error('points 必须为 3–12 行、3–12 列的矩形点阵');
  if (!Array.isArray(lockedNodes) || lockedNodes.length > 32)
    throw new Error('lockedNodes 必须为最多 32 对零基行列索引');
  const locked = new Set();
  for (const [index, pair] of lockedNodes.entries()) {
    if (!Array.isArray(pair) || pair.length !== 2 || !Number.isInteger(pair[0]) || !Number.isInteger(pair[1]) ||
        pair[0] < 0 || pair[0] >= rows || pair[1] < 0 || pair[1] >= cols)
      throw new Error(`lockedNodes[${index}] 必须为点阵范围内的零基整数对 [行,列]`);
    const id = pair[0] * cols + pair[1];
    if (locked.has(id)) throw new Error(`lockedNodes[${index}] 锁点重复`);
    locked.add(id);
  }

  const samples = [], free = [];
  let count = 0;
  for (let i = 0; i < rows; i++) {
    if (!Array.isArray(points[i]) || points[i].length !== cols) throw new Error(`points[${i}] 列数不一致`);
    for (let j = 0; j < cols; j++) {
      const point = points[i][j];
      if (!Array.isArray(point) || point.length !== 3 || ![0, 1, 2].every(k => Number.isFinite(point[k])))
        throw new Error(`points[${i}][${j}] 必须为有限的 [x,y,z]`);
      const fixed = !i || !j || i === rows - 1 || j === cols - 1 || locked.has(i * cols + j);
      free.push(fixed ? -1 : count++);
      samples.push(point);
    }
  }

  // Solve for displacements, so fixed nodes have exactly zero displacement.
  // RHS = -fairness D_free^T D P uses the complete original grid P.
  const matrix = Array.from({ length: count }, (_, i) => {
    const row = new Float64Array(count);
    row[i] = 1;
    return row;
  });
  const delta = Array.from({ length: count }, () => [0, 0, 0]);
  const energyBefore = bendingEnergy(samples, rows, cols, (a, b, c, diff) => {
    const terms = [[free[a], 1], [free[b], -2], [free[c], 1]];
    for (const [i, w] of terms) {
      if (i < 0) continue;
      for (let k = 0; k < 3; k++) delta[i][k] -= fairness * w * diff[k];
      for (const [j, v] of terms) if (j >= 0) matrix[i][j] += fairness * w * v;
    }
  });
  solveCholesky(matrix, delta);
  const result = samples.map((point, p) => {
    const index = free[p];
    return index < 0 ? [...point] : point.map((v, k) => v + delta[index][k]);
  });
  const energyAfter = bendingEnergy(result, rows, cols);
  return {
    points: Array.from({ length: rows }, (_, i) => result.slice(i * cols, (i + 1) * cols)),
    energyBefore, energyAfter,
  };
}
