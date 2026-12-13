// Display-only spatial patches let the renderer cull offscreen triangles while
// sharing the original positions and smooth normals at every camera angle.
export function createDisplayPatches(positions, indices, {threshold = 200_000} = {}) {
  if (indices.length / 3 < threshold) return null;
  const min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < positions.length; i++) {
    const axis = i % 3;
    min[axis] = Math.min(min[axis], positions[i]);
    max[axis] = Math.max(max[axis], positions[i]);
  }
  const span = Math.max(...max.map((value, axis) => value - min[axis]));
  if (!span) return null;
  const partition = span / 4;
  const counts = max.map((value, axis) => Math.max(1, Math.ceil((value - min[axis]) / partition)));
  const cell = (a, b, c, axis) => Math.min(counts[axis] - 1, Math.max(0, Math.floor(
    ((positions[a * 3 + axis] + positions[b * 3 + axis] + positions[c * 3 + axis]) / 3 - min[axis]) / partition,
  )));
  const bins = new Map();
  for (let i = 0; i < indices.length; i += 3) {
    const a = indices[i], b = indices[i + 1], c = indices[i + 2];
    const key = cell(a, b, c, 0) + counts[0] * (cell(a, b, c, 1) + counts[1] * cell(a, b, c, 2));
    let bin = bins.get(key);
    if (!bin) bins.set(key, bin = []);
    bin.push(a, b, c);
  }
  return Array.from(bins.values(), bin => {
    const bounds = {min:[Infinity, Infinity, Infinity], max:[-Infinity, -Infinity, -Infinity]};
    for (const vertex of bin) {
      for (let axis = 0; axis < 3; axis++) {
        const value = positions[vertex * 3 + axis];
        bounds.min[axis] = Math.min(bounds.min[axis], value);
        bounds.max[axis] = Math.max(bounds.max[axis], value);
      }
    }
    return {indices:new Uint32Array(bin), bounds};
  });
}
