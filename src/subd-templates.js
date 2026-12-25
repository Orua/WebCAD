import {FREEFORM_CAGE_TEMPLATES,createFreeformTemplateCage} from './modeling/freeform-editor/templates.js';

export const cageTemplates=Object.fromEntries(FREEFORM_CAGE_TEMPLATES.map(item=>[item.id,item]));
export function resolveCage(cage){
  return cage?.template?createFreeformTemplateCage(cage.template,cage):cage;
}
