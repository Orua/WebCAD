import { validateEditableCage } from './cage-topology.js';

export const NATURAL_FLOWER_DEFAULTS = Object.freeze({
  widthMm: 25, lengthMm: 25, thicknessMm: 5.8, holeRatio: 0.14,
  petalSpread: 0.35, heightVariation: 0.43, grooveDepth: 0.24,
});

const sectors = 16;
const rings = 4;
const tau = 2 * Math.PI;
const index = (ring, sector) => ((ring + rings) % rings) * sectors + (sector + sectors) % sectors;
const angularDistance = (a, b) => Math.atan2(Math.sin(a - b), Math.cos(a - b));

function cubicWeights(t) {
  const s = 1 - t, t2 = t * t, t3 = t2 * t;
  return [s * s * s / 6, (4 - 6 * t2 + 3 * t3) / 6, (1 + 3 * t + 3 * t2 - 3 * t3) / 6, t3 / 6];
}

function blend(points, weights) {
  return [0, 1, 2].map(axis => points.reduce((sum, point, i) => sum + point[axis] * weights[i], 0));
}

/** All cage points are four-valent, so the periodic bicubic basis predicts the limit envelope. */
export function naturalFlowerLimitBounds(cage, divisions = 32) {
  if (!Number.isInteger(divisions) || divisions < 4 || divisions > 64) throw new RangeError('花瓣极限曲面采样密度须为 4–64。');
  const weights = Array.from({ length: divisions + 1 }, (_, i) => cubicWeights(i / divisions));
  const min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity];
  for (let sector = 0; sector < sectors; sector++) {
    const angular = weights.map(angularWeights => Array.from({ length: rings }, (_, ring) =>
      blend(angularWeights.map((_, i) => cage.vertices[index(ring, sector + i - 1)]), angularWeights)));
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

function checkOptions(options) {
  const { widthMm, lengthMm, thicknessMm, holeRatio, petalSpread, heightVariation, grooveDepth } = options;
  if ([widthMm, lengthMm, thicknessMm].some(value => !Number.isFinite(value) || value <= 0)) {
    throw new RangeError('花瓣模板的宽、长、厚度须是正的有限毫米数值。');
  }
  if (!Number.isFinite(holeRatio) || holeRatio < 0.05 || holeRatio > 0.4) {
    throw new RangeError('中心孔比例须在 0.05–0.4。');
  }
  if ([petalSpread, heightVariation, grooveDepth].some(value => !Number.isFinite(value) || value < 0 || value > 1)) {
    throw new RangeError('花瓣张开、起伏与凹槽参数须在 0–1。');
  }
}

/** A 16-sector, four-ring closed quad cage. Shape options are regenerated into editable vertices. */
export function createNaturalFlowerCage(input = {}) {
  const options = { ...NATURAL_FLOWER_DEFAULTS, ...input };
  const { widthMm, lengthMm, thicknessMm, holeRatio, petalSpread, heightVariation, grooveDepth } = options;
  checkOptions(options);
  const sectorData = Array.from({ length: sectors }, (_, i) => {
    const theta = tau * i / sectors;
    const angle = theta + 0.055 * Math.sin(theta + 0.48) + 0.025 * Math.sin(3 * theta + 0.31);
    const lobe = (1 + Math.cos(4 * theta)) / 2;
    const uneven = 0.48 * Math.cos(theta - 0.31) + 0.32 * Math.sin(2 * theta + 0.72) + 0.2 * Math.sin(3 * theta - 0.23);
    const outer = 1 - (0.21 + petalSpread * 0.28) * (1 - lobe ** 0.8) + 0.064 * lobe * uneven;
    const groove = grooveDepth * Math.exp(-0.5 * (angularDistance(theta, Math.PI / 10) / 0.27) ** 2);
    const crown = heightVariation * (0.29 + 0.66 * uneven) * lobe;
    return { angle, rings: [
      [0.66 * outer, 0.67 + crown - groove],
      [outer, 0.04 + 0.62 * crown - 0.08 * groove],
      [0.7 * outer, -0.57 + 0.04 * lobe + 0.13 * crown],
      [holeRatio * (1 + 0.07 * lobe + 0.035 * uneven), -0.05 + 0.27 * crown],
    ] };
  });

  const vertices = [], faces = [];
  for (let ring = 0; ring < rings; ring++) {
    for (const [sector, { angle, rings: profile }] of sectorData.entries()) {
      const [radius, z] = profile[ring];
      vertices.push([radius * Math.cos(angle), radius * Math.sin(angle), z]);
      faces.push([index(ring, sector), index(ring + 1, sector), index(ring + 1, sector + 1), index(ring, sector + 1)]);
    }
  }

  const bounds = naturalFlowerLimitBounds({ vertices, faces });
  const origin = [(bounds.min[0] + bounds.max[0]) / 2, (bounds.min[1] + bounds.max[1]) / 2, bounds.min[2]];
  const factor = [widthMm, lengthMm, thicknessMm].map((dimension, i) => dimension / (bounds.max[i] - bounds.min[i]));
  const cage = { vertices: vertices.map(point => point.map((value, i) => (value - origin[i]) * factor[i])), faces };
  validateEditableCage(cage);
  return cage;
}