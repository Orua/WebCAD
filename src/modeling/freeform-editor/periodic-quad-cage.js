const index = (ring, sector, rings, sectors) => ((ring + rings) % rings) * sectors + (sector + sectors) % sectors;

function cubicWeights(t) {
  const s = 1 - t, t2 = t * t, t3 = t2 * t;
  return [s * s * s / 6, (4 - 6 * t2 + 3 * t3) / 6, (1 + 3 * t + 3 * t2 - 3 * t3) / 6, t3 / 6];
}

function blend(points, weights) {
  return [0, 1, 2].map(axis => points.reduce((sum, point, i) => sum + point[axis] * weights[i], 0));
}

export function makePeriodicQuadCage(vertexAt, sectors = 16, rings = 4) {
  const vertices = [], faces = [];
  for (let ring = 0; ring < rings; ring++) {
    for (let sector = 0; sector < sectors; sector++) {
      vertices.push(vertexAt(ring, sector));
      faces.push([index(ring, sector, rings, sectors), index(ring + 1, sector, rings, sectors),
        index(ring + 1, sector + 1, rings, sectors), index(ring, sector + 1, rings, sectors)]);
    }
  }
  return { vertices, faces };
}

/** Four-valent periodic cages use the uniform bicubic basis in both directions. */
export function periodicQuadLimitBounds(cage, divisions = 32, sectors = 16, rings = 4) {
  if (!Number.isInteger(divisions) || divisions < 4 || divisions > 64) throw new RangeError('极限曲面采样密度须为 4–64。');
  const weights = Array.from({ length: divisions + 1 }, (_, i) => cubicWeights(i / divisions));
  const min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity];
  for (let sector = 0; sector < sectors; sector++) {
    const angular = weights.map(angularWeights => Array.from({ length: rings }, (_, ring) =>
      blend(angularWeights.map((_, i) => cage.vertices[index(ring, sector + i - 1, rings, sectors)]), angularWeights)));
    for (let ring = 0; ring < rings; ring++) {
      for (const acrossAngle of angular) {
        const controls = [0, 1, 2, 3].map(i => acrossAngle[(ring + i - 1 + rings) % rings]);
        for (const radialWeights of weights) {
          const point = blend(controls, radialWeights);
          for (let axis = 0; axis < 3; axis++) {
            min[axis] = Math.min(min[axis], point[axis]);
            max[axis] = Math.max(max[axis], point[axis]);
          }
        }
      }
    }
  }
  return { min, max };
}

export function scaleCageToEnvelope(cage, bounds, dimensions) {
  if (dimensions.some(value => !Number.isFinite(value) || value <= 0)) throw new RangeError('宽、长和厚度须为正的有限毫米数值。');
  const origin = [(bounds.min[0] + bounds.max[0]) / 2, (bounds.min[1] + bounds.max[1]) / 2, bounds.min[2]];
  const factor = dimensions.map((dimension, i) => dimension / (bounds.max[i] - bounds.min[i]));
  return { ...cage, vertices: cage.vertices.map(point => point.map((value, i) => (value - origin[i]) * factor[i])) };
}

/** Samples a periodic quad cage by fractional angular sector and cross-section ring. */
export function samplePeriodicQuadLimit(cage, sector, ring, sectors = 16, rings = 4) {
  const sectorStart = Math.floor(sector), ringStart = Math.floor(ring);
  const azimuth = cubicWeights(sector - sectorStart), crossSection = cubicWeights(ring - ringStart);
  return blend(crossSection.map((_, j) =>
    blend(azimuth.map((_, i) => cage.vertices[index(ringStart + j - 1, sectorStart + i - 1, rings, sectors)]), azimuth)),
  crossSection);
}

/** Inverts the periodic cubic knot stencil [1,4,1]/6 for vector-valued samples. */
export function invertPeriodicCubicKnots(samples) {
  const count = samples.length;
  let poles = samples;
  // The Jacobi operator contracts by at most 1/2, so 24 fixed steps bound the residual.
  for (let iteration = 0; iteration < 24; iteration++) {
    const old = poles;
    poles = samples.map((point, i) => point.map((value, axis) =>
      1.5 * value - 0.25 * (old[(i + count - 1) % count][axis] + old[(i + 1) % count][axis])));
  }
  return poles;
}