import { createSolidCage, requireUnit } from './solid-cage-templates.js';

export const ROUNDED_BLOCK_DEFAULTS = Object.freeze({
  widthMm: 24, lengthMm: 21, thicknessMm: 9, roundness: 0.36,
});
export const ASYMMETRIC_LEAF_DEFAULTS = Object.freeze({
  widthMm: 18, lengthMm: 34, thicknessMm: 4, asymmetry: 0.62, tipSharpness: 0.55, rib: 0.34,
});
export const CURVED_RIBBON_DEFAULTS = Object.freeze({
  widthMm: 16, lengthMm: 36, thicknessMm: 4, bendDeg: 70, twistDeg: 18, rise: 0.28,
});
export const DOMED_PLAQUE_DEFAULTS = Object.freeze({
  widthMm: 24, lengthMm: 17, thicknessMm: 5, crown: 0.58, roundness: 0.4,
});
export const NATURAL_PETAL_DEFAULTS = Object.freeze({
  widthMm: 17, lengthMm: 27, thicknessMm: 5.2, cup: 0.58, grooveDepth: 0.28, asymmetry: 0.34,
});

function blendedBox(roundness, sphere, cube) {
  return cube.map((value, axis) => value + roundness * (sphere[axis] - value));
}

export function createRoundedBlockCage(input = {}) {
  const options = { ...ROUNDED_BLOCK_DEFAULTS, ...input };
  requireUnit([options.roundness]);
  return createSolidCage(options, (sphere, cube) => blendedBox(options.roundness, sphere, cube));
}

export function createAsymmetricLeafCage(input = {}) {
  const options = { ...ASYMMETRIC_LEAF_DEFAULTS, ...input };
  const { asymmetry, tipSharpness, rib } = options;
  requireUnit([asymmetry, tipSharpness, rib]);
  return createSolidCage(options, ([x, y, z]) => {
    const longitudinal = 1 - y * y;
    const sweep = asymmetry * (0.16 * y + 0.29 * y * y);
    const taper = (1 - 0.43 * tipSharpness * Math.abs(y)) * (1 + 0.24 * asymmetry * y);
    const ridge = rib * 0.58 * longitudinal * (1 - x * x);
    return [x * taper + sweep, y, z * (0.72 + 0.28 * longitudinal) + ridge + 0.22 * asymmetry * x * y];
  });
}

export function createCurvedRibbonCage(input = {}) {
  const options = { ...CURVED_RIBBON_DEFAULTS, ...input };
  const { bendDeg, twistDeg, rise } = options;
  requireUnit([rise]);
  if (!Number.isFinite(bendDeg) || bendDeg < 10 || bendDeg > 120 ||
      !Number.isFinite(twistDeg) || Math.abs(twistDeg) > 50) {
    throw new RangeError('弯曲带的弯曲角度须在 10–120°，扭转须在 -50–50°。');
  }
  const halfSweep = bendDeg * Math.PI / 360, halfTwist = twistDeg * Math.PI / 360;
  const bendRadius = 1.15 / halfSweep;
  return createSolidCage(options, (sphere, cube) => {
    const [x, y, z] = blendedBox(0.32, sphere, cube);
    const angle = halfSweep * y, twist = halfTwist * y;
    const offset = 0.42 * x * Math.cos(twist) + 0.15 * z * Math.sin(twist);
    return [
      bendRadius * (1 - Math.cos(angle)) + offset * Math.cos(angle),
      (bendRadius - offset) * Math.sin(angle),
      -0.42 * x * Math.sin(twist) + 0.15 * z * Math.cos(twist) + rise * 0.16 * y * y,
    ];
  });
}

export function createDomedPlaqueCage(input = {}) {
  const options = { ...DOMED_PLAQUE_DEFAULTS, ...input };
  const { crown, roundness } = options;
  requireUnit([crown, roundness]);
  return createSolidCage(options, (sphere, cube) => {
    const [x, y, z] = blendedBox(roundness, sphere, cube);
    const centerLift = (1 - 0.55 * x * x) * (1 - 0.55 * y * y);
    return [x, y, z >= 0 ? z * (0.55 + crown * centerLift) : 0.45 * z];
  });
}

export function createNaturalPetalCage(input = {}) {
  const options = { ...NATURAL_PETAL_DEFAULTS, ...input };
  const { cup, grooveDepth, asymmetry } = options;
  requireUnit([cup, grooveDepth, asymmetry]);
  return createSolidCage(options, ([x, y, z]) => {
    const spread = (1 + 0.56 * y) * (1 - 0.12 * Math.abs(y));
    const sweep = asymmetry * (0.21 * y + 0.19 * y * y);
    const curl = cup * (0.43 * y + 0.65 * x * x * (0.65 + 0.35 * y));
    const groove = grooveDepth * 0.54 * Math.exp(-3.6 * (x + 0.16 * asymmetry * y) ** 2) * (1 - y * y);
    return [x * spread + sweep, y, z * (0.81 + 0.17 * y) + curl - Math.max(0, z) * groove];
  });
}