import {captureSurfaceBridgeReferences,inspectSurfaceBridgeReferences,rebindSurfaceBridgeReferences} from './modeling/feature-references/bridge.js';
import {legacyChamferEdges} from './modeling/feature-references/contract.js';
import {patternRoles,patternLineage} from './modeling/feature-references/pattern-roles.js';
import {sheetSupportRoles} from './modeling/feature-references/sheet-support.js';
import {capBoundaryRoles} from './modeling/feature-references/cap-support.js';
import {revolutionRoles,extrudedRimRoles,cutRimRoles,draftedStockRoles,inspectReferenceGeometry,
  staleTopology,withDrillPlaneRoles,withEndPlaneGuards} from './modeling/feature-references/geometry.js';
import {captureExtendedReferences,captureFeatureReferences,featureReferencesCover,rebindExtendedReferences,rebindFeatureReferences,supportedReferencePaths} from './modeling/feature-references/feature.js';
import {multiSourceReferenceSlots,signedFaceOperations} from './modeling/feature-references/contract.js';
import {captureHolePointSupport,capturePlanePointSupport,followHolePoint,followLogoPoint,isSingleFaceLogo} from './modeling/feature-references/follow-face.js';
import {isWasmMemoryError} from './modeling/io/display-budget.js';
import {deformedBoxRoles} from './modeling/feature-references/deformed-box.js';
import {loftRimRoles,curvedRoles,captureCurvePoint,followCurvePoint,unionEdgeRoles,draftPlaneRoles,draftOpeningRoles} from './modeling/feature-references/profile-support.js';
import {contractHash} from './contracts/operation-schema.js';

export function rememberRoundMode(feature, shape, updates) {
  if (feature.op !== 'round' || (feature.params.mode ?? 'auto') !== 'auto') return;
  const report = shape?.roundReport;
  if (!['edge', 'end'].includes(report?.mode)) return;
  if (report.requestedMode !== 'auto') shape.roundReport = {...report,requestedMode:'auto'};
  const update = updates.at(-1);
  if (update?.featureId === feature.id) update.topologyReferences.roundMode = report.mode;
}

const endPlaneOperations = new Set(['shell','faceGroove','relief']);
const finishingOperations = new Set(['fillet','chamfer']);

// A change of slope changes the whole solid's topology guard. Resizing a
// distant bore changes the start cap's exact signature too. For this one
// selection, retain the source sketch and all trims except inner diameters.
const drillBasePrefix='oblique-drill-base:';
function drillBaseGuard(source,history,geometry,shape,cad,feature,faceId){
  const p=source?.params,sketchId=source?.refs?.[0],sketch=history?.get(sketchId);
  if(source?.op!=='profileExtrude'||source.refs.length!==1||source.placement||
     p.operation!=='newBody'||p.extent!=='toPlane'||
     sketch?.op!=='sketchProfile'||sketch.placement||sketch.params.regions?.length!==1||
     feature.placement||feature.params.through!==true)return null;
  const profile=sketch.params,[region]=profile.regions;
  const inner=new Set(profile.loops.filter(loop=>region.holeLoopIds?.includes(loop.id)&&loop.edges.length===1)
    .map(loop=>loop.edges[0].entityId));
  const bore=e=>e.type==='circle'&&inner.has(e.id);
  if(!profile.entities.some(bore))return null;
  const role=p.direction===1?'plane:2:min':'plane:2:max';
  const caps=geometry.faces.filter(f=>f.role===role),[cap]=caps;
  if(caps.length!==1||(faceId!==undefined&&cap.id!==faceId)||cap.type!=='PLANE'||
     !geometry.faces.some(f=>f.normal&&p.direction*f.normal[2]>0&&p.direction*f.normal[2]<1-1e-10)||
     cap.wireCount!==region.holeLoopIds.length+1||Math.abs(cap.normal[2]+p.direction)>1e-9||
     Math.abs(cap.center[2])>1e-7)return null;
  // The complete drill footprint must still lie on the current trimmed face.
  const [hold,release]=cad.localGC();
  try{
    const face=shape.faces.map(hold)[cap.id],point=hold(cad.makeVertex(feature.params.point));
    if(!(cad.measureDistanceBetween(face,point)<=1e-7)||
       !face.wires.map(hold).every(wire=>cad.measureDistanceBetween(wire,point)>feature.params.radius+1e-7))return null;
  }finally{release();}
  const entities=profile.entities.map(e=>bore(e)?{...e,diameterMm:null}:e);
  const topologyGuard=drillBasePrefix+contractHash([sketchId,{...profile,entities},role,cap.orientation,cap.wireCount]);
  return {topologyGuard,cap};
}

