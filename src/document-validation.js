import {featureReferencesCover,legacyChamferEdges} from './modeling/feature-references/contract.js';
import {effectiveDocument} from './feature-suppression.js';
import {assertDocumentCapacity} from './document-limits.js';
import {validateMaterialSettings} from './material-density.js';
import {validateTimeline} from './document-timeline.js';
import {validateReferenceSystem,validateResolvedPlacement} from './work-frame.js';
import {validateOperationRefs,validateOperationExample} from './operation-registry.js';
import {contractError,validateSchema} from './contracts/operation-schema.js';
import {importDependencies,isModelImport} from './assembly.js';
import {exactSourceBytes} from './exact-source.js';
import {exactSourceFormat,validateBinaryAssets} from './mesh/mesh-assets.js';
import {createPersistedWorkbenchValidation} from './workbench/persisted-recipe.js';

// The file service registers bytes first. The saved feature references that
// resource, while the public import action accepts no inline parameters.
const savedImport={type:'object',additionalProperties:false,required:['key'],
  properties:{key:{type:'string',pattern:'\\S'}}};

function validateImport(document,params,verified) {
  const {key}=validateSchema(savedImport,params);
  const {imports}=document;
  if(!Object.hasOwn(imports,key)||!isModelImport(imports[key]))
    contractError('ARTIFACT_CORRUPT','params.key','导入特征未关联到本工程的模型资源。');
  if(!verified.size)validateBinaryAssets(document,{verifyHashes:true});
  if(verified.has(key))return;
  for(const id of importDependencies(imports,key)){
    if(verified.has(id))continue;
    const item=imports[id];
    // V1–V3 and legacy sources retained in V4 store exact bytes as base64.
    if(exactSourceFormat(item?.format)&&!item.assetHash){
      let bytes;
      try{bytes=exactSourceBytes(item);}
      catch{contractError('ARTIFACT_CORRUPT','params.key','导入源数据不是有效的 Base64。');}
      if(!bytes.length)contractError('ARTIFACT_CORRUPT','params.key','导入源数据为空。');
    }
    verified.add(id);
  }
}

export function validateProject(document){
  if(document?.materialSettings!==undefined)validateMaterialSettings(document.materialSettings);
  const checks={idsRefsPlacement:false,paramSchemas:false,capacity:false,timeline:false,referenceSystem:false};
  if(!document||![1,2,3,4].includes(document.version)||!Array.isArray(document.features)||!document.imports||typeof document.imports!=='object'||Array.isArray(document.imports))throw Object.assign(new Error('不是有效的WebCAD工程'),{code:'DOCUMENT_INVALID',checks});
  assertDocumentCapacity(document);checks.capacity=true;
  const ids=new Set(),verifiedImports=new Set();
  const validateWorkbenchFeature=createPersistedWorkbenchValidation(document);
  for(const feature of document.features){
    try{
      if(!feature.id||ids.has(feature.id)||typeof feature.op!=='string'||!Array.isArray(feature.refs))throw new Error('特征ID重复或结构无效');
      validateOperationRefs(feature.op,feature.refs);
      if(feature.topologyReferences!==undefined&&!featureReferencesCover(feature,feature.topologyReferences)&&!legacyChamferEdges(feature,feature.topologyReferences))
        throw Object.assign(new Error('保存的面边引用与参数不一致。'),{code:'STALE_REFERENCE'});
      for(const id of feature.refs)if(!ids.has(id))throw new Error('特征引用不存在或指向后续特征');
      if(feature.placement!==undefined)validateResolvedPlacement(feature.placement,feature.op,{documentVersion:document.version,semanticsVersion:feature.semanticsVersion});
      if(feature.op==='import')validateImport(document,feature.params,verifiedImports);
      else validateOperationExample(feature.op,feature.op==='jsWorkbenchSolid'?validateWorkbenchFeature(feature):feature.params);
      ids.add(feature.id);
    }catch(error){throw Object.assign(error,{featureId:feature.id,checks});}
  }
  effectiveDocument(document);
  checks.idsRefsPlacement=checks.paramSchemas=true;
  if(document.timeline)validateTimeline(document);checks.timeline=true;
  if(document.referenceSystem)validateReferenceSystem(document.referenceSystem);checks.referenceSystem=true;
  return checks;
}
