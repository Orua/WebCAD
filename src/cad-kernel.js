import {checkPeriodicVolume} from './modeling/periodic-volume.js';
import {immutableVolume,observedIntegratedVolume,preciseVolume} from './modeling/precise-volume.js';
import {reconstructMesh,inspectMeshSource,auditMeshReconstruction,traceMeshReconstructionSection} from './mesh/reconstruction/reconstruct-mesh.js';
import {buildScultaFeature} from './mesh/reconstruction/sculta-transaction.js';
import {buildBSplineSolid} from './workbench/bspline-solid.js';
import {buildWorkbenchProgram, placeWorkbenchShape} from './workbench/model-kernel.js';
import {releaseNativeBoolean} from './modeling/io/native-boolean-lifetime.js';
import {applyBodyResize} from './body-resize.js';
import {selectBooleanSolid,validSolidSelection} from './modeling/boolean-result-selection.js';
import {resultDisplayNames} from './boolean-naming.js';
import {normalizeExtrudeHoles,holeTopologyOk} from './extrude-holes.js';
import {buildTap} from './modeling/manufacturing/tap-tool.js';
import {sampleMeshRelief} from './mesh/relief-sample.js';
import {exactSourceBytes} from './exact-source.js';
import {MeshShape} from './mesh/mesh-shape.js';
import {makeReliefPlate} from './mesh/relief-plate.js';
import {makeHeightfieldRelief} from './mesh/heightfield-relief.js';
import {meshBoolean} from './mesh/mesh-boolean.js';
import {legacyReliefParams} from './relief-param-migration.js';
import {editMeshRelief} from './mesh/relief-edit.js';
import {assertPatternExecution} from './machining-intent.js';
import {sameSurfaceType} from './surface-type.js';
import {meshError} from './mesh/mesh-contract.js';
import {LIMITS} from './limits.js';
import {createTechnicalDrawing} from './drawing/technical-drawing.js';
import {inspectDesignRequirements} from './design-inspection.js';
import {findExactDragSnap} from './modeling/interaction/drag-snap.js';
import * as cad from 'replicad';
import {exportColoredSTEP, stabilizeSphereLoops} from './modeling/io/step-export.js';
import {readStepBytes} from './modeling/io/step-reader.js';
import {build as raisedSpan} from './modeling/details/raisedSpan.js';
import {build as groupedCut} from './modeling/details/groupedCut.js';
import {build as boundedFillet} from './modeling/details/boundedFillet.js';
import {build as patchOpening} from './modeling/details/patchOpening.js';
import {assessFit} from './modeling/fit-expectation.js';
import {exportFacetedSTEP} from './modeling/io/faceted-step-export.js';
import {exportCombinedSTL} from './modeling/io/combined-stl-export.js';
import {meshIntegrity,binaryStl} from './modeling/io/mesh-integrity.js';
import {applyMirrorVariation,overriddenParams} from './mirror-variation.js';
import {robustUnion} from './modeling/robust-union.js';
import {verifyUnionMaterial} from './modeling/union-material.js';
import {unionStrategy} from './legacy-topology-policy.js';
import {initializeFaceOrigins,copyFaceOrigins,blendContext,originSignatures,restoreFaceOrigins,cutWithFaceOrigins,cutDrill,orderedFuseWithFaceOrigins} from './modeling/face-origins.js';
import {buildBlendRadius} from './blend-radius.js';
import {probeBlendRadius} from './blend-radius-search.js';
import {rangedBlend} from './blend-radius-range.js';
import {finishBooleanBlend} from './modeling/boolean-blend.js';
import {buildBumpSet} from './bump-set.js';
import {failureContext} from './feature-dependencies.js';
import {refreshCheckpointReferences,rememberRoundMode,resolveRebuildFeature} from './rebuild-references.js';
import {supportedReferencePaths} from './modeling/feature-references/contract.js';
import {effectiveDocument} from './feature-suppression.js';
import {resolveCage} from './subd-templates.js';
import {buildSubdBRep} from './subd-brep.js';
import {applySubdBrushes} from './subd-brushes.js';
import {buildBoundGuidedLoft} from './guided-loft-binding.js';
import {buildEllipsoid} from './ellipsoid.js';
import {renderQuality} from './render-quality.js';
import {EXACT_DISPLAY} from './viewport/exact-display-policy.js';
import {displayEdges,preciseDisplayEdges,displayMetadata,isPlanarPolygon} from './modeling/io/adaptive-display.js';
import {DISPLAY_BUDGET,displayComplexity,displayRefinementError,isWasmMemoryError,meshFacesProgressively,recoverMissingFaces,canMeshTrimmedBodyTogether} from './modeling/io/display-budget.js';
import { buildQuickModel } from './quick-models.js';
import { buildLogoOnPlane, buildVectorProfile } from './logo-model.js';
import {buildRelief} from './modeling/manufacturing/relief.js';
import {prepareCompiledReliefPlan} from './services/relief-plan.js';
import {computeExact,exactProcessing,exactDesign,readFfdControlEnvelope} from './modeling/exact-geometry.js';
import {prepareShoulderPlan} from './services/shoulder-plan.js';
import {inspectFaceRoundSource} from './services/face-round-plan.js';
import {geometryFeatureSignature} from './services/geometry-signature.js';
import {ReliefLayerCache} from './modeling/manufacturing/relief-layer-cache.js';
import {binaryHash} from './contracts/operation-schema.js';
import {planarFace as referencePlanarFace} from './reference-profile-wires.js';
import {verifyReliefDesignBinding,readPlanarSupport} from './modeling/manufacturing/relief-design-binding.js';
import { buildAdvancedLoft } from './advanced-loft.js';
import { buildCurveSweep } from './curve-sweep.js';
import { buildShell } from './modeling/shell-solid.js';
import { buildArcProfile } from './arc-profile.js';
import { buildCurvedLogo } from './curved-logo.js';
import { buildProjectedLogo } from './projected-logo.js';
import { buildProjectedGroove, recordGrooveSupport } from './projected-groove.js';
import { buildFittedSurface } from './fitted-surface.js';
import { buildFaceThickness } from './surface-thickness.js';
import { extractPlaneSection, extractFaceBoundary } from './reference-curves.js';
import { sewFaces, surfaceTrim, diagnoseSurface } from './surface-repair.js';
import {buildSurfaceFairing} from './modeling/manufacturing/surface-fairing.js';
import {buildSurfaceSculpt} from './modeling/manufacturing/surface-sculpt.js';
import {buildSurfaceFill} from './modeling/manufacturing/surface-fill.js';
import {useExactCylinderCap} from './modeling/feature-references/cap-support.js';
import {construct} from './modeling/freeform/construction.js';
import {curveOps} from './modeling/freeform/curve-ops.js';
import {surfaceOps} from './modeling/freeform/surface-ops.js';
import {advancedOps} from './modeling/freeform/rotation-sweep.js';
import {transitionOps} from './modeling/freeform/solid-transition.js';
import {buildMixedCurve} from './modeling/freeform/mixed-curve.js';
import {extractIsoCurve,wrapCurveOnFace} from './modeling/freeform/face-curves.js';
import {buildSpatialSpline} from './modeling/freeform/spatial-spline.js';
import {buildNetworkSurface} from './modeling/freeform/network-surface.js';
import {projectCurveOnFace} from './modeling/freeform/project-curve.js';
import {buildSurfaceBridge} from './modeling/freeform/surface-bridge.js';
import {replaceSurfacePatch} from './modeling/freeform/replace-patch.js';
import {analyzeSlopeContinue as analyzeSlopeContinueExact, buildSlopeContinue} from './modeling/freeform/slope-continue.js';
import {calculateSurfaceAnalysis} from './modeling/freeform/surface-analysis.js';
import {freeformIds} from './modeling/freeform/freeform-contracts.js';
import { queryShapeGeometry } from './geometry-query.js';
import { logoFaceSignature, remapSignedFace } from './logo-face-signature.js';
import { buildReferenceExtrude } from './reference-profile-extrude.js';
import { buildReferenceLoft } from './reference-profile-loft.js';
import { buildSmoothTransition } from './smooth-transition.js';
import {buildBadge} from './modeling/manufacturing/badge-tool.js';
import { buildEdgeBlend ,buildSelectorFillet} from './edge-blend.js';
import {buildPathPattern,restorePathPatternReport} from './modeling/organization/path-pattern-output.js';
import {patternOutput} from './modeling/organization/pattern-output.js';
import {buildRoundTool,inspectRoundTool} from './modeling/rounding/round-tool.js';
import {buildEndRounding} from './modeling/rounding/end-rounding.js';
import {buildRounding} from './modeling/rounding/index.js';
import {rotateVector,worldPoint} from './work-frame.js';
import {cageFrame,placeSubdivisionReport} from './modeling/freeform-editor/cage-frame.js';
import {placementPolicy} from './placement-policy.js';
import {halfLengthPoint} from './arc-length.js';
import {resolveAlignPose} from './align-mode.js';
import {nearestBrepReferences} from './nearest-brep.js';
import {buildSketchProfile} from './profile-model.js';
import {repairProfile} from './profile-repair.js';
import {buildProfileOffset} from './profile-offset.js';
import {buildProfileExtrude} from './profile-extrude.js';
import {SectionCache} from './modeling/inspection/section-compare.js';
import {measureRelationExact} from './relation-measure.js';
import {buildHoleWizard} from './hole-wizard.js';
import {buildDraftFaces,inspectDraftExact} from './draft-tools.js';
import {buildProfileRevolve,buildProfileSweep,buildProfileLoft} from './modeling/profiles/profile-solid-features.js';
import {buildOffsetSolid,buildOffsetSurface,buildDraftByPlane} from './modeling/manufacturing/direct-modeling-tools.js';
import {buildRefineShape} from './modeling/manufacturing/refine-shape.js';
import {buildHelix,buildCoil,buildThread} from './modeling/manufacturing/helical-tools.js';
import {buildFaceMachining} from './modeling/manufacturing/face-machining.js';
import {profileSolidIds,mechanicalPreservedIds} from './mechanical-tool-contracts.js';
import {resolveProfileRecipe,constrainProfileRecipe} from './modeling/profiles/profile-constraint-history.js';
import {measureRegionVolume} from './modeling/inspection/region-volume.js';

// This adapter owns every BRep handle; displayed topology IDs are array indices,
// not OpenCascade's transient hash codes. It is also executable in Node tests.
const dispose = value => { try { value?.delete(); } catch {} };
function includeModelReports(body,shape){
  for(const key of ['subdApproximation','surfaceFairingReport','surfaceSculptReport','surfaceFillReport','freeformReport','workbenchReport','pathPatternReport']){
    if(shape[key]!==undefined)body[key]=shape[key];
  }
}
function sourcePointForShape(shape,placement){if(placement.sourcePoint!==null)return placement.sourcePoint;const box=shape.boundingBox;try{const [min,max]=box.bounds;return [(min[0]+max[0])/2,(min[1]+max[1])/2,placement.sourceAnchor.kind==='bottom-center'?min[2]:(min[2]+max[2])/2];}finally{dispose(box);}}
function placeCreation(shape,placement){
  const {frameSnapshot:frame}=placement,sourcePoint=sourcePointForShape(shape,placement);
  let out=shape.translate(sourcePoint.map(v=>-v));
  const [x,y,z,w]=frame.quaternion,axisLength=Math.hypot(x,y,z);
  if(axisLength>1e-12){const rotated=out.rotate(2*Math.atan2(axisLength,w)*180/Math.PI,[0,0,0],[x/axisLength,y/axisLength,z/axisLength]);dispose(out);out=rotated;}
  const translated=out.translate(...frame.origin);dispose(out);
  if(shape.chainReport)translated.chainReport=shape.chainReport;
  // Fitting residuals and sample stations describe the source grid, before
  // the rigid placement. Never reinterpret them as world-space coordinates.
  if(shape.freeformReport?.kind==='fittedSurface')translated.freeformReport=shape.freeformReport;
  for(const key of ['ellipsoidReport','guidedLoftReport','loftReport','variationReport','blendRadiusReport','radiusSearchReport','sourceFreeJunctionReport','sourceJunctionReport','warnings'])if(shape[key]!==undefined)translated[key]=shape[key];
  if(shape.subdApproximation)translated.subdApproximation=placeSubdivisionReport(shape.subdApproximation,cageFrame(placement,sourcePoint));
  if(shape.threadReport){const r=shape.threadReport;translated.threadReport={...r,axisOrigin:worldPoint(frame,r.axisOrigin.map((v,i)=>v-sourcePoint[i])),axisDirection:rotateVector(frame.quaternion,r.axisDirection),coordinateSystem:'world'};}
  return translated;
}
import {integratedArea} from './modeling/surface-area.js';
const positive = (p, key, fallback) => {
  const n = Number(p[key] ?? fallback);
  if (!Number.isFinite(n) || n <= 0) throw new Error(`${key} 必须大于 0`);
  return n;
};
const finite = (p, key, fallback = 0) => {
  const n = Number(p[key] ?? fallback);
  if (!Number.isFinite(n)) throw new Error(`${key} 必须是有限数值`);
  return n;
};
function planeName(p) {
  const plane = p.plane || 'XY';
  if (!['XY', 'XZ', 'YZ'].includes(plane)) throw new Error('平面必须为 XY、XZ 或 YZ');
  return plane;
}
function localPlaneBasis(name){return {XY:{x:[1,0,0],normal:[0,0,1],offset:d=>[0,0,d]},XZ:{x:[1,0,0],normal:[0,-1,0],offset:d=>[0,d,0]},YZ:{x:[0,1,0],normal:[1,0,0],offset:d=>[d,0,0]}}[name];}
function axisVector(p) {
  const value = { X: [1, 0, 0], Y: [0, 1, 0], Z: [0, 0, 1] }[p.axis || 'Z'];
  if (!value) throw new Error('轴方向必须为 X、Y 或 Z');
  return value;
}
// A rigid copy can retain edge tolerances below the discrepancy of its
// transformed pcurves. Recompute only on detached, unfused copies. Do not
// accept a change beyond 10 nm or skip the final geometric validity check.
function verifyRigidCopies(shape,feature,oc) {
  const {op,params:p} = feature;
  if (!(op==='mirror' && !p.variation && !p.linkedOverrides ||
        (op==='linearPattern'||op==='circularPattern'||op==='pathPattern') && (p.outputMode??'compound')==='compound')) return false;
  oc.BRepLib.UpdateTolerances(shape.wrapped,true);
  for (const [kind,cast] of [['face','Face'],['edge','Edge'],['vertex','Vertex']]) {
    for (const raw of cad.iterTopo(shape.wrapped,kind)) {
      let part;
      try {
        part=oc.TopoDS[cast](raw);
        if (!(oc.BRep_Tool.Tolerance(part)<=1e-5)) return false;
      } finally { dispose(part); dispose(raw); }
    }
  }
  const check=new oc.BRepCheck_Analyzer(shape.wrapped,true,false,false);
  try { return check.IsValid(); } finally { dispose(check); }
}

