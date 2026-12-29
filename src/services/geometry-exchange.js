import kernelManifest from '../../vendor/replicad-opencascadejs/dist/build-manifest.json' with {type:'json'};
import {validBlendRadius,validBlendExecution} from '../modeling/blend-radius-contract.js';
import {validSolidSelection} from '../modeling/boolean-result-selection.js';
import {legacyReliefParams} from '../relief-param-migration.js';
import {contractHash,binaryHash} from '../contracts/operation-schema.js';
import {serviceError} from './settings.js';
import {geometryFeatureRecord} from './geometry-signature.js';
import {legacyPlacementSupported} from './execution-context.js';
import {usesUnconstrainedSmoothBoundary} from '../modeling/manufacturing/surface-fill-contract.js';
export const LOCAL_KERNEL_BUILD_ID='replicad-opencascadejs@1.1.0:sha256:'+kernelManifest.files['replicad_single.wasm'].sha256;
const PREVIOUS_KERNEL_BUILD_ID='replicad-opencascadejs@1.1.0:sha256:f5384e3032591f3af04ce5c73b821b831beefebfd30b052052bc9259f089f7b3';
export const VERIFIED_NATIVE_KERNELS=new Set(["native-occt@7.8.1:sha256:e5492a87adcd0f90b1e26c4e5a96ea4bc9a01605941db6ca91a501e9ee909139","native-occt@7.8.1:sha256:ee31ec7c23322a02e15111b679853ff1170ea2068ed4a58fc84dd3f8102e43e2","native-occt@7.8.1:sha256:34f8cd237baf9a59fb5ee27c384d5aff14753dc7d4a9da2bbc53c3a2d695d202","native-occt@7.8.1:sha256:bde88c9ff47d755c6abd2d308c1d6aa6ec9e63989d7db0927ea3ea1ec6aee3b2","native-occt@7.8.1:sha256:7c99cc5459c91050c3aff4a9d9de8730ee466da70eafc558ef3285ff1758882d","native-occt@7.8.1:sha256:3bfa15e2476da09aeaec465bda7599f0282f39778e0e284ffa77a5aac80ecb51",'native-occt@7.8.1:sha256:a35d0d35f75fd98e0d09088c31bb20c204b0c6a1fd4a1b07c826bd83c0caf6e7','native-occt@7.8.1:sha256:406affcad33cc446a1b04e0575c2c536c44edf9be04ff3bee47aa96730b0c443','native-occt@7.8.1:sha256:c347c76bbb92770175ca2a4cb3a7bf9ac5535d6ced607c566369c41be4676d0a','native-occt@7.8.1:sha256:a925910cdce8762d5586422b4d47834c6b81d276f0096632c985d61b0d1708f1','native-occt@7.8.1:sha256:82b0214e7407988939aa0b78ba3d81f43e525abcc99b95621b8970d8def569f3','native-occt@7.8.1:sha256:4a462d0f36fc31d5ad86c6ca402a235314b698c192b2aac98e747c353edd20d5','native-occt@7.8.1:sha256:d8bd9fbc2ffdec0722dceff0297b84212df2b1422dae6a240af72fb55de7c452','native-occt@7.8.1:sha256:b128ff1e921fbd444c03f89e8eb5e2acee83afe7d8e171790be7fa37f6b3b824','native-occt@7.8.1:sha256:49577a9a58330f0277f0b7ef841dad07f525ff19f1f9a8d5f14a7c014eb5de59','native-occt@7.8.1:sha256:d717ef7bebadb247f7115565aa0d4b95b2a61f0a6650a69b21d9bb514d4c7fe9','native-occt@7.8.1:sha256:156207b5da408b4849c3eae5288566c1268d99c03b7ea1d9d6bad1c25fface4d','native-occt@7.8.1:sha256:a06e04a5ec36c8af9264ad2a2a97f3461739fcd7884554d224e9e726d8d63418','native-occt@7.8.1:sha256:09c49d81a7c71ec8be3a1095cc553ed3214e3d6ccd8a66277ea437d6dbe12491','native-occt@7.8.1:sha256:30230a58721f33434fba7e0e7d1841f8c588a999b60fc0993ab35b8790b55daa','native-occt@7.8.1:sha256:e0dbf5c23ad492c44f56e79c936b5bdf2d44205b0caa9dba398d111a17ba242c','native-occt@7.8.1:sha256:1c85cc9526ec6e70991b9a0e0499cb50655564470649d26e54bd4062932a4337','native-occt@7.8.1:sha256:a71e3a8c81e6b268928f9328c024dc61a0d049e8e3923075ca3e713f98a378f2']);
// Windows photo relief v2: actual BRep bridge and runtime fit/source conversion accepted.
VERIFIED_NATIVE_KERNELS.add('native-occt@7.8.1:sha256:7dbecc3fb2779f0aea08149f07e546596c0e2ce82af3aecc349434b2c394311f');
// Photo fit accuracy 20261029: candidate worker passed the C# ReliefPipelineNative acceptance run.
VERIFIED_NATIVE_KERNELS.add('native-occt@7.8.1:sha256:eb4eaa2c7e433d93fc246a4146695df28c0fab5719a0732331e5206b052dd261');
// Native seam union/spatial blend: exact BRep import and translation/Boolean regression accepted.
VERIFIED_NATIVE_KERNELS.add('native-occt@7.8.1:sha256:93b276207f5f2eab3961971d67768b6fa6c8d1398d8b15e52c2bc4cacd491392');
// Native explicit-range blend: actual OCCT BRep translation and client import gate passed.
VERIFIED_NATIVE_KERNELS.add('native-occt@7.8.1:sha256:ded48b4290af8450a1bc4d33450a6bbab61de56c216bf1f663102660364242c6');
// Build-time only (vite define/env, never runtime input): a test build may trust a locally built worker
// (box acceptance against the Linux occt-worker). Production builds leave VITE_WEBCAD_TEST_NATIVE_KERNELS unset.
for(const id of String(import.meta.env?.VITE_WEBCAD_TEST_NATIVE_KERNELS??'').split(',').filter(k=>/^native-occt@7\.8\.1:sha256:[0-9a-f]{64}$/.test(k)))VERIFIED_NATIVE_KERNELS.add(id);
export const GEOMETRY_CODEC='occt-text-brep-v1';
export const RELIEF_DESIGN_SEMANTIC_VERSION='relief.design-fit-brep-1';
const isReliefDesign=feature=>feature?.op==='relief'&&!!feature.params?.designBinding;
export const LOCAL_REBUILD_SEMANTICS='webcad-local-20261018-v3-topology-marker';
export const TRANSLATION_SEMANTIC_VERSION='transform.translation-1.0';
export const UNION_SEAM_SEMANTIC_VERSION='boolean.union-seam-1.0';
export const SPATIAL_BLEND_SEMANTIC_VERSION='blend.spatial-edges-1.0';
export const isMultiSourceBoolean=feature=>['cut','union'].includes(feature?.op);
export const isSpatialBlend=feature=>['fillet','smoothTransition'].includes(feature?.op);
export const BOOLEAN_CUT_SEMANTIC_VERSION='boolean.cut-1.0';
export const BOOLEAN_CUT_SELECTION_SEMANTIC_VERSION='boolean.cut-1.1';
export const FACE_ROUND_SEMANTIC_VERSION='round.planar-boundary-1.0';
export const RELIEF_SEMANTIC_VERSION='relief.compiled-contours-1.0';
export const RELIEF_PATCH_SEMANTIC_VERSION='relief.compiled-contours-local-patch-1.1';
export const RELIEF_STROKE_SEMANTIC_VERSION='relief.compiled-contours-strokes-1.2';
export const SHOULDER_SEMANTIC_VERSION='relief.central-shoulder-1.0';
// Engrave (sunken) contour layers use the ordinary compiled-contour semantic.
// Only explicit stroke layers use the TBD strokes-1.2 semantic.
export function reliefLayerSemanticVersion(params){
  const layers=params?.layers;
  if(!layers?.length)return RELIEF_SEMANTIC_VERSION;
  if(layers.some(layer=>layer.strokes))return RELIEF_STROKE_SEMANTIC_VERSION;
  if(layers.some(layer=>layer.localPatches))return RELIEF_PATCH_SEMANTIC_VERSION;
  return RELIEF_SEMANTIC_VERSION;
}
export const compiledSemanticVersion=feature=>feature?.op==='union'?(typeof feature.params?.blendRadiusMm==='object'?'boolean.union-seam-1.1':UNION_SEAM_SEMANTIC_VERSION):isSpatialBlend(feature)?(typeof feature.params?.radius==='object'?'blend.spatial-edges-1.1':SPATIAL_BLEND_SEMANTIC_VERSION):isReliefDesign(feature)?RELIEF_DESIGN_SEMANTIC_VERSION:feature?.op==='reliefShoulder'?SHOULDER_SEMANTIC_VERSION:feature?.op==='round'?FACE_ROUND_SEMANTIC_VERSION:feature?.op==='cut'?(feature.params?.keepSolidAt!==undefined?BOOLEAN_CUT_SELECTION_SEMANTIC_VERSION:BOOLEAN_CUT_SEMANTIC_VERSION):feature?.op==='relief'?reliefLayerSemanticVersion(feature.params):feature?.op==='transform'?TRANSLATION_SEMANTIC_VERSION:null;
export function assertCompilableFeature(feature){
 if(!compiledSemanticVersion(feature))throw serviceError('OPERATION_UNAVAILABLE',`未登记历史操作 ${feature?.op??'unknown'} 的编译语义`,{operation:feature?.op??null,executor:'local',missingCapability:'compiled-semantic',semanticVersion:null});
 if(feature&&!legacyPlacementSupported(feature))throw serviceError('OPERATION_UNAVAILABLE','此历史配方仅支持世界坐标放置');
 if(feature?.op==='reliefShoulder'){
  const p=feature.params??{};if(feature.refs?.length!==1||!Number.isInteger(p.faceId)||p.faceId<0||!Array.isArray(p.point)||p.point.length!==3||p.point.some(v=>!Number.isFinite(v))||!Number.isFinite(p.widthMm)||p.widthMm<=0||p.widthMm>10000||!Number.isFinite(p.endProtectionMm)||p.endProtectionMm<=0||p.endProtectionMm>10000||p.endPolicy!=='retained-step-with-planar-caps'||Object.keys(p).some(k=>!['faceId','point','widthMm','endProtectionMm','endPolicy'].includes(k)))throw serviceError('OPERATION_UNAVAILABLE','中央肩部需要明确的下阶梯面、面内点、宽度和保留端帽策略');return p;
 }
 if(feature?.op==='round'){
  const p=feature.params??{};
  if(feature.refs?.length!==1||p.faceIds?.length!==1||!Number.isInteger(p.faceIds[0])||p.faceIds[0]<0||Object.keys(p).some(key=>!['mode','strength','radiusMm','faceIds'].includes(key))||!['auto','edge'].includes(p.mode??'auto')||(p.strength??.5)!==.5||p.radiusMm!==undefined&&(!Number.isFinite(p.radiusMm)||p.radiusMm<=0))throw serviceError('OPERATION_UNAVAILABLE','原生整面圆润只支持单个矩形平面的完整边界，沿用已有 R；不使用强度缩放或端头参数');
  return p;
 }
 if(feature?.op==='union'){
  const p=feature.params??{};
  if(feature.refs?.length<2||feature.refs?.length>33||!feature.refs||new Set(feature.refs).size!==feature.refs.length||feature.refs.some(id=>typeof id!=='string'||!id)||Object.keys(p).some(k=>!['keepTools','renameTarget','blendRadiusMm','blendMode','fuzzyMm','glue','requireConnected'].includes(k))||p.blendRadiusMm!==undefined&&!validBlendRadius(p.blendRadiusMm)||p.blendMode!==undefined&&p.blendMode!=='fillet'||p.fuzzyMm!==undefined&&(!Number.isFinite(p.fuzzyMm)||p.fuzzyMm<0||p.fuzzyMm>.1)||p.glue!==undefined&&!['off','shift','full'].includes(p.glue)||['keepTools','renameTarget','requireConnected'].some(k=>p[k]!==undefined&&typeof p[k]!=='boolean'))throw serviceError('OPERATION_UNAVAILABLE','原生融合支持2–33个来源及可选精确半径或显式范围交线修顺；不支持变半径规律或隐式缩小');
  return p;
 }
 if(isSpatialBlend(feature)){
  const p=feature.params??{},n=p.selector?.edgesNear;
  if(feature.refs?.length!==1||Object.keys(p).some(k=>!['radius','selector'].includes(k))||!validBlendRadius(p.radius)||!n||Object.keys(p.selector).some(k=>k!=='edgesNear')||Object.keys(n).some(k=>!['pointMm','radiusMm','sharpOnly'].includes(k))||!Array.isArray(n.pointMm)||n.pointMm.length!==3||n.pointMm.some(x=>!Number.isFinite(x)||Math.abs(x)>100000)||!Number.isFinite(n.radiusMm)||n.radiusMm<=0||n.radiusMm>10000||n.sharpOnly!==undefined&&n.sharpOnly!==true)throw serviceError('OPERATION_UNAVAILABLE','原生局部修顺需要精确或显式范围radius和selector.edgesNear世界坐标范围；不传递本地面边编号');
  return p;
 }
 if(feature?.op==='cut'){
  if(!Array.isArray(feature.refs)||feature.refs.length<2||feature.refs.length>33||feature.refs.some(id=>typeof id!=='string'||!id)||new Set(feature.refs).size!==feature.refs.length||Object.keys(feature.params??{}).some(key=>!['keepTools','renameTarget','keepSolidAt','maxDiscardedVolumeMm3','toolExecution'].includes(key))||!validSolidSelection(feature.params)||feature.params?.keepTools!==undefined&&typeof feature.params.keepTools!=='boolean')throw serviceError('OPERATION_UNAVAILABLE','原生切除需要一个目标和 1–32 个不同的已保存实体刀具');
  return {};
 }
 if(feature?.op!=='relief')return assertTranslationFeature(feature);
 // relief.design-fit-brep-1: one planar support face; the server re-fits the authored field and replaces the face.
 if(isReliefDesign(feature)){if(feature.refs?.length!==1||feature.params.layers||feature.params.strokes||feature.params.sculpt)throw serviceError('OPERATION_UNAVAILABLE','拟合浮雕只接受单层拟合绑定');return feature.params;}
 if(feature.refs?.length!==1||!feature.params?.layers||feature.params.sculpt||feature.params.strokes||feature.params.contourSnapMm||feature.params.layers.some(l=>(!l.regions&&!l.strokes)||l.sculpt||l.values?.some(r=>r.some(v=>v!==1))))throw serviceError('OPERATION_UNAVAILABLE','此原生浮雕桥接支持等高柱面轮廓或显式开放刻线；各层高度和方式保持，不以二维并集冒充三维交织');
 return legacyReliefParams('relief',feature.params);
}
export function geometryRecipeFingerprint(document,featureId,consumerKernelBuildId=LOCAL_KERNEL_BUILD_ID){
 const byId=new Map(document.features.map(f=>[f.id,f])),needed=new Set();
 const visit=id=>{if(needed.has(id))return;const f=byId.get(id);if(!f)throw serviceError('STALE_REFERENCE','编译配方引用不存在');needed.add(id);for(const ref of f.refs||[])visit(ref);};visit(featureId);
 const features=document.features.filter(f=>needed.has(f.id)).map(geometryFeatureRecord).map(({id,op,params,refs,placement,semanticsVersion,expressions,topologySemantics})=>({id,op,params,refs,...(placement?{placement}:{}),...(semanticsVersion?{semanticsVersion}:{}),...(expressions?{expressions}:{}),...(topologySemantics?{topologySemantics}:{})}));
 const importKeys=features.filter(f=>f.op==='import').map(f=>f.params.key),imports=Object.fromEntries(importKeys.map(key=>[key,document.imports[key]]));
 return contractHash({features,imports,consumerKernelBuildId,semanticVersion:compiledSemanticVersion(byId.get(featureId))});
}
export function assertTranslationFeature(feature){
 if(feature?.op!=='transform'||feature.refs?.length!==1||Object.keys(feature.params||{}).some(k=>!['x','y','z','rx','ry','rz','scale'].includes(k))||['rx','ry','rz'].some(k=>(feature.params[k]??0)!==0)||(feature.params.scale??1)!==1)throw serviceError('OPERATION_UNAVAILABLE','此已验证桥接仅支持现有 transform 的世界坐标纯平移');
 return {x:feature.params.x??0,y:feature.params.y??0,z:feature.params.z??0};
}
export function reliefVolumeReview(feature,report){
 const q=report?.quality;
 if(q?.consistent===true)return q;
 const candidate=feature?.params?.designBinding?.audit?.deviationPolicy==='candidate'&&report?.fit?.report?.deviationPolicy==='candidate';
 if(!candidate||q?.geometryValid!==true||![q.fieldIntegralMm3,q.gpropDeltaMm3,q.bestRel].every(Number.isFinite)||q.fieldIntegralMm3<=0||q.gpropDeltaMm3<=0||q.bestRel<0)throw serviceError('RESULT_MISMATCH','浮雕体积报告未通过复核');
 return {...q,status:'candidate-volume-unverified',warnings:[...new Set([...(q.warnings??[]),'RELIEF_VOLUME_UNVERIFIED'])]};
}
export function installCompiledCandidate(document,{manifest,bytes,context,recipeFingerprint}){
 const feature=document.features.find(f=>f.id===manifest.featureId);assertCompilableFeature(feature);
 const affected=new Set([feature.id]);for(const candidate of document.features.slice(document.features.indexOf(feature)+1)){if(!(candidate.refs||[]).some(id=>affected.has(id)))continue;affected.add(candidate.id);const topologySensitive=value=>value&&typeof value==='object'&&Object.entries(value).some(([key,item])=>['faceId','faceIds','edgeId','edgeIds','directionEdgeId'].includes(key)||topologySensitive(item));if(topologySensitive(candidate.params))throw serviceError('UNSAFE_LEGACY_REFERENCE','后续特征保存了旧内核的面/边索引，请先重新按几何意图定位',{affectedFeatureIds:[candidate.id]});}
 if(context.documentId!==document.documentId||manifest.documentId!==context.documentId||manifest.documentInstanceId!==context.documentInstanceId||manifest.expectedRevision!==context.expectedRevision)throw serviceError('REVISION_CONFLICT','原生结果属于另一个工程修订');
 if(manifest.operation!==(isReliefDesign(feature)?'reliefDesign':feature.op)||manifest.semanticVersion!==compiledSemanticVersion(feature)||manifest.codec!==GEOMETRY_CODEC||manifest.units!=='mm'||manifest.coordinateSystem!=='world-xyz-right-handed'||!VERIFIED_NATIVE_KERNELS.has(manifest.kernelBuildId))throw serviceError('GEOMETRY_CODEC_MISMATCH','原生内核/语义/几何 codec 未经验证');
 const binding=manifest.topologyBinding;
 if(binding?.kind!==(['round','reliefShoulder'].includes(feature.op)||isReliefDesign(feature)?'planar-face-geometric-intent':isMultiSourceBoolean(feature)?'whole-sources':isSpatialBlend(feature)?'spatial-sharp-edges':feature.op==='relief'?'outer-cylinder-geometric-intent':'whole-source')||binding.matchCount!==(isMultiSourceBoolean(feature)?feature.refs.length:1)||binding.numericIndicesTransferred!==false)throw serviceError('GEOMETRY_INVALID','服务未证明唯一的当前来源几何绑定');
 if(feature.op==='cut'&&(manifest.strategy!=='multi-source-boolean'||!validCutHashes(manifest,feature)))throw serviceError('RESULT_MISMATCH','服务未按顺序绑定切除目标和全部刀具');
 if(feature.op==='cut'&&feature.params.keepSolidAt!==undefined){
  const r=manifest.stages?.find(s=>s.stage==='boolean-result-selection');
  if(!r||JSON.stringify(r.keepSolidAt)!==JSON.stringify(feature.params.keepSolidAt)||!Number.isFinite(r.discardedVolumeMm3)||r.discardedVolumeMm3<0||r.discardedVolumeMm3>feature.params.maxDiscardedVolumeMm3+1e-7||!Number.isInteger(r.inputSolidCount)||r.inputSolidCount<1||r.inputSolidCount>128||!Array.isArray(r.discarded)||r.discarded.length!==r.inputSolidCount-1||r.discarded.some(s=>!Number.isFinite(s.volumeMm3)||s.volumeMm3<=0||!['min','max'].every(k=>Array.isArray(s.bounds?.[k])&&s.bounds[k].length===3&&s.bounds[k].every(Number.isFinite)))||Math.abs(r.discarded.reduce((sum,s)=>sum+s.volumeMm3,0)-r.discardedVolumeMm3)>1e-7)throw serviceError('RESULT_MISMATCH','切除主体选择缺少匹配的内部点和分离材料报告');
 }
 if(feature.op==='union'){
  const u=manifest.unionReport;
  if(manifest.strategy!=='multi-source-union-seam'||!validCutHashes(manifest,feature)||u?.status!=='applied'||u.inputCount!==feature.refs.length||![u.volumeBeforeSumMm3,u.largestInputVolumeMm3,u.volumeAfterMm3].every(v=>Number.isFinite(v)&&v>0)||u.volumeAfterMm3<u.largestInputVolumeMm3-1e-7-u.volumeBeforeSumMm3*1e-8||u.volumeAfterMm3>u.volumeBeforeSumMm3+1e-7+u.volumeBeforeSumMm3*1e-8)throw serviceError('RESULT_MISMATCH','原生融合缺少完整来源及有效材料报告');
 }
 if((feature.op==='union'&&feature.params.blendRadiusMm!==undefined)||isSpatialBlend(feature)){
  const b=manifest.blendReport,r=feature.op==='union'?feature.params.blendRadiusMm:feature.params.radius;
  if(!validBlendExecution(b,r)||!Number.isInteger(b.processedEdgeCount)||b.processedEdgeCount<1||b.processedEdgeCount>64||b.numericIndicesTransferred!==false||isSpatialBlend(feature)&&manifest.strategy!=='spatial-sharp-edges')throw serviceError('RESULT_MISMATCH','服务没有按指定半径完成全部选中接缝');
 }
 let roundReport;
 if(feature.op==='reliefShoulder'){
  const r=manifest.shoulderReport,p=feature.params;
  if(manifest.strategy!=='source-boundary-replacement'||r?.kind!=='central-cylindrical-shoulder'||r.fixedRadius!==false||r.centralContinuity!=='G1'||r.endCapContinuity!=='G0'||r.endPolicy!==p.endPolicy||Math.abs(r.widthMm-p.widthMm)>1e-7||Math.abs(r.endProtectionMm-p.endProtectionMm)>1e-7||!Number.isFinite(r.widthMm)||!Number.isFinite(r.endProtectionMm)||!(r.removedVolumeMm3>0))throw serviceError('RESULT_MISMATCH','肩部结果的宽度、端帽或连续性语义不匹配');
 }

 if(feature.op==='round'){
  const round=manifest.roundBoundary;
  if(manifest.strategy!=='planar-boundary-cutter'||!Number.isFinite(round?.radiusMm)||round.radiusMm<=0||round.cornerSemantics!=='smooth-freeform-patches'||round.isolatedCornerTerminations!==4||feature.params.radiusMm!==undefined&&Math.abs(round.radiusMm-feature.params.radiusMm)>1e-7)throw serviceError('RESULT_MISMATCH','服务未返回约定的整面圆润范围和圆角语义');
  roundReport={version:1,mode:'edge',requestedMode:feature.params.mode??'auto',radiusMm:round.radiusMm,resolved:{faceIds:[...feature.params.faceIds],radius:round.radiusMm},scope:{kind:'face-boundaries',faceIds:[...feature.params.faceIds]},control:{kind:'fixed-radius',min:.5,max:.5,value:.5},attemptCount:1,construction:'planar-boundary-cutter',cornerSemantics:round.cornerSemantics,isolatedCornerTerminations:4,limitations:['isolated-corner-termination-points','single-existing-equal-radius-edge','rectangular-planar-support-only']};
 }
 if(feature.op==='relief'&&isReliefDesign(feature)){
  const r=manifest.reliefDesign;
  if(manifest.strategy!=='masked-bspline-face-replacement'||!r?.fit||!Number.isFinite(r.boundaryDeviationMm)||r.boundaryDeviationMm>1e-7)throw serviceError('RESULT_MISMATCH','服务未返回已校验的拟合浮雕（裁剪/边界复核）');
  manifest={...manifest,reliefDesign:{...r,quality:reliefVolumeReview(feature,r)}};
 }else if(feature.op==='relief'){
  const members=manifest.stages?.flatMap(stage=>stage.memberLayerIds??[]);
  if(!['cutHoleSolids','faceWithHolesExtrude'].includes(manifest.strategy)||!members||members.length!==feature.params.layers.length||members.some((id,i)=>id!==`layer-${i}`))throw serviceError('RESULT_MISMATCH','服务返回的原浮雕层映射不完整');
 }
 if(geometryRecipeFingerprint(document,feature.id)!==recipeFingerprint||manifest.recipeFingerprint!==recipeFingerprint)throw serviceError('RESULT_MISMATCH','当前配方与原生输入指纹不匹配');
 const artifact=manifest.geometryArtifact;if(!(bytes instanceof Uint8Array)||!artifact||bytes.length!==artifact.bytes||binaryHash(bytes).slice(7)!==artifact.sha256||artifact.format!==GEOMETRY_CODEC||artifact.brepVersion!==3)throw serviceError('ARTIFACT_CORRUPT','精确几何产物校验失败');
 if(bytes.length>20*1024*1024)throw serviceError('RESULT_TOO_LARGE_FOR_CLIENT','结果超出当前精确工程导回预算；服务产物保留');
 if(!manifest.validation?.valid||manifest.validation.solidCount!==1)throw serviceError('GEOMETRY_INVALID','服务未返回已校验的单实体');
 const checkpoint={...(feature.op==='cut'&&feature.params.keepSolidAt!==undefined?{booleanReport:{strategy:'point-selected-cut',selection:manifest.stages.find(s=>s.stage==='boolean-result-selection')}}:{}),...(manifest.unionReport?{booleanReport:manifest.unionReport}:{}),...(manifest.blendReport?{blendReport:manifest.blendReport}:{}),recipeFingerprint,sourceSha256:manifest.sourceSha256,sourceSnapshotVersion:isMultiSourceBoolean(feature)?2:1,...(isMultiSourceBoolean(feature)?{inputSha256:[...manifest.inputSha256]}:{}),...(roundReport?{roundReport}:{}),...(feature.op==='reliefShoulder'?{reliefReport:manifest.shoulderReport}:{}),...(isReliefDesign(feature)?{reliefReport:(({fit,...rest})=>({...rest,fit:{columns:fit.columns,rows:fit.rows,controlDeltasSha256:fit.controlDeltasSha256,report:fit.report}}))(manifest.reliefDesign)}:{}),artifactSha256:artifact.sha256,semanticVersion:manifest.semanticVersion,codec:manifest.codec,brepVersion:3,kernelBuildId:manifest.kernelBuildId,consumerKernelBuildId:LOCAL_KERNEL_BUILD_ID,jobId:manifest.jobId,inputFingerprint:manifest.inputFingerprint};
 // Modern relief fits retain binary BReps in v4: multiple valid checkpoints
 // must not fall back to the legacy v3 aggregate 20 MiB container limit.
 // The independent per-result 20 MiB import gate above remains unchanged.
 return {...document,version:document.version>=4||isReliefDesign(feature)?4:3,features:document.features.map(f=>f.id===feature.id?{...f,compiledCheckpoint:checkpoint}:f),compiledArtifacts:{...document.compiledArtifacts,[artifact.sha256]:new Uint8Array(bytes)}};
}
// Local BReps baked before these solver and member-binding changes can be
// valid solids yet contain the wrong material. Revise only affected branches,
// including their downstream machining. Native snapshot hashes stay separate.
const revisedSolvers=new Set(['profileExtrude','fittedSurface','linearPattern','circularPattern','pathPattern']);
const checkedSolvers=new Set(['curveSweep','profileSweep','projectedGroove','slopeContinue']);
const geometryChecks=new Set(['variableBridge','gordonSurface','guidedLoft','thickenFace','joinSurfaces','flattenFace',
  'hole','faceHole','holeWizard','multiHole','cut']);
