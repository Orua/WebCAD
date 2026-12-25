import {inspectReferenceGeometry,staleTopology} from './modeling/feature-references/geometry.js';
import {captureFeatureReferences,featureReferencesCover,rebindFeatureReferences,supportedReferencePaths} from './modeling/feature-references/feature.js';
import {isWasmMemoryError} from './modeling/io/display-budget.js';

// Capture is optional on new operations. Recorded selections must always
// resolve on the actual detached BRep that the operation will modify.
export function resolveRebuildFeature(feature,inputs,cad,updates,capture){
  const record=feature.topologyReferences;
  if(record===undefined&&!capture)return feature;
  const paths=supportedReferencePaths(feature);
  if(record!==undefined&&!featureReferencesCover(feature,record))throw staleTopology('unsupported',{featureId:feature.id});
  if(!paths)return feature;
  const sourceFeatureId=feature.refs[0],shape=inputs.get(sourceFeatureId);
  if(!shape?.wrapped||paths.length>128){
    if(record)throw staleTopology('unsupported',{sourceFeatureId});
    return feature;
  }
  try{
    // A failed optional capture must leave the original history guard in force.
    const faces=shape.faces;
    try{if(faces.length>512)throw staleTopology('unsupported',{sourceFeatureId});}
    finally{faces.forEach(face=>face.delete());}
    const edges=shape.edges;
    try{if(edges.length>2048)throw staleTopology('unsupported',{sourceFeatureId});}
    finally{edges.forEach(edge=>edge.delete());}
    const geometry=inspectReferenceGeometry(shape,cad);
    const {params,bindings}=record?rebindFeatureReferences(geometry,record,{sourceFeatureId,params:feature.params}):
      {params:feature.params,bindings:[]};
    const topologyReferences=captureFeatureReferences(geometry,{sourceFeatureId,params,paths});
    if(!record||JSON.stringify(record)!==JSON.stringify(topologyReferences)){
      updates.push({featureId:feature.id,topologyReferences,bindings});
    }
    return record?{...feature,params}:feature;
  }catch(error){
    if(record||isWasmMemoryError(error)||error instanceof RangeError)throw error;
    return feature;
  }
}
