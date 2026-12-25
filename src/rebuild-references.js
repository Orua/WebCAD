import {captureSurfaceBridgeReferences,inspectSurfaceBridgeReferences,rebindSurfaceBridgeReferences} from './modeling/feature-references/bridge.js';
import {inspectReferenceGeometry,staleTopology} from './modeling/feature-references/geometry.js';
import {captureFeatureReferences,featureReferencesCover,rebindFeatureReferences,supportedReferencePaths} from './modeling/feature-references/feature.js';
import {captureHolePointSupport,followHolePoint} from './modeling/feature-references/follow-face.js';
import {isWasmMemoryError} from './modeling/io/display-budget.js';

// Capture is optional on new operations. Recorded selections must always
// resolve on the actual detached BRep that the operation will modify.
export function resolveRebuildFeature(feature,inputs,cad,updates,capture){
  const record=feature.topologyReferences;
  const follow=feature.op==='faceHole'&&feature.params?.followFace===true;
  if(record===undefined&&!capture&&!follow)return feature;
  const paths=supportedReferencePaths(feature);
  if(record!==undefined&&!featureReferencesCover(feature,record))throw staleTopology('unsupported',{featureId:feature.id});
  if(!paths){
    if(follow)throw staleTopology('unsupported',{featureId:feature.id});
    return feature;
  }
  if(feature.op==='surfaceBridge'){
    try{
      const geometries=inspectSurfaceBridgeReferences(feature,id=>{
        const shape=inputs.get(id);
        if(!shape?.wrapped)throw staleTopology('unsupported',{sourceFeatureId:id});
        return inspectReferenceGeometry(shape,cad,{bridgeCurves:true});
      });
      const {params,bindings}=record?rebindSurfaceBridgeReferences(feature,geometries):{params:feature.params,bindings:[]};
      const topologyReferences=captureSurfaceBridgeReferences({...feature,params},geometries);
      if(!record||JSON.stringify(record)!==JSON.stringify(topologyReferences))updates.push({featureId:feature.id,topologyReferences,bindings});
      return record?{...feature,params}:feature;
    }catch(error){
      if(record||isWasmMemoryError(error)||error instanceof RangeError)throw error;
      return feature;
    }
  }
  const sourceFeatureId=feature.refs[0],shape=inputs.get(sourceFeatureId);
  if(!shape?.wrapped||paths.length>128){
    if(record||follow)throw staleTopology('unsupported',{sourceFeatureId});
    return feature;
  }
  try{
    // A failed optional capture must leave the original history guard in force.
    const geometry=inspectReferenceGeometry(shape,cad);
    const {params,bindings}=record?rebindFeatureReferences(geometry,record,{sourceFeatureId,params:feature.params}):
      {params:feature.params,bindings:[]};
    const holePoint=follow&&record?followHolePoint(feature,params,geometry):null;
    if(holePoint)params.point=holePoint;
    const topologyReferences=captureFeatureReferences(geometry,{sourceFeatureId,params,paths});
    if(follow){
      const support=captureHolePointSupport({...feature,params},geometry,topologyReferences);
      if(!support)throw Object.assign(staleTopology('unsupported',{sourceFeatureId,faceId:params.faceId}),{
        message:'孔心跟随要求唯一的平行外平面，且孔心须在有效面内。请核对孔心坐标及表达式约束。'});
      topologyReferences.holePointSupport=support;
    }
    if(!record||JSON.stringify(record)!==JSON.stringify(topologyReferences)){
      updates.push({featureId:feature.id,topologyReferences,bindings,...(holePoint?{holePoint}:{})});
    }
    return record?{...feature,params}:feature;
  }catch(error){
    if(record||follow||isWasmMemoryError(error)||error instanceof RangeError)throw error;
    return feature;
  }
}
