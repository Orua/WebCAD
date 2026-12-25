import { IRREGULAR_FRAME_DEFAULTS, createIrregularFrameCage } from './irregular-frame.js';
import { NATURAL_FLOWER_DEFAULTS, createNaturalFlowerCage } from './natural-flower.js';
import {
  CRESCENT_MOON_DEFAULTS, PEBBLE_DEFAULTS, WATERDROP_DEFAULTS, createCrescentMoonCage, createPebbleCage, createWaterdropCage,
} from './solid-cage-templates.js';

const dimensions = [['widthMm', '宽 mm'], ['lengthMm', '长 mm'], ['thicknessMm', '厚 mm']];
const physicalFrame = [['widthMm', '宽 mm'], ['lengthMm', '长 mm'], ['thicknessMm', '截面高 mm']];

const templates = new Map([
  ['naturalFlower', { label: '自然四瓣', create: createNaturalFlowerCage, defaults: NATURAL_FLOWER_DEFAULTS,
    fields: [...dimensions, ['holeRatio', '孔比例'], ['petalSpread', '花瓣张开'], ['heightVariation', '花瓣起伏'], ['grooveDepth', '凹槽深度']] }],
  ['irregularFrame', { label: '圆润异形框', create: createIrregularFrameCage, defaults: IRREGULAR_FRAME_DEFAULTS,
    fields: [...physicalFrame, ['sectionWidthMm', '截面横宽 mm'], ['irregularity', '异形程度'], ['heightVariationMm', '高度起伏 mm']] }],
  ['waterdrop', { label: '饱满水滴', create: createWaterdropCage, defaults: WATERDROP_DEFAULTS,
    fields: [...dimensions, ['taper', '端部收尖'], ['fullness', '饱满程度']] }],
  ['pebble', { label: '扁平鹅卵石', create: createPebbleCage, defaults: PEBBLE_DEFAULTS,
    fields: [...dimensions, ['irregularity', '非对称程度'], ['crown', '鼓起程度']] }],
  ['crescentMoon', { label: '月亮造型', create: createCrescentMoonCage, defaults: CRESCENT_MOON_DEFAULTS,
    fields: [...dimensions, ['bendDeg', '弯曲角度 °'], ['tipTaper', '端部收尖']] }],
]);

export const FREEFORM_CAGE_TEMPLATES = Object.freeze([...templates].map(([id, { label, defaults, fields }]) =>
  Object.freeze({ id, label, defaults, fields: Object.freeze(fields.map(pair => Object.freeze([...pair]))) })));

export function createFreeformTemplateCage(id, options = {}) {
  const template = templates.get(id);
  if (!template) throw new RangeError('未知自由造型模板。');
  return template.create(options);
}