export function refreshCheckpointReferences(feature, inputs, cad, updates, history) {
  const saved = feature.topologyReferences;
  if (saved === undefined) {
    resolveRebuildFeature(feature, inputs, cad, updates, true, history);
    return;
  }
  const refreshable = (feature.op === 'faceHole' && feature.params.followFace !== true) ||
    feature.op === 'surfaceBridge' || feature.op === 'blendCurve' || feature.op==='extendCurve'||feature.op==='splitCurve'||feature.op==='thickenFace';
  const patterned=patternLineage(history?.get(feature.refs?.[0]),history);
  if (!patterned && !endPlaneOperations.has(feature.op) && !finishingOperations.has(feature.op) && !isSingleFaceLogo(feature) && feature.op!=='flattenFace' &&
      (!refreshable || !saved.bindings.some(({selection}) =>
        selection.anchors[0].role == null && selection.kind === (['faceHole','thickenFace'].includes(feature.op) ? 'face' : 'edge')))) return;
  // An already restored result only needs stronger evidence from its exact
  // sources. A role match is for rebuilding, not for upgrading a checkpoint.
  const candidate = [];
  try { resolveRebuildFeature(feature, inputs, cad, candidate, true, history); }
  catch (error) { if (error.code !== 'STALE_REFERENCE') throw error; }
  for (const row of candidate) {
    if (row.bindings.every(item => item.method === 'exact')) updates.push(row);
  }
}

