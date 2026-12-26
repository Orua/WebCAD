import {exportDefinitionPack} from './definition-pack.js';
import {pairDefinition,flowerDefinition} from './petal-definitions.js';

const definitions = [pairDefinition,flowerDefinition];

// Return only metadata until a particular version is requested. Project
// definitions, even those with the same ID, never shadow these examples.
export function listExamples(query='') {
  const terms=query.toLowerCase().split(/\s+/);
  return definitions.map(({definitionId,title,version,apiVersion})=>
    ({definitionId,title,version,apiVersion,latest:true})).filter(item=>{
      const index=[item.definitionId,item.title,item.version].join(' ').toLowerCase();
      return terms.every(term=>index.includes(term));
    });
}

export function readExample(id,version) {
  const found=definitions.find(d=>d.definitionId===id&&(version===undefined||version===d.version));
  if(!found)throw Object.assign(Error('未找到对应的内置示例版本'),{code:'WORKBENCH_DEFINITION_NOT_FOUND'});
  return exportDefinitionPack({...found,fields:structuredClone(found.fields)});
}
