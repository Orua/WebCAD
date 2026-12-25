import {createNaturalFlowerCage,NATURAL_FLOWER_DEFAULTS} from './modeling/freeform-editor/natural-flower.js';

export const cageTemplates = {
  naturalFlower:{label:'自然四瓣',defaults:NATURAL_FLOWER_DEFAULTS,create:createNaturalFlowerCage},
};

export function resolveCage(cage){
  if(!cage?.template)return cage;
  if(!Object.hasOwn(cageTemplates,cage.template))throw new RangeError('未知控制笼模板');
  return cageTemplates[cage.template].create(cage);
}
