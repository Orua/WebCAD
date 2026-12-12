import {add, cross, dot, norm, scale, sub, unit} from '../../modeling/freeform/exact-input.js';
import {buildEllipsoid} from '../../ellipsoid.js';
import {locateBrep} from '../../rigid-instance.js';

const compare = (a, b) => a[0] - b[0] || a[1] - b[1] || a[2] - b[2];

// Solve the normalized nine-column system by Householder QR. A small
// diagonal means this input cannot identify all nine quadric coefficients.
function leastSquaresQuadric(points) {
  const rows = points.map(([x, y, z]) => [x*x, y*y, z*z, 2*x*y, 2*x*z, 2*y*z, x, y, z, 1]);
  const width = 9, rankFloor = 1e-8 * Math.sqrt(rows.length);
  for (let k = 0; k < width; k++) {
    let length = 0;
    for (let i = k; i < rows.length; i++) length = Math.hypot(length, rows[i][k]);
    if (!(length > rankFloor)) return null;
    const sign = rows[k][k] < 0 ? -1 : 1;
    const vector = rows.slice(k).map(row => row[k]);
    vector[0] += sign * length;
    const factor = 2 / vector.reduce((sum, a) => sum + a*a, 0);
    for (let j = k; j <= width; j++) {
      let projection = 0;
      for (let i = k; i < rows.length; i++) projection += vector[i - k] * rows[i][j];
      for (let i = k; i < rows.length; i++) rows[i][j] -= factor * vector[i - k] * projection;
    }
  }
  const result = Array(width).fill(0);
  for (let i = width - 1; i >= 0; i--) {
    let value = rows[i][width];
    for (let j = i + 1; j < width; j++) value -= rows[i][j] * result[j];
    result[i] = value / rows[i][i];
  }
  return result.every(Number.isFinite) ? result : null;
}

function eigenFrame(matrix) {
  const a = matrix.map(row => [...row]);
  const v = [[1,0,0], [0,1,0], [0,0,1]];
  const pairs = [[0,1], [0,2], [1,2]];
  for (let i = 0; i < 32; i++) {
    const [p, q] = pairs.reduce((best, pair) => Math.abs(a[pair[0]][pair[1]]) > Math.abs(a[best[0]][best[1]]) ? pair : best);
    const ab = a[p][q];
    if (Math.abs(ab) <= 1e-13 * Math.max(1, ...a.map((row, i) => Math.abs(row[i])))) break;
    const aa = a[p][p], bb = a[q][q], angle = 0.5 * Math.atan2(2 * ab, bb - aa);
    const c = Math.cos(angle), s = Math.sin(angle);
    a[p][p] = c*c*aa - 2*s*c*ab + s*s*bb;
    a[q][q] = s*s*aa + 2*s*c*ab + c*c*bb;
    a[p][q] = a[q][p] = 0;
    for (let k = 0; k < 3; k++) {
      if (k !== p && k !== q) {
        const x = a[k][p], y = a[k][q];
        a[k][p] = a[p][k] = c*x - s*y;
        a[k][q] = a[q][k] = s*x + c*y;
      }
      const x = v[k][p], y = v[k][q];
      v[k][p] = c*x - s*y;
      v[k][q] = s*x + c*y;
    }
  }
  const frame = [0,1,2].map(i => ({value: a[i][i], axis: v.map(row => row[i])})).sort((a, b) => a.value - b.value);
  if (dot(cross(frame[0].axis, frame[1].axis), frame[2].axis) < 0) frame[2].axis = scale(frame[2].axis, -1);
  return frame;
}

// A dense outward shell must cover the fitted surface once. Long spherical
// edges reject coarse polyhedra whose few vertices happen to be cospherical.
function checkCoverage(topology, component, directions) {
  const minimumCosine = Math.cos(Math.PI / 6) - 1e-5;
  // A diagonal on a densely sampled quad can exceed 30 degrees even
  // when both legs meet the limit. Still reject coarse polyhedra.
  const diagonalCosine = Math.cos(Math.PI / 5);
  let solidAngle = 0, smallestCosine = 1;
  for (const index of component.faces) {
    const [a,b,c] = topology.triangles[index].ids.map(id => directions.get(id));
    const ends = [dot(a,b), dot(b,c), dot(c,a)];
    smallestCosine = Math.min(smallestCosine, ...ends);
    const determinant = dot(a, cross(b,c));
    if (!(determinant > 1e-10) || smallestCosine < diagonalCosine) return null;
    if (ends.some(x => x < minimumCosine) &&
        (directions.size < 100 || ends.filter(x => x < minimumCosine).length > 1)) return null;
    solidAngle += 2 * Math.atan2(determinant, 1 + ends[0] + ends[1] + ends[2]);
  }
  if (Math.abs(solidAngle - 4 * Math.PI) > 1e-5) return null;
  return {solidAngleSr: solidAngle, maxFacetEdgeDeg: Math.acos(Math.min(1, smallestCosine)) * 180 / Math.PI};
}

