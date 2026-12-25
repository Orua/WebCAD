import { validateEditableCage } from './cage-topology.js';
import { makePeriodicQuadCage, periodicQuadLimitBounds, scaleCageToEnvelope } from './periodic-quad-cage.js';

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

  const control = makePeriodicQuadCage((ring, sector) => {
    const { angle, rings: profile } = sectorData[sector];
    const [radius, z] = profile[ring];
    return [radius * Math.cos(angle), radius * Math.sin(angle), z];
  }, sectors);
  const cage = scaleCageToEnvelope(control, naturalFlowerLimitBounds(control), [widthMm, lengthMm, thicknessMm]);
  validateEditableCage(cage);
  return cage;
}