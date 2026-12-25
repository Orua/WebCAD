import { validateEditableCage } from './cage-topology.js';
import { samplePeriodicQuadLimit, invertPeriodicCubicKnots, makePeriodicQuadCage, periodicQuadLimitBounds, scaleCageToEnvelope } from './periodic-quad-cage.js';

export const NATURAL_FLOWER_DEFAULTS = Object.freeze({
  widthMm: 25, lengthMm: 25, thicknessMm: 5.8, holeRatio: 0.14,
  petalSpread: 0.35, heightVariation: 0.43, grooveDepth: 0.24,
});

const sectors = 16;
const tau = 2 * Math.PI;
const angularDistance = (a, b) => Math.atan2(Math.sin(a - b), Math.cos(a - b));

export function naturalFlowerLimitBounds(cage, divisions = 32) {
  return periodicQuadLimitBounds(cage, divisions);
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

function legacyFlower({ widthMm, lengthMm, thicknessMm, holeRatio, petalSpread, heightVariation, grooveDepth }) {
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

  const control = makePeriodicQuadCage((ring, sector) => {
    const { angle, rings: profile } = sectorData[sector];
    const [radius, z] = profile[ring];
    return [radius * Math.cos(angle), radius * Math.sin(angle), z];
  }, sectors);
  const cage = scaleCageToEnvelope(control, naturalFlowerLimitBounds(control), [widthMm, lengthMm, thicknessMm]);
  validateEditableCage(cage);
  return cage;
}

function lobedFlower({ widthMm, lengthMm, thicknessMm, holeRatio, petalSpread, heightVariation, grooveDepth }) {
  const sections = Array.from({ length: sectors }, (_, i) => {
    const theta = tau * i / sectors;
    const angle = theta + 0.075 * Math.sin(theta + 0.5) + 0.028 * Math.sin(3 * theta + 0.35);
    const cosine = Math.cos(angle), sine = Math.sin(angle);
    const lobe = (1 + Math.cos(4 * theta)) / 2;
    const uneven = 0.52 * Math.cos(theta - 0.38) + 0.33 * Math.sin(2 * theta + 0.72) + 0.15 * Math.sin(3 * theta - 0.23);
    const valley = 0.57 - 0.23 * petalSpread + 0.046 * Math.sin(2 * theta + 0.3);
    const rim = valley + (1 - valley + 0.085 * uneven) * lobe ** 0.82;
    const hole = holeRatio * (1 + 0.024 * Math.cos(theta + 0.4));
    const crown = heightVariation * (0.30 + 0.64 * uneven) * lobe;
    const dimple = 1.45 * grooveDepth * Math.exp(-0.5 * (angularDistance(theta, 0.07) / 0.205) ** 2);
    const fromHole = fraction => hole + fraction * (rim - hole);

    // These values are nodes on the limit surface. The control rings are recovered below.
    return [
      [fromHole(0.46) * cosine, fromHole(0.46) * sine, 0.60 + crown - dimple],
      [rim * cosine, rim * sine, 0.03 + 0.26 * crown],
      [fromHole(0.22) * cosine, fromHole(0.22) * sine, -0.57 + 0.065 * lobe + 0.12 * crown],
      [hole * cosine, hole * sine, -0.025 + 0.12 * crown],
    ];
  });
  const rings = [0, 1, 2, 3].map(ring => invertPeriodicCubicKnots(sections.map(section => section[ring])));
  const spokes = sections.map((_, sector) => invertPeriodicCubicKnots(rings.map(poles => poles[sector])));
  const control = makePeriodicQuadCage((ring, sector) => spokes[sector][ring], sectors);
  const cage = scaleCageToEnvelope(control, naturalFlowerLimitBounds(control), [widthMm, lengthMm, thicknessMm]);
  // The asymmetric petal envelope and the piercing do not share a center.
  // Use the inner rim as the placement datum for subsequent axial tooling.
  const center = [0, 0];
  for (let i = 0; i < sectors; i++) {
    const [x, y] = samplePeriodicQuadLimit(cage, i, 3);
    center[0] += x / sectors;
    center[1] += y / sectors;
  }
  for (const point of cage.vertices) {
    point[0] -= center[0];
    point[1] -= center[1];
  }
  validateEditableCage(cage);
  return cage;
}

/** A closed ring of four-valent controls. Existing features retain their saved coordinates. */
export function createNaturalFlowerCage(input = {}) {
  const { shapeVersion = 2, ...shapeOptions } = input;
  const options = { ...NATURAL_FLOWER_DEFAULTS, ...shapeOptions };
  checkOptions(options);
  if (shapeVersion === 1) return legacyFlower(options);
  if (shapeVersion !== 2) throw new RangeError('未知自然花瓣样式版本。');
  return lobedFlower(options);
}