export function recognizeEllipsoid(topology, component, fitToleranceMm) {
  if (component.boundary.length || component.vertices.size < 24) return null;
  const ids = [...component.vertices].sort((a, b) => compare(topology.points[a], topology.points[b]));
  if (component.vertices.size - new Set(component.faces.flatMap(index => topology.triangles[index].edges)).size +
      component.faces.length !== 2) return null;
  const points = ids.map(id => topology.points[id]);
  const origin = scale(points.reduce(add, [0, 0, 0]), 1 / points.length);
  const extent = norm(sub(component.bounds.max, component.bounds.min));
  if (!(extent > 1e-5)) return null;
  const coefficient = leastSquaresQuadric(points.map(point => scale(sub(point, origin), 1 / extent)));
  if (!coefficient) return null;
  const [xx,yy,zz,xy,xz,yz,bx,by,bz] = coefficient;
  const frame = eigenFrame([[xx,xy,xz],[xy,yy,yz],[xz,yz,zz]]);
  if (!(frame[0].value > 1e-8) || frame[2].value / frame[0].value > 2500) return null;
  const b = [bx,by,bz];
  const offset = frame.map(({axis, value}) => -0.5 * dot(b, axis) / value);
  const level = 1 + frame.reduce((sum, {value}, i) => sum + value * offset[i] ** 2, 0);
  if (!Number.isFinite(level)) return null;
  const centerMm = add(origin, scale(frame.reduce((sum, {axis}, i) => add(sum, scale(axis, offset[i])), [0,0,0]), extent));
  const fittedRadiiMm = frame.map(({value}) => extent * Math.sqrt(level / value));
  const vertexToleranceMm = Math.min(0.002, fitToleranceMm / 4);
  const spherical = fittedRadiiMm[0] - fittedRadiiMm[2] <= Math.min(1e-5, vertexToleranceMm / 10);
  const radiiMm = spherical ? Array(3).fill(fittedRadiiMm.reduce((sum, value) => sum + value, 0) / 3) : fittedRadiiMm;
  const axisDirections = frame.map(row => row.axis);
  const directions = new Map();
  let maxVertexResidualMm = 0;
  for (const [i, id] of ids.entries()) {
    const offset = sub(points[i], centerMm);
    const normalized = axisDirections.map((axis, i) => dot(offset, axis) / radiiMm[i]);
    const radius = norm(normalized);
    // Exact distance to the radial surface witness; conservative for nearest
    // surface distance, and evaluated against the final sphere if snapped.
    const residual = norm(offset) * Math.abs(1 - 1 / radius);
    if (!(residual <= vertexToleranceMm)) return null;
    maxVertexResidualMm = Math.max(maxVertexResidualMm, residual);
    directions.set(id, unit(normalized));
  }
  const coverage = checkCoverage(topology, component, directions);
  if (!coverage) return null;
  return {method: spherical ? 'sphere' : 'ellipsoid', radiiMm, centerMm, axisDirections, maxVertexResidualMm,
    vertexToleranceMm, checkedVertices: ids.length, ...coverage};
}

export function fitEllipsoid(topology, component, tolerance, cad) {
  const construction = recognizeEllipsoid(topology, component, tolerance);
  if (!construction) return null;
  const {method, radiiMm, centerMm, axisDirections} = construction;
  if (method === 'sphere') return {shape: cad.makeSphere(radiiMm[0]).translate(centerMm), construction};
  const shape = buildEllipsoid({radiiMm}, cad);
  try {
    const matrix = [...axisDirections.flatMap(axis => [...axis, 0]), ...centerMm, 1];
    return {shape: locateBrep(shape, matrix, cad.getOC()), construction};
  } finally { shape.delete(); }
}