function needsGeometryChecks(ops){
 return [...ops].some(op=>geometryChecks.has(op))||
   (ops.has('slot')&&['linearPattern','circularPattern','pathPattern'].some(op=>ops.has(op)));
}
function needsSupportRevision(ops){
 return ops.has('surfaceFill')||(ops.has('draftByPlane')&&ops.has('shell'));
}
export function localCheckpointFingerprint(document,featureId,consumerKernelBuildId=LOCAL_KERNEL_BUILD_ID){
 const byId=new Map(document.features.map(f=>[f.id,f])),seen=new Set(),artifacts=[];
 const visit=id=>{if(seen.has(id))return;seen.add(id);const row=byId.get(id);if(!row)throw serviceError('STALE_REFERENCE','检查点引用不存在');for(const ref of row.refs||[])visit(ref);if(id!==featureId&&row.compiledCheckpoint)artifacts.push([id,row.compiledCheckpoint.artifactSha256,row.compiledCheckpoint.kernelBuildId,row.compiledCheckpoint.semanticVersion]);};visit(featureId);
 const rows=[...seen].map(id=>byId.get(id));
 const ops=rows.map(row=>row.op);
 const chain=new Set(ops);
 const inwardSingleOpening=rows.some(({op,params})=>op==='shell'&&params?.thickness>0&&
   Array.isArray(params.faceIds)&&new Set(params.faceIds).size===1);
 const inferredSectionCap=rows.some(({op,params})=>op==='curveSweep'&&params?.pathType==='sections'&&
   [params.startCap,params.endCap].some(cap=>['round','point'].includes(cap?.kind)&&!cap.pointMm));
 const ruledReferenceLoft=rows.some(({op,params,refs})=>['referenceLoft','profileLoft'].includes(op)&&
   params?.ruled===true&&refs?.length>=3);
 const solverRevision=rows.some(row=>row.op==='surfaceFill'&&usesUnconstrainedSmoothBoundary(row.params))?'planar-spline-boundary-1':
   needsGeometryChecks(chain)?'geometry-checks-5':
   needsSupportRevision(chain)?'surface-support-4':
   ops.some(op=>checkedSolvers.has(op))?'bounded-surface-3':
   ops.some(op=>revisedSolvers.has(op))?'path-surface-2':null;
 return contractHash({recipe:geometryRecipeFingerprint(document,featureId,consumerKernelBuildId),upstreamArtifacts:artifacts,
  semanticVersion:LOCAL_REBUILD_SEMANTICS,...(solverRevision?{solverRevision}:{}),
  ...(chain.has('draftByPlane')?{draftApexRevision:1}:{}),
  ...(inferredSectionCap?{sectionCapAxisRevision:1}:{}),
  ...(ruledReferenceLoft?{ruledLoftOverlapRevision:3}:{}),
  ...(chain.has('rotationSweep')?{rotationSweepAxisRevision:1}:{}),
  ...(rows.some(({op,params})=>op==='reflectLines'&&params?.scope!=='face')?{bodyOutlineRevision:1}:{}),
  ...(chain.has('thickenFace')?{closedAnalyticThicknessRevision:3}:{}),
  ...(rows.some(({op,params})=>op==='extendCurve'&&params?.output!=='extension')?{joinedCurveExtensionRevision:1}:{}),
  ...(rows.some(({op,params})=>op==='joinCurves'&&params?.check==='strict'&&params.curves?.length>2)?
    {strictJoinOverlapRevision:1}:{}),
  // Analytic cap topology is only known after rebuilding the source body.
  ...(inwardSingleOpening?{shellFloorRevision:1}:{})});
}
export function compiledCheckpointBytes(document,feature,sourceBytes){
 const c=feature.compiledCheckpoint;if(!c)return null;
 if(c.kind==='local-rebuild'){
  if(c.recipeFingerprint!==localCheckpointFingerprint(document,feature.id,c.kernelBuildId))return null;
  if(![LOCAL_KERNEL_BUILD_ID,PREVIOUS_KERNEL_BUILD_ID].includes(c.kernelBuildId)||c.semanticVersion!==LOCAL_REBUILD_SEMANTICS||c.codec!==GEOMETRY_CODEC)return null;
  const bytes=document.compiledArtifacts?.[c.artifactSha256];
  return bytes instanceof Uint8Array&&binaryHash(bytes).slice(7)===c.artifactSha256?bytes:null;
 }
 if(c.recipeFingerprint!==geometryRecipeFingerprint(document,feature.id,c.consumerKernelBuildId))return null;
 if(isMultiSourceBoolean(feature)){
  if(c.sourceSnapshotVersion!==2||!validCutHashes(c,feature))throw serviceError('ARTIFACT_CORRUPT','切除检查点缺少完整的目标和刀具指纹');
  if(sourceBytes&&(!Array.isArray(sourceBytes)||sourceBytes.length!==feature.refs.length||sourceBytes.some((bytes,i)=>!(bytes instanceof Uint8Array)||binaryHash(bytes).slice(7)!==c.inputSha256[i])))return null;
 }else if(sourceBytes&&binaryHash(sourceBytes).slice(7)!==c.sourceSha256)return null;
 if(c.codec!==GEOMETRY_CODEC||c.semanticVersion!==compiledSemanticVersion(feature)||![LOCAL_KERNEL_BUILD_ID,PREVIOUS_KERNEL_BUILD_ID].includes(c.consumerKernelBuildId)||!VERIFIED_NATIVE_KERNELS.has(c.kernelBuildId))throw serviceError('GEOMETRY_CODEC_MISMATCH','保存检查点的内核或 codec 不兼容');
 const bytes=document.compiledArtifacts?.[c.artifactSha256];if(!(bytes instanceof Uint8Array)||binaryHash(bytes).slice(7)!==c.artifactSha256)throw serviceError('ARTIFACT_CORRUPT','工程缺少完整精确检查点');return bytes;
}
const validCutHashes=(value,feature)=>Array.isArray(value.inputSha256)&&value.inputSha256.length===feature.refs.length&&value.inputSha256.every(hash=>typeof hash==='string'&&/^[a-f0-9]{64}$/.test(hash))&&value.sourceSha256===value.inputSha256[0];

// Explicit point-selected Cut and adaptive material bounds: Native/client and Runtime gates passed.
VERIFIED_NATIVE_KERNELS.add('native-occt@7.8.1:sha256:062d78d2b6190a02a52dce7c3da44f0440c988bb9f20d2a50ab434a722c64559');
// OCCT 7.8.1 exact relief trim and STEP build. Keep earlier identities for offline checkpoints.
VERIFIED_NATIVE_KERNELS.add('native-occt@7.8.1:sha256:b2fcf068c378d844013a7832d7eaa5ad8f83f0b1a75cc583d1d4c94a48dc312c');
