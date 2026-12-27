import {contractHash} from '../contracts/operation-schema.js';
import {convertRgbaToHeightGrid,normalizeConvertSettings,RELIEF_CONVERT_VERSION} from '../relief-source/convert.js';
import {solveReliefDesign,MACHINING_PRECISION_DEFAULT_MM,effectiveEdgeMargins} from '../relief-design-field.js';
import {fitReliefDesignField} from '../relief-design-fit.js';
import {validateReliefDesign} from '../relief-design-drafts.js';

export const RELIEF_PIPELINE_CONTRACTS=Object.freeze({
 sourceConvert:'relief.source-convert-1',
 designFitBrep:'relief.design-fit-brep-1'
});
export const RELIEF_PRECISION_LIMITS=Object.freeze({minMm:.01,maxMm:.5,defaultMm:MACHINING_PRECISION_DEFAULT_MM});
const fail=(code,message)=>{throw Object.assign(new Error(message),{code});};

// relief.source-convert-1 request: {contract,version,source:{sha256,width,height,encoding:'rgba8',bytesBase64?|resourceId?},settings}
export function sourceConvertRequest({sha256,width,height,settings,resourceId}){
 if(!/^[a-f0-9]{64}$/.test(sha256??''))fail('PARAM_SCHEMA_INVALID','source.sha256 必须是 64 位十六进制');
 if(!Number.isInteger(width)||!Number.isInteger(height)||width<1||height<1)fail('PARAM_SCHEMA_INVALID','source 尺寸无效');
 const s=normalizeConvertSettings(settings);
 const body={contract:RELIEF_PIPELINE_CONTRACTS.sourceConvert,convertVersion:RELIEF_CONVERT_VERSION,source:{sha256,width,height,encoding:'rgba8',...(resourceId?{resourceId}:{})},settings:s};
 return {...body,requestHash:contractHash(body)};
}
// relief.design-fit-brep-1 request: draft (incl. fieldSettings.machiningPrecisionMm), fit options, target/placement/datum/intent.
export function designFitBrepRequest({draft,fitOptions,target,placement,datum,machiningIntent}){
 const d=validateReliefDesign(draft),p=d.fieldSettings?.machiningPrecisionMm??RELIEF_PRECISION_LIMITS.defaultMm;
 if(!(p>=RELIEF_PRECISION_LIMITS.minMm&&p<=RELIEF_PRECISION_LIMITS.maxMm))fail('PARAM_SCHEMA_INVALID','machiningPrecisionMm 须在 0.01–0.5 mm');
 const body={contract:RELIEF_PIPELINE_CONTRACTS.designFitBrep,draft:d,machiningPrecisionMm:p,fitOptions,...(target?{target}:{}),...(placement?{placement}:{}),...(datum?{datum}:{}),...(machiningIntent?{machiningIntent}:{})};
 return {...body,requestHash:contractHash(body)};
}
// Response contract (both contracts): {contract,requestHash,status:'completed'|'failed',executedOn:'browser',result?,error?}
export function validatePipelineResponse(request,response){
 if(!response||response.contract!==request.contract||response.requestHash!==request.requestHash)fail('RELIEF_RESULT_INVALID','响应与请求不对应（contract/requestHash）');
 if(!['completed','failed'].includes(response.status))fail('RELIEF_RESULT_INVALID','响应状态无效');
 if(response.status==='completed'&&!response.result)fail('RELIEF_RESULT_INVALID','完成响应缺少 result');
 return response;
}
// Local executor = the reference implementation for numerical parity tests (same modules).
export function runSourceConvertLocally(request,rgba){
 const g=convertRgbaToHeightGrid(rgba,request.source.width,request.source.height,request.settings);
 return {contract:request.contract,requestHash:request.requestHash,status:'completed',executedOn:'browser',result:{columns:g.columns,rows:g.rows,values:g.values,settingsHash:g.settingsHash}};
}
export function runDesignFitLocally(request){
 const solved=solveReliefDesign(request.draft),fit=fitReliefDesignField(request.draft,solved,request.fitOptions);
 return {contract:request.contract,requestHash:request.requestHash,status:'completed',executedOn:'browser',result:{solved,fit}};
}
import {prepareReliefDesignFit as prepareFitInput} from '../relief-design-fit.js';
import {binaryHash as rawHash} from '../contracts/operation-schema.js';
export const RELIEF_OPERATIONS=Object.freeze({
 designFitBrep:{operation:'reliefDesign',semanticVersion:'relief.design-fit-brep-1',strategy:'masked-bspline-face-replacement'},
 sourceConvert:{operation:'reliefSourceConvert',semanticVersion:'relief.source-convert-1',strategy:'rgba-area-average'}
});
export function designFitWorkerParams({draft,solved,fitOptions,placement,faceIntent}){
 const prepared=prepareFitInput(draft,solved,fitOptions,{maxControlSide:129}),{field,domain,baselineMm,maxControlPoints,maxWork,...fit}=prepared.input; // server applies its own work budget
 if(!placement||!Array.isArray(placement.originMm)||!Array.isArray(placement.xDirection))fail('RELIEF_DESIGN_PLACEMENT_REQUIRED','请明确给出图案中心和X方向');
 if(!faceIntent||faceIntent.kind!=='planar-face-geometric-intent')fail('RELIEF_DESIGN_TARGET_REQUIRED','需要平面选面意图（point+normal）');
 const params={field:{...field,heightsMm:Array.from(field.heightsMm),active:Array.from(field.active),fixedMask:Array.from(field.fixedMask)},domain,baselineMm,fit,placement:{originMm:[...placement.originMm],xDirection:[...placement.xDirection]}};
 // faceIntent is non-enumerable: the public request carries it as selectionIntent (C# injects it
 // into the worker params); direct worker runs read it from here.
 Object.defineProperty(params,'faceIntent',{value:faceIntent,enumerable:false});
 return {params,source:prepared.source,options:prepared.options};
}
// Browser re-verification of a fit result (locks, control hash, and independent samples):
// 1) control hash recomputed from returned deltas, 2) locked controls exactly zero,
// 3) the returned controls re-sampled at every active field node reproduce the field within tolerance.
import {sampleMaskedReliefBSpline} from '../relief-design-core/masked-bspline-fit.mjs';
export function controlDeltasSha256(deltas){const f=Float64Array.from(deltas);return rawHash(new Uint8Array(f.buffer)).slice(7);}
export function verifyLocalFit(params,report){
 if(params?.quality)return verifyLocalQualityFit(params,report); // adaptive full-resolution net: verified against the browser-built target
 const r=report?.reliefDesign?.fit;if(!r)fail('RELIEF_RESULT_INVALID','结果缺少拟合数据');
 // Binary controls survive .NET Framework JSON floating-point parse/serialization exactly.
 // Keep the numeric array for legacy clients; verify and sample the authoritative f64le payload.
 let deltas=r.controlDeltasMm;
 if(r.controlDeltasF64LE!==undefined){
  if(typeof r.controlDeltasF64LE!=='string'||r.controlDeltasF64LE.length>129*129*12)fail('RELIEF_RESULT_INVALID','控制网格二进制大小无效');
  let bytes;try{bytes=Uint8Array.from(atob(r.controlDeltasF64LE),c=>c.charCodeAt(0));}catch{fail('RELIEF_RESULT_INVALID','控制网格二进制编码无效');}
  if(bytes.length!==params.fit.controlColumns*params.fit.controlRows*8)fail('RELIEF_RESULT_INVALID','控制网格二进制长度无效');
  const view=new DataView(bytes.buffer,bytes.byteOffset,bytes.byteLength);deltas=Array.from({length:bytes.length/8},(_,i)=>view.getFloat64(i*8,true));
 }
 if(!Array.isArray(deltas)||deltas.length!==params.fit.controlColumns*params.fit.controlRows||deltas.some(v=>!Number.isFinite(v)))fail('RELIEF_RESULT_INVALID','控制网格数值无效');
 if(controlDeltasSha256(deltas)!==r.controlDeltasSha256)fail('RELIEF_RESULT_INVALID','拟合控制哈希与数据不符');
 if(r.columns!==params.fit.controlColumns||r.rows!==params.fit.controlRows||r.widthMm!==params.field.widthMm||r.heightMm!==params.field.heightMm)fail('RELIEF_RESULT_INVALID','拟合网格与请求不符');
 r.lockedControlMask.forEach((l,k)=>{if(l&&deltas[k]!==0)fail('RELIEF_RESULT_INVALID','锁定控制点不为零');});
 const f=params.field,sign=params.fit.mode==='emboss'?1:-1,fit={kind:'webcad-masked-baseline-bspline-v1',columns:r.columns,rows:r.rows,widthMm:r.widthMm,heightMm:r.heightMm,controlHeightsMm:deltas.map(d=>params.baselineMm+d)};
 let maxMm=0;const step=Math.max(1,Math.floor(f.columns/33));
 for(let j=0;j<f.rows;j+=step)for(let i=0;i<f.columns;i+=step){const k=j*f.columns+i;if(!f.active[k])continue;const x=(i/(f.columns-1)-.5)*f.widthMm,y=(j/(f.rows-1)-.5)*f.heightMm;maxMm=Math.max(maxMm,Math.abs(sampleMaskedReliefBSpline(fit,x,y)-f.heightsMm[k]));}
 if(params.fit.deviationPolicy!=='candidate'&&maxMm>params.fit.acceptanceToleranceMm+1e-9)fail('RELIEF_RESULT_INVALID',`拟合复核偏差 ${maxMm.toFixed(4)} mm 超过容差`);
 return {verified:true,controlDeltasSha256:r.controlDeltasSha256,resampledMaxMm:maxMm,sign};
}
// relief.source-convert-1 worker params (raw RGBA8 asset + normalized settings + optional mm precision).
import {applyMachiningPrecision as precisionSmooth} from '../relief-design-field.js';
import {encodeHeightGrid,budgetGridSize} from '../relief-source/convert.js';
export function sourceConvertWorkerParams({width,height,settings,depthMm,machiningPrecisionMm}){
 const n=normalizeConvertSettings(settings),b=budgetGridSize(n.columns,n.rows),s=b.downsampled?{...n,columns:b.columns,rows:b.rows}:n,params={width,height,settings:s};
 if(depthMm!==undefined){if(!(depthMm>0&&depthMm<=20))fail('PARAM_RANGE_INVALID','depthMm 需要 0–20');params.depthMm=depthMm;const p=machiningPrecisionMm??RELIEF_PRECISION_LIMITS.defaultMm;if(!(p>=RELIEF_PRECISION_LIMITS.minMm&&p<=RELIEF_PRECISION_LIMITS.maxMm))fail('PARAM_SCHEMA_INVALID','machiningPrecisionMm 须在 0.01–0.5 mm');params.machiningPrecisionMm=p;}
 return params;
}
// Browser reference for relief.source-convert-1 (same modules; the golden test compares grid sha256).
export function sourceConvertLocal(rgba,params,opts={}){
 const g=convertRgbaToHeightGrid(rgba,params.width,params.height,params.settings,opts);let values=g.values,precision=null;
 if(params.depthMm!==undefined){const d=params.depthMm,n=g.columns*g.rows,f={heightsMm:Float64Array.from(values,v=>v*d),active:new Uint8Array(n).fill(1),fixedMask:new Uint8Array(n)};
  precision=precisionSmooth(f,{columns:g.columns,rows:g.rows,lowerMm:0,upperMm:d,precisionMm:params.machiningPrecisionMm});values=Float64Array.from(f.heightsMm,v=>v/d);}
 return {grid:encodeHeightGrid({columns:g.columns,rows:g.rows,values}),precision};
}
// Acceptance tolerance: never stricter than what the user accepted in the browser fit (the server, with at
// least as many controls, must match or beat it), never below 0.1 mm or 2× machining precision.
// plan for a committed relief feature carrying a designBinding (261022-04 client wiring).
// The authored draft is the recipe: it is re-solved here (cheap, same modules) and the solved field
// goes to Local, which fits at a higher control resolution and replaces the face exactly.
import {contractHash as recipeHash} from '../contracts/operation-schema.js';
import {decodeU8} from '../modeling/manufacturing/relief-design-binding.js';
// A point guaranteed on the support face's material: the active, unfixed field cell (all 8 neighbours active)
// nearest the pattern centre. The placement origin itself may sit in a real hole (hole-aligned designs).
export function faceIntentPoint(binding){
 const f=binding.field,n=f.columns*f.rows,active=decodeU8(f.active,n,'active'),fixed=decodeU8(f.fixedMask,n,'fixedMask');
 const o=binding.placement.originMm,x=binding.placement.xDirection,nz=binding.support.normal,y=[nz[1]*x[2]-nz[2]*x[1],nz[2]*x[0]-nz[0]*x[2],nz[0]*x[1]-nz[1]*x[0]];
 let best=null;
 for(let j=1;j<f.rows-1;j++)for(let i=1;i<f.columns-1;i++){const k=j*f.columns+i;if(!active[k]||fixed[k])continue;let ok=true;for(let dj=-1;dj<=1&&ok;dj++)for(let di=-1;di<=1;di++)if(!active[k+dj*f.columns+di]){ok=false;break;}if(!ok)continue;
  const u=(i/(f.columns-1)-.5)*f.widthMm,v=(j/(f.rows-1)-.5)*f.heightMm,d=u*u+v*v;if(!best||d<best.d)best={d,u,v};}
 if(!best)fail('RELIEF_DESIGN_BINDING_INVALID','拟合绑定没有可用于定位选面的内部单元');
 return o.map((c,a)=>c+best.u*x[a]+best.v*y[a]);
}
export function controlResolution(fieldSide,browserControls=0){return Math.min(129,fieldSide,Math.max(4,browserControls,Math.ceil((fieldSide+1)/2)));}
function legacyReliefDesignLocalPlan(document,feature){
 const b=feature?.params?.designBinding;if(!b)fail('RELIEF_DESIGN_BINDING_INVALID','缺少拟合绑定');
 const entry=(document.reliefDesigns||[]).find(d=>d.id===b.audit?.designId);
 if(!entry)fail('RELIEF_DESIGN_STALE','拟合绑定引用的设计草稿不存在；请重新拟合');
 const draft=validateReliefDesign(entry.draft);if(recipeHash(draft)!==b.audit.draftFingerprint)fail('RELIEF_DESIGN_STALE','设计草稿已修改，拟合绑定失效；请重新求解并拟合');
 const solved=solveReliefDesign(draft),f=solved.field,first=b.audit.fitRequest??b.audit.servicesFirstFit,n=first?Math.min(129,f.columns,f.rows):controlResolution(Math.min(f.columns,f.rows),Math.max(b.controls.columns??0,b.controls.rows??0)),range=draft.heightRangeMm[1]-draft.heightRangeMm[0];
 const precision=draft.fieldSettings?.machiningPrecisionMm??RELIEF_PRECISION_LIMITS.defaultMm;
 const fitOptions={deviationPolicy:b.audit.deviationPolicy??'strict',mode:b.controls.mode,controlColumns:n,controlRows:n,controlMaxMm:Math.min(20,Math.abs(range)),acceptanceToleranceMm:Math.min(20,first?(b.audit.deviationPolicy==='strict'?first.acceptanceToleranceMm:Math.max(.1,2*precision,first.acceptanceToleranceMm)):Math.max(.1,2*precision,Math.ceil(1.05*Math.max(b.audit.metrics?.trainingMaxMm??0,b.audit.metrics?.independentMaxMm??0)*100)/100)),maxIterations:50000};
 const {params}=designFitWorkerParams({draft,solved,fitOptions,placement:b.placement,faceIntent:{kind:'planar-face-geometric-intent',point:faceIntentPoint(b),normal:[...b.support.normal]}});
 return {semanticVersion:RELIEF_OPERATIONS.designFitBrep.semanticVersion,paramsFingerprint:recipeHash(feature.params),params,faceIntent:params.faceIntent,controls:n,field:{columns:f.columns,rows:f.rows}};
}
import {decodeQualitySource,buildQualityTarget,finestControlSpacing,evaluateQualitySurface,RELIEF_QUALITY_LIMITS} from '../relief-design-core/quality-target.mjs';
export const RELIEF_QUALITY_DEFAULTS=Object.freeze({mode:'adaptive',maxControlSide:513});
export function reliefQualityParams(draft){
 const d=validateReliefDesign(draft),q={...RELIEF_QUALITY_DEFAULTS,...d.fieldSettings?.servicesQuality},h=d.heightSource;
 if(q.mode==='off'||!h||d.points.length||d.fieldSettings?.edits?.length)return null;
 const g=h.source.grid,p=d.fieldSettings?.machiningPrecisionMm??RELIEF_PRECISION_LIMITS.defaultMm;
 return {version:1,machiningPrecisionMm:p,maxControlSide:q.maxControlSide,source:{columns:g.columns,rows:g.rows,encoding:g.encoding??'u16le',data:g.data,sha256:g.sha256},depthMm:h.depthMm,...(m=>({edgeKeepoutMm:m.keepMm,edgeFadeMm:m.fadeMm}))(effectiveEdgeMargins(d))};
}
export function reliefDesignLocalPlan(document,feature){
 const plan=legacyReliefDesignLocalPlan(document,feature),entry=(document.reliefDesigns||[]).find(d=>d.id===feature.params.designBinding.audit?.designId);
 const quality=reliefQualityParams(entry.draft);if(!quality)return plan;
 // User-adjustable precision target; valid geometry remains a usable candidate when deviation is larger.
 plan.params.fit={...plan.params.fit,acceptanceToleranceMm:plan.params.fit.deviationPolicy==='strict'?Math.min(quality.machiningPrecisionMm,plan.params.fit.acceptanceToleranceMm):quality.machiningPrecisionMm};
 Object.defineProperty(plan.params,'quality',{value:quality,enumerable:true});
 return {...plan,quality:{mode:'adaptive',machiningPrecisionMm:quality.machiningPrecisionMm,maxControlSide:quality.maxControlSide,source:[quality.source.columns,quality.source.rows]}};
}
// Independent browser re-verification: hash + locked zeros + the returned surface, sampled on a sub-grid of the
// target the browser builds itself from the same source, must agree with the solver's reported training deviation.
export function verifyLocalQualityFit(params,report){
 const r=report?.reliefDesign?.fit,q=params.quality,L=RELIEF_QUALITY_LIMITS;if(!r)fail('RELIEF_RESULT_INVALID','结果缺少拟合数据');
 if(!Number.isInteger(r.columns)||!Number.isInteger(r.rows)||r.columns<4||r.rows<4||r.columns>Math.min(L.maxControlSide,q.maxControlSide??L.maxControlSide)||r.rows>Math.min(L.maxControlSide,q.maxControlSide??L.maxControlSide))fail('RELIEF_RESULT_INVALID','自适应控制网尺寸无效');
 if(r.widthMm!==params.field.widthMm||r.heightMm!==params.field.heightMm)fail('RELIEF_RESULT_INVALID','拟合尺寸与请求不符');
 const n=r.columns*r.rows;let bytes;try{bytes=Uint8Array.from(atob(r.controlDeltasF64LE??''),c=>c.charCodeAt(0));}catch{fail('RELIEF_RESULT_INVALID','控制网格二进制编码无效');}
 if(bytes.length!==n*8)fail('RELIEF_RESULT_INVALID','控制网格二进制长度无效');
 const view=new DataView(bytes.buffer,bytes.byteOffset,bytes.byteLength),deltas=Float64Array.from({length:n},(_,i)=>view.getFloat64(i*8,true));
 if(deltas.some(v=>!Number.isFinite(v)))fail('RELIEF_RESULT_INVALID','控制网格数值无效');
 if(controlDeltasSha256(deltas)!==r.controlDeltasSha256)fail('RELIEF_RESULT_INVALID','拟合控制哈希与数据不符');
 if(!Array.isArray(r.lockedControlMask)||r.lockedControlMask.length!==n)fail('RELIEF_RESULT_INVALID','锁定掩码无效');
 r.lockedControlMask.forEach((l,k)=>{if(l&&deltas[k]!==0)fail('RELIEF_RESULT_INVALID','锁定控制点不为零');});
 const sign=params.fit.mode==='emboss'?1:-1;if(deltas.some(v=>v*sign< -1e-12))fail('RELIEF_RESULT_INVALID','控制点方向与模式不符');
 let verificationMaxSide=q.maxControlSide;
 const retry=report.reliefDesign.qualityCapacityRetry;
 if(retry){
  const allowedTo=new Set([385,513,641,769]);
  if(retry.fromMaxControlSide!==q.maxControlSide||!allowedTo.has(retry.toMaxControlSide)||q.maxControlSide<=retry.toMaxControlSide||!['RELIEF_DESIGN_NO_CHANGE','RELIEF_QUALITY_CHECK_FAILED'].includes(retry.reason)||r.columns>retry.toMaxControlSide||r.rows>retry.toMaxControlSide)
   fail('RELIEF_RESULT_INVALID','控制网容量重试记录与请求不符');
  verificationMaxSide=retry.toMaxControlSide;
 }
 const W=params.field.widthMm,H=params.field.heightMm,source=decodeQualitySource(q),spacing=finestControlSpacing({widthMm:W,heightMm:H,source,precisionMm:q.machiningPrecisionMm,maxControlSide:verificationMaxSide});
 const t=buildQualityTarget({source,domain:params.domain,widthMm:W,heightMm:H,baselineMm:params.baselineMm,upperMm:params.baselineMm+Math.max(params.fit.controlMaxMm??q.depthMm,q.depthMm),precisionMm:q.machiningPrecisionMm,controlSpacingMm:spacing});
 const stride=Math.max(1,Math.floor(Math.sqrt(t.C*t.R/40000))),ci=[],ri=[];for(let i=0;i<t.C;i+=stride)ci.push(i);for(let j=0;j<t.R;j+=stride)ri.push(j);
 const z=evaluateQualitySurface(deltas,r.columns,r.rows,W,H,ci.map(i=>i*t.pitchX-W/2),ri.map(j=>j*t.pitchY-H/2));let maxMm=0;
 ri.forEach((j,b)=>ci.forEach((i,a)=>{const k=j*t.C+i;if(t.active[k])maxMm=Math.max(maxMm,Math.abs(params.baselineMm+z[b*ci.length+a]-t.h[k]));}));
 const reported=r.report?.metrics?.training?.maxMm;if(!Number.isFinite(reported)||maxMm>reported+1e-6)fail('RELIEF_RESULT_INVALID',`质量拟合复核偏差 ${maxMm.toFixed(4)} mm 超过拟合报告记录的误差`);
 const p=q.machiningPrecisionMm,accept=params.fit?.acceptanceToleranceMm??p;
 if(params.fit.deviationPolicy==='strict'&&maxMm>accept+1e-9)fail('RELIEF_RESULT_INVALID',`拟合复核偏差 ${maxMm.toFixed(4)} mm 超过容差`);
 // Independent quality readback is advisory for candidate output; explicit strict callers still reject above.
 return {verified:true,mode:'quality',qualityStatus:maxMm>p+1e-9?'approximation-candidate':'within-target',machiningPrecisionMm:p,withinPrecision:maxMm<=p+1e-9,warnings:maxMm>p+1e-9?['FIT_DEVIATION']:[],controlDeltasSha256:r.controlDeltasSha256,resampledMaxMm:maxMm,checkedSamples:ri.length*ci.length,controls:[r.columns,r.rows],sign};
}
