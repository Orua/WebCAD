import {IDENTITY_CONTEXT_SCHEMA} from './contracts/identity-context.js';
import {WORKBENCH_METHOD_CONTRACTS} from './workbench/contracts.js';
import {EXPERIENCE_SCHEMA} from './viewport/experience-schema.js';
import {LIMITS} from './limits.js';
import {RECONSTRUCTION_COMPONENT_LIMIT, RECONSTRUCTION_TRIANGLE_LIMIT} from './mesh/reconstruction/limits.js';
import {PERFORMANCE_SETTINGS_SCHEMA,PERFORMANCE_RESPONSE_STATUSES} from './performance/contracts.js';
import {PLACEMENT_SCHEMA,vectorSchema} from './placement-schema.js';
import {validateSchema,contractError} from './contracts/operation-schema.js';
// Allocate plain JSON in this page's JavaScript realm. Browser structuredClone
// can retain the embedding realm; identity checks must not reject host requests.
export function pageInput(value,path='args',seen=new Set()){
 if(value===null||['string','boolean'].includes(typeof value))return value;
 if(typeof value==='number'&&Number.isFinite(value))return value;
 if(!value||typeof value!=='object'||seen.has(value)||seen.size>32)contractError('PARAM_SCHEMA_INVALID',path,'Expected finite plain JSON.');
 const proto=Object.getPrototypeOf(value);
 if(!Array.isArray(value)&&proto!==null&&Object.getPrototypeOf(proto)!==null)contractError('PARAM_SCHEMA_INVALID',path,'Expected a plain JSON object.');
 seen.add(value);const result=Array.isArray(value)?[]:{};
 for(const key of Object.keys(value)){if(['__proto__','constructor','prototype'].includes(key))contractError('PARAM_SCHEMA_INVALID',path+'.'+key,'Unsafe JSON key.');result[key]=pageInput(value[key],path+'.'+key,seen);}
 seen.delete(value);return result;
}
const str={type:'string',minLength:1};
const object=(properties,required=[])=>({type:'object',additionalProperties:false,properties,required});
export {IDENTITY_CONTEXT_SCHEMA};
const revisionContext={...IDENTITY_CONTEXT_SCHEMA,required:['sessionId','documentId','documentInstanceId','expectedRevision']};
const featureFields={op:str,params:{type:'object'},refs:{type:'array',items:str},name:{type:'string',minLength:1,maxLength:120},placement:PLACEMENT_SCHEMA};
// Only a single add resolves a live topology token against the current revision.
export const ADD_STEP_SCHEMA=object({...featureFields,selectionToken:{type:'string',minLength:1,maxLength:2048}},['op','params']);
const planFeature={...ADD_STEP_SCHEMA,required:['key','op','params'],properties:{key:{type:'string',pattern:'^[a-zA-Z][a-zA-Z0-9_-]{0,39}$'},...featureFields,refs:{type:'array',items:{oneOf:[str,object({feature:str},['feature'])]}}}};
const STEP_SCHEMA=object({id:{type:'string',pattern:'^[a-zA-Z][a-zA-Z0-9_-]{0,39}$'},method:str,args:{type:'object'},stage:{type:'string',minLength:1,maxLength:80}},['id','method']);
const boolean={type:'boolean'},vector=vectorSchema;
const surfaceAnalysisMode=(mode,fields,required=[])=>object({
  context:IDENTITY_CONTEXT_SCHEMA,mode:{const:mode},bodyId:{...str,maxLength:150},showInView:boolean,...fields,
},['context','mode','bodyId',...required]);
const topologyIndices=maxItems=>({type:'array',items:{type:'integer',minimum:0},minItems:1,maxItems,uniqueItems:true});
const seamScope={sideAt:{type:'number',exclusiveMinimum:0,exclusiveMaximum:1},faceIds:topologyIndices(32),intentionalEdgeIds:topologyIndices(12),faceRoles:{type:'array',maxItems:32,items:object({faceId:{type:'integer',minimum:0},role:{enum:['front','side','back','detail']}},['faceId','role'])},samples:{type:'integer',minimum:8,maximum:121}};
export const PAGE_METHOD_SCHEMAS={
 ...Object.fromEntries(Object.entries(WORKBENCH_METHOD_CONTRACTS).map(([name,spec])=>['workbench.'+name,spec.inputSchema])),
 inspectStages:object({context:IDENTITY_CONTEXT_SCHEMA,resourceId:{...str,maxLength:100},expectedChainHash:{type:'string',pattern:'^[0-9a-f]{64}$'},
   decision:{enum:['pending','accept','reject']},note:{type:'string',maxLength:1600}},['context','resourceId']),
 inspectMeshReconstruction:{oneOf:[
   object({context:IDENTITY_CONTEXT_SCHEMA,bodyId:{...str,maxLength:150},geometryHash:{type:'string',pattern:'^sha256:[a-f0-9]{64}$'},showInView:boolean},['context','bodyId']),
   object({context:IDENTITY_CONTEXT_SCHEMA,bodyId:{...str,maxLength:150},targetBodyId:{...str,maxLength:150},
     geometryHash:{type:'string',pattern:'^sha256:[a-f0-9]{64}$'},componentIndex:{type:'integer',minimum:0,maximum:RECONSTRUCTION_TRIANGLE_LIMIT-1},
     solidIndex:{type:'integer',minimum:0,maximum:RECONSTRUCTION_COMPONENT_LIMIT-1},toleranceMm:{type:'number',minimum:.001,maximum:1},
     rmsToleranceMm:{type:'number',minimum:.001,maximum:1},showInView:boolean},
     ['context','bodyId','targetBodyId','geometryHash','componentIndex','toleranceMm']),
   object({context:IDENTITY_CONTEXT_SCHEMA,bodyId:{...str,maxLength:150},
     geometryHash:{type:'string',pattern:'^sha256:[a-f0-9]{64}$'},componentIndex:{type:'integer',minimum:0,maximum:RECONSTRUCTION_TRIANGLE_LIMIT-1},
     section:object({axis:{enum:['X','Y','Z']},positionMm:{type:'number',minimum:-10000,maximum:10000}},['axis','positionMm']),showInView:boolean},
     ['context','bodyId','geometryHash','componentIndex','section']),
 ]},
 surfaceAnalysis:{oneOf:[
   object({context:IDENTITY_CONTEXT_SCHEMA,mode:{const:'clear'}},['context','mode']),
   ...['draft','rainbow','isophote'].map(mode=>surfaceAnalysisMode(mode,{direction:vector,
     thresholdDeg:{type:'number',minimum:0,maximum:45},stripes:{type:'integer',minimum:4,maximum:48},
     probe:object({faceId:{type:'integer',minimum:0},pointMm:vector},['faceId','pointMm'])},['direction'])),
   surfaceAnalysisMode('zebra',{zebraDirection:{enum:['vertical','horizontal']},stripes:{type:'integer',minimum:6,maximum:36}}),
   surfaceAnalysisMode('ruledSections',{faceIds:topologyIndices(1),
     zLevelsMm:{type:'array',minItems:1,maxItems:5,uniqueItems:true,items:{type:'number',minimum:-1e6,maximum:1e6}}},['faceIds','zLevelsMm']),
   surfaceAnalysisMode('edgeAudit',{edgeId:{type:'integer',minimum:0},samples:{type:'integer',minimum:33,maximum:4097}}),
   surfaceAnalysisMode('comb',{edgeId:{type:'integer',minimum:0},samples:{type:'integer',minimum:8,maximum:64}},['edgeId']),
   surfaceAnalysisMode('pathNormals',{faceIds:topologyIndices(4),pathMm:{type:'array',items:vector,minItems:2,maxItems:64},direction:vector,
     samples:{type:'integer',minimum:8,maximum:241}},['faceIds','pathMm']),
   surfaceAnalysisMode('seams',{...seamScope,edgeId:{type:'integer',minimum:0}},['edgeId']),
   surfaceAnalysisMode('seams',{...seamScope,edgeIds:topologyIndices(12)},['edgeIds']),
   surfaceAnalysisMode('thickness',{faceIds:{type:'array',items:{type:'integer',minimum:0},minItems:1,maxItems:4,uniqueItems:true},
     direction:vector,grid:{type:'integer',minimum:2,maximum:10},thresholdMm:{type:'number',exclusiveMinimum:0,maximum:500}},['faceIds']),
 ]},
 analyzeSlopeContinue:object({
   context:IDENTITY_CONTEXT_SCHEMA,
   bodyId:{...str,maxLength:150},
   seamAnchorMm:vector,
   descentOriginMm:vector,
   descentDirectionMm:vector,
   sectionLengthMm:{type:'number',exclusiveMinimum:0,maximum:50},
   maxAnchorDistanceMm:{type:'number',exclusiveMinimum:0,maximum:5},
   neighborAnchorMm:vector,
   reservedHoleCentersMm:{type:'array',maxItems:8,items:vector},
   reservedHoleRadiusMm:{type:'number',minimum:0,maximum:50},
 },['context','bodyId','seamAnchorMm']),
 getPerformanceState:object({}),
 configurePerformance:object({context:IDENTITY_CONTEXT_SCHEMA,settings:PERFORMANCE_SETTINGS_SCHEMA},['context','settings']),
 acknowledgePerformanceAdvisory:object({context:IDENTITY_CONTEXT_SCHEMA,advisoryId:str,status:{enum:PERFORMANCE_RESPONSE_STATUSES}},['context','advisoryId','status']),
 readDocs:{...object({docId:str,version:str,cursor:str,limitChars:{type:'integer',minimum:1000,maximum:16000},knownHash:{type:'string',pattern:'^sha256:[a-f0-9]{64}$'}},['docId']),not:{required:['cursor','knownHash']}},
 reliefWizard:object({context:IDENTITY_CONTEXT_SCHEMA,reliefId:str,resourceId:str,name:str,idempotencyKey:{type:'string',minLength:1,maxLength:80},widthMm:{type:'number',exclusiveMinimum:0},heightMm:{type:'number',exclusiveMinimum:0},depthMm:{type:'number',exclusiveMinimum:0},precisionMm:{type:'number',minimum:.01,maximum:.5},invert:boolean,sourceInterpretation:{const:'authoredHeightMap'},action:{enum:['get','source','handoff','createDesign','parameters','position','align']},expectedRevision:{type:'integer',minimum:0},parameters:object({widthMm:{type:'number',exclusiveMinimum:0},heightMm:{type:'number',exclusiveMinimum:0},depthMm:{type:'number',exclusiveMinimum:0},mode:{enum:['emboss','engrave']},offsetX:{type:'number'},offsetY:{type:'number'},angleDeg:{type:'number'}}),placement:object({offsetX:{type:'number'},offsetY:{type:'number'},leftMm:{type:'number'},topMm:{type:'number'},scale:{type:'number',exclusiveMinimum:0},angleDeg:{type:'number'},depthMm:{type:'number',exclusiveMinimum:0}}),alignment:{enum:['horizontal','vertical','center']}},['context']),

 recoverUnsaved:object({context:IDENTITY_CONTEXT_SCHEMA,apply:boolean,checkpoint:object({instanceId:str,savedAt:{type:'number'}},['instanceId','savedAt']),unsaved:{enum:['fail','discard']}},['context']),
 getDebugReport:object({source:{enum:['all','ui','api','agent','kernel','services','runtime']},level:{enum:['all','info','warn','error']},query:{type:'string',maxLength:160},afterSequence:{type:'integer',minimum:0},limit:{type:'integer',minimum:1,maximum:1500},includeState:boolean}),
 setDebugPanel:object({context:IDENTITY_CONTEXT_SCHEMA,visible:boolean},['context','visible']),
 getMetalMaterials:object({}),
 getMaterials:object({}),
 setMetalMaterials:object({context:IDENTITY_CONTEXT_SCHEMA,configuration:{type:'object'}},['context','configuration']),
 add:ADD_STEP_SCHEMA,
 prepareOperation:object({context:IDENTITY_CONTEXT_SCHEMA,op:str,bodyId:str,refs:{type:'array',maxItems:40,items:str},params:{type:'object'},face:{oneOf:[{type:'integer',minimum:0},{enum:['top','bottom','front','back','left','right']}]},point:vector,intent:{type:'string',minLength:1,maxLength:1200},name:{type:'string',minLength:1,maxLength:120},placement:PLACEMENT_SCHEMA,preparationId:{type:'string',pattern:'^prep_[0-9]+$'},answers:{type:'object'}},['context']),
 prepareToolCall:object({context:IDENTITY_CONTEXT_SCHEMA,toolId:str,args:{type:'object'},callPreparationId:{type:'string',pattern:'^call_[0-9]+$'},answers:{type:'object'}},['context']),
 applyPreparedOperation:object({context:IDENTITY_CONTEXT_SCHEMA,preparationId:{type:'string',pattern:'^prep_[0-9]+$'}},['context','preparationId']),
 addMany:object({features:{type:'array',minItems:1,maxItems:64,items:planFeature}},['features']),
 run:object({context:revisionContext,idempotencyKey:{type:'string',minLength:1,maxLength:80},steps:{type:'array',minItems:1,maxItems:LIMITS.batch.maxSteps,items:STEP_SCHEMA}},['context','idempotencyKey','steps']),
 resolvePlacement:object({context:IDENTITY_CONTEXT_SCHEMA,op:str,params:{type:'object'},refs:{type:'array',items:str},placement:PLACEMENT_SCHEMA},['context','op','params','refs','placement']),
 capture:object({context:IDENTITY_CONTEXT_SCHEMA,comparisonSlot:{enum:['A','B']},maxWidth:{type:'integer',minimum:64,maximum:4096},format:{enum:['png','webp']},quality:{type:'number',exclusiveMinimum:0,maximum:1},detail:{enum:['settled','current']}},['context']),
 getEvidenceImage:object({context:revisionContext,evidenceId:{type:'string',pattern:'^ev_[a-f0-9]{32}$'},viewId:{enum:['iso','front','top','right']},maxWidth:{type:'integer',minimum:64,maximum:1024},format:{enum:['png','webp']},quality:{type:'number',exclusiveMinimum:0,maximum:1}},['context']),
 setView:object({context:IDENTITY_CONTEXT_SCHEMA,experience:EXPERIENCE_SCHEMA,direction:{enum:['top','bottom','front','back','left','right','side','iso']},projection:{enum:['orthographic','perspective']},fit:boolean,
  interactionPhase:{enum:['start','update','end']},selectedIds:{type:'array',maxItems:200,uniqueItems:true,items:str},section:object({axis:{enum:['X','Y','Z']},position:{type:'number'},enabled:boolean},['axis','position','enabled']),
  display:{enum:['solid','edges','wire','transparentEdges']},grid:boolean,snap:boolean,gizmo:{enum:['off','translate','rotate']},translationAxes:{enum:['xyz','xy']},selectionMode:{enum:['view','body','face','edge']},camera:object({position:vector,target:vector,up:{oneOf:[vector,{const:'inherit'}]},orthographicHeightMm:{type:'number',exclusiveMinimum:0}},['position','target']),
  language:{enum:['zh','en']},temporaryDisplay:{enum:['normal','selectedOnly','transparentOthers']},anchorVisible:boolean,panels:object({left:boolean,right:boolean}),toolbar:boolean,header:boolean,workspace:{enum:['modeling','library','agent']},libraryMode:{enum:['cards','list']},focus:boolean,modelLibraryChange:{type:'object'}},['context']),
 queryGeometry:object({context:IDENTITY_CONTEXT_SCHEMA,bodyId:str,kind:{enum:['face','edge','ffdControlEnvelope','tapSchematic']},filter:{type:'object'},requireUnique:boolean,expectedCount:{type:'integer',minimum:1,maximum:100000},limit:{type:'integer',minimum:1,maximum:100},cursor:{type:'string',minLength:1,maxLength:2048},fields:{type:'array',minItems:1,maxItems:32,items:{type:'string',pattern:'^[A-Za-z][A-Za-z0-9]{0,47}$'}},includeSpline:boolean},['context','bodyId','kind']),
 getState:object({featureIds:{type:'array',minItems:1,maxItems:50,uniqueItems:true,items:str},featureFields:{type:'array',minItems:1,maxItems:50,uniqueItems:true,items:str},bodyIds:{type:'array',minItems:1,maxItems:50,uniqueItems:true,items:str},bodyFields:{type:'array',minItems:1,maxItems:50,uniqueItems:true,items:str},include:{type:'array',items:{enum:['summary','features','bodies','bodiesLite','selection','capabilities','references','reliefDesigns']}},compact:boolean,fields:{type:'array',minItems:1,maxItems:32,items:{type:'string',minLength:1,maxLength:40}},sinceRevision:{type:'integer',minimum:0}})
};
export const METHOD_TOOL=name=>['run','applyPreparedOperation'].includes(name)?'webcad_submit':['capture','getEvidenceImage','setView','setMetalMaterials','setDebugPanel','surfaceAnalysis','analyzeSlopeContinue'].includes(name)?'webcad_view':['add','addMany'].includes(name)?'run-step':'webcad_read';
export function validatePageInput(method,input,path='args'){
 const schema=PAGE_METHOD_SCHEMAS[method];
 if(!schema)return;
 try{validateSchema(schema,input,path);}
 catch(error){
  if(method==='surfaceAnalysis'&&error.code==='PARAM_SCHEMA_INVALID'&&error.path===path)explainSurfaceInput(schema,input,path);
  throw error;
 }
}
// Keep the published oneOf as the acceptance gate. Once it rejects an
// input, identify its branch to recover the failed field and bounds.
function explainSurfaceInput(schema,input,path){
 const branches=schema.oneOf.filter(s=>s.properties.mode.const===input?.mode);
 const reject=(field,message)=>contractError('PARAM_SCHEMA_INVALID',field,message);
 if(!branches.length)reject(path+'.mode','请选择当前工具卡支持的曲面检查方式。');
 let branch=branches[0];
 if(input.mode==='seams'){
  const keys=['edgeId','edgeIds'].filter(key=>Object.hasOwn(input,key));
  if(keys.length!==1)reject(path+'.edgeId','接缝检查需要 edgeId 或 edgeIds，只能选一种。');
  branch=branches.find(s=>Object.hasOwn(s.properties,keys[0]));
 }
 try{validateSchema(branch,input,path);}
 catch(error){
  if(!['PARAM_SCHEMA_INVALID','PARAM_RANGE_INVALID'].includes(error.code))throw error;
  const key=error.path.slice(path.length+1).split('.')[0];
  if(!Object.hasOwn(branch.properties,key))reject(path,'该检查方式不接受此字段，请按工具卡核对输入。');
  const field=branch.properties[key];
  const message={
   zLevelsMm:'请输入 1–5 个不同的截面 Z 高度，单位 mm。',
   sideAt:'面内复查位置 sideAt 必须大于 0 且小于 1，不含端点。',
   edgeId:'请选择一条当前精确边，edgeId 为从零开始的整数。',
   edgeIds:'edgeIds 须为 1–12 个不重复的非负整数边号。',
   faceIds:'faceIds 须为 1–'+field.maxItems+' 个不重复的非负整数面号。',
   samples:'采样数 samples 必须为 '+field.minimum+'–'+field.maximum+' 之间的整数。',
   grid:'每方向采样数 grid 必须为 2–10 之间的整数。',
   pathMm:'测线 pathMm 须包含 2–64 个三维坐标点，单位为毫米。',
   thresholdMm:'薄壁阈值 thresholdMm 须大于 0 且不超过 500 mm。',
   thresholdDeg:'临界角度 thresholdDeg 须在 0–45° 之间。',
   direction:'方向 direction 须为三个有限数值。',
   stripes:'条纹数 stripes 必须为 '+field.minimum+'–'+field.maximum+' 之间的整数。',
   bodyId:'需要当前工程的精确对象 bodyId。',
   context:'请重新获取当前工程的请求上下文 context。',
  }[key]??('请按当前检查方式核对 '+key+' 的类型和取值范围。');
  reject(error.path,message);
 }
}
