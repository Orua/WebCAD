import { IRREGULAR_FRAME_DEFAULTS, createIrregularFrameCage } from './irregular-frame.js';
import { NATURAL_FLOWER_DEFAULTS, createNaturalFlowerCage } from './natural-flower.js';
import {
  CRESCENT_MOON_DEFAULTS, PEBBLE_DEFAULTS, WATERDROP_DEFAULTS, createCrescentMoonCage, createPebbleCage, createWaterdropCage,
} from './solid-cage-templates.js';
import {
  ASYMMETRIC_LEAF_DEFAULTS, CURVED_RIBBON_DEFAULTS, DOMED_PLAQUE_DEFAULTS, NATURAL_PETAL_DEFAULTS, ROUNDED_BLOCK_DEFAULTS,
  createAsymmetricLeafCage, createCurvedRibbonCage, createDomedPlaqueCage, createNaturalPetalCage, createRoundedBlockCage,
} from './ornament-cage-templates.js';

const dimension = Object.freeze({ minimumExclusive: 0 });
const unit = Object.freeze({ minimum: 0, maximum: 1 });
const dims = [['widthMm', '宽 mm', dimension], ['lengthMm', '长 mm', dimension], ['thicknessMm', '厚 mm', dimension]];
const solid = Object.freeze({ vertexCount: 42, faceCount: 40, extraordinaryVertexCount: 8 });
const ring = Object.freeze({ vertexCount: 64, faceCount: 64, extraordinaryVertexCount: 0 });
const templates = new Map([
  ['roundedBlock', { label: '圆润方块', create: createRoundedBlockCage, defaults: ROUNDED_BLOCK_DEFAULTS, topology: solid,
    specs: [...dims, ['roundness', '圆润程度', unit]] }],
  ['pebble', { label: '扁平鹅卵石', create: createPebbleCage, defaults: PEBBLE_DEFAULTS, topology: solid,
    specs: [...dims, ['irregularity', '非对称程度', unit], ['crown', '鼓起程度', unit]] }],
  ['waterdrop', { label: '饱满水滴', create: createWaterdropCage, defaults: WATERDROP_DEFAULTS, topology: solid,
    specs: [...dims, ['taper', '端部收尖', unit], ['fullness', '饱满程度', unit]] }],
  ['naturalPetal', { label: '单片自然花瓣', create: createNaturalPetalCage, defaults: NATURAL_PETAL_DEFAULTS, topology: solid,
    specs: [...dims, ['cup', '卷曲程度', unit], ['grooveDepth', '局部凹槽', unit], ['asymmetry', '非对称程度', unit]] }],
  ['asymmetricLeaf', { label: '非对称叶片', create: createAsymmetricLeafCage, defaults: ASYMMETRIC_LEAF_DEFAULTS, topology: solid,
    specs: [...dims, ['asymmetry', '非对称程度', unit], ['tipSharpness', '叶尖收窄', unit], ['rib', '中脉鼓起', unit]] }],
  ['curvedRibbon', { label: '弯曲带状装饰件', create: createCurvedRibbonCage, defaults: CURVED_RIBBON_DEFAULTS, topology: solid,
    specs: [...dims, ['bendDeg', '弯曲角度 °', { minimum: 10, maximum: 120 }],
      ['twistDeg', '扭转角度 °', { minimum: -50, maximum: 50 }], ['rise', '端部起伏', unit]] }],
  ['irregularFrame', { label: '圆润异形框', create: createIrregularFrameCage, defaults: IRREGULAR_FRAME_DEFAULTS, topology: ring,
    specs: [dims[0], dims[1], ['thicknessMm', '截面高 mm', dimension], ['sectionWidthMm', '截面横宽 mm', dimension],
      ['irregularity', '异形程度', unit], ['heightVariationMm', '高度起伏 mm', { minimum: 0 }]] }],
  ['domedPlaque', { label: '弧形凸面装饰牌', create: createDomedPlaqueCage, defaults: DOMED_PLAQUE_DEFAULTS, topology: solid,
    specs: [...dims, ['crown', '凸面鼓起', unit], ['roundness', '圆润程度', unit]] }],
  ['crescentMoon', { label: '月亮造型', create: createCrescentMoonCage, defaults: CRESCENT_MOON_DEFAULTS, topology: solid,
    specs: [...dims, ['bendDeg', '弯曲角度 °', { minimum: 195, maximum: 260 }], ['tipTaper', '端部收尖', unit]] }],
  ['naturalFlower', { label: '多瓣花朵（四瓣）', create: createNaturalFlowerCage, defaults: NATURAL_FLOWER_DEFAULTS, topology: ring,
    specs: [...dims, ['holeRatio', '孔比例', { minimum: 0.05, maximum: 0.4 }], ['petalSpread', '花瓣张开', unit],
      ['heightVariation', '花瓣起伏', unit], ['grooveDepth', '凹槽深度', unit]] }],
]);

export const FREEFORM_CAGE_TEMPLATES = Object.freeze([...templates].map(([id, { label, defaults, topology, specs }]) =>
  Object.freeze({
    id, label, defaults, topology,
    fields: Object.freeze(specs.map(([key, text]) => Object.freeze([key, text]))),
    ranges: Object.freeze(Object.fromEntries(specs.map(([key, , range]) => [key, Object.freeze(range)]))),
  })));

export function createFreeformTemplateCage(id, options = {}) {
  const template = templates.get(id);
  if (!template) throw new RangeError('未知自由造型模板。');
  return template.create(options);
}