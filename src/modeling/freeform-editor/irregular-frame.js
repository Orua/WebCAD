import { validateEditableCage } from './cage-topology.js';
import { makePeriodicQuadCage, periodicQuadLimitBounds, scaleCageToEnvelope } from './periodic-quad-cage.js';

export const IRREGULAR_FRAME_DEFAULTS = Object.freeze({
  widthMm: 35, lengthMm: 25, thicknessMm: 4, sectionWidthMm: 4, irregularity: 0.7, heightVariationMm: 0.4,
});

const sectors = 16;
const next = (i, step) => (i + step + sectors) % sectors;

function solvePeriodicOffsets(wanted) {
  // Cubic b-spline values at the periodic knots use weights [1,4,1]/6.
  // The diagonally dominant solve restores physical cross-section size after angular smoothing.
  let poles = wanted;
  for (let iteration = 0; iteration < 24; iteration++) {
    const old = poles;
    poles = wanted.map((point, i) => point.map((value, axis) =>
      1.5 * value - 0.25 * (old[next(i, -1)][axis] + old[next(i, 1)][axis])));
  }
  return poles;
}

export function createIrregularFrameCage(input = {}) {
  const { widthMm, lengthMm, thicknessMm, sectionWidthMm, irregularity, heightVariationMm } = {
    ...IRREGULAR_FRAME_DEFAULTS, ...input,
  };
  if ([widthMm, lengthMm, thicknessMm, sectionWidthMm].some(value => !Number.isFinite(value) || value <= 0) ||
      Math.min(widthMm, lengthMm) <= 2 * sectionWidthMm) throw new RangeError('异形框须保有可贯通的中心开口，请检查长度、宽度和截面尺寸。');
  if (!Number.isFinite(irregularity) || irregularity < 0 || irregularity > 1 ||
      !Number.isFinite(heightVariationMm) || heightVariationMm < 0) {
    throw new RangeError('异形程度须在 0–1，高度起伏须为非负毫米数值。');
  }

  const centerControls = Array.from({ length: sectors }, (_, i) => {
    const theta = 2 * Math.PI * i / sectors;
    const r = 1 + irregularity * (0.13 * Math.cos(3 * theta + 0.52) + 0.1 * Math.sin(2 * theta - 0.6) + 0.055 * Math.cos(theta));
    const wave = 0.35 * Math.sin(theta - 0.24) - 0.15 * Math.sin(3 * theta);
    return [r * Math.cos(theta), r * Math.sin(theta), wave * heightVariationMm];
  });
  const centerBounds = periodicQuadLimitBounds(makePeriodicQuadCage((_, sector) => centerControls[sector], sectors));
  const centerline = centerControls.map(([x, y, z]) => [
    x * (widthMm - sectionWidthMm) / (centerBounds.max[0] - centerBounds.min[0]),
    y * (lengthMm - sectionWidthMm) / (centerBounds.max[1] - centerBounds.min[1]),
    z,
  ]);

  // The four-point diamond in this ring cross-section has a limit diameter of 4/3 of its control radius.
  const horizontalRadius = 0.75 * sectionWidthMm;
  const verticalRadius = 0.75 * thicknessMm;
  const offsets = solvePeriodicOffsets(centerline.map((_, i) => {
    const [xa, ya] = centerline[next(i, -1)], [xb, yb] = centerline[next(i, 1)];
    const tx = xb - xa, ty = yb - ya, length = Math.hypot(tx, ty);
    return [horizontalRadius * ty / length, -horizontalRadius * tx / length];
  }));
  const control = makePeriodicQuadCage((ring, sector) => {
    const [x, y, z] = centerline[sector], [dx, dy] = offsets[sector];
    if (ring === 0) return [x, y, z + verticalRadius];
    if (ring === 1) return [x + dx, y + dy, z];
    if (ring === 2) return [x, y, z - verticalRadius];
    return [x - dx, y - dy, z];
  }, sectors);
  const bounds = periodicQuadLimitBounds(control);
  const cage = scaleCageToEnvelope(control, bounds, [widthMm, lengthMm, bounds.max[2] - bounds.min[2]]);
  validateEditableCage(cage);
  return cage;
}