// Capture is optional on new operations. Recorded selections must always
// resolve on the actual detached BRep that the operation will modify.
export function resolveRebuildFeature(feature,inputs,cad,updates,capture,history){
  const record=feature.topologyReferences;
  const follow=feature.op==='faceHole'&&feature.params?.followFace===true;
  if(record===undefined&&!capture&&!follow)return feature;
  const paths=supportedReferencePaths(feature);
  const legacy=record&&legacyChamferEdges(feature,record);
  if(record!==undefined&&!legacy&&!featureReferencesCover(feature,record))throw staleTopology('unsupported',{featureId:feature.id});
  if(!paths){
    if(follow)throw staleTopology('unsupported',{featureId:feature.id});
    return feature;
  }
  const slots=multiSourceReferenceSlots(feature);
  if(slots){
    try{
      const bridge=feature.op==='surfaceBridge';
      const read=id=>{
        const shape=inputs.get(id);
        if(!shape?.wrapped)throw staleTopology('unsupported',{sourceFeatureId:id});
        // A translated curve witness alone can land on a different copy.
        // Require a station match also for selectors on secondary references.
        const source=history?.get(id),patterned=patternLineage(source,history);
        const geometry=inspectReferenceGeometry(shape,cad,{bridgeCurves:bridge&&!patterned,extendedSelection:!bridge,
          stableSheetRoles:['patchOpening','variableBridge','blendCurve'].includes(feature.op),stableRodRoles:feature.op==='rodJunction'});
        return patterned?patternRoles(geometry,shape,cad,source,inputs,history):geometry;
      };
      const geometries=bridge?inspectSurfaceBridgeReferences(feature,read):
        new Map([...new Set(slots.map(slot=>slot.sourceFeatureId))].map(id=>[id,read(id)]));
      const rebind=bridge?rebindSurfaceBridgeReferences:rebindExtendedReferences;
      const captureReferences=bridge?captureSurfaceBridgeReferences:captureExtendedReferences;
      const {params,bindings}=record?rebind(feature,geometries):{params:feature.params,bindings:[]};
      const topologyReferences=captureReferences({...feature,params},geometries);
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
    const source=history?.get(sourceFeatureId);
    const finishing=finishingOperations.has(feature.op);
    let geometry=inspectReferenceGeometry(shape,cad,{finishing,
      resizedStock:finishing&&source?.op==='transform'&&!!source.params.sizeMm&&!!record});
    if(feature.op==='surfaceFill')geometry=capBoundaryRoles(geometry,shape,cad,source,inputs,history,feature);
    if(finishing){
      if(source?.op==='advancedLoft'||source?.op==='profileLoft')
        geometry=loftRimRoles(geometry,shape,source.op==='profileLoft'&&source.refs.length===2);
      else if(source?.op==='cut'&&!patternLineage(source,history))
        geometry=cutRimRoles(geometry,shape,cad,source,inputs,history);
      else if(source?.op==='union')geometry=unionEdgeRoles(withEndPlaneGuards(geometry),shape);
      else geometry=deformedBoxRoles(geometry,shape,inputs,source);
    }
    if(feature.op==='logo'&&isSingleFaceLogo(feature)&&source?.op==='draftByPlane')
      geometry=draftPlaneRoles(geometry,source);
    if(feature.op==='curvedLogo'||feature.op==='flattenFace')geometry=curvedRoles(geometry,source);
    if(endPlaneOperations.has(feature.op)&&paths.length===1)geometry=withEndPlaneGuards(geometry);
    if(finishing||feature.op==='shell'){
      if(source?.op==='revolve'||(source?.op==='profileRevolve'&&source.refs.length===1))
        geometry=revolutionRoles(geometry,shape,cad);
      if(['draftFaces','draftByPlane'].includes(source?.op))geometry=draftedStockRoles(geometry,source);
      if(finishing&&source?.op==='profileExtrude'){
        const direct=source.refs.length===1&&source.params.operation==='newBody'&&!source.placement;
        geometry=extrudedRimRoles(geometry,shape,cad,direct?history.get(source.refs[0]):null);
      }
    }
    if(feature.op==='faceHole'&&!follow)geometry=withDrillPlaneRoles(geometry);
    if(feature.op==='extendCurve'&&source?.op==='helix'&&!geometry.faces.length&&geometry.edges.length===1){
      const [edge]=geometry.edges;
      geometry.edges=[{...edge,role:JSON.stringify(['helix',edge.type,source.params.leftHanded??false])}];
    }
    if(feature.op==='splitCurve'&&source?.op==='spatialSpline'&&!geometry.faces.length&&geometry.edges.length===1){
      const [edge]=geometry.edges;
      geometry.edges=[{...edge,role:JSON.stringify(['spline',edge.type,source.params.closed??false,source.params.method])}];
    }
    if(['waterlines','surfaceSculpt','thickenFace'].includes(feature.op)&&geometry.faces.length===1){
      const [face]=geometry.faces;
      if(face.type==='BSPLINE_SURFACE'&&face.wireCount===1){
        // These tools select the single trimmed sheet from the same feature.
        // The topology guard still rejects splits and changed boundary kinds.
        geometry.faces=[{...face,role:`single-spline-sheet:${face.orientation}`}];
      }
    }
    geometry=sheetSupportRoles(geometry,shape,cad,feature,source,history);
    if(feature.op==='shell'||feature.op==='faceHole')geometry=draftOpeningRoles(geometry,source,history,feature,shape,cad);
    geometry=patternRoles(geometry,shape,cad,source,inputs,history);
    const saved=feature.op==='faceHole'?record?.bindings[0].selection:null;
    const scoped=typeof saved?.topologyGuard==='string'&&saved.topologyGuard.startsWith(drillBasePrefix);
    const base=scoped?drillBaseGuard(source,history,geometry,shape,cad,feature):null;
    if(scoped){
      // Even an exact geometry hit cannot transfer a drill to a new sketch.
      if(base?.topologyGuard!==saved.topologyGuard||base.cap.role!==saved.anchors[0].role)
        throw staleTopology('missing',{sourceFeatureId});
      geometry={...geometry,topologyGuard:base.topologyGuard};
    }
    const {params,bindings}=record?rebindFeatureReferences(geometry,record,{sourceFeatureId,params:legacy||feature.params,operation:feature.op}):
      {params:feature.params,bindings:[]};
    if(base&&params.faceId!==base.cap.id)throw staleTopology('missing',{sourceFeatureId});
    if(legacy){
      const faceId=feature.params.referenceFaceId;
      if(!bindings.every(b=>b.method==='exact'&&b.id===b.oldId&&geometry.edges[b.id]?.adjacentFaceIds.includes(faceId)))
        throw staleTopology('missing',{sourceFeatureId});
      params.referenceFaceId=faceId;
    }
    const holePoint=follow&&record?followHolePoint(feature,params,geometry):null;
    if(holePoint)params.point=holePoint;
    const logoPoint=record&&isSingleFaceLogo(feature)?
      followLogoPoint(feature,params,geometry)??followCurvePoint(feature,shape,params,bindings):null;
    if(logoPoint)params.point=logoPoint;
    if(feature.op==='faceHole'&&!scoped){
      // Older references must resolve under their original rules first.
      const support=drillBaseGuard(source,history,geometry,shape,cad,{...feature,params},params.faceId);
      if(support)geometry={...geometry,topologyGuard:support.topologyGuard};
    }
    const topologyReferences=captureFeatureReferences(geometry,{sourceFeatureId,params,paths});
    if(isSingleFaceLogo(feature)){
      const support=capturePlanePointSupport({...feature,params},geometry,topologyReferences)??
        captureCurvePoint({...feature,params},shape,topologyReferences);
      if(support)topologyReferences.logoPointSupport=support;
    }
    if(feature.op==='round'&&record?.roundMode&&(params.mode??'auto')==='auto'){
      topologyReferences.roundMode=record.roundMode;
      params.mode=record.roundMode;
    }
    if(follow){
      const support=captureHolePointSupport({...feature,params},geometry,topologyReferences);
      if(!support)throw Object.assign(staleTopology('unsupported',{sourceFeatureId,faceId:params.faceId}),{
        message:'孔心跟随要求唯一的平行外平面，且孔心须在有效面内。请核对孔心坐标及表达式约束。'});
      topologyReferences.holePointSupport=support;
    }
    if(!record||JSON.stringify(record)!==JSON.stringify(topologyReferences)){
      updates.push({featureId:feature.id,topologyReferences,bindings,...(holePoint?{holePoint}:{}),...(logoPoint?{logoPoint}:{})});
    }
    if(record&&signedFaceOperations.has(feature.op)&&(params.targetFaceSignature||
       (logoPoint&&feature.op==='logo'&&params.targetFaceCenter))){
      // Creation audit fields stay in history. Run this operation with the
      // signature and metrics of the face proved by the persistent binding.
      const face=geometry.faces.find(item=>item.id===params.faceId);
      if(params.targetFaceSignature)params.targetFaceSignature=face.signature;
      if(params.targetFaceCenter!==undefined)params.targetFaceCenter=face.center;
      if(params.targetFaceArea!==undefined){
        const faces=shape.faces;
        try{params.targetFaceArea=cad.measureArea(faces[params.faceId]);}
        finally{faces.forEach(item=>item.delete());}
      }
    }
    return record?{...feature,params}:feature;
  }catch(error){
    if(record||follow||isWasmMemoryError(error)||error instanceof RangeError)throw error;
    return feature;
  }
}