function instanceCount(p) {
  const count = finite(p, 'count', 3);
  if (!Number.isInteger(count) || count < 2 || count > 100) throw new Error('阵列数量必须是 2–100 的整数（包含原件）');
  return count;
}
function profile(p) {
  if(p.profile==='roundedRectangle') {
    const width=positive(p,'width',20),depth=positive(p,'depth',10),radius=positive(p,'cornerRadius',2);
    if(radius>=Math.min(width,depth)/2)throw new Error('圆角半径须小于矩形短边的一半');
    return cad.drawRoundedRectangle(width,depth,radius);
  }
  if(p.profile==='arc') {
    const radius=positive(p,'radius',10),start=finite(p,'startAngle',0)*Math.PI/180,end=finite(p,'endAngle',90)*Math.PI/180,delta=end-start;
    if(Math.abs(delta)<1e-8||Math.abs(delta)>=2*Math.PI-1e-8)throw new Error('圆弧扫角绝对值须大于 0 且小于 360°');
    const pt=t=>[radius*Math.cos(t),radius*Math.sin(t)],drawing=cad.draw(pt(start)).threePointsArcTo(pt(end),pt((start+end)/2));
    if((p.closure||'sector')==='sector')drawing.lineTo([0,0]);
    else if(p.closure!=='segment')throw new Error('圆弧闭合方式须为 sector 或 segment');
    return drawing.close();
  }
  if (p.profile === 'circle') return cad.drawCircle(positive(p, 'radius', 5));
  if (!p.profile || p.profile === 'rectangle') return cad.drawRectangle(positive(p, 'width', 20), positive(p, 'depth', 10));
  if (p.profile !== 'polygon') throw new Error('不支持的轮廓类型');
  const points = p.points;
  if (!Array.isArray(points) || points.length < 3 || points.length > 1000 || points.some(pt => !Array.isArray(pt) || pt.length !== 2 || pt.some(n => !Number.isFinite(n)))) throw new Error('多边形需要 3–1000 个有效坐标点');
  const pen = cad.draw(points[0]);
  for (const pt of points.slice(1)) pen.lineTo(pt);
  return pen.close();
}
function applyTransform(shape, p) {
  assertBoundsAlignment(p);
  let out = shape.clone();
  try {
    const scale = positive(p, 'scale', 1);
    if (scale !== 1) out = out.scale(scale);
    for (const [key, axis] of [['rx', [1, 0, 0]], ['ry', [0, 1, 0]], ['rz', [0, 0, 1]]]) {
      const angle = finite(p, key); if (angle) out = out.rotate(angle, [0, 0, 0], axis);
    }
    if(p.align){
      const box=out.boundingBox;
      try{const report=boundsAlignment(box.bounds,p.align),aligned=out.translate(...report.deltaMm);aligned.alignmentReport=report;return aligned;}
      finally{dispose(box);}
    }
    const mode=p.positionMode??'relative';
    if(!['relative','absolute'].includes(mode))throw new Error('移动模式必须是 relative 或 absolute');
    const target=['x','y','z'].map(k=>finite(p,k));
    if(mode==='absolute'){
      const missing=['x','y','z'].filter(k=>typeof p[k]!=='number'||!Number.isFinite(p[k]));
      if(missing.length)throw Object.assign(new Error(`绝对位置必须明确填写 X、Y、Z；缺少或无效：${missing.join(', ')}；收到字段：${Object.keys(p).join(', ')}`),{code:'PARAM_SCHEMA_INVALID',path:`args.params.${missing[0]}`});
      const box=out.boundingBox;
      try{const [min,max]=box.bounds;return out.translate(...target.map((v,i)=>v-(min[i]+max[i])/2));}finally{dispose(box);}
    }
    return out.translate(...target);
  } catch (error) { dispose(out); throw error; }
}
function applySpatialTransform(shape,p,placement){
  if(!placement?.frameSnapshot)throw Object.assign(new Error('Spatial transform requires a resolved frame'),{code:'FRAME_INVALID'});
  const frame=placement.frameSnapshot,point=value=>worldPoint(frame,value),vector=value=>rotateVector(frame.quaternion,value);
  if(p.mode==='translate')return shape.clone().translate(...vector(p.delta));
  if(p.mode==='rotate'){const axis=vector(p.axisVector),length=Math.hypot(...axis);return shape.clone().rotate(p.angleDeg,point(p.pivot),axis.map(v=>v/length));}
  if(p.mode==='scale')return shape.clone().scale(p.scale,point(p.pivot));
  if(p.mode==='toPoint'){
    const source=sourcePointForShape(shape,placement),target=point(p.targetPoint);
    if((p.orientation??'preserve')==='preserve')return shape.clone().translate(...target.map((v,i)=>v-source[i]));
    let out=shape.clone().translate(...source.map(v=>-v));
    const [x,y,z,w]=frame.quaternion,length=Math.hypot(x,y,z);
    if(length>1e-12){const rotated=out.rotate(2*Math.atan2(length,w)*180/Math.PI,[0,0,0],[x/length,y/length,z/length]);dispose(out);out=rotated;}
    const positioned=out.translate(...target);dispose(out);return positioned;
  }
  if(p.mode==='align'){
    const pose=resolveAlignPose(p,frame),[x,y,z,w]=pose.rotationQuaternion,length=Math.hypot(x,y,z);
    let out=shape.clone();
    if(length>1e-12){const rotated=out.rotate(2*Math.atan2(length,w)*180/Math.PI,pose.sourcePoint,[x/length,y/length,z/length]);dispose(out);out=rotated;}
    const positioned=out.translate(...pose.targetPoint.map((v,i)=>v-pose.sourcePoint[i]));dispose(out);return positioned;
  }
  throw Object.assign(new Error('Unsupported spatial transform mode'),{code:'PARAM_SCHEMA_INVALID'});
}
function chosenTopology(shape, type, ids) {
  const all = shape[type];
  if (!Array.isArray(ids) || !ids.length || ids.some(id => !Number.isInteger(id) || id < 0 || id >= all.length)) {
    all.forEach(dispose); throw new Error(`请选择有效的${type === 'edges' ? '边' : '面'}`);
  }
  const selected = new Set(ids); const keep = [];
  all.forEach((part, i) => selected.has(i) ? keep.push(part) : dispose(part));
  return keep;
}
function faceBoundaryEdges(shape, faceIds) {
  const faces=chosenTopology(shape,'faces',faceIds);
  let boundaries=[],edges=[],selected=[],success=false;
  try {
    boundaries=faces.flatMap(face=>face.edges);
    edges=shape.edges;
    selected=edges.filter(edge=>boundaries.some(boundary=>boundary.isSame(edge)));
    if(!selected.length)throw new Error('所选面没有可加工的边界边');
    success=true;
    return selected;
  }finally{
    faces.forEach(dispose);boundaries.forEach(dispose);
    edges.forEach(edge=>{if(!success||!selected.includes(edge))dispose(edge);});
  }
}
import {compiledCheckpointBytes,geometryRecipeFingerprint} from './services/geometry-exchange.js';
import {encodeMesh} from './mesh/mesh-codec.js';
import {LOCAL_KERNEL_BUILD_ID,LOCAL_REBUILD_SEMANTICS,GEOMETRY_CODEC,localCheckpointFingerprint} from './services/geometry-exchange.js';
import {recordTimeline} from './document-timeline.js';
import {checkpointReports,restoreCheckpointReports,hasSurfaceSolveReport} from './local-checkpoint-reports.js';
import {isPatternSource} from './modeling/feature-references/pattern-roles.js';
import {buildRodJunction} from './modeling/rounding/rod-junction-tool.js';
import {assertBoundsAlignment,boundsAlignment} from './bounds-alignment.js';
import {rebuildFingerprints} from './rebuild-cache.js';
import {identityMatrix,multiplyMatrix,rigidAlignmentMatrix,rigidCopyMatrix,locateBrep,locatedBody,validateRigidMatrix} from './rigid-instance.js';
import {planBodyAlignment} from './modeling/interaction/align-bodies.js';
import {AssemblyShape,isAssembly,frameMatrix,isIdentityLocation,unionBounds} from './assembly.js';
const isCheckpointBrep=shape=>!!shape&&shape.geometryType!=='mesh'&&!isAssembly(shape);
const hasExactCheckpointInputs=(feature,shapes)=>(feature.refs||[]).every(id=>isCheckpointBrep(shapes.get(id)));
export class CadKernel {
  // Keep volume separate: a Boolean or headless rebuild has not measured area.
  #rebuildVolumes = new WeakMap();
  constructor(oc) { cad.setOC(oc); this.oc = oc; this.shapes = new Map(); this.active = new Map(); this.renderCache = new Map();this.geometryMetrics=new WeakMap();this.bodyMeasurements=new WeakMap();this.bodyDimensionCache=new WeakMap();this.geometrySourceSnapshots=new WeakMap();this.reliefLayerCache=new ReliefLayerCache(); this.historySignature = []; this.importsSignature = ''; this.renderVersion = 0; }
  async operation(feature, shapes, imports, historyFeatures=[],execution={}) {
    assertPatternExecution(feature.op,feature.params);
    const original=legacyReliefParams(feature.op,feature.params||{}),targetFrame=feature.placement?.frameSnapshot;
    const p=targetFrame&&['faceHole','logo'].includes(feature.op)?{...original,point:worldPoint(targetFrame,original.point),frameX:rotateVector(targetFrame.quaternion,[1,0,0]),frameNormal:rotateVector(targetFrame.quaternion,[0,0,1])}:original;
    const refs = feature.refs || [];
    const frame=feature.placement?.frameSnapshot,point=value=>frame?worldPoint(frame,value):value,vector=value=>frame?rotateVector(frame.quaternion,value):value;
    const workPlane=(name,offset=0)=>{const basis=localPlaneBasis(name);return new cad.Plane(point(basis.offset(offset)),vector(basis.x),vector(basis.normal));};
    const sources = refs.map(id => { if (!shapes.has(id)) throw new Error(`找不到引用实体 ${id}`); return shapes.get(id); });
    // Removal changes the active set, not the source geometry. Validate refs
    // before the BRep-only tool gate, and never deserialize inputs for removal.
    if(feature.op==='remove'){if(!sources.length)throw new Error('请选择要删除的实体');return null;}
    if(sources.some(s=>s.geometryType==='mesh')&&!['transform','copy','meshReliefEdit','meshBoolean','meshReconstruct'].includes(feature.op))throw meshError('MESH_TOOL_UNAVAILABLE','This precise BRep tool does not operate on raw meshes; source is retained.');
    const source = () => { if (sources.length !== 1) throw new Error('此操作需要选择一个实体'); return sources[0]; };
    const progress=label=>this.reportRebuildProgress('feature',label,{featureId:feature.id});
    // A stale imported checkpoint must re-run its original exact algorithm.
    // Native and ordinary local operations share the same heap and transaction.
    const legacy=feature.exactRecipe||feature.compiledCheckpoint&&feature.compiledCheckpoint.kind!=='local-rebuild';
    const spatial=['fillet','smoothTransition'].includes(feature.op)&&p.selector?.edgesNear&&
      p.selector.edgesNear.sharpOnly!==false&&Object.keys(p).every(k=>k==='radius'||k==='selector');
    const boundary=feature.op==='round'&&p.faceIds?.length===1&&['auto','edge'].includes(p.mode??'auto')&&
      (p.strength??.5)===.5&&Object.keys(p).every(k=>['mode','strength','faceIds','radiusMm'].includes(k));
    if(feature.op==='deform'||boundary||spatial||
       legacy&&(['union','cut'].includes(feature.op)||feature.op==='relief'&&!p.designBinding)){
      const result=exactProcessing(this.oc,cad,sources,{...feature,params:p},progress);
      if(result)return result;
    }
    switch (feature.op) {
      case 'meshReliefPlate': return new MeshShape(makeReliefPlate(p),{units:'mm',sourceFormat:'generated-mesh',report:{authoritativeEditableKind:'mesh-f64',recipeVersion:1}});
      case 'meshHeightfieldRelief': {
        const key=p.heights?.importKey,item=key?imports[key]:null;
        if(key&&(item?.format!=='heightmap'||!(this.binaryAssets?.[item.assetHash] instanceof Uint8Array)))throw meshError('HEIGHTFIELD_INVALID','Heightmap asset is missing from the project.');
        return new MeshShape(makeHeightfieldRelief(p,key?this.binaryAssets[item.assetHash]:undefined),{units:'mm',sourceFormat:'generated-mesh',report:{authoritativeEditableKind:'heightfield',recipeVersion:1,sculptStrokes:p.sculpt?.length||0}});
      }
      case 'meshBoolean': {
        if(sources.length<2||sources.length>16)throw meshError('MESH_BOOLEAN_INVALID','Select 2–16 bodies.');
        const tol=p.toleranceMm??.05,meshes=sources.map(s=>{if(s.geometryType==='mesh')return s.transformed();const m=s.mesh({tolerance:tol,angularTolerance:.2});return {positions:Float64Array.from(m.vertices),indices:Uint32Array.from(m.triangles)};});
        const result=await meshBoolean(meshes,p.operation);
        return new MeshShape(result.mesh,{units:'mm',sourceFormat:'generated-mesh',report:{authoritativeEditableKind:'mesh-f64',boolean:result.report}});
      }
      case 'raisedSpan': case 'groupedCut': case 'boundedFillet': case 'patchOpening': {
        const run={raisedSpan,groupedCut,boundedFillet,patchOpening}[feature.op];
        try{
          const built=run(sources,p,cad,this.oc,(phase,detail)=>this.reportRebuildProgress('feature',
            '分组减料 · '+phase,{featureId:feature.id,cutStage:phase,...detail}));
          built.detailReport={...built.detailReport,operation:feature.op,sourceIds:[...refs]};
          return built;
        }catch(error){
          if(isWasmMemoryError(error))throw error;
          const code=/^[A-Z][A-Z_0-9]+$/.test(error?.code)?error.code:'GEOMETRY_INVALID';
          const report={operation:feature.op,reason:error.code,...(error.detailReport||error.details)};
          if(feature.op==='groupedCut'&&code==='NO_MATERIAL_REMOVED'&&Number.isInteger(report.tool)&&refs[report.tool]){
            // refs[0] is stock. The one-based cutter number indexes refs directly.
            const details={...error.details,toolId:refs[report.tool]};
            throw Object.assign(new Error(error.message),{code,path:`args.refs[${report.tool}]`,details,report:{...report,toolId:details.toolId}});
          }
          throw Object.assign(new Error(error.message||'精确造型未通过验证'),{code,report});
        }
      }
      case 'meshReconstruct': return reconstructMesh(source(),p,cad);
      case 'meshReliefEdit': {
        const original=source();if(original.geometryType!=='mesh')throw meshError('RELIEF_SOURCE_UNSUPPORTED','This operation edits a mesh; exact BRep requires its own surface operation.');
        const result=editMeshRelief(original.transformed(),p);
        return new MeshShape(result.mesh,{sourceBytes:original.sourceBytes,sourceHash:original.sourceHash,units:'mm',sourceFormat:'edited-mesh',report:{...original.report,edit:result.report}});
      }
      case 'bumpSet': return buildBumpSet(source(),p,feature.id,refs[0]);
      case 'ellipsoid': return buildEllipsoid(p,cad);
      case 'guidedLoft': return buildBoundGuidedLoft(feature,shapes,historyFeatures,cad);
      case 'subdBody': {
        const brushed=applySubdBrushes(resolveCage(p.cage),p.brushes),shape=buildSubdBRep({...p,cage:brushed,sourceTemplate:p.cage?.template},cad);
        shape.subdApproximation.brushReport=brushed.brushReport;
        if(!feature.placement)Object.assign(shape.subdApproximation,placeSubdivisionReport(shape.subdApproximation,cageFrame()));
        shape.warnings=brushed.brushReport.flatMap(item=>item.warning?[item.warning]:[]);
        return shape;
      }
      case 'quickModel': return buildQuickModel(p, cad, {oc:this.oc,roundAll:(shape,radius)=>buildSmoothTransition(shape,{radius,allEdges:true})});
      case 'advancedLoft': return buildAdvancedLoft(p,cad);
      case 'curveSweep': return buildCurveSweep(p,cad);
      case 'arcProfile': return buildArcProfile(p,cad);
      case 'sketchProfile': return buildSketchProfile(p,cad);
      case 'profileRepair': {
        source();
        const sourceFeature=historyFeatures.find(item=>item.id===refs[0]);
        if(sourceFeature?.op!=='sketchProfile')throw new Error('只支持从保存的可编辑解析轮廓派生修复副本');
        const repaired=repairProfile(sourceFeature.params,p),local=buildSketchProfile(repaired.profile,cad);
        let result=local;if(sourceFeature.placement){try{result=placeCreation(local,sourceFeature.placement);}finally{dispose(local);}}
        result.repairReport={sourceId:refs[0],...repaired.receipt};return result;
      }
      case 'profileOffset': return buildProfileOffset(source(),p,cad);
      case 'profileConstraints': {
        source();const solved=constrainProfileRecipe(resolveProfileRecipe(historyFeatures,refs[0]),p.constraints),local=buildSketchProfile(solved.profile,cad);
        let result=local;if(solved.placement){try{result=placeCreation(local,solved.placement);}finally{dispose(local);}}
        result.constraintReport={sourceId:refs[0],coordinateSystem:'frozen-source-local-2D',constraintCount:solved.constraints.length,...solved.diagnostics,primitiveConversion:solved.primitiveConversion,intrinsicConstraints:solved.intrinsicConstraints};return result;
      }
      case 'profileExtrude': {
        const planeNormal=id=>{const parent=historyFeatures.find(item=>item.id===id);if(parent?.op==='sketchProfile')return rotateVector(parent.placement?.frameSnapshot?.quaternion||[0,0,0,1],[0,0,1]);if(['profileOffset','profileRepair','profileConstraints'].includes(parent?.op))return planeNormal(parent.refs?.[0]);return null;};
        return buildProfileExtrude(sources,p,cad,planeNormal(refs[0]));
      }
      case 'draftFaces': return buildDraftFaces(source(),p,this.oc,cad);
      case 'profileRevolve': return buildProfileRevolve(sources,p,cad);
      case 'profileSweep': return buildProfileSweep(sources,p,cad);
      case 'profileLoft': return buildProfileLoft(sources,p,cad);
      case 'offsetSolid': {
        const parent=historyFeatures.find(f=>f.id===refs[0]);
        const operands=parent?.op==='union' && !parent.params.blendRadiusMm && !parent.params.blendLaw &&
          parent.refs.every(id=>shapes.get(id)?.wrapped) ? parent.refs.map(id=>shapes.get(id)) : undefined;
        return buildOffsetSolid(source(),p,this.oc,cad,operands);
      }
      case 'rodJunction': return buildRodJunction(source(),p,this.oc,cad);
      case 'refineShape': return buildRefineShape(source());
      case 'surfaceFill': return buildSurfaceFill(sources,p,cad,{analyticCircle:useExactCylinderCap(feature,historyFeatures,shapes,cad)});
      case 'blendCurve':
      case 'joinCurves':
      case 'extendCurve':
      case 'splitCurve': return construct(feature.op,curveOps[feature.op],sources,p,cad);
      case 'splitSurface':
      case 'joinSurfaces':
      case 'curveOnSurface':
      case 'waterlines':
      case 'flattenFace': return construct(feature.op,surfaceOps[feature.op],sources,p,cad);
      case 'gordonSurface':
      case 'rotationSweep': return construct(feature.op,advancedOps[feature.op],sources,p,cad);
      case 'blendSolid':
      case 'variableBridge':
      case 'reflectLines': return construct(feature.op,transitionOps[feature.op],sources,p,cad);
      case 'mixedCurve': return buildMixedCurve(sources,p,cad);
      case 'isoCurve': return extractIsoCurve(sources,p,cad);
      case 'wrapCurveOnFace': return wrapCurveOnFace(sources,p,cad);
      case 'spatialSpline': return buildSpatialSpline(sources,p,cad);
      case 'networkSurface': return buildNetworkSurface(sources,p,cad);
      case 'projectCurveOnFace': return projectCurveOnFace(sources,p,cad);
      case 'surfaceBridge': return buildSurfaceBridge(sources,p,cad);
      case 'slopeContinue': return buildSlopeContinue(sources,p,cad);
      case 'replaceSurfacePatch': return replaceSurfacePatch(sources,p,cad);
      case 'surfaceSculpt': {
        const input=source(),solids=input.solids;
        try{
          if(solids.length>1)throw Object.assign(new Error('请选择一个实体或曲面件中的 B 样条面'),{code:'SCULPT_UNSUPPORTED_FACE'});
        }finally{solids.forEach(dispose);}
        return buildSurfaceSculpt(input,p,this.oc);
      }
      case 'surfaceFairing': {
        const input=historyFeatures.find(item=>item.id===refs[0]);
        const imported=input?.op==='import'?imports[input.params.key]:null;
        const placement=input?.placement, frame=placement?.frameSnapshot;
        const moved=frame&&(frame.origin.some(value=>Math.abs(value)>1e-9)||Math.abs(Math.abs(frame.quaternion[3])-1)>1e-9);
        if(imported?.format!=='step'||imported.importTransform||moved||placement&&placement.sourceAnchor?.kind!=='model-origin')throw Object.assign(new Error('请选择按原坐标直接导入的 STEP 实体'),{code:'FAIRING_SOURCE_UNSUPPORTED'});
        return buildSurfaceFairing(source(),exactSourceBytes(imported,this.binaryAssets),p,cad,this.oc,
          label=>this.reportRebuildProgress('feature',label,{featureId:feature.id}));
      }
      case 'offsetSurface': return buildOffsetSurface(source(),p,this.oc,cad);
      case 'draftByPlane': return buildDraftByPlane(source(),p,this.oc,cad);
      case 'helix': return buildHelix(p,cad);
      case 'coil': return buildCoil(p,this.oc,cad);
      case 'thread': return buildThread(source(),p,this.oc,cad);
      case 'faceGroove': case 'innerTurn': case 'outerTurn': return buildFaceMachining(source(),p,feature.op,this.oc,cad);
      case 'curvedLogo': return buildCurvedLogo(source(),p,cad);
      case 'scultaPart': return buildScultaFeature(p,cad,feature.reconstruction);
      case 'fittedSurface': return buildFittedSurface(p,cad);
      case 'reliefShoulder': {
        const input=source();
        const plan=prepareShoulderPlan(input,p,this.oc,cad,{inMemory:true});
        const {shape,report}=computeExact(this.oc,cad,input,{
          operation:feature.op,semanticVersion:plan.semanticVersion,strategy:'source-boundary-replacement',
          params:{...plan.params,faceIntent:plan.selectionIntent}
        },label=>this.reportRebuildProgress('feature',label,{featureId:feature.id}));
        shape.reliefReport={...report.shoulderReport,kernelVersion:report.kernelVersion};
        return shape;
      }
      case 'relief': {
        // Fit-bound relief: re-verify frozen source bytes, face, placement, masks and controls before any geometry.
        if(p.designBinding){const shape=source();verifyReliefDesignBinding(p,{sourceSha256:execution.sourceFingerprint?.slice(7),support:readPlanarSupport(shape,p.faceId,cad,referencePlanarFace)});}
        if(p.designBinding&&(p.designBinding.audit?.fitRequest||p.designBinding.audit?.servicesFirstFit||legacy||execution.reliefDesigns?.some(d=>d.id===p.designBinding.audit?.designId&&d.draft.heightSource)))
          return exactDesign(this.oc,cad,source(),feature,execution.reliefDesigns,progress);
        return buildRelief(source(),p,this.oc,cad,{onProgress:this.onProgress,layerCache:this.reliefLayerCache,sourceFingerprint:execution.sourceFingerprint});
      }
      case 'badge': return buildBadge(source(),p,cad);
      case 'thickenFace': return buildFaceThickness(source(),p,cad);
      case 'planeSection': return extractPlaneSection(source(),{plane:p.plane||'XY',offset:p.offset??0,frame,result:p.result??'edges',samples:p.samples??64},cad);
      case 'faceBoundary': return extractFaceBoundary(source(),p.faceId,cad,{boundary:p.boundary??'all'});
      case 'extractFaces': {
        const shape=source(),all=shape.faces,ids=p.faceIds;
        if(!Array.isArray(ids)||!ids.length||ids.some(id=>!Number.isInteger(id)||id<0||id>=all.length)){
          all.forEach(dispose);throw new Error('faceIds 必须是当前源对象范围内的非空面编号数组');
        }
        if(new Set(ids).size!==ids.length){all.forEach(dispose);throw new Error('faceIds 不能包含重复编号');}
        let copies=[],result;
        try{
          copies=ids.map(id=>all[id].clone());
          if(copies.length===1){result=copies[0];copies=[];return result;}
          result=cad.makeCompound(copies);
          if(!result)throw new Error('指定面提取结果为空');
          return result;
        }finally{all.forEach(dispose);copies.forEach(dispose);}
      }
      case 'extractShell': {
        const shape=source(),shells=Array.from(cad.iterTopo(shape.wrapped,'shell'),item=>cad.cast(item)),index=p.shellIndex;
        try{
          if(!Number.isInteger(index)||index<0||index>=shells.length)throw new Error(`壳序号须为 0–${shells.length-1}`);
          return shells[index].clone();
        }finally{shells.forEach(dispose);}
      }
      case 'referenceExtrude': return buildReferenceExtrude(source(),frame?{...p,direction:vector(p.direction)}:p,cad);
      case 'referenceLoft': return buildReferenceLoft(sources,p,cad);
      case 'sewFaces': return sewFaces({refs:sources,tolerance:p.tolerance??0.01,makeSolid:p.makeSolid??false},cad);
      case 'surfaceTrim': {
        if(sources.length!==2)throw new Error('修剪需要源对象和实体刀具');
        const faces=chosenTopology(sources[0],'faces',[p.faceId]);
        try{return surfaceTrim({face:faces[0],tool:sources[1],mode:p.mode==='intersect'||p.mode===undefined?'common':p.mode},cad);}
        finally{faces.forEach(dispose);}
      }
      case 'sweep': {
        const points = p.points;
        if (!Array.isArray(points) || points.length < 2 || points.length > 100 || points.some(v => !Array.isArray(v) || v.length !== 3 || v.some(n => !Number.isFinite(n)))) throw new Error('扫掠路径须为 2–100 个三维坐标点');
        const edges=[]; let wire, plane, drawing, sketch;
        try {
          for(let i=1;i<points.length;i++) {
            if(Math.hypot(...points[i].map((v,k)=>v-points[i-1][k]))<1e-6) throw new Error('扫掠路径不能包含重合的连续点');
            edges.push(cad.makeLine(points[i-1],points[i]));
          }
          wire=cad.assembleWire(edges);
          const t=points[1].map((v,k)=>v-points[0][k]),len=Math.hypot(...t),n=t.map(v=>v/len);
          const seed=Math.abs(n[0])<.9?[1,0,0]:[0,1,0],dot=seed.reduce((s,v,i)=>s+v*n[i],0),x=seed.map((v,i)=>v-dot*n[i]);
          plane=new cad.Plane(points[0],x,n); drawing=profile(p); sketch=drawing.sketchOnPlane(plane);
          return cad.genericSweep(sketch.wire,wire,{frenet:false,transitionMode:'right'});
        } finally {[sketch,drawing,plane,wire,...edges].forEach(dispose);}
      }
      case 'loft': {
        const height=finite(p,'height');if(!height)throw new Error('放样高度不能为 0');
        if(!['circle','rectangle'].includes(p.profile))throw new Error('放样截面支持圆或矩形');
        const a=profile(p),b=profile({...p,radius:p.endRadius??p.radius,width:p.endWidth??p.width,depth:p.endDepth??p.depth});
        let s1,s2;
        try {s1=a.sketchOnPlane('XY');s2=b.sketchOnPlane('XY',[finite(p,'offsetX'),finite(p,'offsetY'),height]);return s1.loftWith(s2,{ruled:true});}
        finally {[s1,s2,a,b].forEach(dispose);}
      }
      case 'split': {
        const name=planeName(p),offset=finite(p,'offset'),plane=frame?workPlane(name,offset):null;
        const result=source().split(plane||name,frame?0:offset);
        try {
          if(!result.positive||!result.negative)throw new Error('分割平面未穿过实体内部');
          return cad.makeCompound([result.positive,result.negative]);
        } finally {dispose(result.positive);dispose(result.negative);dispose(plane);}
      }
      case 'group': {
        if(sources.length<2)throw new Error('组合至少需要两个对象');
        const result=cad.makeCompound(sources.map(shape=>shape.clone())),solids=result.solids;
        const owners=new Map(),held=[];
        try{
          sources.forEach((shape,refIndex)=>shape.solids.forEach((solid,solidIndex)=>{
            held.push(solid);
            const key=solid.hashCode,list=owners.get(key)||[];
            list.push({solid,ref:refs[refIndex],solidIndex});owners.set(key,list);
          }));
          result.groupSolidSources=solids.map(solid=>{
            const matches=owners.get(solid.hashCode)?.filter(row=>solid.wrapped.IsSame(row.solid.wrapped));
            return matches?.length===1?{id:matches[0].ref,index:matches[0].solidIndex}:null;
          });
          return result;
        }finally{[...solids,...held].forEach(dispose);}
      }
      case 'extractSolid': {
        const solids=source().solids,index=finite(p,'solidIndex');
        try {if(!Number.isInteger(index)||index<0||index>=solids.length)throw new Error(`实体序号须为 0–${solids.length-1}`);return solids[index].clone();}
        finally {solids.forEach(dispose);}
      }
      case 'vectorProfile': return buildVectorProfile(p,cad);
      case 'tap': {
        const shape=source(),info=this.planarFace(shape,p.faceId,{allowPlanarSpline:true});
        try{return buildTap(shape,p,info,this.oc,cad);}finally{dispose(info.face);}
      }
      case 'faceHole': {
        const shape=source(),info=this.planarFace(shape,p.faceId,{allowPlanarSpline:true}),normal=info.normal;
        let tool,result,vertex,bbox;
        try {
          if(p.frameNormal&&p.frameNormal.reduce((sum,v,i)=>sum+v*normal[i],0)<1-1e-6)throw Object.assign(new Error('工作基准法向与目标面外法向不一致'),{code:'FRAME_SURFACE_MISMATCH'});
          const point=p.point;
          if(!Array.isArray(point)||point.length!==3||point.some(v=>!Number.isFinite(v)))throw new Error('面钻孔起点必须是有效三维坐标');
          vertex=cad.makeVertex(point);
          if(cad.measureDistanceBetween(info.face,vertex)>1e-4)throw new Error(
            '孔中心不在所选平面有效区域内，请在实体面上选择孔中心。'+(p.followFace?'':'孔心默认固定在世界坐标。需要随外平面移动时，请在改尺寸前开启“孔心跟随外平面”（followFace=true）。'));
          const radius=positive(p,'radius');let depth;
          if(p.through){bbox=shape.boundingBox;const [min,max]=bbox.bounds;depth=Math.hypot(...max.map((v,i)=>v-min[i]))+1;}
          else depth=positive(p,'depth');
          const epsilon=1e-4,start=point.map((v,i)=>v+normal[i]*epsilon);
          tool=cad.makeCylinder(radius,depth+epsilon,start,normal.map(v=>-v));result=cutDrill(shape,tool);
          if(Math.abs(cad.measureVolume(shape))-Math.abs(cad.measureVolume(result))<=1e-8)throw Object.assign(new Error('面钻孔未切入实体'),{code:'NO_MATERIAL_REMOVED'});
          return result;
        } catch(error){dispose(result);throw error;}finally{[info.face,tool,vertex,bbox].forEach(dispose);}
      }
      case 'logo': {
        // A Boolean can renumber an unchanged face. Resolve only for this
        // execution, leaving the recorded selector and placement intact.
        const shape=source(),faceId=remapSignedFace(shape,p,cad);
        if(p.projectionMode==='connectedFaces'&&p.placementVersion!==2)throw new Error('跨相连面投影需要 placementVersion:2 和明确放置点');
        if(p.placementVersion===2){
          const faces=shape.faces;
          let type,area,center,signature;
          try{
            if(!Number.isInteger(faceId)||!faces[faceId])throw new Error('目标面已失效，请重新选面');
            type=faces[faceId].geomType;
            area=cad.measureArea(faces[faceId]);
            const c=faces[faceId].center;try{center=c.toTuple();}finally{dispose(c);}
            signature=logoFaceSignature(faces[faceId],cad);
          }finally{faces.forEach(dispose);}
          if(p.targetSurfaceType&&!sameSurfaceType(p.targetSurfaceType,type))throw new Error('目标面类型已改变，请重新选面');
          if(p.targetFaceArea!==undefined&&Math.abs(area-p.targetFaceArea)>Math.max(1e-5,area*1e-7))throw new Error('目标面面积已改变，请重新选面');
          if(p.targetFaceCenter&&Math.hypot(...center.map((v,i)=>v-p.targetFaceCenter[i]))>1e-5)throw new Error('目标面位置已改变，请重新选面');
          if(p.targetFaceSignature&&signature!==p.targetFaceSignature)throw new Error('目标面几何已改变，请重新选面');
          if(p.projectionMode==='connectedFaces')return buildProjectedLogo(shape,{...p,faceId},cad);
          if(type!=='PLANE')return buildCurvedLogo(shape,{...p,faceId},cad);
        }
        const info=this.planarFace(shape,faceId);let prism,vector,anchor,query;
        try {
          const n=info.normal,seed=p.frameX|| (Math.abs(n[0])<.9?[1,0,0]:[0,1,0]);
          if(p.frameNormal&&p.frameNormal.reduce((sum,v,i)=>sum+v*n[i],0)<1-1e-6)throw Object.assign(new Error('工作基准法向与目标面外法向不一致'),{code:'FRAME_SURFACE_MISMATCH'});
          const dot=seed.reduce((s,v,i)=>s+v*n[i],0),projected=seed.map((v,i)=>v-dot*n[i]);
          const length=Math.hypot(...projected);if(length<1e-8)throw Object.assign(new Error('工作基准 X 方向与目标面法向平行'),{code:'FRAME_SURFACE_MISMATCH'});const x=projected.map(v=>v/length);
          const y=[n[1]*x[2]-n[2]*x[1],n[2]*x[0]-n[0]*x[2],n[0]*x[1]-n[1]*x[0]];
          let center=info.origin;
          if(p.placementVersion===2){
            if(!Array.isArray(p.point)||p.point.length!==3||p.point.some(v=>!Number.isFinite(v)))throw new Error('请选择有效的 LOGO 放置点');
            anchor=cad.makeVertex(p.point);query=new cad.DistanceQuery(info.face);
            if(query.distanceTo(anchor)>.1)throw new Error('LOGO 放置点距所选面的实际修剪区域超过 0.1 mm。请在外轮廓以内、内孔以外的面上重新选点。');
            const projected=query.wrapped.PointOnShape1(1);center=[projected.X(),projected.Y(),projected.Z()];dispose(projected);
          }
          const origin=center.map((v,i)=>v+finite(p,'offsetX')*x[i]+finite(p,'offsetY')*y[i]);
          const depth=positive(p,'depth');
          vector=new cad.Vector(n.map(v=>v*depth*(p.mode==='engrave'?-1:1)));
          prism=cad.basicFaceExtrusion(info.face,vector);
          return buildLogoOnPlane(shape,{...p,faceId,depth,scale:positive(p,'scale',1),angle:finite(p,'angle'),x:origin[0],y:origin[1],z:origin[2],faceX:x,faceNormal:n},cad,prism);
        } finally {[info.face,prism,vector,anchor,query].forEach(dispose);}
      }
      case 'faceExtrude': {
        const shape=source(),info=this.planarFace(shape,p.faceId);let tool,vector;
        try {
          const height=finite(p,'height');if(!height)throw new Error('面推拉高度不能为 0');
          vector=new cad.Vector(info.normal.map(v=>v*height));tool=cad.basicFaceExtrusion(info.face,vector);
          return height>0?shape.fuse(tool):shape.cut(tool);
        } finally {[info.face,tool,vector].forEach(dispose);}
      }
      case 'jsWorkbenchSolid': {
        const solid = p.program ? await buildWorkbenchProgram(cad, p.program, refs, sources, (op, params, inputs) => {
          const localRefs = inputs.map((_, i) => `input_${i}`);
          return this.operation({id: feature.id, op, params, refs: localRefs}, new Map(localRefs.map((id, i) => [id, inputs[i]])), {});
        },execution.workbenchCheckpoint) : placeWorkbenchShape(buildBSplineSolid(cad,{top:p.top,wall:p.wall,mirror:!!p.mirror}),p.placement);
        if(p.color) solid.color=p.color;
        return solid;
      }
      case 'box': return cad.makeBox([0, 0, 0], [positive(p, 'width'), positive(p, 'depth'), positive(p, 'height')]);
      case 'cylinder': return cad.makeCylinder(positive(p, 'radius'), positive(p, 'height'));
      case 'sphere': return cad.makeSphere(positive(p, 'radius'));
      case 'cone': {
        const r1 = finite(p, 'radius1', 10), r2 = finite(p, 'radius2', 0), h = positive(p, 'height');
        if (r1 < 0 || r2 < 0 || r1 + r2 <= 0) throw new Error('圆锥半径不能为负，且至少一个大于 0');
        if (r1 === r2) return cad.makeCylinder(r1, h);
        const pts = [[0, 0, 0], [r1, 0, 0], [r2, 0, h], [0, 0, h]].filter((pt, i, a) => i === 0 || pt.some((v, k) => v !== a[i - 1][k]));
        const face = cad.makePolygon(pts);
        try { return cad.revolution(face, [0, 0, 0], [0, 0, 1], 360); } finally { dispose(face); }
      }
      case 'torus': {
        const major = positive(p, 'majorRadius'), minor = positive(p, 'minorRadius');
        if (major <= minor) throw new Error('圆环主半径必须大于管半径');
        // Keep the meridian as one periodic circle. Two semicircle faces can
        // make OCCT fusion discard the ring at tangent ellipse-sweep joins.
        let edge, wire, face;
        try {
          edge = cad.makeCircle(minor, [major, 0, 0], [0, 1, 0]);
          wire = cad.assembleWire([edge]);
          face = cad.makeFace(wire);
          return cad.revolution(face, [0, 0, 0], [0, 0, 1], 360);
        } finally { [face, wire, edge].forEach(dispose); }
      }
      case 'extrude': {
        const h = finite(p, 'height'); if (!h) throw new Error('拉伸距离不能为 0');
        const holes = normalizeExtrudeHoles(p.holes);
        let drawing = profile(p);
        for (const hole of holes) {
          const raw = profile(hole), placed = hole.profile === 'polygon' ? raw : raw.translate(hole.center[0], hole.center[1]);
          drawing = drawing.cut(placed);
        }
        if (!holeTopologyOk(drawing.innerShape, holes.length, cad.CompoundBlueprint)) throw Object.assign(new Error('孔轮廓须完全位于外轮廓内且互不相交、互不接触；当前结果不是「一个外轮廓 + 每孔一个内环」，未生成'), {code:'EXTRUDE_HOLE_INVALID', path:'params.holes', details:{holes:holes.length, loops:drawing.innerShape?.blueprints?.length ?? null}});
        const sketch = drawing.sketchOnPlane(planeName(p));
        try { return sketch.extrude(h); } finally { dispose(sketch); dispose(drawing); }
      }
      case 'revolve': {
        const angle = positive(p, 'angle', 360); if (angle > 360) throw new Error('旋转角度不能大于 360°');
        const plane = planeName(p), drawing = profile(p).translate(finite(p, 'offset', 10), 0);
        let sketch;
        try {
          const bounds=drawing.boundingBox;
          try {
            const min=bounds.bounds[0][0],max=bounds.bounds[1][0];
            // Drawing bounds include a 1e-6 mm OCCT margin; touching the axis is valid.
            if(min < -1.0001e-6 && max > 1.0001e-6)throw Object.assign(new Error('旋转截面跨过旋转轴；请调整 offset，使轮廓完全位于轴的一侧。矩形截面须满足 |offset| ≥ width/2；不要盲目缩小设计尺寸。'),{code:'REVOLVE_AXIS_CROSSING',path:'params.offset',details:{radialMinMm:min,radialMaxMm:max,offsetMm:finite(p,'offset',10)}});
          } finally {dispose(bounds);}
          sketch=drawing.sketchOnPlane(plane);
          const axis=plane==='XY'?[0,1,0]:[0,0,1];
          return sketch.revolve(axis,{origin:[0,0,0],angle});
        } finally {dispose(sketch);dispose(drawing);}
      }
      case 'import': return this.loadImport(imports,p.key,feature.id);
      case 'transform': case 'copy':
        if(p.sizeMm){if(feature.placement)throw Object.assign(new Error('实体尺寸使用世界轴，请省略 placement。'),{code:'COORDINATE_MODE_CONFLICT'});return applyBodyResize(source(),p,this.oc,cad.cast,cad);}
        assertBoundsAlignment(p);
        if(p.align&&feature.placement)throw Object.assign(new Error('包围盒对齐使用世界轴，请省略 placement。'),{code:'COORDINATE_MODE_CONFLICT',path:'placement'});
        return p.mode?applySpatialTransform(source(),p,feature.placement):applyTransform(source(),p);
      case 'mirror': {
        const plane=workPlane(planeName(p),finite(p,'offsetMm'));
        let linked,mirrored;
        try{
          if(p.linkedOverrides){
            const recipe=historyFeatures.find(row=>row.id===feature.refs[0]);if(!recipe)throw new Error('链接源特征不存在');
            linked=await this.operation({...recipe,params:overriddenParams(recipe.params,p.linkedOverrides)},shapes,imports,historyFeatures);
            if(recipe.placement&&placementPolicy(recipe.op)==='C'){const placed=placeCreation(linked,recipe.placement);dispose(linked);linked=placed;}
          }
          mirrored=(linked||source()).clone().mirror(plane);
          if(!p.variation){const result=mirrored;mirrored=null;return result;}
          const result=applyMirrorVariation(mirrored,p.variation);dispose(mirrored);mirrored=null;return result;
        }finally{dispose(mirrored);dispose(linked);dispose(plane);}
      }
      case 'projectedGroove': return buildProjectedGroove(source(),p,cad);
      case 'slot': {
        const shape=source(),length=positive(p,'length',20),width=positive(p,'width',6),depth=positive(p,'depth',5);
        if(length<width)throw new Error('槽总长须大于或等于槽宽');
        const direction=finite(p,'direction',1);if(![1,-1].includes(direction))throw new Error('槽方向必须为 +1 或 -1');
        const normal=vector(axisVector(p)),xDirection=vector({X:[0,1,0],Y:[0,0,1],Z:[1,0,0]}[p.axis||'Z']);
        const center=point([finite(p,'x'),finite(p,'y'),finite(p,'z')]),angle=finite(p,'angle');
        let drawing,plane,sketch,tool,result;
        try {
          drawing=length===width?cad.drawCircle(width/2):cad.drawRoundedRectangle(length,width,width/2);
          plane=new cad.Plane(center,xDirection,normal);sketch=drawing.sketchOnPlane(plane);
          tool=sketch.extrude(depth*direction);if(angle)tool=tool.rotate(angle,center,normal);
          const before=Math.abs(cad.measureVolume(shape));result=shape.cut(tool);
          const after=result.isNull?0:Math.abs(cad.measureVolume(result));
          if(before-after<=Math.max(1e-8,before*1e-12))throw Object.assign(new Error('长圆槽未切入材料，请检查起点、方向和深度'),{code:'NO_MATERIAL_REMOVED'});
          const complete=result;result=null;return complete;
        } finally {[result,tool,sketch,plane,drawing].forEach(dispose);}
      }
      case 'multiHole': {
        const shape=source(),radius=positive(p,'radius'),depth=positive(p,'depth'),direction=finite(p,'direction',1);
        if(![1,-1].includes(direction))throw new Error('钻孔方向必须为 +1 或 -1');
        const axis=vector(axisVector(p).map(v=>v*direction)),points=p.points;
        if(!Array.isArray(points)||points.length<1||points.length>100||points.some(point=>!Array.isArray(point)||point.length!==3||point.some(v=>!Number.isFinite(v))))throw new Error('多位置光孔须提供 1–100 个有效三维起点');
        let current=shape.clone();
        try {
          for(let index=0;index<points.length;index++){
            const tool=cad.makeCylinder(radius,depth,point(points[index]),axis);let next;
            try {
              const before=Math.abs(cad.measureVolume(current));next=cutDrill(current,tool);
              const after=next.isNull?0:Math.abs(cad.measureVolume(next));
              if(before-after<=Math.max(1e-8,before*1e-12))throw Object.assign(new Error(`第 ${index+1} 个孔未切入剩余材料，请检查起点、方向、深度或重复孔位`),{code:'NO_MATERIAL_REMOVED'});
              dispose(current);current=next;next=null;
            } finally {dispose(tool);dispose(next);}
          }
          const result=current;current=null;return result;
        } finally {dispose(current);}
      }
      case 'multiPocket': {
        const shape=source(),depth=positive(p,'depth'),direction=finite(p,'direction',-1),pockets=p.pockets;
        if(![1,-1].includes(direction))throw new Error('凹槽方向必须为 +1 或 -1');
        if(!Array.isArray(pockets)||pockets.length<1||pockets.length>64)throw new Error('请提供 1–64 个矩形凹槽');
        const normal=vector(axisVector(p)),xDirection=vector({X:[0,1,0],Y:[0,0,1],Z:[1,0,0]}[p.axis||'Z']);
        let current=shape.clone();
        try {
          for(let index=0;index<pockets.length;index++){
            const pocket=pockets[index];
            if(!pocket||typeof pocket!=='object'||Array.isArray(pocket))throw new Error(`第 ${index+1} 个凹槽参数无效`);
            const center=point([finite(pocket,'x'),finite(pocket,'y'),finite(pocket,'z')]);
            const width=positive(pocket,'width'),height=positive(pocket,'height'),cornerRadius=finite(pocket,'cornerRadius',0);
            if(cornerRadius<0||cornerRadius>=Math.min(width,height)/2)throw new Error(`第 ${index+1} 个凹槽圆角半径须小于短边一半`);
            let drawing,plane,sketch,tool,next;
            try {
              drawing=cornerRadius?cad.drawRoundedRectangle(width,height,cornerRadius):cad.drawRectangle(width,height);
              plane=new cad.Plane(center,xDirection,normal);sketch=drawing.sketchOnPlane(plane);
              tool=sketch.extrude(depth*direction);
              const before=Math.abs(cad.measureVolume(current));next=current.cut(tool);
              const after=next.isNull?0:Math.abs(cad.measureVolume(next));
              if(before-after<=Math.max(1e-8,before*1e-12))throw Object.assign(new Error(`第 ${index+1} 个凹槽未切入剩余材料，请检查位置、方向、深度或重复区域`),{code:'NO_MATERIAL_REMOVED'});
              dispose(current);current=next;next=null;
            } finally {[next,tool,sketch,plane,drawing].forEach(dispose);}
          }
          const result=current;current=null;return result;
        } finally {dispose(current);}
      }
      case 'multiBoss': {
        const shape=source(),radius=positive(p,'radius'),height=positive(p,'height'),direction=finite(p,'direction',1),points=p.points;
        if(![1,-1].includes(direction))throw new Error('凸台方向必须为 +1 或 -1');
        if(!Array.isArray(points)||points.length<1||points.length>64||points.some(point=>!Array.isArray(point)||point.length!==3||point.some(v=>!Number.isFinite(v))))throw new Error('请提供 1–64 个有效的凸台底面中心 XYZ');
        const normal=vector(axisVector(p).map(v=>v*direction));
        let current=shape.clone();
        try {
          for(let index=0;index<points.length;index++){
            const tool=cad.makeCylinder(radius,height,point(points[index]),normal);let builder,next;
            try {
              builder=new (cad.getOC().BRepAlgoAPI_Fuse)(current.wrapped,tool.wrapped);
              builder.Build();next=cad.cast(builder.Shape());
              const before=Math.abs(cad.measureVolume(current)),after=next.isNull?0:Math.abs(cad.measureVolume(next));
              const solids=next.solids;
              try {
                if(solids.length!==1)throw new Error(`第 ${index+1} 个凸台未与主体连成单一实体，请检查起点和方向`);
              } finally {solids.forEach(dispose);}
              if(after-before<=Math.max(1e-8,before*1e-12))throw Object.assign(new Error(`第 ${index+1} 个凸台未增加材料，请检查位置或重复凸台`),{code:'NO_MATERIAL_ADDED'});
              dispose(current);current=next;next=null;
            } finally {try{releaseNativeBoolean(builder);}finally{[next,tool].forEach(dispose);}}
          }
          const result=current;current=null;return result;
        } finally {dispose(current);}
      }
      case 'hole': {
        const shape = source(), radius = positive(p, 'radius'), depth = positive(p, 'depth');
        const direction = finite(p, 'direction', 1);
        if (![1, -1].includes(direction)) throw new Error('钻孔方向必须为 +1 或 -1');
        const localAxis=axisVector(p).map(v => v * direction),localPoint=[finite(p, 'x'), finite(p, 'y'), finite(p, 'z')];
        const frame=feature.placement?.frameSnapshot;
        const axis=frame?rotateVector(frame.quaternion,localAxis):localAxis;
        const point=frame?worldPoint(frame,localPoint):localPoint;
        const tool = cad.makeCylinder(radius, depth, point, axis);
        let result;
        try {
          const before = Math.abs(cad.measureVolume(shape));
          result = cutDrill(shape,tool);
          const after = result.isNull ? 0 : Math.abs(cad.measureVolume(result));
          if (before - after <= Math.max(1e-8, before * 1e-12)) throw Object.assign(new Error('钻孔未切入实体，请检查起点、轴方向和深度'),{code:'NO_MATERIAL_REMOVED'});
          return result;
        } catch (error) { dispose(result); throw error; } finally { dispose(tool); }
      }
      case 'holeWizard': return buildHoleWizard(source(),p,cad,frame);
      case 'pathPattern': return buildPathPattern(source(),p,cad,frame);
      case 'linearPattern': {
        const shape = source(), count = instanceCount(p), delta = vector([finite(p, 'dx'), finite(p, 'dy'), finite(p, 'dz')]);
        if (delta.every(v => v === 0)) throw new Error('线性阵列的位移不能全部为 0');
        const instances = [];
        try {
          for (let i = 0; i < count; i++) instances.push(shape.clone().translate(delta.map(v => v * i)));
          return patternOutput(instances,p.outputMode,cad);
        } finally { instances.forEach(dispose); }
      }
      case 'circularPattern': {
        const shape = source(), count = instanceCount(p), angle = positive(p, 'angle', 360), axis = vector(axisVector(p));
        if (angle > 360) throw new Error('圆周阵列角度不能大于 360°');
        const center = point([finite(p, 'cx'), finite(p, 'cy'), finite(p, 'cz')]);
        const step = angle / (angle === 360 ? count : count - 1), instances = [];
        try {
          for (let i = 0; i < count; i++) instances.push(shape.clone().rotate(step * i, center, axis));
          return patternOutput(instances,p.outputMode,cad);
        } finally { instances.forEach(dispose); }
      }
      case 'union': case 'cut': case 'intersect': {
        if(feature.op==='cut'&&!validSolidSelection(p))throw Object.assign(new Error('主体选择需要内部点、体积上限和受支持的逐刀策略。'),{code:'PARAM_SCHEMA_INVALID'});
        if (sources.length < 2) throw new Error('布尔操作至少需要两个实体');
        // A direct operation may receive mutable inputs. Only rebuild owns
        // detached operands and retains immutable results across calls.
        const volumes=execution.rebuildVolumes===this.#rebuildVolumes?this.#rebuildVolumes:new WeakMap();
        const measure=shape=>immutableVolume(shape,this.oc,volumes);
        if(feature.op==='union'&&unionStrategy(feature)==='multi-fuse')return finishBooleanBlend(robustUnion(sources,{...p,toolIds:refs,toolNames:refs.map(id=>historyFeatures.find(f=>f.id===id)?.name||id),measure}),p,refs);
        // Only fuse and cut consume input face ancestry. Common creates new
        // labels for its result in rebuild, independent of the input indices.
        let out = feature.op === 'intersect'
          ? sources[0].clone()
          : copyFaceOrigins(sources[0], sources[0].clone());
        try {
          for (const tool of sources.slice(1)) {
            // The previous result is unchanged here. Legacy builders may
            // modify tools, so keep their measurements and coverage fresh.
            const before = measure(out), toolVolume = preciseVolume(tool,this.oc);
            const lower = feature.op === 'union' ? Math.max(before,toolVolume) : 0;
            const upper = feature.op === 'union' ? before+toolVolume : feature.op === 'cut' ? before : Math.min(before,toolVolume);
            const next = feature.op==='cut'?cutWithFaceOrigins(out,tool):feature.op==='union'?orderedFuseWithFaceOrigins(out,tool):out.intersect(tool);
            try {
              if(feature.op==='cut'||feature.op==='intersect'){
                // An empty Boolean result has no closed material to integrate.
                const solids=next.isNull?[]:next.solids;
                try{
                  if(!solids.length){
                    const cutting=feature.op==='cut';
                    throw Object.assign(new Error(cutting
                      ?'切割后未保留任何实体。请检查刀具是否完全覆盖了目标。'
                      :'求交未生成公共实体。请检查各对象是否有体积重叠，仅接触面、边或点不能生成实体。'),{
                      code:'GEOMETRY_INVALID',details:{reason:cutting?'NO_REMAINING_SOLID':'NO_COMMON_SOLID'},recoveryAction:'CORRECT_PARAMETERS'
                    });
                  }
                }finally{solids.forEach(dispose);}
              }
              const volume = measure(next);
              // Valid topology can still contain the wrong material. Apply the
              // same GK integration tolerance to every Boolean's volume bounds.
              const epsilon = 1e-7 + upper * 1e-8;
              if (!Number.isFinite(volume) || volume < lower-epsilon || volume > upper+epsilon) {
                const label = {union:'融合',cut:'切割',intersect:'求交'}[feature.op];
                throw Object.assign(new Error(`${label}结果违反输入材料体积范围，内核未生成可信结果；原模型保持。`),{code:'GEOMETRY_INVALID',recoveryAction:'CORRECT_PARAMETERS'});
              }
              if (feature.op==='cut' && before - volume <= Math.max(1e-8, before * 1e-12)) {
                throw Object.assign(new Error('切割与目标没有材料相交，体积没有减少，本次不提交，也不删除刀具。请让刀具切入目标后再切；keepTools 只在确实切除了材料时才有意义。'),{code:'NO_MATERIAL_REMOVED',recoveryAction:'CORRECT_PARAMETERS'});
              }
            } catch (error) { dispose(next); throw error; }
            dispose(out); out = next;
          }
          if(feature.op==='cut'&&p.keepSolidAt!==undefined){const selected=selectBooleanSolid(out,p,cad);dispose(out);out=selected;}
          if(feature.op==='union'&&p.verifyMaterial){
            const materialCoverage=verifyUnionMaterial(sources,out,{cad,measure:shape=>preciseVolume(shape,this.oc),toolIds:refs});
            out.booleanReport={...out.booleanReport,strategy:'ordered-pairwise',materialCoverage};
          }
          if(feature.op==='union'&&p.requireConnected){
            const solids=out.solids;
            try{
              if(solids.length!==1)throw Object.assign(new Error(`指定必须融合为单一实体，结果有 ${solids.length} 个实体；原模型保留。`),{code:'GEOMETRY_INVALID',details:{solidCount:solids.length,requiredSolidCount:1}});
            }finally{solids.forEach(dispose);}
          }
          return ['cut','union'].includes(feature.op)?finishBooleanBlend(out,p,refs):out;
        }
        catch (error) { dispose(out); throw error; }
      }
      case 'autoRound': {
        const out=buildEdgeBlend(source(),'fillet',{radius:p.radius,allEdges:true,radiusFallback:p.radiusFallback},{suggestRadius:true});
        if(out.blendReport&&!out.transitionReport){
          const b=out.blendReport;
          out.transitionReport={mode:'body',radius:b.amount,requestedRadiusMm:b.requestedAmountMm,status:b.status,processedEdgeIds:b.processedEdgeIds,failedEdgeIds:b.failedEdgeIds||[],remainingSharpEdgeIds:b.remainingSharpEdgeIds,remainingSharpEdgeCount:b.remainingSharpEdgeCount,radiusPerEdge:b.radiusPerEdge,maxFeasibleRadiusMm:b.maxFeasibleRadiusMm,skippedOneSidedEdgeIds:b.skippedOneSidedEdgeIds||[],strategy:b.strategy,radiusReduced:b.radiusReduced===true};
        }
        return out;
      }
      case 'smoothTransition': return typeof p.radius==='object'?rangedBlend(source(),p,{smooth:true}):buildSmoothTransition(source(),{...p,context:blendContext(source())});
      case 'round': return buildRoundTool(source(),p);
      case 'roundEnd': return buildEndRounding(source(),p);
      case 'rounding': return buildRounding(source(),p,{sourceBodyId:refs[0]});
      case 'fillet': case 'chamfer': {
        if(feature.op==='fillet'&&typeof p.radius==='object')return rangedBlend(source(),p);
        const shape = source(), amount = positive(p, feature.op === 'fillet' ? 'radius' : 'distance');
        if((p.selector||p.blendLaw)&&feature.op==='fillet'){
          const selector=p.selector??(p.edgeIds?.length?{edgeIds:p.edgeIds}:p.faceIds?.length?{faceIds:p.faceIds}:p.allEdges===true?{allEdges:true}:null);
          return buildSelectorFillet(shape,{selector,radiusMm:amount,blendLaw:p.blendLaw,context:blendContext(shape),scope:p.allEdges===true&&!p.selector?'body':'edges'});
        }
        const scopes=Number(!!p.edgeIds?.length)+Number(!!p.faceIds?.length)+Number(p.allEdges===true);
        // R9: fillet accepts edges+faces as a union; allEdges stays exclusive. Chamfer keeps one scope.
        const mixedFillet=feature.op==='fillet'&&scopes===2&&p.allEdges!==true;
        if(scopes!==1&&!mixedFillet)throw new Error('圆角/倒角必须明确选择边、面边界或整个实体的全部边');
        return buildEdgeBlend(shape,feature.op,p,{suggestRadius:feature.op==='fillet'});
      }
      case 'shell': {
        const parent=historyFeatures.find(f=>f.id===refs[0]);
        const loft=parent?.op==='fillet'&&historyFeatures.find(f=>f.id===parent.refs?.[0]&&f.op==='advancedLoft');
        return buildShell(source(),p,this.oc,cad,loft?{stock:shapes.get(loft.id),blend:parent.params}:null,
          parent?.op==='profileLoft'&&parent.refs?.length===2&&parent.params.operation==='newBody');
      }
      case 'remove': if (!sources.length) throw new Error('请选择要删除的实体'); return null;
      default: throw new Error(`不支持的操作：${feature.op}`);
    }
  }
  async rebuildFeatureFromSnapshots(document,featureId){
    const feature=document.features.find(row=>row.id===featureId),inputs=new Map(),owned=[];
    if(!feature)throw Object.assign(new Error('并行目标特征不存在'),{featureId,code:'STALE_REFERENCE'});
    let shape;
    try{
      for(const id of feature.refs||[]){
        const source=document.features.find(row=>row.id===id),bytes=source&&compiledCheckpointBytes(document,source);
        if(!bytes||source.compiledCheckpoint?.kind!=='local-rebuild')throw Object.assign(new Error('并行特征缺少已校验的本地依赖快照'),{code:'PARALLEL_DEPENDENCY_MISSING'});
        const copy=cad.deserializeShape(new TextDecoder().decode(bytes));owned.push(copy);
        if(source.compiledCheckpoint.faceOriginSignatures&&['union','cut','intersect','smoothTransition','fillet','bumpSet'].includes(feature.op))restoreFaceOrigins(copy,source.compiledCheckpoint.faceOriginSignatures);
        if(copy.faceOrigins)copy.faceOrigins=copy.faceOrigins.map(row=>row?{...row,featureIds:[...new Set([...(row.featureIds||[row.featureId]),id])]}:null);
        inputs.set(id,copy);
      }
      shape=await this.operation(feature,inputs,document.imports||{},document.features);
      if(!shape||shape.geometryType==='mesh')throw new Error('并行特征未生成精确 BRep');
      if(feature.placement&&placementPolicy(feature.op)==='C'){const placed=placeCreation(shape,feature.placement);dispose(shape);shape=placed;}
      const check=new this.oc.BRepCheck_Analyzer(shape.wrapped,true,false,false);
      try{if(shape.isNull||!check.IsValid())throw new Error('并行特征生成无效几何');}finally{dispose(check);}
      initializeFaceOrigins(shape,feature);this.shapes.set(featureId,shape);this.geometrySourceSnapshot(shape);shape=null;
    }catch(error){throw Object.assign(error,{featureId,code:error.code||'GEOMETRY_INVALID'});}
    finally{owned.forEach(dispose);dispose(shape);}
  }
  geometrySourceSnapshot(shape){
    if(shape?.geometryType==='mesh')throw meshError('MESH_BREP_UNAVAILABLE','A raw mesh is not a BRep source; no implicit faceted conversion.');
    let snapshot=this.geometrySourceSnapshots.get(shape);
    if(snapshot===undefined){
      // Located imports share their source's TShape. After display, serializing
      // that shared topology would bind a checkpoint to display triangles.
      const instance=this.rigidInstances?.get(shape);
      const frozen=instance&&this.geometrySourceSnapshot(instance.source);
      if(frozen===undefined)snapshot=shape.serialize();
      else if(isIdentityLocation(instance.matrix))snapshot=frozen;
      else{
        // Materialize only requested instances, in their actual model frame.
        const base=cad.deserializeShape(frozen);let located;
        try{located=locateBrep(base,instance.matrix,this.oc);snapshot=located.serialize();}
        finally{dispose(located);dispose(base);}
      }
      this.geometrySourceSnapshots.set(shape,snapshot);
    }
    return snapshot;
  }
  legacyDisplaySnapshot(source,id){
    // v1 captured mesh data. Match standard tessellation independently of
    // retry coarsening or the user's view. The precise bytes are already
    // frozen. Re-reading their text would round circular edge parameters.
    let local=source;
    while(this.rigidInstances?.has(local))local=this.rigidInstances.get(local).source;
    const isolated=new CadKernel(this.oc);
    try{
      isolated.describe(local,{id,op:'legacy-source'});
      return new TextEncoder().encode(source.serialize());
    }finally{isolated.dispose();}
  }
  serializeFeatureShape(featureId){
    const shape=this.shapes.get(featureId);if(!shape)throw Object.assign(new Error('来源特征几何已失效'),{code:'STALE_REFERENCE'});
    return {data:new TextEncoder().encode(this.geometrySourceSnapshot(shape))};
  }
  async loadImport(imports,key,id){
    const item=imports[key];
    if(!item)throw Object.assign(new Error('工程中缺少原始导入文件'),{code:'ARTIFACT_CORRUPT'});
    let shape;
    if(item.format==='assembly'){
      const members=[];
      try{
        for(const {key:childKey,...member} of item.members){
          const child=await this.loadImport(imports,childKey,member.id);
          members.push({...member,shape:child});
          this.validateImportedGeometry(child);
        }
        shape=new AssemblyShape(members);
      }catch(error){for(const member of members)dispose(member.shape);throw error;}
    }else if(['stl','mesh'].includes(item.format))shape=MeshShape.fromAsset(item,this.binaryAssets?.[item.assetHash]);
    else if(item.format==='step'){
      const bytes=exactSourceBytes(item,this.binaryAssets);
      shape=readStepBytes(stabilizeSphereLoops(bytes));
      shape.sourceBytes=bytes.length;
    }
    else if(['brep','brep-instance'].includes(item.format)){
      const bytes=exactSourceBytes(item,this.binaryAssets),identity=item.assetHash||binaryHash(bytes).slice(7);
      let base=this.importBases?.get(identity);
      if(!base){
        this.reportRebuildProgress('brep-decode','解码精确 BRep');
        const sourceText=new TextDecoder().decode(bytes);base=cad.deserializeShape(sourceText);
        this.reportRebuildProgress('feature','计算实体');
        this.importBases??=new Map();this.importBases.set(identity,base);
        this.geometrySourceSnapshots.set(base,sourceText);
        this.sourceBytesCache??=new WeakMap();this.sourceBytesCache.set(base,{format:'brep',data:bytes,sourceHash:identity});
      }
      shape=this.locateImported(base,item.location?validateRigidMatrix(item.location):identityMatrix(),1,id);
    }else throw Object.assign(new Error('导入格式不受支持'),{code:'FORMAT_UNSUPPORTED'});
    if(!item.importTransform)return shape;
    try{return this.locateImported(shape,item.importTransform.matrix,item.importTransform.scale,id,true);}
    finally{dispose(shape);}
  }
  async sourceProjectBounds(document){
    const previous=this.binaryAssets,boxes=[];
    this.binaryAssets=document.binaryAssets;
    try{
      for(const feature of document.features){
        const shape=await this.loadImport(document.imports,feature.params.key,feature.id);
        try{boxes.push(this.exactBodyBounds(shape));}
        finally{dispose(shape);}
      }
      return unionBounds(boxes);
    }finally{this.binaryAssets=previous;}
  }
  validateImportedGeometry(shape){
    if(isAssembly(shape)||shape.geometryType==='mesh'||this.validatedShapes?.has(shape))return;
    if(shape.isNull)throw Object.assign(new Error('装配成员的 BRep 为空'),{code:'GEOMETRY_INVALID'});
    this.validatedShapes??=new WeakSet();
    const check=new this.oc.BRepCheck_Analyzer(shape.wrapped,true,false,false);
    try{if(!check.IsValid())throw Object.assign(new Error('装配成员的 BRep 无效'),{code:'GEOMETRY_INVALID'});}
    finally{dispose(check);}
    this.validatedShapes.add(shape);
    const base=this.rigidInstances?.get(shape)?.source;
    if(base)this.validatedShapes.add(base);
  }
  locateImported(source,matrix,scale,id,disposable=false){
    if(isAssembly(source))return source.map(child=>this.locateImported(child,matrix,scale,id,disposable));
    if(source.geometryType==='mesh'){
      const shape=source.clone(),map=[...matrix];
      for(const i of [0,1,2,4,5,6,8,9,10])map[i]*=scale;
      shape.matrix=multiplyMatrix(map,source.matrix);return shape;
    }
    let scaled;
    try{
      if(scale!==1)scaled=source.clone().scale(scale);
      const base=scaled||source;
      const shape=isIdentityLocation(matrix)?base.clone():locateBrep(base,matrix,this.oc);
      const previous=this.rigidInstances?.get(source);
      if(!scaled&&(previous||!disposable)){
        this.rigidInstances??=new WeakMap();
        this.rigidInstances.set(shape,{source:previous?.source||source,sourceId:id,
          matrix:previous?multiplyMatrix(matrix,previous.matrix):matrix});
      }
      if(!scaled&&this.validatedShapes?.has(source))this.validatedShapes.add(shape);
      return shape;
    }finally{dispose(scaled);}
  }
  transformAssembly(source,feature){
    const {placement,params:p}=feature,frame=placement?.frameSnapshot,unit=[0,0,0,1];
    const translation=point=>[...identityMatrix().slice(0,12),...point,1];
    const place=(matrix,scale=1)=>this.locateImported(source,matrix,scale,feature.refs[0]);
    if(p.sizeMm)throw Object.assign(new Error('装配可整体移动、旋转或复制，分轴尺寸编辑使用分件模式。'),{code:'CAPABILITY_UNAVAILABLE'});
    if(p.mode){
      if(!frame)throw Object.assign(new Error('装配变换需要放置坐标架'),{code:'FRAME_INVALID'});
      if(p.mode==='align')return place(rigidAlignmentMatrix(p,frame));
      if(p.mode==='translate')return place(translation(rotateVector(frame.quaternion,p.delta)));
      if(p.mode==='rotate'){
        const axis=rotateVector(frame.quaternion,p.axisVector),length=Math.hypot(...axis),a=p.angleDeg*Math.PI/360,pivot=worldPoint(frame,p.pivot);
        return place(frameMatrix({origin:pivot,quaternion:[...axis.map(n=>n*Math.sin(a)/length),Math.cos(a)]},pivot));
      }
      if(p.mode==='scale'){
        const pivot=worldPoint(frame,p.pivot);
        return place(frameMatrix({origin:pivot,quaternion:unit},pivot,p.scale),p.scale);
      }
      if(p.mode==='toPoint'){
        const point=placement.sourcePoint||this.assemblyAnchor(source,placement.sourceAnchor.kind);
        return place(frameMatrix({origin:worldPoint(frame,p.targetPoint),quaternion:p.orientation==='match-frame'?frame.quaternion:unit},point));
      }
      throw Object.assign(new Error('不支持的装配变换模式'),{code:'PARAM_SCHEMA_INVALID'});
    }
    const scale=positive(p,'scale',1),origin={min:[0,0,0],max:[0,0,0]};
    if(!p.align&&(p.positionMode??'relative')==='relative')return place(rigidCopyMatrix({...p,scale:1},origin),scale);
    const rotated=place(rigidCopyMatrix({...p,align:undefined,scale:1,positionMode:'relative',x:0,y:0,z:0},origin),scale);
    try{
      const bounds=this.exactBodyBounds(rotated);
      const report=p.align?boundsAlignment([bounds.min,bounds.max],p.align):null;
      const delta=report?.deltaMm||['x','y','z'].map((axis,i)=>finite(p,axis)-(bounds.min[i]+bounds.max[i])/2);
      const result=this.locateImported(rotated,translation(delta),1,feature.refs[0],true);
      if(report)result.alignmentReport=report;
      return result;
    }finally{dispose(rotated);}
  }
  assemblyAnchor(source,kind){
    const {min,max}=this.exactBodyBounds(source);
    return min.map((v,i)=>kind==='bottom-center'&&i===2?v:(v+max[i])/2);
  }
  inspectMeshReconstruction(input){
    const source=this.activeShape(input.bodyId);
    if(input.section)return traceMeshReconstructionSection(source,input);
    return input.targetBodyId
      ? auditMeshReconstruction(source,this.activeShape(input.targetBodyId),input,cad)
      : inspectMeshSource(source,input.geometryHash);
  }
  finalShapeSources(){
    return [...this.active.keys()].map(id=>{
      const shape=this.shapes.get(id);
      return {id,...this.finalSourceForShape(shape)};
    });
  }
  finalSourceForShape(shape){
    this.sourceBytesCache??=new WeakMap();let source=this.sourceBytesCache.get(shape);if(source)return source;
    const instance=this.rigidInstances?.get(shape);
    if(isAssembly(shape))source={format:'assembly',members:shape.members.map(({shape,...member})=>({...member,source:this.finalSourceForShape(shape)}))};
    else if(instance){const base=this.finalSourceForShape(instance.source);source={...base,location:multiplyMatrix(instance.matrix,base.location||identityMatrix())};}
    else{const mesh=shape.geometryType==='mesh',data=mesh?encodeMesh(shape.transformed()):new TextEncoder().encode(this.geometrySourceSnapshot(shape));source={format:mesh?'mesh':'brep',data,sourceHash:binaryHash(data).slice(7)};this.snapshotEncodeCount=(this.snapshotEncodeCount||0)+1;}
    this.sourceBytesCache.set(shape,source);return source;
  }
  rigidCopy(feature,source){
    if(!source||source.geometryType==='mesh'||!this.validatedShapes?.has(source))return null;
    const p=feature.params||{};
    let matrix;
    if(p.mode==='align'&&feature.placement?.frameSnapshot&&!p.sizeMm&&p.align===undefined){
      matrix=rigidAlignmentMatrix(p,feature.placement.frameSnapshot);
    }else{
      if(feature.placement)return null;
      const originBounds={min:[0,0,0],max:[0,0,0]};
      const rotation=rigidCopyMatrix({...p,positionMode:'relative',x:0,y:0,z:0},originBounds);
      if(!rotation)return null;
      if(p.positionMode==='absolute'&&['x','y','z'].some(k=>!Number.isFinite(p[k])))return null;
      // Absolute positions need the exact rotated bounds only once per source and rotation.
      const bounds=p.positionMode==='absolute'?this.rigidRotationBounds(source,rotation):originBounds;
      matrix=rigidCopyMatrix(p,bounds);if(!matrix)return null;
    }
    const shape=locateBrep(source,matrix,this.oc);this.rigidInstances??=new WeakMap();this.rigidInstances.set(shape,{source,sourceId:feature.refs[0],matrix});
    this.validatedShapes.add(shape);return shape;
  }
  rigidRotationBounds(source,rotation){
    this.rigidBoundsCache??=new WeakMap();let cache=this.rigidBoundsCache.get(source);
    if(!cache){cache=new Map();this.rigidBoundsCache.set(source,cache);}
    const key=rotation.join(','),cached=cache.get(key);if(cached)return cached;
    let rotated,box;
    try{
      const identity=rotation.every((value,i)=>value===identityMatrix()[i]);
      if(!identity)rotated=locateBrep(source,rotation,this.oc);
      box=(rotated||source).boundingBox;const [min,max]=box.bounds,bounds={min:[...min],max:[...max]};
      if(cache.size>=64)cache.delete(cache.keys().next().value);
      cache.set(key,bounds);return bounds;
    }finally{dispose(box);dispose(rotated);}
  }
  // Keep construction cost with the accepted geometry. A display-cache hit
  // still reports zero elapsed time, but must not erase a pending checkpoint.
  rememberConstructionCosts(timings,invalidated=[]){
    const previous=this.constructionCosts,stale=new Set(invalidated);
    this.constructionCosts=new Map(timings.map(({featureId,ms,reused})=>[
      featureId,reused?previous?.get(featureId):{ms,invalidated:stale.has(featureId)}
    ]));
  }
  checkpointCandidates(features){
    return features.filter(feature=>{
      const cost=this.constructionCosts?.get(feature.id),shape=this.shapes.get(feature.id);
      return cost?.ms>1000&&(!feature.compiledCheckpoint||cost.invalidated&&feature.compiledCheckpoint.kind==='local-rebuild')
        &&isCheckpointBrep(shape)&&!this.rigidInstances?.has(shape)&&hasExactCheckpointInputs(feature,this.shapes);
    }).map(feature=>feature.id);
  }
  bakeProject(document,{thresholdMs=1000,recordHistory=true}={}){
    const fingerprints=rebuildFingerprints(effectiveDocument(document));
    const result={...document,features:document.features.map(f=>({...f})),compiledArtifacts:{...document.compiledArtifacts}},baked=[],skipped=[];
    for(const feature of result.features){
      const cost=this.constructionCosts?.get(feature.id),shape=this.shapes.get(feature.id);
      if(!cost||cost.ms<thresholdMs||!isCheckpointBrep(shape)||!hasExactCheckpointInputs(feature,this.shapes))continue;
      if(!fingerprints.has(feature.id)||fingerprints.get(feature.id)!==this.featureFingerprints?.get(feature.id))continue;
      if(feature.compiledCheckpoint&&!(feature.compiledCheckpoint.kind==='local-rebuild'&&cost.invalidated))continue;
      const bytes=this.serializeFeatureShape(feature.id).data;
      if(bytes.length>20*1024*1024){skipped.push({featureId:feature.id,reason:'CHECKPOINT_CLIENT_CAPACITY'});continue;}
      const artifactSha256=binaryHash(bytes).slice(7),inputSha256=feature.refs.map(id=>binaryHash(this.serializeFeatureShape(id).data).slice(7));
      feature.compiledCheckpoint={kind:'local-rebuild',codec:GEOMETRY_CODEC,brepVersion:3,kernelBuildId:LOCAL_KERNEL_BUILD_ID,semanticVersion:LOCAL_REBUILD_SEMANTICS,recipeFingerprint:localCheckpointFingerprint(result,feature.id),artifactSha256,inputSha256,sourceSnapshotVersion:2,faceOriginSignatures:originSignatures(shape),reports:checkpointReports(shape)};
      result.compiledArtifacts[artifactSha256]=bytes;baked.push(feature.id);
    }
    if(baked.length){result.version=4;result.binaryAssets={...document.binaryAssets};if(recordHistory&&document.timeline)recordTimeline(document,result,{label:'保留重建检查点'});}
    return {document:result,baked,skipped};
  }
  sourceComplexity(featureId,faceId){
    const shape=this.shapes.get(featureId);if(!shape)throw Object.assign(new Error('来源特征几何已失效'),{code:'STALE_REFERENCE'});
    // Freeze the same authoritative bytes before topology/surface adapters.
    const data=new TextEncoder().encode(this.geometrySourceSnapshot(shape)),faces=shape.faces,edges=shape.edges,solids=shape.solids;
    try{
      const selected=faces[faceId];let holes=null;
      if(selected?.geomType==='PLANE'){const wires=Array.from(cad.iterTopo(selected.wrapped,'wire'));try{holes=Math.max(0,wires.length-1);}finally{wires.forEach(wire=>wire.delete());}}
      return {bytes:data.length,faces:faces.length,edges:edges.length,solids:solids.length,holes,sourceSha256:binaryHash(data).slice(7),holeCountStatus:holes===null?'unknown-not-inferred-from-cylindrical-wires':'selected-planar-face-inner-wires'};
    }finally{faces.forEach(face=>face.delete());edges.forEach(edge=>edge.delete());solids.forEach(solid=>solid.delete());}
  }
  // Trusted planar support summary for prepareReliefDesignRelief: frozen snapshot SHA first, then face facts.
  reliefDesignSupport(featureId,faceId){
    const shape=this.shapes.get(featureId);if(!shape)throw Object.assign(new Error('来源特征几何已失效'),{code:'STALE_REFERENCE'});
    if(!Number.isInteger(faceId)||faceId<0)throw Object.assign(new Error('请明确选择一个支撑平面'),{code:'PARAM_SCHEMA_INVALID'});
    const sourceSha256=binaryHash(new TextEncoder().encode(this.geometrySourceSnapshot(shape))).slice(7);
    const facts=readPlanarSupport(shape,faceId,cad,referencePlanarFace);
    return {bodyId:featureId,sourceSha256,...facts,circularEdges:facts.planar?readCircularFaceEdges(shape,faceId):[]};
  }
  prepareReliefPlan(sourceFeatureId,params){
    const shape=this.shapes.get(sourceFeatureId);if(!shape)throw Object.assign(new Error('浮雕来源特征几何已失效'),{code:'STALE_REFERENCE'});
    return {plan:prepareCompiledReliefPlan(shape,params,this.oc,cad,{sourceBrep:this.geometrySourceSnapshot(shape)})};
  }
  shoulderPlan(sourceFeatureId,params){
    const shape=this.shapes.get(sourceFeatureId);if(!shape)throw new Error('Missing shoulder source');
    return {plan:prepareShoulderPlan(shape,params,this.oc,cad,{sourceBrep:this.geometrySourceSnapshot(shape)})};
  }
  faceRoundPlan(sourceFeatureId,params,prepare=false){
    const shape=this.shapes.get(sourceFeatureId);if(!shape)throw Object.assign(new Error('圆润来源特征几何已失效'),{code:'STALE_REFERENCE'});
    return {plan:inspectFaceRoundSource(shape,params,this.oc,cad,{sourceBrep:this.geometrySourceSnapshot(shape),prepare})};
  }
  remesh(quality) {
    renderQuality(quality);
    const previous=this.quality,previousCache=this.renderCache;
    this.quality=quality;
    try {
      const bodies=[...this.active].map(([id,feature])=>{
        const retained=previousCache.get(id)?.body;
        const body=retained?.displayDeferred?{...retained}:this.describe(this.shapes.get(id),feature,retained?.metricsDeferred===true);
        if(retained?.faceSolidIndices)body.faceSolidIndices=this.faceSolidIndices(this.shapes.get(id));
        body.renderVersion=String(++this.renderVersion);
        return body;
      });
      this.renderCache=new Map(bodies.map(body=>[body.id,{body}]));
      return {bodies,quality};
    } catch(error) {this.quality=previous;this.renderCache=previousCache;throw displayRefinementError(error);}
  }
  adoptHistorySignature(document){
    if(!document||!Array.isArray(document.features))throw new Error('无效的 WebCAD 工程');
    document=effectiveDocument(document);
    this.historySignature=document.features.map(geometryFeatureSignature);
    this.importsSignature=JSON.stringify(document.imports||{});
    this.featureFingerprints=rebuildFingerprints(document);
    for(const feature of document.features){
      const cost=this.constructionCosts?.get(feature.id);
      if(cost?.invalidated&&feature.compiledCheckpoint?.kind==='local-rebuild'&&compiledCheckpointBytes(document,feature))cost.invalidated=false;
    }
    return {features:this.historySignature.length};
  }
  reportRebuildProgress(phase,label,details={}){
    if(this.rebuildStarted===undefined)return;
    const now=performance.now();this.phaseTimings??={};if(this.phaseClock)this.phaseTimings[this.phaseClock.phase]=(this.phaseTimings[this.phaseClock.phase]||0)+now-this.phaseClock.at;
    this.phaseClock={phase,at:now};
    this.onProgress?.({kind:'rebuild',phase,phaseId:phase,label,elapsedMs:Math.round(now-this.rebuildStarted),lastAdvanceAt:now,...this.featureProgress,...(this.displayFeatureId?{featureId:this.displayFeatureId}:{}),...details});
  }
  measureBodyGeometry(shape,faces,edges,deferMassProperties){
    let measured=this.geometryMetrics.get(shape);
    if(!measured){
      const snapPoints=[];
      this.reportRebuildProgress('snap-points','计算精确吸附点',{completed:0,total:edges.length});
      edges.forEach((edge,edgeId)=>{
        if(edgeId&&edgeId%64===0)this.reportRebuildProgress('snap-points','计算精确吸附点',{completed:edgeId,total:edges.length});
        for(const [type,get] of [['endpoint',()=>edge.startPoint],['endpoint',()=>edge.endPoint]]){
          const vector=get();try{snapPoints.push({point:vector.toTuple(),type,edgeId});}finally{dispose(vector);}
        }
        snapPoints.push({point:halfLengthPoint(edge,this.oc,cad.measureLength(edge)),type:'midpoint',edgeId});
        if(edge.geomType==='CIRCLE'){
          const adaptor=new this.oc.BRepAdaptor_Curve(edge.wrapped);let circle,center;
          try{circle=adaptor.Circle();center=circle.Location();snapPoints.push({point:[center.X(),center.Y(),center.Z()],type:'center',edgeId});}finally{[center,circle,adaptor].forEach(dispose);}
        }
      });
      measured={faceCount:faces.length,edgeCount:edges.length,snapPoints,...this.bodyDimensions(shape),boundsSource:'exact-brep'};
      this.geometryMetrics.set(shape,measured);
    }
    return {...measured,...this.displayMassProperties(shape,measured.solidCount,deferMassProperties)};
  }
  exactBodyBounds(shape){
    if(isAssembly(shape))return unionBounds(shape.members.map(member=>this.exactBodyBounds(member.shape)));
    if(shape.geometryType==='mesh')return shape.metrics().bounds;
    this.exactBoundsCache??=new WeakMap();
    let bounds=this.exactBoundsCache.get(shape);
    if(!bounds){
      // Read the located BRep, since rotating a source's axis-aligned box
      // can enlarge it. Replicad uses AddOptimal without triangulation.
      const box=shape.boundingBox;
      try{const [min,max]=box.bounds;bounds={min,max};this.exactBoundsCache.set(shape,bounds);}
      finally{dispose(box);}
    }
    return bounds;
  }
  workbenchOutputMeasurements(ids){
    return ids.map(id=>{
      const shape=this.shapes.get(id);
      if(!shape||shape.geometryType==='mesh'||isAssembly(shape))return {id,solidCount:0};
      const dimensions=this.bodyDimensions(shape);
      const source=this.rigidInstances?.get(shape)?.source||shape;
      const volume=dimensions.solidCount ? this.bodyMeasurements.get(source)?.volume??preciseVolume(source,this.oc) : null;
      return {id,volume,...dimensions,workbenchReport:shape.workbenchReport};
    });
  }
  bodyDimensions(shape){
    const cached=this.bodyDimensionCache.get(shape);
    if(cached)return cached;
    const bounds=this.exactBodyBounds(shape),solids=shape.solids,shells=Array.from(cad.iterTopo(shape.wrapped,'shell'),item=>cad.cast(item));
    try{
      const dimensions={bounds,solidCount:solids.length,shellCount:shells.length};
      this.bodyDimensionCache.set(shape,dimensions);
      return dimensions;
    }
    finally{[...solids,...shells].forEach(dispose);}
  }
  exactMassProperties(shape,solidCount){
    const source=this.rigidInstances?.get(shape)?.source||shape;
    const stable=this.validatedShapes?.has(source);
    const cached=stable&&this.bodyMeasurements.get(source);
    if(cached)return cached;
    const volume=solidCount?(stable?immutableVolume(source,this.oc,this.#rebuildVolumes):preciseVolume(source,this.oc)):null;
    const volumeCheck=solidCount===1&&observedIntegratedVolume(source)===undefined
      ?checkPeriodicVolume(source,this.oc,volume):null;
    const measured={volume:volumeCheck?volumeCheck.volumeMm3??null:volume,area:integratedArea(source,this.oc,solidCount===0),
      ...(volumeCheck?{volumeCheck}:{})};
    if(stable)this.bodyMeasurements.set(source,measured);
    return measured;
  }
  displayMassProperties(shape,solidCount,deferMassProperties){
    const cached=this.bodyMeasurements?.get(this.rigidInstances?.get(shape)?.source||shape);
    if(cached)return {metricsDeferred:false,...cached};
    const preciseHeightVolume=observedIntegratedVolume(this.rigidInstances?.get(shape)?.source||shape);
    const pending={volume:preciseHeightVolume??null,area:null,metricsDeferred:true,measurementStatus:'on-demand-exact-brep'};
    if(deferMassProperties||preciseHeightVolume!==undefined)return pending;
    this.reportRebuildProgress('mass-properties','测量正式实体');
    try{return {metricsDeferred:false,...this.exactMassProperties(shape,solidCount)};}
    catch(error){
      if(isWasmMemoryError(error))throw error;
      return {...pending,measurementStatus:'exact-mass-properties-unavailable'};
    }
  }
  displayCacheKey(deferMassProperties){
    return String(this.quality||'standard')+':'+(this.displayCoarsen||1)+':'+deferMassProperties;
  }
  describeAssembly(shape,feature){
    const parts=[];
    const add=(assembly,path,ancestor={})=>{
      for(const {shape:child,...member} of assembly.members){
        const id=path+'/'+member.id;
        const style={hidden:ancestor.hidden||member.hidden,color:ancestor.color||member.color,
          finish:ancestor.finish||member.finish,surface:{...member.surface,...ancestor.surface},material:member.material};
        if(isAssembly(child)){add(child,id,style);continue;}
        // Assembly mass is an on-demand aggregate. Keep one member display
        // cache across open, insert and subsequent copies.
        const display=this.describe(child,{id,name:member.name},true);
        if(style.surface.solidColors&&child.geometryType!=='mesh')display.faceSolidIndices??=this.faceSolidIndices(child);
        parts.push({...display,member:style});
      }
    };
    add(shape,feature.id);
    const meshCount=parts.filter(part=>part.geometryType==='rawMesh').length;
    return {id:feature.id,name:feature.name||feature.id,geometryType:'assembly',parts,
      assembly:{partCount:parts.length,brepCount:parts.length-meshCount,meshCount,
        meshTriangles:parts.reduce((n,part)=>n+(part.meshReport?.formalTriangleCount||0),0)},
      bounds:unionBounds(parts.map(part=>part.bounds)),boundsSource:'assembly-display-bounds',
      solidCount:parts.reduce((n,part)=>n+part.solidCount,0),
      positions:new Float32Array(),normals:new Float32Array(),indices:new Uint32Array(),faceGroups:[],edges:[],
      faceCount:0,edgeCount:0,shellCount:parts.reduce((n,part)=>n+(part.shellCount||0),0),
      metricsDeferred:true,volume:null,area:null,alignmentReport:shape.alignmentReport};
  }
  describe(shape,feature,deferMassProperties=false){
    if(['surfaceFairing','surfaceSculpt'].includes(feature.op))deferMassProperties=true;
    this.shapeDisplays??=new WeakMap();const key=this.displayCacheKey(deferMassProperties),cached=this.shapeDisplays.get(shape);
    if(cached?.key===key)return {...cached.body,id:feature.id,name:feature.name||feature.id};
    if(isAssembly(shape)){
      const body=this.describeAssembly(shape,feature);
      this.shapeDisplays.set(shape,{key,body});return body;
    }
    const instance=this.rigidInstances?.get(shape);
    const sourceBody=instance?this.describe(instance.source,{id:instance.sourceId,name:feature.name},deferMassProperties):null;
    const body=instance?(instance.matrix.every((n,i)=>n===identityMatrix()[i])?{...sourceBody,id:feature.id,name:feature.name||feature.id}:locatedBody(sourceBody,instance.matrix,feature)):this.describeShape(shape,feature,deferMassProperties);
    this.shapeDisplays.set(shape,{key,body});return body;
  }
  faceSolidIndices(shape){
    const solids=shape.solids,faces=shape.faces;
    try{
      const indices=new Int32Array(faces.length).fill(-1),byHash=new Map(faces.map((face,i)=>[face.hashCode,i]));
      solids.forEach((solid,index)=>{
        const members=solid.faces;
        try{for(const face of members){
          const id=byHash.get(face.hashCode);
          if(id!==undefined&&face.wrapped.IsSame(faces[id].wrapped))indices[id]=indices[id]===-1?index:-2;
        }}finally{members.forEach(dispose);}
      });
      return indices;
    }finally{[...faces,...solids].forEach(dispose);}
  }
  describeShape(shape, feature, deferMassProperties) {
    if(shape.geometryType==='mesh')return shape.describe(feature);
    const quality=this.quality||'standard', requested=renderQuality(quality);
    const faces = shape.faces, edges = shape.edges;
    try {
    this.reportRebuildProgress('display-budget','评估曲面复杂度');
    // Budget by spline poles, source size and bounding box, not face count only.
    const complexity=displayComplexity(shape,faces,this.oc,{sourceBytes:shape.sourceBytes||0,coarsen:this.displayCoarsen||1,faceThreshold:EXACT_DISPLAY.faceThreshold,requested});
    const adaptive=complexity.adaptive;
    const settings=complexity.heavy||complexity.totalPoles>=DISPLAY_BUDGET.adaptivePoles?{tolerance:complexity.tolerance,angularTolerance:complexity.angularTolerance}:adaptive?{tolerance:EXACT_DISPLAY.initialTolerance,angularTolerance:EXACT_DISPLAY.initialAngle}:requested;
    this.reportRebuildProgress('surface-mesh','生成曲面显示',{completed:0,total:faces.length});
    let mesh,sharedTrimMesh=false;
    try{
      if(adaptive&&canMeshTrimmedBodyTogether(complexity,faces)){
        try{
          const candidate=shape.mesh(settings);
          const covered=new Set(candidate.faceGroups.filter(group=>group.count>0).map(group=>group.faceId));
          if(faces.every(face=>covered.has(face.hashCode))){mesh=candidate;sharedTrimMesh=true;}
        }catch(error){if(isWasmMemoryError(error))throw error;}
      }
      mesh??=adaptive?meshFacesProgressively(faces,settings,batch=>this.reportRebuildProgress('surface-mesh','生成曲面显示',{completed:batch.completed,total:batch.total,triangles:batch.triangles,partial:{bodyId:feature.id,positions:batch.positions,normals:batch.normals,indices:batch.indices}}),this.oc):shape.mesh(settings);
    }
    catch(error){throw displayRefinementError(error);}
    mesh=recoverMissingFaces(mesh,faces,settings);
    this.reportRebuildProgress('edge-mesh','生成边线显示');
    const edgeQuality={tolerance:settings.tolerance*0.75,angularTolerance:settings.angularTolerance*0.8};
    let mappedEdges;
    const edgeSampling={};
    if(adaptive)mappedEdges=displayEdges(edges,Math.min(settings.tolerance,requested.tolerance),this.oc,requested.angularTolerance,edgeSampling);
    else if(deferMassProperties){
      try{mappedEdges=preciseDisplayEdges(edges,edgeQuality,this.oc);}
      catch(error){if(isWasmMemoryError(error))throw error;}
    }
    const wire=mappedEdges?null:shape.meshEdges(edgeQuality);
      const faceMap = new Map(faces.map((v, i) => [v.hashCode, i])), edgeMap = new Map(edges.map((v, i) => [v.hashCode, i]));
      this.reportRebuildProgress('display-bounds','计算显示范围');
      // These bounded, single-patch workbench solids expose their dimensions
      // for parameter editing. A mesh deflection margin is not a size change.
      const exactGrid=feature.op==='jsWorkbenchSolid' && ['flat-back-v1','radial-v1','bridge-v1','rim-v1'].includes(feature.params.wall?.kind);
      const display=adaptive&&!exactGrid?displayMetadata(shape,faces,edges,this.oc):null;
      const geometry=this.geometryMetrics.get(shape);
      const deferMeasurement=deferMassProperties==='adaptive'?adaptive:deferMassProperties;
      const measured=display?{...display,...this.displayMassProperties(shape,display.solidCount,deferMeasurement)}:
        geometry?{...geometry,...this.displayMassProperties(shape,geometry.solidCount,deferMeasurement)}:this.measureBodyGeometry(shape,faces,edges,deferMeasurement);
      const mappedFaces = mesh.faceGroups.map(g => ({ ...g, faceId: faceMap.get(g.faceId),...(adaptive?{exactPolygon:isPlanarPolygon(faces[faceMap.get(g.faceId)])}:{}) }));
      measured.displayReport=meshIntegrity(mesh.vertices,mesh.triangles,{faceCount:faces.length,faceGroups:mappedFaces,brepVolumeMm3:measured.volume});
      if(adaptive)measured.displayReport.edgeSampling=edgeSampling;
      if(sharedTrimMesh)measured.displayReport.tessellationMode='shared-trimmed-edges';
      measured.displayReport.recoveredFaceIds=mappedFaces.filter(group=>group.recovered).map(group=>group.faceId);
      if(shape.variationReport)measured.variationReport=shape.variationReport;
      if(shape.booleanReport)measured.booleanReport=shape.booleanReport;
      if(shape.loftReport)measured.loftReport=shape.loftReport;
      if(shape.detailReport)measured.detailReport=shape.detailReport;
      if(shape.reconstructionReport)measured.reconstructionReport=shape.reconstructionReport;
      if(shape.alignmentReport)measured.alignmentReport=shape.alignmentReport;
      if(shape.resizeReport)measured.resizeReport=shape.resizeReport;
      if(shape.guidedLoftReport)measured.guidedLoftReport=shape.guidedLoftReport;
      if(shape.ellipsoidReport)measured.ellipsoidReport=shape.ellipsoidReport;
      if(shape.blendRadiusReport)measured.blendRadiusReport=shape.blendRadiusReport;
      if(shape.radiusSearchReport)measured.radiusSearchReport=shape.radiusSearchReport;
      if(shape.sourceFreeJunctionReport)measured.sourceFreeJunctionReport=shape.sourceFreeJunctionReport;
      if(shape.sourceJunctionReport)measured.sourceJunctionReport=shape.sourceJunctionReport;
      if(shape.warnings)measured.warnings=shape.warnings;
      includeModelReports(measured,shape);
      measured.displayReport.missingAreaMm2=measured.displayReport.untriangulatedFaceIds.reduce((sum,i)=>sum+cad.measureArea(faces[i]),0);
      this.reportRebuildProgress('edge-polylines','生成显示边线');
      mappedEdges??=wire.edgeGroups.map(g => ({edgeId:edgeMap.get(g.edgeId),positions:Array.from(wire.lines.slice(g.start*3,(g.start+g.count)*3))}));
      if(adaptive)measured.snapPoints=mappedEdges.filter(e=>e.positions.length).flatMap(e=>[{point:e.positions.slice(0,3),type:'endpoint',edgeId:e.edgeId},{point:e.positions.slice(-3),type:'endpoint',edgeId:e.edgeId}]);
      if (mappedFaces.some(g => g.faceId === undefined) || mappedEdges.some(g => g.edgeId === undefined)) throw new Error('拓扑索引映射失败');
      return { id: feature.id, name: feature.name || feature.id, positions: new Float32Array(mesh.vertices), normals: new Float32Array(mesh.normals), indices: new Uint32Array(mesh.triangles), faceGroups: mappedFaces, edges: mappedEdges,...measured,adaptiveDisplay:adaptive&&!sharedTrimMesh?{initialTolerance:settings.tolerance,requestedQuality:quality,source:'exact-brep',sourceChanged:false,heavyFaceIds:complexity.poles.flatMap((n,i)=>n>=DISPLAY_BUDGET.adaptivePoles?[i]:[]),...(complexity.unsafeRequestedTolerance?{limited:true,requestedTolerance:requested.tolerance,budgetedTolerance:settings.tolerance}:{}),...(complexity.heavy?{heavy:true,heavyFaceIds:[...complexity.heavyFaces],splinePoles:complexity.totalPoles,coarsen:this.displayCoarsen||1}:{})}:undefined,logoProjectionReport:shape.logoProjectionReport,projectedGrooveReport:shape.projectedGrooveReport,badgeReport:shape.badgeReport,reliefReport:shape.reliefReport, refineReport:shape.refineReport, roundReport:shape.roundReport,endRoundingReport:shape.endRoundingReport,roundingReport:shape.roundingReport, transitionReport:shape.transitionReport, blendReport:shape.blendReport, repairReport:shape.repairReport, threadReport:shape.threadReport,chainReport:shape.chainReport, constraintReport:shape.constraintReport, surfaceDiagnostics: feature.op==='sewFaces'?diagnoseSurface(shape,cad):undefined };
    } finally { [...faces, ...edges].forEach(dispose); }
  }
  async rebuild(document,{displayCoarsen=1,headless=false,deferMassProperties=false,captureReferences=false}={}) {
    if(this.headless!==headless){this.headless=headless;this.renderCache=new Map();}
    // A coarser display retry must not reuse the previous (failed or finer) render cache.
    if((this.displayCoarsen||1)!==displayCoarsen){this.displayCoarsen=displayCoarsen;this.renderCache=new Map();}
    if (!document || ![1,2,3,4].includes(document.version) || !Array.isArray(document.features)) throw new Error('无效的 WebCAD 工程');
    // A downstream failure must not publish a prefix from a rejected batch.
    const workbenchStore=this.workbenchPrefix?.documentId===document.documentId
      ?{...this.workbenchPrefix}:{documentId:document.documentId};
    this.rebuildStarted=performance.now();
    this.phaseTimings={};this.phaseClock=null;this.featureProgress=null;this.displayFeatureId=null;this.validatedShapes??=new WeakSet();this.reportRebuildProgress('prepare','准备模型');
    this.binaryAssets=document.binaryAssets||{};
    const next = new Map(), active = new Map(), ids = new Set(); let current;
    const importsSignature = JSON.stringify(document.imports || {});
    document=effectiveDocument(document);
    const features = document.features;
    const referenced=new Set(features.flatMap(feature=>feature.refs||[]));
    const deferred=new Set((document.hidden||[]).filter(id=>!referenced.has(id)));
    const displayCached=id=>{
      const entry=this.renderCache.get(id);
      if(entry?.headless!==headless)return null;
      if(entry?.body.displayDeferred&&!deferred.has(id))return null;
      // A deferred first paint cannot satisfy a later request for exact mass.
      if(entry?.body.metricsDeferred&&entry.deferredMassRequest!==deferMassProperties&&deferMassProperties!==true)return null;
      return entry;
    };
    const signatures = features.map(geometryFeatureSignature);
    const fingerprints=rebuildFingerprints(document),reusable=new Set(features.filter(f=>this.featureFingerprints?.get(f.id)===fingerprints.get(f.id)&&(this.shapes.has(f.id)||f.op==='remove')).map(f=>f.id));
    let prefix = 0;
    while (prefix < signatures.length && prefix < this.historySignature.length && signatures[prefix] === this.historySignature[prefix] && reusable.has(features[prefix].id)) prefix++;
    const pendingTotal=features.length-reusable.size;let computed=0;
    this.featureProgress={pendingOnly:true,completed:0,total:pendingTotal,reused:reusable.size,recomputed:pendingTotal};this.reportRebuildProgress('feature','计算实体');
    const reused = new Set();
    const nextRenderCache = new Map();
    const compiledReuse=[],compiledInvalidated=[],perFeatureMs=[],referenceUpdates=[];
    const byId=new Map(features.map(feature=>[feature.id,feature]));
    try {
      // Same recipe as the shapes already in memory: return the display cache.
      // Appending a feature still falls through and rebuilds only the suffix.
      if(prefix===signatures.length&&signatures.length===this.historySignature.length&&this.active.size&&[...this.active.keys()].every(displayCached)){
        const displayNames=resultDisplayNames(features);
        const cachedBodies=[];
        let complete=true;
        for(const [id] of this.active){
          const cached=this.renderCache.get(id),feature=byId.get(id);
          if(!cached||!feature){complete=false;break;}
          cachedBodies.push({...cached.body,name:displayNames.get(id)??feature.name??feature.id});
        }
        if(complete&&cachedBodies.length===this.active.size){
          const timings=features.map(feature=>({featureId:feature.id,op:feature.op,ms:0,reused:true,checkpoint:false}));
          this.reportRebuildProgress('complete','重建完成',{featureCount:features.length,reused:features.length,recomputed:0,cache:'incremental-prefix'});
          return {bodies:cachedBodies,renderVersion:String(this.renderVersion),compiledReuse:[],compiledInvalidated:[],perFeatureMs:timings,cacheHit:'incremental-prefix',stats:{bodies:cachedBodies.length,solids:cachedBodies.reduce((n,b)=>n+(b.solidCount||0),0),volume:cachedBodies.some(b=>b.metricsDeferred)?null:cachedBodies.reduce((n,b)=>n+(b.volume||0),0),checkpointCandidates:this.checkpointCandidates(features)}};
        }
      }
      for (let index = 0; index < features.length; index++) {
        const feature = features[index];
        const featureStarted=performance.now();
        current = feature.id;
        if(!reusable.has(current))this.reportRebuildProgress('feature','计算实体',{featureId:current,completed:computed,total:pendingTotal});
        if (!current || ids.has(current)) throw new Error('特征 ID 缺失或重复');
        ids.add(current);
        let shape;
        if (reusable.has(current)) { shape = this.shapes.get(current); reused.add(current);if(shape)next.set(current, shape); }
        else {
          // OCC builders can add p-curves/flags to input TShapes even on failure.
          // A cheap wrapper clone shares that topology. Every referenced input
          // uses its frozen pre-display BRep, including a cold history rebuild:
          // inheriting hot display polygons otherwise changes checkpoint hashes.
          const inputs=new Map(next),copies=[];
          const sourceFingerprint=feature.op==='relief'&&feature.refs?.length===1?binaryHash(new TextEncoder().encode(this.geometrySourceSnapshot(next.get(feature.refs[0])))):undefined;
          try {
            // Bind the same authoritative cached source bytes that were
            // uploaded. Reading a defensive BRep copy can rewrite serialization
            // flags without changing geometry; that copy is for computation.
            const checkpointSources=feature.compiledCheckpoint&&feature.compiledCheckpoint.kind!=='local-rebuild'?feature.refs.map(id=>new TextEncoder().encode(this.geometrySourceSnapshot(next.get(id)))):null;
            let checkpoint=compiledCheckpointBytes(document,feature,checkpointSources?(['cut','union'].includes(feature.op)||feature.compiledCheckpoint.kind==='local-rebuild'?checkpointSources:checkpointSources[0]):undefined);
            // Pre-snapshot v3 artifacts could include display triangulations.
            // Recreate that source representation once and require its exact
            // original hash. This is source mesh work, never relief recompute.
            // Earlier v1 uploads also captured display data when a rigid
            // transform hid the source, or shared the source topology.
            const saved=feature.compiledCheckpoint;
            const rigidV1=saved?.sourceSnapshotVersion===1&&(feature.op==='transform'||this.rigidInstances?.has(next.get(feature.refs?.[0])));
            if(!checkpoint&&saved&&(!saved.sourceSnapshotVersion||rigidV1)&&feature.refs?.length===1&&saved.recipeFingerprint===geometryRecipeFingerprint(document,feature.id)){
              const id=feature.refs[0],legacySource=next.get(id);
              checkpoint=compiledCheckpointBytes(document,feature,this.legacyDisplaySnapshot(legacySource,id));
            }
            const savedReports=checkpoint&&restoreCheckpointReports({},feature.compiledCheckpoint.reports);
            if(checkpoint&&!hasSurfaceSolveReport(feature,savedReports))checkpoint=null;
            if(!checkpoint&&feature.compiledCheckpoint)compiledInvalidated.push(current);
            if(checkpoint){
              // An old numeric selection can be signed against the same exact
              // source checkpoint. A newly rebuilt source may have different IDs.
              if(captureReferences&&supportedReferencePaths(feature)&&
                feature.refs.every(id=>compiledReuse.includes(id))){
                refreshCheckpointReferences(feature,inputs,cad,referenceUpdates,byId);
              }
              shape=cad.deserializeShape(new TextDecoder().decode(checkpoint));
              Object.assign(shape,savedReports);
              if(feature.op==='pathPattern'&&!shape.pathPatternReport)restorePathPatternReport(shape,feature);
              if(feature.compiledCheckpoint.faceOriginSignatures)restoreFaceOrigins(shape,feature.compiledCheckpoint.faceOriginSignatures,{defer:true});
              if(feature.compiledCheckpoint.booleanReport)shape.booleanReport=feature.compiledCheckpoint.booleanReport;
              if(feature.compiledCheckpoint.blendReport)shape.blendReport=feature.compiledCheckpoint.blendReport;
              if(feature.op==='round')shape.roundReport=feature.compiledCheckpoint.roundReport;
              if(feature.op==='reliefShoulder')shape.reliefReport=feature.compiledCheckpoint.reliefReport;
              compiledReuse.push(current);
            }
            else if(feature.op==='remove'){shape=await this.operation(feature,inputs,document.imports||{},document.features);}
            else if(['copy','transform'].includes(feature.op)&&isAssembly(next.get(feature.refs?.[0]))){
              shape=this.transformAssembly(next.get(feature.refs[0]),feature);
            }
            else if(['copy','transform'].includes(feature.op)&&feature.refs?.length===1&&(shape=this.rigidCopy(feature,next.get(feature.refs[0])))){
              // Located wrappers share immutable topology. All modifying tools
              // below still receive frozen, fully isolated BRep inputs.
            }else {
              for(const id of new Set(feature.refs||[]))if(next.has(id)){
                const original=next.get(id);
                if(isAssembly(original))throw Object.assign(new Error('此工具需要独立源件，使用分件插入模式。'),{code:'CAPABILITY_UNAVAILABLE'});
                const copy=original.geometryType==='mesh'?original.clone():cad.deserializeShape(this.geometrySourceSnapshot(original));
                // These builders use isolated geometry, never an input origin map.
                // Measuring every trimmed face for labels here can exceed the cost of construction.
                if (original.geometryType !== 'mesh' &&
                    !['intersect', 'faceExtrude', 'jsWorkbenchSolid', 'surfaceSculpt', 'surfaceFill', ...freeformIds].includes(feature.op)) {
                  copyFaceOrigins(original, copy);
                }
                if(copy.faceOrigins)copy.faceOrigins=copy.faceOrigins.map(row=>row?{...row,featureIds:[...new Set([...(row.featureIds||[row.featureId]),id])]}:null);
                copies.push(copy);inputs.set(id,copy);
              }
              const resolved=resolveRebuildFeature(feature,inputs,cad,referenceUpdates,captureReferences,byId);
              const workbenchCheckpoint=feature.op==='jsWorkbenchSolid'&&feature.params.program?{
                store:workbenchStore,featureId:current,
                snapshots:(feature.refs??[]).map(id=>this.geometrySourceSnapshot(next.get(id)))
              }:undefined;
              shape=await this.operation(resolved,inputs,document.imports||{},document.features,{sourceFingerprint,
                workbenchCheckpoint,reliefDesigns:document.reliefDesigns,rebuildVolumes:this.#rebuildVolumes});
            }
            rememberRoundMode(feature,shape,referenceUpdates);
            if(checkpoint&&feature.op==='subdBody'&&shape.subdApproximation&&!shape.subdApproximation.cageToWorld){
              // Legacy checkpoint witnesses were in the original cage frame.
              const frame=cageFrame(feature.placement);
              if(frame)shape.subdApproximation=placeSubdivisionReport(shape.subdApproximation,frame);
            }
            if(shape&&!checkpoint&&feature.placement&&placementPolicy(feature.op)==='C'){const placed=placeCreation(shape,feature.placement);dispose(shape);shape=placed;}
          } finally {copies.forEach(dispose);}
        }
        if (shape) {
          next.set(current, shape);
          if(!reused.has(current))this.reportRebuildProgress('validation','校验几何',{featureId:current});
          if (!reused.has(current)&&!isAssembly(shape)&&shape.geometryType!=='mesh'&&!this.validatedShapes.has(shape)) {
            if (shape.isNull) throw new Error('操作生成空模型，请检查尺寸和实体交集');
            const faces = shape.faces; const hasFaces = faces.length > 0; faces.forEach(dispose);
            if (!hasFaces) {
              const edges=shape.edges; const hasEdges=edges.length>0; edges.forEach(dispose);
              if(!hasEdges)throw new Error('操作未生成有效面或曲线');
            }
            const checker = new this.oc.BRepCheck_Analyzer(shape.wrapped, true, false, false);
            try { if (!checker.IsValid() && !verifyRigidCopies(shape,feature,this.oc)) throw new Error('操作生成无效几何，请减小参数或检查轮廓是否自交'); } finally { dispose(checker); }
            this.validatedShapes.add(shape);
            const instance=this.rigidInstances?.get(shape);if(instance)this.validatedShapes.add(instance.source);
          }
          active.set(current, feature);
          if(!reused.has(current)&&!isAssembly(shape)){
            const instance=this.rigidInstances?.get(shape);
            if(instance?.source.faceOrigins)shape.faceOrigins=instance.source.faceOrigins.map(origin=>({featureId:feature.id,role:origin?.role||'side'}));
            else{initializeFaceOrigins(shape,feature);if(instance&&!instance.source.faceOrigins)instance.source.faceOrigins=shape.faceOrigins;}
          }
        }
       const keepOriginal = ['raisedSpan','meshReconstruct','guidedLoft','badge','copy','planeSection','faceBoundary','extractFaces','extractShell','surfaceTrim','referenceExtrude','referenceLoft','profileOffset','profileRepair',...mechanicalPreservedIds].includes(feature.op) || (['mirror','extractSolid'].includes(feature.op) && feature.params?.keepOriginal !== false);
        if (feature.op==='jsWorkbenchSolid') for(const id of feature.params.program?.replaceInputs || [])active.delete(id);
        else if (feature.op==='profileExtrude') { if(feature.refs?.[1])active.delete(feature.refs[1]); }
        else if(profileSolidIds.includes(feature.op)){if((feature.params?.operation??'newBody')!=='newBody')active.delete(feature.refs.at(-1));}
        else if(feature.op==='slopeContinue'&&feature.params?.output!=='surface'){active.delete(feature.refs[0]);}
        else if(['union','cut','intersect'].includes(feature.op)&&feature.params?.keepTools===true){active.delete(feature.refs?.[0]);}
        else if (!keepOriginal) for (const id of feature.refs || []) active.delete(id);
        perFeatureMs.push({featureId:feature.id,op:feature.op,ms:performance.now()-featureStarted,reused:reused.has(feature.id),checkpoint:compiledReuse.includes(feature.id)});
        if(!reused.has(current)){computed++;this.featureProgress={...this.featureProgress,completed:computed};this.reportRebuildProgress('feature','计算实体',{featureId:current});}
      }
      const displayNames=resultDisplayNames(features);
      const bodies = [...active].map(([id, feature]) => {
        current = id;
        this.displayFeatureId=id;
        const cached = reused.has(id) ? displayCached(id) : null;
        // Meshing and metadata queries can rewrite OCCT TShape flags. Freeze the
        // precise source before display work; uploads and cold checkpoint gates
        // then bind the same bytes without normalizing or weakening the hash.
        this.reportRebuildProgress('source-snapshot','保留精确源快照',{featureId:id});
        // A transform can hide its source, yet describe() still meshes the
        // shared TShape. Freeze the root once, keeping each location lazy.
        let displaySource=next.get(id);
        while(this.rigidInstances?.has(displaySource))displaySource=this.rigidInstances.get(displaySource).source;
        if(!isAssembly(displaySource)&&displaySource.geometryType!=='mesh')this.geometrySourceSnapshot(displaySource);
        let body;
        if(cached)body={...cached.body,name:feature.name||feature.id};
        else if((headless||deferred.has(id))&&!isAssembly(next.get(id))&&next.get(id).geometryType!=='mesh'){
          const shape=next.get(id),faces=shape.faces,edges=shape.edges;
          try{
            // Headless validation publishes dimensions. The preview box may
            // enclose the entire support surface beyond its trimming wires.
            const metadata=headless
              ? {faceCount:faces.length,edgeCount:edges.length,snapPoints:[],area:null,...this.bodyDimensions(shape),boundsSource:'exact-brep'}
              : displayMetadata(shape,faces,edges,this.oc);
            const metrics=headless?{volume:metadata.solidCount?immutableVolume(shape,this.oc,this.#rebuildVolumes):null,metricsDeferred:false}:{displayDeferred:true};
            body={id,name:feature.name||id,...metadata,...metrics,positions:new Float32Array(),normals:new Float32Array(),indices:new Uint32Array(),faceGroups:[],edges:[],loftReport:shape.loftReport,logoProjectionReport:shape.logoProjectionReport,projectedGrooveReport:shape.projectedGrooveReport,transitionReport:shape.transitionReport,alignmentReport:shape.alignmentReport,resizeReport:shape.resizeReport};
            includeModelReports(body,shape);
          }
          finally{faces.forEach(dispose);edges.forEach(dispose);}
        }else body=this.describe(next.get(id), feature,deferMassProperties);
        if(!isAssembly(next.get(id))&&!body.displayDeferred&&(feature.op==='group'||document.surface?.[id]?.solidColors)){
          body.faceSolidIndices??=this.faceSolidIndices(next.get(id));
          body.groupSolidSources=next.get(id).groupSolidSources;
        }
        if(cached&&feature.op==='relief'&&body.reliefReport?.layers&&feature.params.layers)body.reliefReport={...body.reliefReport,layers:body.reliefReport.layers.map((layer,i)=>({...layer,name:feature.params.layers[layer.index??i]?.name??layer.name}))};
        body.name=displayNames.get(id)??body.name;
        if (!cached) body.renderVersion = String(++this.renderVersion);
        nextRenderCache.set(id, { body, headless, deferredMassRequest:deferMassProperties });
        return body;
      });
      this.displayFeatureId=null;
      this.shapes.forEach((shape, id) => { if (!reused.has(id) && !next.has(id)) dispose(shape); });
      this.shapes.forEach((shape, id) => { if (next.has(id) && next.get(id) !== shape && !reused.has(id)) dispose(shape); });
      this.workbenchPrefix=workbenchStore;
      this.patternSources=new Map(features.filter(f=>isPatternSource(f.op))
        .map(f=>[f.id,structuredClone({op:f.op,params:f.params,refs:f.refs,placement:f.placement})]));
      this.shapes = next; this.active = active; this.historySignature = signatures; this.importsSignature = importsSignature; this.renderCache = nextRenderCache;
      this.featureFingerprints=fingerprints;
      const retainedBases=new Set(),retain=shape=>{
        if(!shape||retainedBases.has(shape))return;
        retainedBases.add(shape);
        if(isAssembly(shape))for(const member of shape.members)retain(member.shape);
        else retain(this.rigidInstances?.get(shape)?.source);
      };
      next.forEach(retain);for(const [key,base]of this.importBases||[])if(!retainedBases.has(base)){dispose(base);this.importBases.delete(key);}
      this.sectionCache?.retain(new Set(next.values()));
      this.rememberConstructionCosts(perFeatureMs,compiledInvalidated);
      this.reportRebuildProgress('complete','重建完成',{featureCount:features.length,reused:reused.size,recomputed:features.length-reused.size});
      const checkpointCandidates=this.checkpointCandidates(features);
      return { bodies, ...(referenceUpdates.length?{referenceUpdates}:{}), renderVersion: String(this.renderVersion), compiledReuse,compiledInvalidated,perFeatureMs,stats: { bodies: bodies.length, solids: bodies.reduce((n, b) => n + b.solidCount, 0), volume: bodies.some(b=>b.metricsDeferred)?null:bodies.reduce((n, b) => n + (b.volume || 0), 0),checkpointCandidates } };
    } catch (error) {
      next.forEach((shape, id) => { if (!reused.has(id)) dispose(shape); });
      const raw=String(error?.message||error||'');
      const descriptive=raw.replace(/\s*\[object WebAssembly\.Exception\]\s*$/,'').trim();
      const message=descriptive||'几何内核未能生成有效实体；请核对当前操作的输入几何与参数。原模型保持。';
      throw Object.assign(new Error(message,{cause:error}), { featureId: current, featureFailure:failureContext(features,current,this.phaseClock?.phase,error), code:error?.code||'GEOMETRY_INVALID', path:error?.path, recoveryAction:error?.recoveryAction||'CORRECT_PARAMETERS',report:error?.report,details:error?.details });
    } finally {this.rebuildStarted=undefined;}
  }
  technicalDrawing(input){return createTechnicalDrawing(input.bodyIds.map(id=>this.activeShape(id)),input);}
  activeShape(bodyId) {
    if(!this.active.has(bodyId))throw new Error('找不到当前实体');
    return this.shapes.get(bodyId);
  }
  planarFace(shape,faceId,{allowPlanarSpline=false}={}) {
    const all=shape.faces;
    if(!Number.isInteger(faceId)||faceId<0||faceId>=all.length){all.forEach(dispose);throw new Error('请选择有效的面');}
    const face=all[faceId];all.forEach((v,i)=>{if(i!==faceId)dispose(v);});let center,normal;
    try {
      if(face.geomType!=='PLANE'&&!(allowPlanarSpline&&referencePlanarFace(face,cad)))
        throw new Error('此操作仅支持真实平面，请选择平面面片');
      center=face.center;normal=face.normalAt();
      const coords=normal.toTuple(),length=Math.hypot(...coords);
      if(length<1e-12)throw new Error('无法确定平面法向');
      return {face,origin:center.toTuple(),normal:coords.map(v=>v/length),planar:true,area:cad.measureArea(face)};
    } catch(error){dispose(face);throw error;}finally{dispose(center);dispose(normal);}
  }
  faceInfo(bodyId,faceId,options) {
    const {face,...info}=this.planarFace(this.activeShape(bodyId),faceId,options);dispose(face);return info;
  }
  grooveSupport(bodyId,faceId,points){return recordGrooveSupport(this.activeShape(bodyId),faceId,points,cad);}
  async logoTarget(bodyId,faceId){
    const shape=this.activeShape(bodyId),faces=shape.faces;
    try{
      if(!Number.isInteger(faceId)||faceId<0||!faces[faceId])throw new Error('目标面已失效，请重新选面');
      const face=faces[faceId],center=face.center;
      let point;try{point=center.toTuple();}finally{dispose(center);}
      const origin=shape.faceOrigins?.[faceId];
      const originFeatureIds=origin?[...new Set([...(origin.featureIds||[]),...(origin.featureId?[origin.featureId]:[])])].filter(Boolean):[];
      return {bodyId,faceId,geomType:face.geomType,areaMm2:cad.measureArea(face),center:point,stableFaceSignature:logoFaceSignature(face,cad),originFeatureIds,geometryFingerprint:await this.geometryFingerprint(shape)};
    }finally{faces.forEach(dispose);}
  }
  async queryGeometry(bodyId, kind, filter = {}) {
    const shape = this.activeShape(bodyId);
    if(isAssembly(shape))throw Object.assign(new Error('需要逐件查询面和边时，请按分件模式插入工程。'),{code:'CAPABILITY_UNAVAILABLE'});
    if(shape.geometryType==='mesh')throw meshError('MESH_TOPOLOGY_UNAVAILABLE','Raw mesh has no precise BRep face/edge IDs.');
    if(kind==='ffdControlEnvelope'){
      const source=cad.deserializeShape(this.geometrySourceSnapshot(shape));
      try{return {bodyId,...readFfdControlEnvelope(this.oc,source)};}
      finally{dispose(source);}
    }
    const result = queryShapeGeometry(shape, this.oc, kind, filter);
    return { bodyId, ...result, geometryFingerprint:await this.geometryFingerprint(shape) };
  }
  resolveProfileEdges(bodyId,edgeIds,features) {
    const fail=message=>{throw Object.assign(new Error(message),{code:'PROFILE_SELECTION_INVALID'});};
    const shape=this.activeShape(bodyId),byId=new Map(features.map(f=>[f.id,f])),chain=[],seen=new Set();
    let source=byId.get(bodyId);
    while(source?.op!=='sketchProfile'){
      if(!source||seen.has(source.id)||chain.length>=128||!['transform','copy'].includes(source.op)||source.refs?.length!==1)fail('选中的边须来自解析轮廓或它的移动、旋转副本；请用“编辑路径”编辑其它来源。');
      seen.add(source.id);chain.unshift(source);source=byId.get(source.refs[0]);
    }
    // Use the same kernel transforms and whole-profile anchors as the model.
    // Never equate displayed edge indices with source entity array order.
    const transforms=chain.map(feature=>{
      let params={...feature.params},placement=feature.placement;
      if((params.scale??1)!==1||params.mode==='scale')fail('缩放后的轮廓请先用“编辑路径”修改源轮廓圆角。');
      const full=this.shapes.get(feature.refs[0]);if(!full)fail('轮廓来源已失效');
      if(!params.mode&&params.positionMode==='absolute'){
        const rotated=applyTransform(full,{...params,positionMode:'relative',x:0,y:0,z:0});
        const box=rotated.boundingBox;
        try{const [min,max]=box.bounds;params={...params,positionMode:'relative',...Object.fromEntries(['x','y','z'].map((k,i)=>[k,params[k]-(min[i]+max[i])/2]))};}
        finally{dispose(box);dispose(rotated);}
      }
      if(params.mode==='toPoint')placement={...placement,sourcePoint:sourcePointForShape(full,placement)};
      return {params,placement};
    });
    const raw=buildSketchProfile(source.params,cad);let placement=source.placement;
    try{if(placement)placement={...placement,sourcePoint:sourcePointForShape(raw,placement)};}finally{dispose(raw);}
    const candidates=[];
    for(const entity of source.params.entities.filter(e=>e.type==='line')){
      let marker=cad.makeLine([...entity.startMm,0],[...entity.endMm,0]);
      try{
        if(placement){const next=placeCreation(marker,placement);dispose(marker);marker=next;}
        for(const step of transforms){const next=step.params.mode?applySpatialTransform(marker,step.params,step.placement):applyTransform(marker,step.params);dispose(marker);marker=next;}
        const edge=queryShapeGeometry(marker,this.oc,'edge',{}).items[0];
        candidates.push({entityId:entity.id,edge});
      }finally{dispose(marker);}
    }
    const current=queryShapeGeometry(shape,this.oc,'edge',{}).items,near=(a,b)=>a&&b&&Math.hypot(...a.map((x,i)=>x-b[i]))<1e-6;
    const entityIds=edgeIds.map(id=>{
      const edge=current.find(e=>e.edgeId===id);if(edge?.geomType!=='LINE')fail('二维圆角当前支持两条相邻直线，请选择竖边和底部直边。');
      const matches=candidates.filter(({edge:e})=>near(e.startPoint,edge.startPoint)&&near(e.endPoint,edge.endPoint)||near(e.startPoint,edge.endPoint)&&near(e.endPoint,edge.startPoint));
      if(matches.length!==1)fail('无法唯一匹配选中边与原始图元，请用“编辑路径”明确选择两段。');
      return matches[0].entityId;
    });
    return {sourceFeatureId:source.id,entityIds};
  }
  async geometryFingerprint(shape){
    const bytes = new TextEncoder().encode(shape.serialize());
    return 'brep-sha256:' + binaryHash(bytes).slice(7);
  }
  async anchorGeometry(bodyId,placement){
    // The source of a later plan step may already have been consumed.
    const shape=this.shapes.get(bodyId);
    if(!shape)throw Object.assign(new Error('来源特征几何已失效'),{code:'STALE_REFERENCE'});
    if(placement)return {sourcePoint:sourcePointForShape(shape,placement)};
    return {geometryFingerprint:await this.geometryFingerprint(shape)};
  }
  async nearestGeometry(bodyId,kind,point,options={}){
    const shape=this.activeShape(bodyId),items=nearestBrepReferences(shape,this.oc,kind,point,options);
    return {bodyId,kind,items,geometryFingerprint:await this.geometryFingerprint(shape)};
  }
  sampleMeshRelief(input){const shape=this.activeShape(input.bodyId);if(shape.geometryType!=='mesh')throw meshError('RELIEF_SOURCE_UNSUPPORTED','Height query requires a current authoritative mesh.');return sampleMeshRelief(shape.transformed(),input);}
  planAlignment(input,referenceSystem){
    const plan=planBodyAlignment(input,[...this.active.values()],referenceSystem,body=>this.exactBodyBounds(this.activeShape(body.id)));
    return {...plan,boundsSource:'authoritative-world-geometry'};
  }
  measureRegion(bodyId,minMm,maxMm){
    const shape=this.activeShape(bodyId);
    return {bodyId,...measureRegionVolume(shape,minMm,maxMm,cad,{geometryType:shape.geometryType,isAssembly:isAssembly(shape)})};
  }
  measure(bodyId,topologyType,topologyId) {
    const shape=this.activeShape(bodyId);
    if(isAssembly(shape)){
      if(topologyType&&topologyType!=='body')throw Object.assign(new Error('装配的面和边需要分件模式。'),{code:'CAPABILITY_UNAVAILABLE'});
      const measures=[];
      const each=assembly=>{for(const {shape:member} of assembly.members){
        if(isAssembly(member))each(member);
        else if(member.geometryType==='mesh')measures.push(member.metrics());
        else{
          const dimensions=this.bodyDimensions(member);
          measures.push({...dimensions,...this.exactMassProperties(member,dimensions.solidCount)});
        }
      }};
      each(shape);
      return {bodyId,source:'logical-assembly',bounds:this.exactBodyBounds(shape),solidCount:measures.reduce((n,m)=>n+m.solidCount,0),
        shellCount:measures.reduce((n,m)=>n+m.shellCount,0),area:measures.reduce((n,m)=>n+m.area,0),
        volume:measures.every(m=>m.volume!==null)?measures.reduce((n,m)=>n+m.volume,0):null};
    }
    if(shape.geometryType==='mesh'){if(topologyType&&topologyType!=='body')throw meshError('MESH_TOPOLOGY_UNAVAILABLE','Select the full authoritative mesh.');return {bodyId,...shape.metrics()};}
    if(topologyType===undefined||topologyType==='body'){
      const geometry=this.geometryMetrics.get(shape)||this.bodyDimensions(shape);
      const {solidCount,shellCount}=geometry,bounds=this.exactBodyBounds(shape);
      return {bodyId,bounds,solidCount,shellCount,...this.exactMassProperties(shape,solidCount)};
    }
    if(!['edge','face'].includes(topologyType))throw new Error('请选择边或面');
    const all=shape[topologyType==='edge'?'edges':'faces'];
    try {
      if(!Number.isInteger(topologyId)||topologyId<0||topologyId>=all.length)throw new Error('拓扑序号无效');
      const part=all[topologyId],result={bodyId,topologyType,topologyId,geomType:part.geomType};
      if(topologyType==='face'){result.area=integratedArea(part,this.oc,part.geomType==='BSPLINE_SURFACE');return result;}
      result.length=cad.measureLength(part);
      if(part.geomType==='CIRCLE') {
        const adaptor=new this.oc.BRepAdaptor_Curve(part.wrapped);let circle;
        try{circle=adaptor.Circle();result.radius=circle.Radius();result.diameter=result.radius*2;}
        finally{dispose(circle);dispose(adaptor);}
      }
      return result;
    } finally {all.forEach(dispose);}
  }
  inspectDesign(input){return inspectDesignRequirements(input.requirements,this,cad,this.oc);}
  inspectFit(bodyAId,bodyBId,toleranceMm=1e-5,volumeThresholdMm3=1e-6,options){
    if(bodyAId===bodyBId)throw new Error('配合检查需要两个不同实体');
    if(!Number.isFinite(toleranceMm)||toleranceMm<0||toleranceMm>1||!Number.isFinite(volumeThresholdMm3)||volumeThresholdMm3<=0)throw new Error('间隙容差或体积阈值无效');
    let a,b,common,extrema,p1,p2,overlapBox,solidsA=[],solidsB=[];
    try{
      // OCCT booleans can update source tolerances/pcurves even for a read-only
      // intersection. Isolate both arguments across a BREP boundary; clone()
      // may retain shared topology and is insufficient for document inspection.
      a=cad.deserializeShape(this.activeShape(bodyAId).serialize());
      b=cad.deserializeShape(this.activeShape(bodyBId).serialize());
      solidsA=a.solids;solidsB=b.solids;
      if(solidsA.length!==1||solidsB.length!==1)throw new Error('配合检查须选择两个单一封闭实体');
      common=solidsA[0].intersect(solidsB[0]);
      // A contact face or an empty compound has no closed volume to integrate.
      const cells=common.solids;
      let commonVolumeMm3=0;
      try{for(const cell of cells)commonVolumeMm3+=preciseVolume(cell,this.oc);}
      finally{cells.forEach(dispose);}
      if(!Number.isFinite(commonVolumeMm3))throw new Error('公共体积计算不确定');
      if(commonVolumeMm3>0){
        overlapBox=common.boundingBox;const [min,max]=overlapBox.bounds;
        return assessFit(solidsA[0],solidsB[0],common,{classification:commonVolumeMm3>volumeThresholdMm3?'overlap':'overlapBelowThreshold',
          commonVolumeMm3,distanceMm:0,overlapBoundsMm:{min,max},locationMm:min.map((n,i)=>(n+max[i])/2),
          toleranceMm,volumeThresholdMm3,method:'exact-brep-intersection'},options);
      }
      extrema=new this.oc.BRepExtrema_DistShapeShape();extrema.LoadS1(solidsA[0].wrapped);extrema.LoadS2(solidsB[0].wrapped);extrema.Perform();
      if(!extrema.IsDone()||extrema.NbSolution()<1)throw new Error('精确最短距离未能收敛');
      const distanceMm=extrema.Value();
      if(!Number.isFinite(distanceMm)||distanceMm<0)throw new Error('精确最短距离无效');
      p1=extrema.PointOnShape1(1);p2=extrema.PointOnShape2(1);
      const witnessPoints=[[p1.X(),p1.Y(),p1.Z()],[p2.X(),p2.Y(),p2.Z()]];
      return assessFit(solidsA[0],solidsB[0],common,{classification:distanceMm<=toleranceMm?'contactWithinTolerance':'separated',commonVolumeMm3,distanceMm,witnessPoints,locationMm:witnessPoints[0].map((n,i)=>(n+witnessPoints[1][i])/2),toleranceMm,volumeThresholdMm3,method:'exact-brep-distance-and-intersection'},options);
    }finally{[...solidsA,...solidsB,common,extrema,p1,p2,overlapBox,a,b].forEach(dispose);}
  }
  dragSnap(input){return findExactDragSnap(input,id=>this.activeShape(id),this.oc,cad);}
  inspectThickness(input){
    const {bodyId,mode='ray',point,toleranceMm=1e-5}=input,shape=this.activeShape(bodyId);
    if(!Array.isArray(point)||point.length!==3||point.some(v=>!Number.isFinite(v))||!Number.isFinite(toleranceMm)||toleranceMm<=0||toleranceMm>0.1)throw new Error('厚度检查需要表面世界坐标点和有效容差');
    const faces=shape.faces,solids=shape.solids;let startVertex,line,common,box;
    try{
      if(solids.length!==1)throw new Error('厚度检查需要单一封闭实体');
      startVertex=cad.makeVertex(point);
      let direction=input.direction;
      if(mode==='faces'){
        const a=faces[input.faceAId],b=faces[input.faceBId];
        if(!a||!b||a===b||!referencePlanarFace(a,cad)||!referencePlanarFace(b,cad))throw new Error('请选择两个不同的平面壁面');
        if(cad.measureDistanceBetween(a,startVertex)>toleranceMm)throw new Error('起点不在第一张有限面上');
        const n=a.normalAt(),other=b.normalAt(),c1=a.center,c2=b.center;
        try{
          const first=n.toTuple(),second=other.toTuple(),origin=c1.toTuple();
          const firstLength=Math.hypot(...first),secondLength=Math.hypot(...second);
          if(!(firstLength>1e-12&&secondLength>1e-12))throw new Error('无法确定平面壁面法向');
          const axis=first.map(v=>v/firstLength),otherAxis=second.map(v=>v/secondLength);
          const parallel=Math.abs(axis.reduce((sum,v,i)=>sum+v*otherAxis[i],0));
          if(parallel<1-1e-6)throw new Error('两面不平行');
          const separation=c2.toTuple().reduce((sum,v,i)=>sum+(v-origin[i])*axis[i],0);
          direction=axis.map(v=>v*Math.sign(separation));
        }
        finally{[n,other,c1,c2].forEach(dispose);}
      }else if(mode!=='ray')throw new Error('未知厚度检查方式');
      if(!Array.isArray(direction)||direction.length!==3||direction.some(v=>!Number.isFinite(v))||Math.hypot(...direction)<1e-9)throw new Error('材料内部方向须为非零向量');
      const magnitude=Math.hypot(...direction);direction=direction.map(v=>v/magnitude);
      if(Math.min(...faces.map(face=>cad.measureDistanceBetween(face,startVertex)))>toleranceMm)throw new Error('起点不在实体真实边界上');
      box=shape.boundingBox;const [min,max]=box.bounds,rayLength=Math.hypot(...max.map((v,i)=>v-min[i]))*2+10;
      line=cad.makeLine(point,point.map((v,i)=>v+direction[i]*rayLength));common=shape.intersect(line);
      const edges=common.edges,intervals=[];
      try{for(const edge of edges){const a=edge.startPoint,b=edge.endPoint;try{const ta=a.toTuple().reduce((sum,v,i)=>sum+(v-point[i])*direction[i],0),tb=b.toTuple().reduce((sum,v,i)=>sum+(v-point[i])*direction[i],0);if(Math.abs(tb-ta)>toleranceMm)intervals.push([Math.min(ta,tb),Math.max(ta,tb)]);}finally{dispose(a);dispose(b);}}}finally{edges.forEach(dispose);}
      intervals.sort((a,b)=>a[0]-b[0]);const interval=intervals.find(([start,end])=>Math.abs(start)<=toleranceMm&&end>toleranceMm);
      if(!interval)throw new Error('方向未进入从指定点开始的连续材料；请重新选点或方向');
      const thicknessMm=interval[1],exitPoint=point.map((v,i)=>v+direction[i]*thicknessMm);
      if(mode==='faces'){const exitVertex=cad.makeVertex(exitPoint);try{if(cad.measureDistanceBetween(faces[input.faceBId],exitVertex)>toleranceMm)throw new Error('第一段连续材料没有到达指定第二壁面；可能跨越空腔或面不相对');}finally{dispose(exitVertex);}}
      return {method:mode,bodyId,entryPoint:[...point],exitPoint,direction,thicknessMm,toleranceMm,checkedScope:'single-contiguous-material-interval'};
    }finally{[...faces,...solids,startVertex,line,common,box].forEach(dispose);}
  }
  surfaceAnalysis(input){
    const {bodyId}=input;
    return calculateSurfaceAnalysis(this.activeShape(bodyId),input,cad,(point,direction)=>this.inspectThickness({bodyId,point,direction}));
  }
  analyzeSlopeContinue(input){
    const {bodyId}=input;
    return analyzeSlopeContinueExact(this.activeShape(bodyId),cad,this.oc,input);
  }
  measureRelation(input){return measureRelationExact(input,id=>this.activeShape(id),this.oc,cad,this.sectionCache??=new SectionCache());}
  inspectDraft(input){return inspectDraftExact(this.activeShape(input.bodyId),input,this.oc);}
  inspectRound(input){return {bodyId:input.bodyId,...inspectRoundTool(this.activeShape(input.bodyId),input.params)};}
  probeBlendRadius(input){
    const source=this.activeShape(input.bodyId),copy=cad.deserializeShape(this.geometrySourceSnapshot(source));copyFaceOrigins(source,copy);
    try{return {bodyId:input.bodyId,...probeBlendRadius(copy,{...input,context:blendContext(copy)})};}finally{dispose(copy);}
  }
  async export(format, ids, {colors = {}, defaultColor = '#aac4d9'} = {}) {
    const selected = ids === undefined ? [...this.active.keys()] : ids;
    if (!Array.isArray(selected)) throw meshError('PARAM_SCHEMA_INVALID','导出范围须为当前实体 ID 数组。');
    if (!selected.length) throw meshError('EXPORT_EMPTY_SELECTION','没有可导出的实体。');
    const items=[...new Set(selected)].map(id=>{
      const feature=this.active.get(id),shape=this.shapes.get(id);
      if(!feature||!shape)throw Object.assign(meshError('STALE_REFERENCE',`找不到导出实体 ${id}，请重新选择。`),{featureId:id,path:'args.ids'});
      return {id,shape,name:feature.name||id};
    });
    const withBody=(item,exportBody)=>{
      try{return exportBody();}
      catch(error){throw Object.assign(meshError(error?.code||'GEOMETRY_INVALID',`实体「${item.name}」 (${item.id})：${error?.message||error}`),{featureId:item.id,path:'args.ids'});}
    };
    const raw=items.filter(({shape})=>shape.geometryType==='mesh');
    if(format==='stl'&&raw.length){
      if(items.length===1){
        const result=withBody(raw[0],()=>raw[0].shape.exportSTL());
        return {...result,report:{...result.meshReport,bodies:[{id:raw[0].id,geometryType:'rawMesh',triangleCount:raw[0].shape.mesh.indices.length/3}]}};
      }
      return exportCombinedSTL(items,shape=>this.exportExactSTL(shape),withBody);
    }
    if (format === 'step') {
      let triangleCount=0;
      for(const item of raw)withBody(item,()=>{
        triangleCount+=item.shape.mesh.indices.length/3;
        if(triangleCount>LIMITS.meshExport.maxFacetedStepTriangles)
          throw meshError('SIZE_LIMIT',`分面 STEP 最多导出 ${LIMITS.meshExport.maxFacetedStepTriangles} 个网格三角面，请分组选取实体。`);
      });
      const configs = items.filter(({shape})=>shape.geometryType!=='mesh').map(item=>withBody(item,()=>{
        const color = colors[item.id] ?? defaultColor;
        if (typeof color !== 'string' || !/^#[0-9a-f]{6}$/i.test(color)) throw new Error('导出颜色无效。');
        return {...item,color};
      }));
      const exactBytes=configs.length?exportColoredSTEP(configs,this.oc):undefined;
      if(!raw.length)return {data:exactBytes,mime:'application/step',extension:'step'};
      const {data,bodies}=exportFacetedSTEP(raw,exactBytes,withBody);
      return {data,mime:'application/step',extension:'step',
        report:{units:'mm',triangleCount,bodies:[...configs.map(({id})=>({id,geometryType:'brep'})),...bodies]}};
    }
    if(raw.length)withBody(raw[0],()=>{throw meshError('MESH_BREP_UNAVAILABLE','原始网格请导出 STL 或分面 STEP。');});
    if(format!=='stl'&&format!=='brep')throw meshError('FORMAT_UNSUPPORTED','不支持的导出格式。');
    const shapes=items.map(({shape})=>shape);
    if(format==='stl')return this.exportExactSTL(...shapes);
    const owned=shapes.length>1?shapes.map(shape=>cad.deserializeShape(shape.serialize())):[];
    const combined=owned.length?cad.makeCompound(owned):shapes[0];
    try{return {data:combined.serialize(),mime:'application/octet-stream',extension:'brep'};}
    finally{if(owned.length){dispose(combined);owned.forEach(dispose);}}
  }
  exportExactSTL(...shapes){
    // makeCompound consumes wrappers and can alter shared topology flags;
    // STL meshing changes triangulations too. Isolate exports from history.
    const owned = shapes.map(shape=>cad.deserializeShape(shape.serialize()));
    const combined = owned.length > 1 ? cad.makeCompound(owned) : owned[0];
    try {
      const mesh=combined.mesh({tolerance:0.05,angularTolerance:0.1});
      const report=meshIntegrity(mesh.vertices,mesh.triangles);
      return {data:binaryStl(mesh),mime:'model/stl',extension:'stl',report};
    } finally {dispose(combined);owned.forEach(dispose);}
  }
  dispose() { this.sectionCache?.clear();this.constructionCosts?.clear();this.workbenchPrefix=null;this.importBases?.forEach(dispose);this.importBases?.clear();this.featureFingerprints=new Map();this.shapes.forEach(dispose); this.shapes.clear(); this.active.clear(); this.renderCache.clear();this.reliefLayerCache.clear();this.#rebuildVolumes=new WeakMap();this.geometryMetrics=new WeakMap();this.bodyMeasurements=new WeakMap();this.bodyDimensionCache=new WeakMap(); this.historySignature = []; this.importsSignature = ''; }
}


// Exact circle centres of the selected face's circular boundary edges (holes, round rims), from three
// points on the real OCCT edge; the face centroid is not used because holes shift it.
function readCircularFaceEdges(shape,faceId){
  const faces=shape.faces;
  try{
    const face=faces[faceId];if(!face)return [];
    const edges=face.edges,out=[];
    try{
      edges.forEach((edge,index)=>{
        if(edge.geomType!=='CIRCLE')return;
        const pts=[0,1/3,2/3].map(t=>{const v=edge.pointAt(t);try{return [v.x,v.y,v.z];}finally{v.delete?.();}});
        const [a,b,c]=pts,sub=(p,q)=>p.map((x,i)=>x-q[i]),dot=(p,q)=>p.reduce((s,x,i)=>s+x*q[i],0),cross=(p,q)=>[p[1]*q[2]-p[2]*q[1],p[2]*q[0]-p[0]*q[2],p[0]*q[1]-p[1]*q[0]];
        const u=sub(b,a),v=sub(c,a),n=cross(u,v),nn=dot(n,n);if(!(nn>1e-24))return;
        const w=cross(n,u).map(x=>x*dot(v,v)),z=cross(v,n).map(x=>x*dot(u,u)),centerMm=a.map((x,i)=>x+(w[i]+z[i])/(2*nn));
        const radiusMm=Math.hypot(...sub(a,centerMm));
        out.push({edgeIndex:index,centerMm,radiusMm});
      });
    }finally{edges.forEach(e=>e.delete());}
    return out;
  }finally{faces.forEach(f=>f.delete());}
}
