import {exportDefinitionPack} from './definition-pack.js';
import {pairDefinition,flowerDefinition,previousPetalDefinitions} from './petal-definitions.js';

const repairFields=[
  {type:'body',key:'stock',label:'待修正的单实体'},
  {type:'integer',key:'expectedEdges',label:'预期超差边数',min:1,max:8,default:1},
  {type:'number',key:'halfWidthU',label:'局部半宽（U 参数）',min:.000001,max:1e6,step:.05,default:.5},
  {type:'number',key:'maxShiftMm',label:'控制点位移上限 (mm)',min:1e-9,max:1e-5,step:1e-7,default:.000008},
];
const boundaryDefinition={
  title:'周期边局部修正',definitionId:'example.periodic-boundary',version:'1',apiVersion:1,
  fields:repairFields,
  source:`defineWorkbench({
    apiVersion:1,title:'周期边局部修正',
    fields(){return ${JSON.stringify(repairFields,null,2)};},
    build({stock,expectedEdges=1,halfWidthU=.5,maxShiftMm=.000008},cad){
      if(!stock)throw Error('请选择待修正的精确实体');
      const shape=cad.model('matchPeriodicBoundary',{halfWidthU,maxShiftMm,expectedEdges},[cad.input(stock)]);
      cad.output({shape,key:'corrected',name:'周期边修正',parameterPath:'stock',replaceInputs:[stock]});
    }
  });`
};
const trimFields=[
  {type:'body',key:'stock',label:'待修正的单实体'},
  {type:'number',key:'maxEdgeShiftMm',label:'空间边位移上限 (mm)，0 锁定',min:0,max:1e-5,step:1e-7,default:0},
];
const trimDefinition={
  title:'裁线同参修正',definitionId:'example.trim-parameters',version:'1',apiVersion:1,
  fields:trimFields,
  source:`defineWorkbench({
    apiVersion:1,title:'裁线同参修正',
    fields(){return ${JSON.stringify(trimFields,null,2)};},
    build({stock,maxEdgeShiftMm=0},cad){
      if(!stock)throw Error('请选择待修正的精确实体');
      const shape=cad.model('repairTrimParameters',{maxEdgeShiftMm},[cad.input(stock)]);
      cad.output({shape,key:'corrected',name:'裁线修正',parameterPath:'stock',replaceInputs:[stock]});
    }
  });`
};
const definitions = [pairDefinition,flowerDefinition,boundaryDefinition,trimDefinition];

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
  const found=[...definitions,...previousPetalDefinitions].find(d=>d.definitionId===id&&(version===undefined||version===d.version));
  if(!found)throw Object.assign(Error('未找到对应的内置示例版本'),{code:'WORKBENCH_DEFINITION_NOT_FOUND'});
  return exportDefinitionPack({...found,fields:structuredClone(found.fields)});
}
