import {createNaturalFlowerCage,NATURAL_FLOWER_DEFAULTS} from './modeling/freeform-editor/natural-flower.js';

import {createIrregularFrameCage,IRREGULAR_FRAME_DEFAULTS} from './modeling/freeform-editor/irregular-frame.js';

export const cageTemplates = {
  irregularFrame:{label:'圆润异形框',defaults:IRREGULAR_FRAME_DEFAULTS,create:createIrregularFrameCage},
  naturalFlower:{label:'自然四瓣',defaults:NATURAL_FLOWER_DEFAULTS,create:createNaturalFlowerCage},
};

export function resolveCage(cage){
  if(!cage?.template)return cage;
  if(!Object.hasOwn(cageTemplates,cage.template))throw new RangeError('未知控制笼模板');
  return cageTemplates[cage.template].create(cage);
}
