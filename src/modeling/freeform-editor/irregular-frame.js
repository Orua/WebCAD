import { validateEditableCage } from './cage-topology.js';
import { makePeriodicQuadCage, periodicQuadLimitBounds, scaleCageToEnvelope } from './periodic-quad-cage.js';

export const IRREGULAR_FRAME_DEFAULTS = Object.freeze({
  widthMm: 30, lengthMm: 22, thicknessMm: 4, holeRatio: 0.48, irregularity: 0.7, holeOffset: 0.12,
});

export function createIrregularFrameCage(input = {}) {
  const { widthMm, lengthMm, thicknessMm, holeRatio, irregularity, holeOffset } = { ...IRREGULAR_FRAME_DEFAULTS, ...input };
  if (!Number.isFinite(holeRatio) || holeRatio < 0.25 || holeRatio > 0.62) throw new RangeError('异形框孔比例须在 0.25–0.62。');
  if ([irregularity, holeOffset].some(value => !Number.isFinite(value) || value < 0 || value > 1)) {
    throw new RangeError('异形程度和开口偏心须在 0–1。');
  }
  const sectors = 16;
  const sections = Array.from({ length: sectors }, (_, i) => {
    const theta = 2 * Math.PI * i / sectors;
    const sine = Math.sin(theta), cosine = Math.cos(theta);
    const r = 1 + irregularity * (0.13 * Math.cos(3 * theta + 0.52) + 0.1 * Math.sin(2 * theta - 0.6) + 0.055 * cosine);
    const shoulder = (1 + holeRatio) / 2;
    const slope = irregularity * (0.11 * Math.sin(theta - 0.24) - 0.06 * Math.sin(3 * theta));
    const offset = holeOffset * (1 - holeRatio) * 0.4;
    return [
      [r * shoulder * cosine + offset / 2, r * shoulder * sine - offset / 4, 0.7 + slope],
      [r * cosine, r * sine, 0.12 + slope],
      [r * shoulder * cosine + offset / 2, r * shoulder * sine - offset / 4, -0.63 + slope],
      [r * holeRatio * cosine + offset, r * holeRatio * sine - offset / 2, -0.02 + slope],
    ];
  });
  const control = makePeriodicQuadCage((ring, sector) => sections[sector][ring], sectors);
  const cage = scaleCageToEnvelope(control, periodicQuadLimitBounds(control), [widthMm, lengthMm, thicknessMm]);
  validateEditableCage(cage);
  return cage;
}