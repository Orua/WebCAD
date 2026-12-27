import {prepareCageEdit} from './modeling/freeform-editor/prepare-cage.js';
import {CAGE_EDIT_SCHEMA} from './cage-edit-schema.js';
import {sectionReadings} from './modeling/inspection/section-readings.js';
import {sectionOptions,compareImportFrames,reliefOptions} from './modeling/inspection/section-compare.js';
import {reviewStages} from './stage-review.js';
import {EDITION_CAPABILITIES,PUBLIC_EDITION,requireIntegratedCapability} from './edition.js';
import {getMetalMaterials,DEFAULT_METAL_CONFIG,validateMetalMaterials} from './metal-presets.js';
import {meshReliefSampleSchema} from './mesh/relief-sample.js';
import {METAL_DENSITIES,materialWeight} from './material-density.js';
import {validateSchema} from './contracts/operation-schema.js';
import {analysisKeys} from './modeling/freeform/freeform-contracts.js';
import {layoutDrawing} from './drawing/technical-layout.js';
import {drawingSVG,drawingDXF,drawingPDF,drawingJPEG} from './drawing/drawing-export.js';
import {infoMetadata,discoveryMetadata,cardWireLength,searchTools,getTools,getTool,readDocs} from './page-api-docs.js';
import {createBrowserFiles} from './browser-files.js';
import {FILE_ARGUMENT_KEYS} from './browser-file-contracts.js';
import {validateDisplayPreferences} from './display-preferences.js';
import {createPageBatch} from './page-batch.js';
import {readBrowserLogo,getLogoWizardState,actLogoWizard,getLogoWizardReviewBinding,refreshLogoWizardReview} from './browser-logo-input.js';
import {createLogoReviewSession,logoReviewArtifacts} from './logo-vector-review.js';
import {runReliefDesignField,readReliefDesignField,cancelReliefDesignField,candidateReliefDesignField,runReliefDesignFit,provisionalReliefDesignFit,readReliefDesignFit,cancelReliefDesignFit,prepareReliefDesignReliefFromRetained,reliefRetainedHint} from './relief-design-runtime.js';
import {prepareReliefReferenceSource} from './relief-design-reference.js';
import {logoDXF} from './logo-dxf.js';
import {inspectLogoMachiningCapacity,validateRegions,logoOperationData} from './logo-model.js';
import {getLogoConverterConfig,setLogoConverterConfig} from './logo-converter-settings.js';
import {getServicesConfig,saveServicesConfig,clearServicesCredential} from './services/settings.js';
import {servicesClient,createServicesClient} from './services/client.js';
import {compileTextCommands} from './text-commands.js';
import {fitProfilePoints} from './profile-fitting.js';
import {traceTwinWindowProfile} from './dwg-spline-twin-window.js';
import {normalizeRequest,requestContext} from './page-context.js';
import {contextPolicy,identityContext} from './page-context-policy.js';
import {PAGE_METHOD_SCHEMAS,validatePageInput,pageInput} from './page-input-contracts.js';
import {createPageJobs} from './page-jobs.js';
import {createPageWait} from './page-wait.js';
import {traceDebug,makeDebugReport} from './debug-journal.js';
import {LIMITS} from './limits.js';
import {renderQuality} from './render-quality.js';
import {PERFORMANCE_SETTINGS_SCHEMA} from './performance/contracts.js';
import {UI_LAYOUT} from './ui-layout.js';
import {validateReferenceQuery} from './reference-query.js';
import {readVectorInput,selectVector} from './browser-vector-input.js';
import {connectVector} from './vector-import.js';
import {planPatternMachining,validateMachiningIntent} from './machining-intent.js';
import {readReliefImageDesign} from './relief-image-design.js';
import {materializeReliefReference,reliefReadResult} from './relief-reference.js';
import {reliefEditorState,actReliefEditor} from './relief-ui-state.js';
import {readReliefImage} from './relief-image.js';
import {prepareReliefSculpt,sampleReliefHeight,reliefLayerParams} from './relief-sculpt.js';
import {planReliefTopologyUpgrade} from './services/relief-plan.js';
import {reliefSculptPreflight} from './services/relief-sculpt-preflight.js';
import {geometryRecipeFingerprint} from './services/geometry-exchange.js';
import {boundedDiagnosticReport} from './modeling/diagnostic-report.js';
import {attachWorkbenchAPI} from './workbench/page-api.js';
import {assertHistoryEditSafe} from './history-edit-safety.js';
import {validateDesignRequirements} from './design-inspection.js';
import {normalizeOperationParams,normalizeOperationPatch} from './operation-registry.js';
import {modelLibrary} from './model-library.js';
import {errorRecovery,withErrorRecovery} from './error-recovery.js';
import {createStateObserver} from './agent/state-observer.js';
import {createVisualEvidence} from './visual-evidence.js';
import {createOperationPreparation} from './prepared-operations.js';
import {createToolCallPreparation} from './tool-call-preparation.js';

// Only structured, bounded commands cross this boundary. No mutable app objects escape.

// getState({sinceRevision}): small per-revision body fingerprints (last 32 revisions, this page instance only).
const bodyHistory=new Map();
// Bounds + name are present in both full and compact (bodiesLite) states, so mixed reads compare consistently.
const bodyPrint=body=>JSON.stringify([body.bounds??null,body.name??null]);
function rememberBodies(state){
  const rev=state?.context?.revision;if(!Number.isInteger(rev)||!Array.isArray(state.bodies))return;
  const key=state.context.documentInstanceId+':'+rev;if(bodyHistory.has(key))return;
  bodyHistory.set(key,new Map(state.bodies.map(body=>[body.id,bodyPrint(body)])));
  while(bodyHistory.size>32)bodyHistory.delete(bodyHistory.keys().next().value);
}
function bodyChanges(sinceRevision,state){
  const old=bodyHistory.get(state.context.documentInstanceId+':'+sinceRevision);
  if(!old||!Array.isArray(state.bodies))return {available:false,reason:'REVISION_NOT_RETAINED'};
  const now=new Map(state.bodies.map(body=>[body.id,bodyPrint(body)]));
  return {available:true,addedBodyIds:[...now.keys()].filter(id=>!old.has(id)),removedBodyIds:[...old.keys()].filter(id=>!now.has(id)),
    changedBodyIds:[...now.keys()].filter(id=>old.has(id)&&old.get(id)!==now.get(id))};
}

export function createPageAPI(host){
  const explainThrown=error=>{if(error&&typeof error==='object'){if(error.result)error.result=withErrorRecovery(error.result);const recovery=errorRecovery(error,error.result||{});Object.assign(error,{userMessage:recovery.userMessage,recovery});}throw error;};
  // Preserve sync discovery/direct file behavior; enrich both throws and Promise rejections.
  const explained=fn=>(...args)=>{try{const result=fn(...args);return result&&typeof result.then==='function'?result.then(withErrorRecovery,explainThrown):withErrorRecovery(result);}catch(error){return explainThrown(error);}};
  const requestPolicies=new WeakMap();
  const current=()=>host.state();
  const evidence=createVisualEvidence({state:current,signature:()=>host.evidenceSignature?.()??'unsupported',capture:opts=>{if(!host.evidenceCapture)throw Object.assign(Error('This host does not support isolated evidence capture.'),{code:'CAPABILITY_UNAVAILABLE'});return host.evidenceCapture(opts);}});
  const stateObserver=createStateObserver({key:()=>JSON.stringify([host.revisionKey?host.revisionKey():JSON.stringify(current().context),host.performanceVersion?.()??0]),context:()=>current().context,subscribe:host.subscribeState});
  const failure=e=>withErrorRecovery({status:e.status==='unknown'||e.commitState==='unknown'?'unknown':'failed',commitState:e.commitState==='unknown'||e.status==='unknown'?'unknown':'not_committed',error:{...(e.jobId?{jobId:e.jobId}:{}),...(e.idempotencyKey?{idempotencyKey:e.idempotencyKey}:{}),...(e.stage?{stage:e.stage}:{}),...(Number.isSafeInteger(e.line)?{line:e.line}:{}),...(Number.isSafeInteger(e.column)?{column:e.column}:{}),...(e.diagnosticsRef?{diagnosticsRef:e.diagnosticsRef}:{}),...(e.supportBinding?{supportBinding:boundedDiagnosticReport(e.supportBinding)}:{}),...(e.details?{details:boundedDiagnosticReport(e.details)}:{}),...(e.report?{report:boundedDiagnosticReport(e.report)}:{}),code:e.code||'PARAM_SCHEMA_INVALID',message:e.message,path:e.path??null,retryable:e.retryable===true,recoveryAction:e.recoveryAction||((e.commitState==='unknown'||e.status==='unknown')?'RECONCILE_ORIGINAL_REQUEST':null)||(e.code==='REVISION_CONFLICT'?'READ_STATE_AND_REPLAN':'READ_TOOL_AND_CORRECT_PARAMS')},context:current().context});
  const fail=(code,message,path)=>{throw Object.assign(new Error(message),{code,...(path?{path}:{})});};
  function check(input,keys,requiredContext=true,allowBusy=false){
    if(!input||typeof input!=='object'||Array.isArray(input)||Object.keys(input).some(k=>!keys.includes(k)))fail('PARAM_SCHEMA_INVALID','Unexpected request fields');
    const s=current();
    if(requiredContext){
      const c=input.context;
      if(!c||Object.keys(c).some(k=>!['sessionId','documentId','documentInstanceId','expectedRevision'].includes(k)))fail('PARAM_SCHEMA_INVALID','Use api.createRequestContext() or the last successful requestContext/nextContext for writes.','context');
      for(const key of ['sessionId','documentId','documentInstanceId'])if(c[key]!==s.context[key])fail('INSTANCE_MISMATCH',`Stale ${key}`);
      if(requiredContext!=='identity'&&requestPolicies.get(input)!=='identity'){
        if(!Number.isSafeInteger(c.expectedRevision)||c.expectedRevision<0)fail('PARAM_SCHEMA_INVALID','expectedRevision required; use api.createRequestContext().','context.expectedRevision');
        if(c.expectedRevision!==s.context.revision)fail('REVISION_CONFLICT','Read current state and replan');
      }
    }
    if(!allowBusy&&(s.summary.busy||!s.summary.kernelReady||s.preview.active||s.preview.computing))fail('CAPABILITY_UNAVAILABLE','Finish computation/preview before this request');
    return s;
  }
  const guarded=fn=>async(input={})=>{try{const mode=requestPolicies.get(input),request=normalizeRequest(input);if(mode)requestPolicies.set(request,mode);return withErrorRecovery(await fn(request));}catch(e){return failure(e);}};
  const withIdentityContext=fn=>async(input={})=>{
    try{
      const context=identityContext(input.context),live=current().context;
      for(const key of ['sessionId','documentId','documentInstanceId']){
        if(context[key]!==live[key])fail('INSTANCE_MISMATCH',`Stale ${key}`);
      }
      const request={...input,context:{...context,expectedRevision:live.revision}};
      requestPolicies.set(request,'identity');
      return await fn(request);
    }catch(e){return failure(e);}
  };
  const rawFiles=createBrowserFiles({command:input=>host.files(input),confirmSaved:host.confirmSaved});
  const files=Object.fromEntries(Object.entries(FILE_ARGUMENT_KEYS).map(([key,keys])=>[key,explained((input={})=>{
    if(!input||typeof input!=='object'||Array.isArray(input)||Object.keys(input).some(name=>!keys.includes(name)))fail('PARAM_SCHEMA_INVALID',`Unexpected files.${key} arguments`);
    return traceDebug('api','files.'+key,input,()=>rawFiles[key](normalizeRequest(input)));
  })]));
  const viewKeys=['context','experience','interactionPhase','direction','projection','fit','selectedIds','section','display','grid','snap','gizmo','translationAxes','selectionMode','camera','language','temporaryDisplay','anchorVisible','panels','toolbar','workspace','libraryMode','focus','header','modelLibraryChange'];
  const pasteReceipts=new Map();
  const vectorCache=new Map();
  const drawingCache=new Map();
  const logoCache=new Map();
  const reliefCache=new Map();let reliefSequence=0;
  const imageDesignRequests=new Map();
  function trimReliefCache(){while(reliefCache.size>=4){const id=reliefCache.keys().next().value,old=reliefCache.get(id);reliefCache.delete(id);if(old?.ownsSourceResource)Promise.resolve(rawFiles.release({resourceId:old.sourceResourceId})).catch(()=>{});}}
  let operationPreparation;
  let toolCallPreparation;
  function cachedLogo(logoId,s){
    const cached=logoCache.get(logoId);
    if(!cached)fail('RESOURCE_EXPIRED','Unknown logoId in this page. Copy the exact logoId from the current readLogo or reviewLogo result; do not reconstruct it.','logoId');
    if(cached.documentInstanceId!==s.context.documentInstanceId)fail('RESOURCE_EXPIRED','This logoId belongs to a different document instance; read the original LOGO in this document.','logoId');
    if(cached.wizardBinding?.valid===false){releaseLogoEntry(logoId,cached);fail('RESOURCE_EXPIRED','The wizard source or parameters changed; attach the current draft again');}
    const state=cached.reviewSession.get();cached.logo=state.logo;
    if(cached.artifactRevision!==state.revision&&cached.resources?.length)releaseLogoArtifacts(cached);
    return cached;
  }
  function materializeLogo(args){
    if(args?.op!=='logo'||!args.params?.logoId)return args;
    const {logoId,expectedReviewRevision,...params}=args.params;
    if(params.regions!==undefined||params.source!==undefined)fail('PARAM_SCHEMA_INVALID','With logoId, omit source and regions; the current draft supplies its verified contours and provenance.','params.source');
    const cached=cachedLogo(logoId,current()),review=cached.reviewSession.get();
    if(review.reviewRequired)fail('LOGO_REVIEW_REQUIRED','The requested preview has not been confirmed.');
    if(expectedReviewRevision!==undefined&&expectedReviewRevision!==review.revision)fail('LOGO_REVIEW_STALE','expectedReviewRevision differs from the current draft; read reviewLogo.review.revision, or omit this optional lock.','params.expectedReviewRevision');
    const merged={...logoOperationData(review.logo),...params};
    if(merged.machiningIntent===undefined){
      const depth=merged.depthMm??merged.depth;
      if((merged.mode==='engrave'||merged.mode==='emboss')&&Number.isFinite(depth)&&depth>0)merged.machiningIntent={version:1,requestedGeometry:'constantDepthContours',sourceInterpretation:'reviewedVectors',userIntentEvidence:`调用者要求使用已接受图案${merged.mode==='engrave'?'向内凹刻':'向外凸起'}，深度${depth} mm。`};
    }
    return {...args,params:merged};
  }
  function releaseLogoArtifacts(cached){
    for(const item of cached.resources||[])try{rawFiles.release({resourceId:item.resourceId});}catch(error){if(!['RESOURCE_EXPIRED','RESOURCE_BUSY'].includes(error.code))throw error;}
    cached.resources=[];
  }
  function releaseLogoEntry(id,cached){
    releaseLogoArtifacts(cached);
    if(cached.sourceOwned&&cached.sourceResourceId)try{rawFiles.release({resourceId:cached.sourceResourceId});}catch(error){if(!['RESOURCE_EXPIRED','RESOURCE_BUSY'].includes(error.code))throw error;}
    if(cached.wizardBinding?.info?.logoId===id)cached.wizardBinding.info=null;
    logoCache.delete(id);
  }
  function addLogoEntry(cached){
    while(logoCache.size>=4){const id=logoCache.keys().next().value;releaseLogoEntry(id,logoCache.get(id));}
    const logoId=crypto.randomUUID();cached.logoId=logoId;logoCache.set(logoId,cached);return logoId;
  }
  function assertLogoSnapshot(cached,s,revision){
    if(logoCache.get(cached.logoId)!==cached||cached.wizardBinding?.valid===false||current().context.documentInstanceId!==cached.documentInstanceId||current().context.revision!==s.context.revision||cached.reviewSession.get().revision!==revision)fail('LOGO_REVIEW_STALE','LOGO or document changed while preparing resources; read the current draft');
  }
  async function attachWizard(s,expectedRevision){
    const state=getLogoWizardState(),binding=getLogoWizardReviewBinding();
    if(!state.open)fail('LOGO_WIZARD_CLOSED','Open the LOGO wizard before attaching its draft');
    if(expectedRevision!==state.revision)fail('LOGO_REVIEW_STALE','Read the current wizard revision before attaching');
    if(!binding?.valid||!binding.session)fail('LOGO_REVIEW_REQUIRED','Read a LOGO source before attaching the wizard');
    if(binding.registrationPending)fail('LOGO_WIZARD_BUSY','Wait for the original wizard source registration');
    const existing=[...logoCache.values()].find(c=>c.reviewSession===binding.session&&c.documentInstanceId===s.context.documentInstanceId);
    if(existing){existing.wizardBinding=binding;binding.info={logoId:existing.logoId,sourceResourceId:existing.sourceResourceId??null,sourceStatus:existing.sourceResourceId?'registered':'unavailable-original'};return cachedLogo(existing.logoId,s);}
    // Four raster drafts can occupy all 32 resources (source + seven artifacts).
    // Free the oldest owned slot before hashing/registering the fifth source.
    while(logoCache.size>=4){const id=logoCache.keys().next().value;releaseLogoEntry(id,logoCache.get(id));}
    binding.registrationPending=true;let source=null;
    try{
      if(binding.sourceFile)source=await rawFiles.register({name:binding.sourceFile.name,data:binding.sourceFile,mime:binding.sourceFile.type});
      if(getLogoWizardReviewBinding()!==binding||!binding.valid||getLogoWizardState().revision!==expectedRevision||current().context.documentInstanceId!==s.context.documentInstanceId||current().context.revision!==s.context.revision)fail('LOGO_REVIEW_STALE','Wizard or document changed during source registration');
      const review=binding.session.get(),cached={logo:review.logo,reviewSession:binding.session,wizardBinding:binding,sourceResourceId:source?.resourceId??null,sourceResource:source,sourceName:binding.sourceFile?.name??null,sourceOwned:!!source,documentInstanceId:s.context.documentInstanceId};
      const logoId=addLogoEntry(cached);binding.info={logoId,sourceResourceId:cached.sourceResourceId,sourceStatus:source?'registered':'unavailable-original'};return cached;
    }catch(error){if(source)try{rawFiles.release({resourceId:source.resourceId});}catch{}throw error;}
    finally{binding.registrationPending=false;}
  }
  async function logoResources(cached,s){
    const state=cached.reviewSession.get();
    if(cached.artifactRevision===state.revision&&cached.resources?.every(r=>r.expiresAt>Date.now())){
      try{for(const item of cached.resources)await rawFiles.read({resourceId:item.resourceId,as:'blob'});assertLogoSnapshot(cached,s,state.revision);return cached.resources;}catch(error){if(error.code!=='RESOURCE_EXPIRED'){releaseLogoArtifacts(cached);throw error;}}
    }
    if(cached.artifactPending)fail('LOGO_WIZARD_BUSY','LOGO artifacts are being prepared; read the original request result');
    cached.artifactPending=true;
    const resources=[];
    try{
      releaseLogoArtifacts(cached);
      for(const {text,bytes,...item} of logoReviewArtifacts(state.logo)){
        resources.push({...item,...await rawFiles.generated({bytes:bytes??new TextEncoder().encode(text),name:item.name,mime:item.mime,context:s.context}),reviewRevision:state.revision});
      }
      assertLogoSnapshot(cached,s,state.revision);
      cached.resources=resources;cached.artifactRevision=state.revision;return resources;
    }catch(error){for(const item of resources)try{rawFiles.release({resourceId:item.resourceId});}catch{}throw error;}
    finally{cached.artifactPending=false;}
  }
  const api={
    markLocation:guarded(async input=>{requireIntegratedCapability();check(input,['context','screen','active']);if(input.screen!==undefined&&input.active!==undefined)fail('PARAM_SCHEMA_INVALID','screen and active are mutually exclusive');if(input.active!==undefined&&typeof input.active!=='boolean')fail('PARAM_SCHEMA_INVALID','active must be boolean');if(input.screen!==undefined&&(!Array.isArray(input.screen)||input.screen.length!==2||input.screen.some(v=>typeof v!=='number'||!Number.isFinite(v)||v<0||v>1)))fail('PARAM_SCHEMA_INVALID','screen must be normalized viewport coordinates [u,v], 0–1');return {...await host.locationMarker(input),context:current().context};}),
    getAgentPanel:()=>PUBLIC_EDITION?{available:false,visible:false,phase:'unavailable',reason:'public-edition'}:window.webcad.assistantPanel.get(),
    getDebugReport:guarded(input=>{check(input,['source','level','query','afterSequence','limit','includeState'],false,true);return {status:'read',...(host.debugReport?host.debugReport(input):makeDebugReport(null,input))};}),
    setDebugPanel:guarded(input=>{check(input,['context','visible'],'identity',true);if(!host.setDebugPanel)fail('CAPABILITY_UNAVAILABLE','Debug panel is unavailable in this host');return {status:'applied',open:host.setDebugPanel(input.visible),context:current().context};}),
    configureAgentPanel:guarded(async input=>{requireIntegratedCapability();check(input,['context','url']);if(typeof input.url!=='string')fail('PARAM_SCHEMA_INVALID','url must be a string');return window.webcad.assistantPanel.configure(input.url);}),
    setAgentPanel:guarded(async input=>{requireIntegratedCapability();check(input,['context','visible','layout']);if(input.visible!==undefined&&typeof input.visible!=='boolean')fail('PARAM_SCHEMA_INVALID','visible must be boolean');if(input.visible===undefined&&input.layout===undefined)fail('PARAM_SCHEMA_INVALID','visible or layout is required');if(input.layout!==undefined){if(input.visible!==undefined)fail('PARAM_SCHEMA_INVALID','Change visibility and layout in separate requests');return window.webcad.assistantPanel.setLayout(input.layout);}return input.visible?window.webcad.assistantPanel.enter():window.webcad.assistantPanel.exit();}),
    getHistory:()=>host.history(),
    planAlignment:guarded(async input=>{
      const keys=['context','bodyIds','target','axes','sourceSide','targetSide','group','gapMm'];
      check(input,keys);
      const {context,...args}=input,plan=await host.planAlignment(args,{expectedRevision:context.expectedRevision});
      check(input,keys);
      return {status:'read',...plan,context:current().context};
    }),
    selectRectangle:guarded(async input=>{check(input,['context','rect','mode','additive','view']);if(input.view!==undefined&&!['front','top','right','perspective'].includes(input.view))fail('PARAM_SCHEMA_INVALID','请选择有效的子视图。','view');if(input.additive!==undefined&&typeof input.additive!=='boolean')fail('PARAM_SCHEMA_INVALID','additive must be boolean');return host.selectRectangle(input);}),
    createDrawing:guarded(async input=>{
      const s=check(input,['context','bodyIds','projection','sections','hiddenLines']);
      if(!Array.isArray(input.bodyIds)||!input.bodyIds.length||input.bodyIds.length>40||new Set(input.bodyIds).size!==input.bodyIds.length||input.bodyIds.some(id=>!s.bodies.some(b=>b.id===id)))fail('STALE_REFERENCE','Select 1–40 current bodies');
      const drawing=await host.createDrawing(input);check(input,['context','bodyIds','projection','sections','hiddenLines']);
      const drawingId=crypto.randomUUID();while(drawingCache.size>=4)drawingCache.delete(drawingCache.keys().next().value);
      drawingCache.set(drawingId,{drawing,context:structuredClone(s.context)});
      return {status:'generated',drawingId,context:s.context,drawing,formats:['pdf','jpg','dxf','svg'],unavailableFormats:{dwg:'Browser LibreDWG build has no DWG writer'},svg:drawingSVG(layoutDrawing(drawing))};
    }),
    exportDrawing:guarded(async input=>{
      const s=check(input,['context','drawingId','logoId','format','disabledDimensions','title','paper','name']);
      if(input.logoId!==undefined){
        if(input.drawingId!==undefined||['disabledDimensions','title','paper'].some(key=>input[key]!==undefined))fail('PARAM_SCHEMA_INVALID','Choose either an existing drawingId or a LOGO logoId.');
        const cached=cachedLogo(input.logoId,s),format=input.format??'dxf',snapshot=cached.reviewSession.get(),logo=snapshot.logo;
        if(!['dxf','json'].includes(format))fail('FORMAT_UNSUPPORTED','LOGO export supports dxf or json.');
        if(input.name!==undefined&&(typeof input.name!=='string'||!input.name.toLowerCase().endsWith(format==='dxf'?'.dxf':'.logo.json')))fail('PARAM_SCHEMA_INVALID','Use a .dxf or .logo.json basename matching the format.');
        const text=format==='dxf'?logoDXF(logo):JSON.stringify({...logo,type:'webcad-logo',version:1,units:'mm'});
        const artifact=await rawFiles.generated({bytes:new TextEncoder().encode(text),name:input.name||(format==='dxf'?'logo.dxf':'logo.logo.json'),mime:format==='dxf'?'application/dxf':'application/json',context:s.context});
        try{assertLogoSnapshot(cached,s,snapshot.revision);}catch(error){try{rawFiles.release({resourceId:artifact.resourceId});}catch{}throw error;}
        return {...artifact,reviewRevision:snapshot.revision,reviewRequired:logo.source?.reviewed!==true,source:structuredClone(logo.source||{}),contours:{regions:logo.regions.length,holes:logo.regions.reduce((n,r)=>n+(r.holes?.length||0),0),units:'mm'}};
      }
      const cached=drawingCache.get(input.drawingId);
      if(!cached||['documentInstanceId','revision'].some(k=>cached.context[k]!==s.context[k]))fail('STALE_REFERENCE','Regenerate drawing for current model');
      if(!['pdf','jpg','dxf','svg'].includes(input.format))fail('FORMAT_UNSUPPORTED','Supported: PDF, JPG, DXF, SVG. Native DWG writer unavailable.');
      if(input.paper!==undefined&&!['A4','A3'].includes(input.paper)||input.title!==undefined&&(typeof input.title!=='string'||input.title.length>70))fail('PARAM_SCHEMA_INVALID','Invalid paper or title');
      if(input.disabledDimensions!==undefined&&(!Array.isArray(input.disabledDimensions)||input.disabledDimensions.some(id=>!cached.drawing.dimensions.some(d=>d.id===id))))fail('PARAM_SCHEMA_INVALID','Unknown dimension');
      const scene=layoutDrawing(cached.drawing,input),format=input.format,data=format==='pdf'?drawingPDF(scene):format==='jpg'?await drawingJPEG(scene):new TextEncoder().encode(format==='svg'?drawingSVG(scene):drawingDXF(scene));
      check({context:input.context},['context']);return rawFiles.generated({bytes:data,name:input.name||'drawing.'+format,mime:{pdf:'application/pdf',jpg:'image/jpeg',dxf:'application/dxf',svg:'image/svg+xml'}[format],context:s.context});
    }),
    connect:(input={})=>{
      if(!input||typeof input!=='object'||Array.isArray(input)||Object.keys(input).some(k=>!['queries','toolIds','limit','includeContracts','knownCatalogHash','knownDocsHash','knownHashes','compact'].includes(k)))fail('PARAM_SCHEMA_INVALID','Unexpected connect fields');
      if(input.compact!==undefined&&typeof input.compact!=='boolean')fail('PARAM_SCHEMA_INVALID','compact must be boolean');
      const queries=input.queries??[],limit=input.limit??5;
      if(!Array.isArray(queries))fail('PARAM_SCHEMA_INVALID','queries 必须是字符串数组，最多 4 项。');
      if(queries.length>4)fail('PARAM_SCHEMA_INVALID',`connect 的 queries 最多 4 项，当前为 ${queries.length} 项。limit 是每项返回条数（1..10），不是查询条数上限。`);
      if(queries.some(q=>typeof q!=='string'||q.length>500))fail('PARAM_SCHEMA_INVALID','每条 query 必须是不超过 500 字的字符串。');
      if(!Number.isInteger(limit)||limit<1||limit>10)fail('PARAM_SCHEMA_INVALID','limit 是每项返回条数，必须是 1..10 的整数；queries 数组本身最多 4 项。');
      if(input.includeContracts!==undefined&&typeof input.includeContracts!=='boolean')fail('PARAM_SCHEMA_INVALID','includeContracts must be boolean');
      const toolIds=input.toolIds??[];
      if(!Array.isArray(toolIds)||toolIds.length>20||new Set(toolIds).size!==toolIds.length||toolIds.some(id=>typeof id!=='string'||!id.length||id.length>150))fail('PARAM_SCHEMA_INVALID','toolIds must contain up to 20 unique tool IDs');
      for(const k of ['knownCatalogHash','knownDocsHash'])if(input[k]!==undefined&&(typeof input[k]!=='string'||!/^sha256:[a-f0-9]{64}$/.test(input[k])))fail('PARAM_SCHEMA_INVALID',`${k} must be a sha256 hash`);
      const s=host.state({compact:true,include:['summary','bodiesLite']}),metadata=discoveryMetadata(),{revision,...identity}=s.context;
      const compact=input.compact===true&&input.knownCatalogHash===metadata.catalogHash&&input.knownDocsHash===metadata.docsHash;
      if(input.compact!==undefined)metadata.compactApplied=compact;
      if(compact){
        metadata.agentContractHash=metadata.agentProtocol.contractHash;
        delete metadata.agentProtocol;
      }
      const results=queries.map(query=>({query,...searchTools({query,limit,compact,sessionId:s.context.sessionId},{browserReady:s.summary.kernelReady})}));
      // Give each query its best match before spending the automatic card
      // budget on secondary hits. Explicitly named contracts always come first.
      const ranked=Array.from({length:limit},(_,rank)=>results.map(result=>result.items[rank]?.id).filter(Boolean));
      const ids=[...new Set([...toolIds,...ranked.flat()])];
      const manualTask=host.manualTask?.();
      const startupFailure=!s.summary.kernelReady&&s.kernelStartup?.status==='failed';
      const blockers=[...(!s.summary.kernelReady?[startupFailure?'KERNEL_START_FAILED':'KERNEL_LOADING']:[]),...(s.summary.busy?['BUSY']:[]),...(s.preview?.active||s.preview?.computing?['PREVIEW_ACTIVE']:[]),...(manualTask?['UI_TASK_ACTIVE']:[])];
      const response={product:'WebCAD',buildId:host.buildId,transport:'in-page',...metadata,edition:EDITION_CAPABILITIES,
        context:{...s.context},requestContext:{...identity,expectedRevision:revision},
        ...(s.referenceSystem?.workFrame?{reference:{version:1,workFrame:{origin:[...s.referenceSystem.workFrame.origin],quaternion:[...s.referenceSystem.workFrame.quaternion],locked:s.referenceSystem.workFrame.locked,frameVersion:s.referenceSystem.workFrame.frameVersion},placementVersion:1}}:{}),
        ready:s.summary.kernelReady,busy:s.summary.busy,preview:{active:s.preview?.active===true,computing:s.preview?.computing===true},
        ...(!s.summary.kernelReady&&s.kernelStartup?{kernelStartup:s.kernelStartup}:{}),
        canExecute:blockers.length===0, blockers,...(manualTask?{manualTask}:{}),
        nextAction:manualTask?'FINISH_UI_TASK':blockers.includes('PREVIEW_ACTIVE')?'FINISH_PREVIEW':startupFailure&&!s.summary.busy?'RECOVER_KERNEL':blockers.length?'WAIT_AND_RECONNECT':ids.length?'READ_CONTRACTS_AND_PLAN':'SEARCH_CAPABILITIES',
        bodies:(s.bodies||[]).slice(0,20).map(({id,name,kind})=>({id,...(name?{name}:{}),...(kind?{kind}:{})})),
        bodyCount:(s.bodies||[]).length,bodiesTruncated:(s.bodies||[]).length>20,
        cache:{catalogChanged:input.knownCatalogHash!==metadata.catalogHash,docsChanged:input.knownDocsHash!==metadata.docsHash},
        limits:{transport:{...LIMITS.transport},batch:{...LIMITS.batch}},results};
      if((input.includeContracts||toolIds.length)&&ids.length){
        // Search handshakes need space for the complete matching cards.
        // The full method schema table remains discoverable via info() and
        // unfiltered connect(). Never mutate the shared protocol snapshot.
        if(queries.length&&response.agentProtocol?.methodSchemas){
          const {methodSchemas,...protocol}=response.agentProtocol;
          response.agentProtocol={...protocol,methodSchemasSource:'info().agentProtocol.methodSchemas'};
        }
        const contracts=getTools({ids:ids.slice(0,20),knownHashes:input.knownHashes});
        const omissions=ids.slice(20).map(id=>({id,reason:'ITEM_LIMIT'}));let automaticChars=0;
        // Protocol/schema metadata also consumes the handshake. Reserve room
        // for the envelope and diagnostics instead of letting growing schemas
        // silently turn a bounded automatic card read into a large response.
        const automaticCharBudget=Math.max(0,Math.min(64000,88000-JSON.stringify(response).length));
        // Pointed requests keep complete contracts. Broad search results must not
        // pull an entire template library into the agent's first handshake.
        // Select against complete card sizes before accounting for wire savings.
        // A cache hit must not introduce a different tool on each reconnect.
        let reservedChars=0;
        contracts.items=contracts.items.filter(item=>{
          if(toolIds.includes(item.id)||!['read','not_modified'].includes(item.status))return true;
          const chars=cardWireLength(item.id,item.card);
          if(reservedChars+chars>automaticCharBudget){
            if(item.status==='not_modified')return true;
            omissions.push({id:item.id,reason:'CHAR_BUDGET',chars});return false;
          }
          reservedChars+=chars;
          if(item.status==='read')automaticChars+=chars;
          return true;
        });
        response.contracts=contracts;response.contractIdsOmitted=omissions.map(item=>item.id);
        response.contractReadPolicy={automaticCharBudget,automaticChars,omissions,nextAction:omissions.length?'Use getTools({ids:contractIdsOmitted}) only for contracts needed by the plan; template.* cards already contain complete variant arguments.':null};
      }
      if(!blockers.length)response.layout=host.onAgentConnect?.()??s.view?.workspaceLayout;
      return response;
    },
    info:()=>({...infoMetadata({buildId:host.buildId,browserReady:current().summary.kernelReady}),transport:'in-page',context:current().context,page:{url:location.href,topLevel:window===window.top},display:host.display()}),
    recoverUnsaved:guarded(async(input={})=>{
      check(input,['context','apply','checkpoint','unsaved']);
      if(input.apply!==undefined&&typeof input.apply!=='boolean')fail('PARAM_SCHEMA_INVALID','apply must be boolean');
      if(input.unsaved!==undefined&&!['fail','discard'].includes(input.unsaved))fail('PARAM_SCHEMA_INVALID','unsaved must be fail or discard');
      if(input.checkpoint!==undefined&&(!input.checkpoint||typeof input.checkpoint.instanceId!=='string'||input.checkpoint.instanceId.length>150||!Number.isFinite(input.checkpoint.savedAt)||Object.keys(input.checkpoint).some(k=>!['instanceId','savedAt'].includes(k))))fail('PARAM_SCHEMA_INVALID','Invalid recovery checkpoint');
      if(!host.recoverUnsaved)fail('CAPABILITY_UNAVAILABLE','Recovery is unavailable');
      return host.recoverUnsaved(input);
    }),
    recoverKernel:guarded(async(input={})=>{
      const state=current(),{context,stopRunning=false,...extra}=input;
      if(Object.keys(extra).length||typeof stopRunning!=='boolean')fail('PARAM_SCHEMA_INVALID','Use context and boolean stopRunning');
      const expected=normalizeRequest({context}).context;
      if(!expected||['sessionId','documentId','documentInstanceId'].some(key=>expected[key]!==state.context[key]))fail('INSTANCE_MISMATCH','Recovery must target the current document instance');
      if(expected.expectedRevision!==state.context.revision)fail('REVISION_CONFLICT','Read the current document before recovery');
      if(typeof host.recoverKernel!=='function')fail('CAPABILITY_UNAVAILABLE','This host cannot recover the kernel');
      return host.recoverKernel({stopRunning});
    }),
    getState:(input={})=>{
      if(input&&typeof input==='object'&&!Array.isArray(input)){
        const keys=Object.keys(input);
        if(keys.some(k=>!['include','compact','fields','sinceRevision','featureIds','featureFields','bodyIds','bodyFields'].includes(k)))fail('PARAM_SCHEMA_INVALID','状态查询支持 include、compact、fields、sinceRevision 及 featureIds/featureFields/bodyIds/bodyFields；请先读取 getState 工具卡，再移除多余字段。');
        if(input.fields!==undefined&&(!Array.isArray(input.fields)||!input.fields.length||input.fields.length>32||input.fields.some(x=>typeof x!=='string'||!x.length||x.length>40)))fail('PARAM_SCHEMA_INVALID','fields must list 1..32 top-level state field names');
        if(input.sinceRevision!==undefined&&(!Number.isInteger(input.sinceRevision)||input.sinceRevision<0))fail('PARAM_SCHEMA_INVALID','sinceRevision must be a non-negative integer');
        if(input.compact!==undefined&&typeof input.compact!=='boolean')fail('PARAM_SCHEMA_INVALID','compact must be boolean');
        if(input.include!==undefined&&(!Array.isArray(input.include)||input.include.some(x=>!['summary','features','bodies','bodiesLite','selection','capabilities','references','reliefDesigns'].includes(x))))fail('PARAM_SCHEMA_INVALID','include supports summary/features/bodies/bodiesLite/selection/capabilities/references/reliefDesigns. For appearance use fields:["appearance","colors","renderFinish"] instead.');
      }else if(input&&(typeof input!=='object'||Array.isArray(input)))fail('PARAM_SCHEMA_INVALID','getState takes an object');
      const {fields,sinceRevision,...stateInput}=input||{};
      const state=host.state(stateInput);
      const req=state.requestContext||requestContext(state.context);
      rememberBodies(state);
      // compact omits the heavy display descriptor (agents only need it for capture/redraw).
      let out=stateInput.compact?{...state,stateSeq:stateObserver.version(),requestContext:req}:{...state,stateSeq:stateObserver.version(),requestContext:req,display:host.display()};
      if(host.performanceSummary)out.performance=host.performanceSummary();
      if(host.manualTask)out.manualTask=host.manualTask();
      // Explicit reads bypass the revision-only summary. A probe can move
      // without a geometry commit and a full profile may contain 512 rows.
      if(fields?.includes('inspection'))out.inspection=host.inspection?.(state.context)??null;
      if(sinceRevision!==undefined){
        if(sinceRevision===out.context?.revision)return {status:'read',unchanged:true,unchangedScope:'geometry',context:out.context,requestContext:req,stateSeq:out.stateSeq,sinceRevision,
          ...Object.fromEntries(['summary','selection','preview','referenceSystem','references','hostControl','kernelProgress','performance','manualTask','inspection'].filter(key=>out[key]!==undefined).map(key=>[key,out[key]]))};
        out={...out,sinceRevision,changes:bodyChanges(sinceRevision,state)};
      }
      if(fields)out=Object.fromEntries(Object.entries(out).filter(([k])=>['status','context','requestContext','stateSeq','changes','sinceRevision'].includes(k)||fields.includes(k)));
      return out;
    },
    getQuickModelUsage:guarded(input=>{if(!input||typeof input!=='object'||Array.isArray(input)||Object.keys(input).length)fail('PARAM_SCHEMA_INVALID','getQuickModelUsage takes no fields');return {status:'read',...structuredClone(host.quickModelUsage()),context:current().context};}),
    getUILayout:(input={})=>{if(!input||typeof input!=='object'||Array.isArray(input)||Object.keys(input).some(key=>key!=='includeModelLibrary')||input.includeModelLibrary!==undefined&&typeof input.includeModelLibrary!=='boolean')fail('PARAM_SCHEMA_INVALID','getUILayout takes includeModelLibrary:boolean only');return {...structuredClone(UI_LAYOUT),current:structuredClone(current().view.workspaceLayout),...(input.includeModelLibrary?{modelLibrary:{status:'read',...modelLibrary.contracts(),context:current().context}}:{})};},
    getModelLibrary:guarded(input=>{if(!input||Object.keys(input).length)fail('PARAM_SCHEMA_INVALID','getModelLibrary takes no fields');return {status:'read',...modelLibrary.contracts(),context:current().context};}),
    updateModelLibrary:guarded(input=>{check(input,['context','expectedLibraryRevision','operation','id','index']);const {context,...change}=input;const result=modelLibrary.update(change);host.refreshLibrary?.();return {status:'applied',...result,context:current().context};}),
    resolveModelLibrary:guarded(input=>{check(input,['context','id','expectedLibraryRevision','params']);const {context,...request}=input;return {status:'read',...modelLibrary.resolve(request),context:current().context};}),
    createRequestContext:(context=current().context)=>requestContext(context),
    prepareOperation:guarded(input=>{check(input,['context','op','bodyId','refs','params','face','point','intent','name','placement','preparationId','answers'],'identity');return operationPreparation.prepare(input);}),
    prepareToolCall:guarded(input=>{check(input,['context','toolId','args','callPreparationId','answers'],'identity',true);return toolCallPreparation(input);}),
    applyPreparedOperation:guarded(input=>{check(input,['context','preparationId'],'identity',true);return operationPreparation.apply(input);}),
    searchTools:input=>{
      const live=host.state({compact:true,include:['summary']});
      return searchTools(input&&typeof input==='object'&&!Array.isArray(input)?
        {...input,sessionId:input.sessionId||live.context.sessionId}:input,{browserReady:live.summary.kernelReady});
    },getTools,getTool,readDocs,
    execute:async input=>{if(input?.action==='document.reliefDesignReference')return failure(Object.assign(new Error('Use the registered-resource reliefDesignReference method'),{code:'PARAM_SCHEMA_INVALID'}));let request;try{request=normalizeRequest(input);}catch(e){return failure(e);}let submitted=false;try{if(request?.action==='preview.start'&&request.args?.fileImport){const file=request.args.fileImport;if(Object.keys(request.args).some(key=>key!=='fileImport')||!file||typeof file!=='object'||Object.keys(file).some(key=>!['resourceId','name','placement','partIds'].includes(key)))fail('PARAM_SCHEMA_INVALID','File preview takes only fileImport with resourceId and placement');const source=await rawFiles.previewInput({resourceId:file.resourceId});request={...request,args:{fileImport:{...source,resourceId:file.resourceId,placement:file.placement,partIds:file.partIds}}};}if(['feature.add','preview.start'].includes(request.action))request={...request,args:materializeReliefReference(materializeLogo(request.args),reliefCache.get(request.args?.params?.reliefId),current().context.documentInstanceId)};submitted=true;return withErrorRecovery(await host.execute(request));}catch(e){return submitted?withErrorRecovery({...failure(e),status:'unknown',commitState:'unknown',error:{...failure(e).error,recoveryAction:'INSPECT_STATE_BEFORE_RETRY'}}):failure(e);}},queryGeometry:guarded(input=>host.query(input)),
    queryReferences:guarded(async input=>{check(input,['context','bodyIds','kind','filter','limit','offset','requireUnique']);const request=validateReferenceQuery(input),result=await host.references(request);check(input,['context','bodyIds','kind','filter','limit','offset','requireUnique']);return result;}),
    resolvePlacement:guarded(async input=>{check(input,['context','op','params','refs','placement']);if(typeof input.op!=='string'||!Array.isArray(input.refs)||input.refs.some(id=>typeof id!=='string')||!input.params||typeof input.params!=='object')fail('PARAM_SCHEMA_INVALID','op, params and refs required');const result=await host.resolvePlacement(input);check(input,['context','op','params','refs','placement']);return result;}),
    setRenderQuality:guarded(async input=>{check(input,['context','quality']);renderQuality(input.quality);await host.quality(input.quality);check(input,['context','quality']);return {status:'applied',context:current().context,renderQuality:current().renderQuality,display:host.display()};}),
    getPerformanceState:guarded(input=>{if(Object.keys(input).length)fail('PARAM_SCHEMA_INVALID','getPerformanceState takes no arguments');return {status:'read',context:current().context,...host.performance()};}),
    configurePerformance:guarded(input=>{check(input,['context','settings'],'identity',true);validateSchema(PERFORMANCE_SETTINGS_SCHEMA,input.settings);return {status:'applied',context:current().context,performance:host.configurePerformance(input.settings)};}),
    acknowledgePerformanceAdvisory:guarded(input=>{check(input,['context','advisoryId','status'],'identity',true);if(typeof input.advisoryId!=='string'||!['deferred','no-safe-candidates','declined','stale'].includes(input.status))fail('PARAM_SCHEMA_INVALID','Provide advisoryId and a supported response status');return {status:'applied',context:current().context,advisory:host.acknowledgePerformance(input)};}),
    inspectStages:guarded(async input=>{
      const keys=['context','resourceId','expectedChainHash','decision','note'];
      check(input,keys);validatePageInput('inspectStages',input);
      const data=await rawFiles.read({resourceId:input.resourceId,as:'bytes'});
      check(input,keys);
      const result=reviewStages(data,input);
      return {status:'read',context:current().context,...result};
    }),
    inspectMeshReconstruction:guarded(async input=>{
      const keys=['context','bodyId','geometryHash','targetBodyId','componentIndex','solidIndex','toleranceMm','rmsToleranceMm','section','showInView'];
      const s=check(input,keys),{context,showInView,...args}=input;
      validatePageInput('inspectMeshReconstruction',input);
      if(!s.bodies.some(body=>body.id===args.bodyId)||args.targetBodyId&&!s.bodies.some(body=>body.id===args.targetBodyId))
        fail('STALE_REFERENCE','Unknown current reconstruction body');
      const result=await host.inspectMeshReconstruction(args);
      check(input,keys);
      if(showInView){
        const points=result.deviation?[result.deviation.sourceToBrep,result.deviation.brepToSource]
          .flatMap(row=>row.worst.filter(w=>row.rmsOverTolerance||w.distanceMm>args.toleranceMm).map(w=>w.pointMm))
          :result.section ? result.section.contours.flatMap(contour=>contour.pointsMm).concat(result.section.branchPoints||[])
            :Object.values(result.issueSegments).flatMap(segments=>segments.map(([a,b])=>a.map((value,i)=>(value+b[i])/2)));
        host.markMeshReconstructionIssues(points);
      }
      return {status:'read',context:current().context,bodyId:input.bodyId,...result};
    }),
    sampleMeshRelief:guarded(async input=>{
      const keys=['context','bodyId','inputGeometryHash','support','pointsMm'],s=check(input,keys),{context,...args}=input;validateSchema(meshReliefSampleSchema,args);
      if(!s.bodies.some(b=>b.id===input.bodyId))fail('STALE_REFERENCE','Unknown current mesh body');
      const result=await host.sampleMeshRelief(args);check(input,keys);return {status:'read',context:current().context,bodyId:input.bodyId,...result};
    }),
    getMaterials:guarded(async(input={})=>{if(Object.keys(input).length)fail('PARAM_SCHEMA_INVALID','getMaterials takes no arguments');return {status:'read',settings:host.materialSettings(),materials:METAL_DENSITIES,context:current().context};}),
    measureMass:guarded(async input=>{
      check(input,['context','bodyId','materialId']);if(input.materialId!==undefined&&!Object.hasOwn(METAL_DENSITIES,input.materialId))fail('PARAM_SCHEMA_INVALID','Unknown materialId');
      const measurement=await api.measure({context:input.context,bodyId:input.bodyId});if(measurement.status==='failed')return measurement;
      check(input,['context','bodyId','materialId']);return {status:'read',source:measurement.source,...materialWeight(measurement.volume,host.materialSettings(),input.bodyId,input.materialId),context:current().context};
    }),
    measure:guarded(async input=>{
      check(input,['context','bodyId','kind','topologyId','points','minMm','maxMm']);
      if(input.points!==undefined){
        if(input.bodyId!==undefined||input.kind!==undefined||input.topologyId!==undefined||input.minMm!==undefined||input.maxMm!==undefined||!Array.isArray(input.points)||input.points.length!==2||input.points.some(p=>!Array.isArray(p)||p.length!==3||p.some(v=>!Number.isFinite(v))))fail('PARAM_SCHEMA_INVALID','Provide two finite XYZ points only');
        const delta=input.points[1].map((v,i)=>v-input.points[0][i]);
        const distance=Math.hypot(...delta);
        if(!Number.isFinite(distance))fail('PARAM_RANGE_INVALID','Coordinate difference exceeds finite measurement range');
        return {status:'read',source:'provided-coordinates',units:{length:'mm'},distance,delta,context:current().context};
      }
      const body=current().bodies.find(b=>b.id===input.bodyId);
      if(!body)fail('STALE_REFERENCE','Unknown current body');
      if(input.kind==='region'){
        if(input.topologyId!==undefined)fail('PARAM_SCHEMA_INVALID','topologyId cannot be combined with kind:region');
        const axis=value=>Array.isArray(value)&&value.length===3&&value.every(Number.isFinite);
        if(!axis(input.minMm)||!axis(input.maxMm))fail('PARAM_SCHEMA_INVALID','kind:region requires finite minMm and maxMm');
        if(input.minMm.some((n,i)=>!(input.maxMm[i]>n)))fail('PARAM_RANGE_INVALID','minMm 每个轴必须严格小于 maxMm');
        if(input.minMm.some((n,i)=>input.maxMm[i]-n>1e6))fail('PARAM_RANGE_INVALID','测量区域边长不能超过 1e6 mm');
        const result=await host.measure(input);check(input,['context','bodyId','kind','topologyId','points','minMm','maxMm']);
        return {status:'read',source:'exact-brep-aabb-intersection',units:{length:'mm',area:'mm^2',volume:'mm^3'},context:current().context,...result,source:'exact-brep-aabb-intersection'};
      }
      if(input.minMm!==undefined||input.maxMm!==undefined)fail('PARAM_SCHEMA_INVALID','minMm/maxMm require kind:region');
      if(input.kind!==undefined&&!['body','face','edge'].includes(input.kind))fail('PARAM_SCHEMA_INVALID','kind must be body, face, edge or region');
      if(input.kind==='face'||input.kind==='edge'){
        if(!Number.isSafeInteger(input.topologyId)||input.topologyId<0)fail('PARAM_SCHEMA_INVALID','A nonnegative topologyId is required');
        const count=input.kind==='face'?body.faceCount:body.edgeCount;
        if(Number.isSafeInteger(count)&&input.topologyId>=count)fail('STALE_REFERENCE','Topology index is outside the current body; query geometry again');
      }else if(input.topologyId!==undefined)fail('PARAM_SCHEMA_INVALID','topologyId requires kind:face or kind:edge');
      const result=await host.measure(input);check(input,['context','bodyId','kind','topologyId','points','minMm','maxMm']);
      return {status:'read',source:'exact-brep',units:{length:'mm',area:'mm^2',volume:'mm^3'},context:current().context,...result};
    }),
    inspectPrintability:guarded(async input=>{
      check(input,['context','bodyId','angleLimitDeg']);
      if(typeof input.bodyId!=='string'||!current().bodies.some(b=>b.id===input.bodyId))fail('STALE_REFERENCE','Unknown current body');
      const angleLimitDeg=input.angleLimitDeg??45;
      if(!Number.isFinite(angleLimitDeg)||angleLimitDeg<=0||angleLimitDeg>=90)fail('PARAM_RANGE_INVALID','angleLimitDeg must be between 0 and 90');
      const result=await host.inspectPrintability(input.bodyId,angleLimitDeg);
      check(input,['context','bodyId','angleLimitDeg']);
      return {status:'read',source:'viewer-tessellation-with-exact-brep-metadata',context:current().context,...result};
    }),
    inspectProfile:guarded(async input=>{
      check(input,['context','bodyId']);
      if(typeof input.bodyId!=='string'||!current().bodies.some(body=>body.id===input.bodyId))fail('STALE_REFERENCE','Unknown current profile body');
      const result=host.inspectProfile(input.bodyId);
      check(input,['context','bodyId']);
      return {status:'read',source:'saved-analytic-profile',units:{length:'mm'},context:current().context,bodyId:input.bodyId,...result};
    }),
    prepareCageEdit:guarded(async input=>{
      const state=check(input,Object.keys(CAGE_EDIT_SCHEMA.properties));
      validateSchema(CAGE_EDIT_SCHEMA,input,'args');
      try{
        const result=prepareCageEdit(state,input);
        const featureEdit=result.patch?{featureId:input.featureId,params:result.patch}:null;
        return {status:'read',readOnly:true,commitState:'not_committed',context:state.context,...result,featureEdit};
      }catch(error){
        if(error.code)throw error;
        fail(error instanceof RangeError?'PARAM_RANGE_INVALID':'PARAM_SCHEMA_INVALID',error.message,'edit');
      }
    }),
    prepareProfileEdit:guarded(async input=>{
      const allowed=['context','bodyId','mode','entityId','targetId','edgeIds','endpoint','candidateId','startCandidateId','endCandidateId','keepSide','radiusMm','arcId','output'];check(input,allowed);
      if(typeof input.bodyId!=='string'||!current().bodies.some(body=>body.id===input.bodyId))fail('STALE_REFERENCE','Unknown current profile body');
      if(!['intersections','trim','extend','trimCircle','fillet'].includes(input.mode))fail('PARAM_SCHEMA_INVALID','Choose an analytic profile edit mode');
      if(input.edgeIds!==undefined){if(input.mode!=='fillet'||!Array.isArray(input.edgeIds)||input.edgeIds.length!==2||new Set(input.edgeIds).size!==2||input.edgeIds.some(id=>!Number.isSafeInteger(id)||id<0)||input.entityId!==undefined||input.targetId!==undefined)fail('PARAM_SCHEMA_INVALID','二维圆角须明确选择两条不同的当前边，不同时传入图元 ID');}
      else for(const key of ['entityId','targetId'])if(typeof input[key]!=='string'||!input[key].length||input[key].length>64)fail('PARAM_SCHEMA_INVALID','Stable entity IDs are required',key);
      for(const key of ['candidateId','startCandidateId','endCandidateId','arcId'])if(input[key]!==undefined&&(typeof input[key]!=='string'||!input[key].length||input[key].length>64))fail('PARAM_SCHEMA_INVALID','Invalid bounded ID',key);
      if(input.endpoint!==undefined&&!['start','end'].includes(input.endpoint)||input.keepSide!==undefined&&!['cw','ccw'].includes(input.keepSide)||input.output!==undefined&&!['wire','face'].includes(input.output))fail('PARAM_SCHEMA_INVALID','Invalid edit option');
      if(input.mode==='fillet'&&(!Number.isFinite(input.radiusMm)||input.radiusMm<=0||input.radiusMm>1e5||!input.arcId))fail('PARAM_RANGE_INVALID','Fillet requires an explicit positive radius and new arc ID');
      const result=await host.prepareProfileEdit(input);check(input,allowed);
      return {status:'read',source:'saved-analytic-profile',units:{length:'mm'},context:current().context,bodyId:input.bodyId,...result};
    }),
    inspectConstraints:guarded(async input=>{
      check(input,['context','bodyId']);
      if(typeof input.bodyId!=='string'||!current().bodies.some(body=>body.id===input.bodyId))fail('STALE_REFERENCE','Unknown current profile body');
      const result=await host.inspectConstraints(input.bodyId);check(input,['context','bodyId']);
      return {status:'read',source:'saved-local-constraint-graph',units:{length:'mm',angle:'degrees'},context:current().context,bodyId:input.bodyId,...result};
    }),
    projectProfile:guarded(async input=>{
      check(input,['context','bodyId','edgeIds','pointWorld','frame']);
      const edges=Array.isArray(input.edgeIds)&&input.edgeIds.length>0&&input.edgeIds.length<=100&&new Set(input.edgeIds).size===input.edgeIds.length&&input.edgeIds.every(id=>Number.isSafeInteger(id)&&id>=0);
      const point=Array.isArray(input.pointWorld)&&input.pointWorld.length===3&&input.pointWorld.every(Number.isFinite);
      if(edges===point)fail('PARAM_SCHEMA_INVALID','请选择一组精确边，或一个显式世界坐标点');
      if(edges&&(typeof input.bodyId!=='string'||!current().bodies.some(body=>body.id===input.bodyId)))fail('STALE_REFERENCE','来源实体不在当前工程');
      if(input.frame!==undefined){const f=input.frame;if(!f||!Array.isArray(f.origin)||f.origin.length!==3||f.origin.some(v=>!Number.isFinite(v))||!Array.isArray(f.quaternion)||f.quaternion.length!==4||f.quaternion.some(v=>!Number.isFinite(v))||Math.abs(Math.hypot(...f.quaternion)-1)>1e-6)fail('PARAM_SCHEMA_INVALID','目标平面快照无效');}
      const result=await host.projectProfile(input);check(input,['context','bodyId','edgeIds','pointWorld','frame']);
      return {status:'read',source:edges?'exact-brep-snapshot':'provided-coordinate',units:{length:'mm'},context:current().context,...result};
    }),
    inspectDesign:guarded(async input=>{
      const allowed=['context','requirements','requirePass'];
      const state=check(input,allowed);
      if(input.requirePass!==undefined&&typeof input.requirePass!=='boolean')fail('PARAM_SCHEMA_INVALID','requirePass must be boolean','requirePass');
      validateDesignRequirements(input.requirements);
      for(const r of input.requirements)if(!state.bodies.some(body=>body.id===r.bodyId))fail('STALE_REFERENCE','Unknown current body',`requirements.${r.id}.bodyId`);
      if(typeof host.inspectDesign!=='function')fail('CAPABILITY_UNAVAILABLE','Design inspection is unavailable');
      const result=await host.inspectDesign({requirements:input.requirements});
      check(input,allowed);
      const report={status:'read',readOnly:true,source:'exact-brep',units:{length:'mm'},context:current().context,...result};
      if(input.requirePass&&result.verdict!=='pass')return {...report,status:'failed',commitState:'not_committed',error:{code:'DESIGN_REQUIREMENTS_NOT_MET',message:'Specified requirements failed or remain unverified',retryable:false,recoveryAction:'REVIEW_FAILED_REQUIREMENTS'}};
      return report;
    }),
    inspectFit:guarded(async input=>{
      const keys=['context','bodyAId','bodyBId','toleranceMm','volumeThresholdMm3','expectation','minGapMm','probeXY'];
      check(input,keys);
      const {expectation,minGapMm,probeXY}=input;
      if(expectation!==undefined&&!['clearance','contact','allowOverlap','inFront'].includes(expectation) ||
        minGapMm!==undefined&&(!['clearance','inFront'].includes(expectation)||!Number.isFinite(minGapMm)||minGapMm<0) ||
        (expectation==='inFront'?(!Array.isArray(probeXY)||probeXY.length!==2||!probeXY.every(x=>Number.isFinite(x)&&Math.abs(x)<=1e6)):probeXY!==undefined))
        fail('PARAM_SCHEMA_INVALID','请核对关系、最小间隙和遮挡测点 XY。');
      if(typeof input.bodyAId!=='string'||typeof input.bodyBId!=='string'||input.bodyAId===input.bodyBId||![input.bodyAId,input.bodyBId].every(id=>current().bodies.some(body=>body.id===id&&body.solidCount===1)))fail('STALE_REFERENCE','Select two distinct current single solid bodies. Extract the intended solid from a compound and explicitly select mirrored candidates.');
      const toleranceMm=input.toleranceMm??1e-5,volumeThresholdMm3=input.volumeThresholdMm3??1e-6;
      if(!Number.isFinite(toleranceMm)||toleranceMm<0||toleranceMm>1||!Number.isFinite(volumeThresholdMm3)||volumeThresholdMm3<=0)fail('PARAM_RANGE_INVALID','Inspection tolerances must be finite positive values in mm and mm^3');
      const result=await host.inspectFit(input.bodyAId,input.bodyBId,toleranceMm,volumeThresholdMm3,...(expectation?[{expectation,minGapMm,probeXY}]:[]));
      check(input,keys);
      return {status:'read',source:'exact-brep',units:{length:'mm',volume:'mm^3'},context:current().context,bodyAId:input.bodyAId,bodyBId:input.bodyBId,...result};
    }),
    surfaceAnalysis:guarded(async input=>{
      check(input,analysisKeys);
      if(input.mode==='clear'){
        await host.setSurfaceAnalysis(null);
        return {status:'read',mode:'clear',viewApplied:true,context:current().context};
      }
      if(!current().bodies.some(body=>body.id===input.bodyId))fail('STALE_REFERENCE','请选择当前对象。');
      const report=await host.surfaceAnalysis(input);
      check(input,analysisKeys);
      const view=input.showInView===false?null:await host.setSurfaceAnalysis(report,input);
      return {status:'read',readOnly:true,context:current().context,source:input.mode==='zebra'||report.displayBasis&&!report.probe?'display-normals':'exact-brep',
        viewApplied:!!view,...report};
    }),
    analyzeSlopeContinue:guarded(async input=>{
      check(input,['context','bodyId','seamAnchorMm','descentOriginMm','descentDirectionMm','sectionLengthMm','maxAnchorDistanceMm','neighborAnchorMm','reservedHoleCentersMm','reservedHoleRadiusMm']);
      if(typeof input.bodyId!=='string'||!current().bodies.some(body=>body.id===input.bodyId))fail('STALE_REFERENCE','请选择当前对象。');
      if(!Array.isArray(input.seamAnchorMm)||input.seamAnchorMm.length!==3||input.seamAnchorMm.some(v=>!Number.isFinite(v)))fail('PARAM_SCHEMA_INVALID','seamAnchorMm 须为世界 XYZ mm');
      const descentDirectionMm=input.descentDirectionMm??[0,1,-0.35];
      if(!Array.isArray(descentDirectionMm)||descentDirectionMm.length!==3||descentDirectionMm.some(v=>!Number.isFinite(v))||Math.hypot(descentDirectionMm[0],descentDirectionMm[1])<=1e-9)fail('PARAM_SCHEMA_INVALID','下降方向须包含非零的 XY 分量。','descentDirectionMm');
      const sectionLengthMm=input.sectionLengthMm??2;
      if(!Number.isFinite(sectionLengthMm)||sectionLengthMm<=0||sectionLengthMm>50)fail('PARAM_RANGE_INVALID','sectionLengthMm 须在 (0,50] mm');
      const maxAnchorDistanceMm=input.maxAnchorDistanceMm??0.35;
      if(!Number.isFinite(maxAnchorDistanceMm)||maxAnchorDistanceMm<=0||maxAnchorDistanceMm>5)fail('PARAM_RANGE_INVALID','maxAnchorDistanceMm 须在 (0,5] mm');
      if(input.neighborAnchorMm!=null&&(!Array.isArray(input.neighborAnchorMm)||input.neighborAnchorMm.length!==3||input.neighborAnchorMm.some(v=>!Number.isFinite(v))))fail('PARAM_SCHEMA_INVALID','neighborAnchorMm 须为世界 XYZ mm');
      const reservedHoleCentersMm=input.reservedHoleCentersMm??[];
      if(!Array.isArray(reservedHoleCentersMm)||reservedHoleCentersMm.length>8||reservedHoleCentersMm.some(c=>!Array.isArray(c)||c.length!==3||c.some(v=>!Number.isFinite(v))))fail('PARAM_SCHEMA_INVALID','reservedHoleCentersMm 为最多 8 个 XYZ');
      const reservedHoleRadiusMm=input.reservedHoleRadiusMm??0;
      if(!Number.isFinite(reservedHoleRadiusMm)||reservedHoleRadiusMm<0||reservedHoleRadiusMm>50)fail('PARAM_RANGE_INVALID','reservedHoleRadiusMm 无效');
      const report=await host.analyzeSlopeContinue({...input,descentDirectionMm,sectionLengthMm,maxAnchorDistanceMm,reservedHoleCentersMm,reservedHoleRadiusMm});
      check(input,['context','bodyId','seamAnchorMm','descentOriginMm','descentDirectionMm','sectionLengthMm','maxAnchorDistanceMm','neighborAnchorMm','reservedHoleCentersMm','reservedHoleRadiusMm']);
      return {status:'read',readOnly:true,source:'exact-brep',units:{length:'mm',angle:'deg'},context:current().context,...report};
    }),
    inspectThickness:guarded(async input=>{
      check(input,['context','bodyId','mode','point','direction','faceAId','faceBId','toleranceMm']);
      if(typeof input.bodyId!=='string'||!current().bodies.some(body=>body.id===input.bodyId&&body.solidCount===1))fail('STALE_REFERENCE','选择一个当前单一封闭实体');
      if(!Array.isArray(input.point)||input.point.length!==3||input.point.some(v=>!Number.isFinite(v)))fail('PARAM_SCHEMA_INVALID','指定真实表面世界坐标点');
      const mode=input.mode??'ray';if(!['ray','faces'].includes(mode))fail('PARAM_SCHEMA_INVALID','厚度模式须为 ray 或 faces');
      if(mode==='ray'&&(!Array.isArray(input.direction)||input.direction.length!==3||input.direction.some(v=>!Number.isFinite(v))||Math.hypot(...input.direction)<1e-9))fail('PARAM_SCHEMA_INVALID','方向须指向材料内部');
      if(mode==='faces'&&(!Number.isSafeInteger(input.faceAId)||!Number.isSafeInteger(input.faceBId)||input.faceAId<0||input.faceBId<0||input.faceAId===input.faceBId))fail('PARAM_SCHEMA_INVALID','须选择两个不同的当前平面面片');
      const toleranceMm=input.toleranceMm??1e-5;if(!Number.isFinite(toleranceMm)||toleranceMm<=0||toleranceMm>0.1)fail('PARAM_RANGE_INVALID','容差须大于零且不超过 0.1 mm');
      const result=await host.inspectThickness({...input,mode,toleranceMm});check(input,['context','bodyId','mode','point','direction','faceAId','faceBId','toleranceMm']);
      return {status:'read',source:'exact-brep-intersection',units:{length:'mm'},context:current().context,...result};
    }),
    inspectRound:guarded(async input=>{
      check(input,['context','bodyId','params']);
      if(typeof input.bodyId!=='string'||!current().bodies.some(body=>body.id===input.bodyId&&body.solidCount===1))fail('STALE_REFERENCE','选择一个当前单一封闭实体');
      const params=normalizeOperationParams('round',input.params);
      const result=await host.inspectRound({...input,params});check(input,['context','bodyId','params']);
      return {status:'read',source:'exact-brep-plan',units:{length:'mm'},context:current().context,...result};
    }),
    probeBlendRadius:guarded(async input=>{
      check(input,['context','bodyId','selector','maxMm','minMm','stepRatio','maxAttempts']);
      if(typeof input.bodyId!=='string'||!current().bodies.some(body=>body.id===input.bodyId&&body.solidCount===1))fail('STALE_REFERENCE','选择一个当前封闭实心体');
      if(!input.selector||!Number.isFinite(input.maxMm)||!Number.isFinite(input.minMm)||input.minMm<=0||input.maxMm<input.minMm)fail('PARAM_SCHEMA_INVALID','提供选择器和0<minMm<=maxMm');
      const result=await host.probeBlendRadius(input);check(input,['context','bodyId','selector','maxMm','minMm','stepRatio','maxAttempts']);
      return {...result,status:'read',feasibility:result.status,source:'exact-brep-radius-samples',context:current().context,units:{length:'mm'}};
    }),
    inspectDraft:guarded(async input=>{
      check(input,['context','bodyId','pullDirection','thresholdDeg','curveSamples']);
      if(typeof input.bodyId!=='string'||!current().bodies.some(body=>body.id===input.bodyId&&body.solidCount===1))fail('STALE_REFERENCE','选择一个当前单一封闭实体');
      if(!Array.isArray(input.pullDirection)||input.pullDirection.length!==3||input.pullDirection.some(v=>!Number.isFinite(v))||Math.hypot(...input.pullDirection)<1e-9)fail('PARAM_SCHEMA_INVALID','须提供非零拉出方向');
      if(!Number.isFinite(input.thresholdDeg)||input.thresholdDeg<0||input.thresholdDeg>=90)fail('PARAM_RANGE_INVALID','拔模检查阈值须在 0–90° 之间');
      if(input.curveSamples!==undefined&&(!Number.isInteger(input.curveSamples)||input.curveSamples<3||input.curveSamples>15))
        fail('PARAM_RANGE_INVALID','曲面每轴采样点数应为 3 至 15 的整数。','curveSamples');
      const result=await host.inspectDraft(input);check(input,['context','bodyId','pullDirection','thresholdDeg','curveSamples']);
      return {status:'read',source:result.curved?'sampled-brep-normals':'exact-planar-normal',units:{angle:'degrees',...(result.curved?{length:'mm'}:{})},context:current().context,bodyId:input.bodyId,...result};
    }),
    measureRelation:guarded(async input=>{
      const keys=['context','mode','first','second','face','pointWorld','plane','offset','samples','includePoints','direction','startMm','endMm','side','peakRangeMm','valleyRangeMm','minReliefMm','maxLossMm'];
      check(input,keys);
      if(!['shortest','centerDistance','axisAlignment','pointFace','parallelFaces','planeSample','rayHits','sectionCompare','outlineRadius','reliefProfile'].includes(input.mode))fail('PARAM_SCHEMA_INVALID','未知关系测量模式');
      const modeKeys={planeSample:['plane','offset','samples','includePoints'],rayHits:['direction'],
        sectionCompare:['plane','offset','samples','includePoints','startMm','endMm','side'],outlineRadius:['plane','offset'],
        reliefProfile:['plane','offset','samples','side','includePoints','peakRangeMm','valleyRangeMm','minReliefMm','maxLossMm']},
        extra=['plane','offset','samples','includePoints','direction','startMm','endMm','side','peakRangeMm','valleyRangeMm','minReliefMm','maxLossMm'].filter(key=>input[key]!==undefined&&!(modeKeys[input.mode]??[]).includes(key));
      if(extra.length)fail('PARAM_SCHEMA_INVALID',`${input.mode} 不接受字段：${extra.join(', ')}`);
      const validRef=ref=>{if(!ref||typeof ref!=='object'||Object.keys(ref).some(key=>!['bodyId','kind','topologyId'].includes(key))||!['body','edge','face'].includes(ref.kind))return false;const body=current().bodies.find(item=>item.id===ref.bodyId);if(!body)return false;return ref.kind==='body'?ref.topologyId===undefined:Number.isSafeInteger(ref.topologyId)&&ref.topologyId>=0&&ref.topologyId<(ref.kind==='edge'?body.edgeCount:body.faceCount);};
      if(input.mode==='pointFace'){if(!validRef(input.face)||input.face.kind!=='face'||!Array.isArray(input.pointWorld)||input.pointWorld.length!==3||input.pointWorld.some(v=>!Number.isFinite(v)))fail('STALE_REFERENCE','需要当前有限面和明确的世界坐标点');}
      else if(['sectionCompare','outlineRadius','reliefProfile'].includes(input.mode)){
        if(input.face!==undefined||input.pointWorld!==undefined)fail('PARAM_SCHEMA_INVALID','该模式不接受 face 或 pointWorld');
        if(!validRef(input.first))fail('STALE_REFERENCE','请选择当前第一对象');
        if(input.mode==='reliefProfile'){
          if(input.second!==undefined&&!validRef(input.second))fail('STALE_REFERENCE','请选择当前第二对象');
          reliefOptions(input);
        }else if(input.mode==='sectionCompare'){
          if(!validRef(input.second))fail('STALE_REFERENCE','请选择当前第二对象');
          sectionOptions(input);
        }else if(input.first.kind!=='body'||input.second!==undefined||!['XY','XZ','YZ'].includes(input.plane)||
          (input.offset!==undefined&&!Number.isFinite(input.offset)))fail('PARAM_SCHEMA_INVALID','轮廓圆边检查需要一个实体、指定平面和有限位置');
      }
      else if(input.mode==='planeSample'||input.mode==='rayHits'){
        if(!validRef(input.first)||input.first.kind!=='body'||input.second!==undefined)fail('STALE_REFERENCE',`${input.mode} 需要一个当前实体 first:{bodyId,kind:"body"}`);
        if(input.mode==='planeSample'&&(!['XY','XZ','YZ'].includes(input.plane)||(input.offset!==undefined&&!Number.isFinite(input.offset))||(input.samples!==undefined&&!(Number.isInteger(input.samples)&&input.samples>=4&&input.samples<=512))||(input.includePoints!==undefined&&typeof input.includePoints!=='boolean')))fail('PARAM_SCHEMA_INVALID','planeSample 需要 plane:XY|XZ|YZ，offset 有限，samples 为 4–512 整数');
        const vec3=v=>Array.isArray(v)&&v.length===3&&v.every(Number.isFinite);
        if(input.mode==='rayHits'&&(!vec3(input.pointWorld)||!vec3(input.direction)||Math.hypot(...input.direction)<1e-12))fail('PARAM_SCHEMA_INVALID','rayHits 需要世界坐标 pointWorld 与非零 direction');
      }
      else if(!validRef(input.first)||!validRef(input.second))fail('STALE_REFERENCE','需要两个当前有效的实体或拓扑引用');
      const result=await host.measureRelation(input);check(input,keys);
      const placement=['sectionCompare','reliefProfile'].includes(input.mode)&&input.second?compareImportFrames(current().features,input.first.bodyId,input.second.bodyId):null;
      const probe=input.includePoints&&['sectionCompare','reliefProfile'].includes(input.mode)?sectionReadings(result):null;
      return {status:'read',...(probe?{probe}:{}),...(placement?{importFrames:placement}:{}),source:['planeSample','sectionCompare','reliefProfile'].includes(input.mode)?'exact-section-sampled':'exact-brep',units:{length:'mm',angle:'degrees',area:'mm2'},context:current().context,...result};
    }),
    sampleReliefHeight:guarded(async input=>{
      const s=check(input,['context','featureId','point','draft','layerIndex','samples','patchId']);
      const feature=s.features.find(f=>f.id===input.featureId);
      if(!feature||feature.op!=='relief')fail('STALE_REFERENCE','请选择本工程中的浮雕历史步骤');
      if(input.draft!==undefined&&(!input.draft||typeof input.draft!=='object'||Array.isArray(input.draft)))fail('PARAM_SCHEMA_INVALID','draft 必须为 {deltaMm,mask} 精修网格');
      const selected=feature.params.layers?reliefLayerParams(feature.params,input.layerIndex,{samples:input.samples}):feature.params;
      if(!feature.params.layers&&(input.layerIndex!==undefined||input.samples!==undefined))fail('PARAM_SCHEMA_INVALID','单层浮雕不接受 layerIndex/samples');
      if(input.patchId!==undefined&&(input.draft!==undefined||input.samples!==undefined))fail('PARAM_SCHEMA_INVALID','独立域吸取使用稳定 patchId，不能同时套用全局 draft/samples');
      const result=input.patchId!==undefined?sampleReliefHeight(feature.params,input.point,{layerIndex:input.layerIndex,patchId:input.patchId}):sampleReliefHeight(input.draft===undefined?selected:{...selected,sculpt:input.draft},input.point);
      return {status:'read',featureId:feature.id,...(feature.params.layers?{layerIndex:input.layerIndex}:{}),...result,context:current().context};
    }),
    prepareReliefTopologyUpgrade:guarded(async input=>{
      const s=check(input,['context','featureId','maskStrategy']);
      const feature=s.features.find(f=>f.id===input.featureId);
      if(!feature||feature.op!=='relief')fail('STALE_REFERENCE','请选择本工程中的浮雕历史步骤');
      const result=planReliefTopologyUpgrade(feature.params,{maskStrategy:input.maskStrategy});
      const candidate={features:s.features.map(f=>f.id===feature.id?{...f,params:result.params}:f),imports:s.imports??{}};
      let blockers=[];
      try{assertHistoryEditSafe(s,candidate);}catch(error){if(error.code!=='UNSAFE_LEGACY_REFERENCE')throw error;blockers=[{code:error.code,message:error.message,affectedFeatureIds:error.affectedFeatureIds}];}
      const document={features:s.features,imports:s.imports??{}};
      return {status:'prepared',featureId:feature.id,...result,receipt:{...result.receipt,documentId:s.context.documentId,documentInstanceId:s.context.documentInstanceId,revision:s.context.revision,featureId:feature.id,beforeRecipeFingerprint:geometryRecipeFingerprint(document,feature.id),afterRecipeFingerprint:geometryRecipeFingerprint(candidate,feature.id)},canCommit:!blockers.length,blockers,context:current().context};
    }),
    prepareReliefSculpt:guarded(async input=>{
      const s=check(input,['context','featureId','strokes','draft','layerIndex','samples','patch']);
      const feature=s.features.find(f=>f.id===input.featureId);
      if(!feature||feature.op!=='relief')fail('STALE_REFERENCE','请选择本工程中的浮雕历史步骤');
      let params=feature.params;
      if(input.samples!==undefined){const selected=reliefLayerParams(params,input.layerIndex,{samples:input.samples});params={...params,layers:params.layers.map((layer,index)=>index===input.layerIndex?{...layer,values:selected.values}:layer)};}
      if(input.draft!==undefined){
        if(!input.draft||typeof input.draft!=='object'||Array.isArray(input.draft))fail('PARAM_SCHEMA_INVALID','draft 必须为 {deltaMm,mask} 精修网格');
        if(params.layers){reliefLayerParams(params,input.layerIndex);params={...params,layers:params.layers.map((layer,index)=>index===input.layerIndex?{...layer,sculpt:input.draft}:layer)};}
        else params={...params,sculpt:input.draft};
      }
      if(input.patch!==undefined&&input.draft!==undefined)fail('PARAM_SCHEMA_INVALID','局部域草稿使用返回的 localPatches，不能同时套用全局 draft');
      const result=prepareReliefSculpt(params,input.strokes,{layerIndex:input.layerIndex,patch:input.patch});
      let blockers=[];
      try{assertHistoryEditSafe(s,{features:s.features.map(f=>f.id===feature.id?{...f,params:{...f.params,...result.params}}:f)});}catch(e){if(e.code!=='UNSAFE_LEGACY_REFERENCE')throw e;blockers=[{code:e.code,message:e.message,affectedFeatureIds:e.affectedFeatureIds}];}
      const executionCheck=reliefSculptPreflight({...feature,params:{...feature.params,...result.params}});
      blockers.push(...executionCheck.blockers);
      return {status:'prepared',featureId:feature.id,...result,executionCheck,canCommit:!blockers.length,blockers,context:current().context};
    }),
    planPatternMachining:guarded(input=>{
      check(input,['context','intent']);return {...planPatternMachining(input.intent),context:current().context};
    }),
    reliefDesignReference:guarded(async input=>{
      const keys=['context','action','designId','expectedDraftRevision','resourceId','expectedSha256','expectedSize','idempotencyKey'];check(input,keys);
      const action=input.action??'get',entry=host.state({include:['reliefDesigns']}).reliefDesigns?.find(d=>d.id===input.designId);
      if(!entry)fail('STALE_REFERENCE','Design draft not found');
      if(input.expectedDraftRevision!==entry.revision)fail('REVISION_CONFLICT','Read the current design draft revision');
      if(!['get','attach','detach','resource'].includes(action))fail('PARAM_SCHEMA_INVALID','Unknown reference action');
      if(action!=='attach'&&['resourceId','expectedSha256','expectedSize'].some(k=>input[k]!==undefined))fail('PARAM_SCHEMA_INVALID','Only attach accepts an input resource');
      if(['get','resource'].includes(action)&&input.idempotencyKey!==undefined)fail('PARAM_SCHEMA_INVALID','Reads do not accept an idempotency key');
      if(input.idempotencyKey!==undefined&&(typeof input.idempotencyKey!=='string'||!input.idempotencyKey||input.idempotencyKey.length>128))fail('PARAM_SCHEMA_INVALID','Invalid reference idempotency key');
      if(action==='get')return {status:'read',...host.reliefReferenceRead(input.designId),context:current().context};
      if(action==='resource'){
        const stored=host.reliefReferenceRead(input.designId,{bytes:true});if(!stored.reference)fail('RELIEF_REFERENCE_MISSING','This design has no original reference');
        const resource=await rawFiles.generated({name:stored.reference.name,mime:stored.reference.mime,bytes:stored.bytes,context:current().context});
        try{check(input,keys);}catch(e){await rawFiles.release({resourceId:resource.resourceId});throw e;}
        const {bytes:originalBytes,...metadata}=stored;return {...resource,...metadata,sourceKind:'original-reference',context:current().context};
      }
      let source;
      if(action==='attach'){
        if(typeof input.resourceId!=='string'||!input.resourceId)fail('PARAM_SCHEMA_INVALID','Attach needs a files.register input resourceId');
        const original=await rawFiles.referenceInput({resourceId:input.resourceId});
        source=await prepareReliefReferenceSource({...original,expectedSha256:input.expectedSha256===undefined?original.sha256:input.expectedSha256,expectedSize:input.expectedSize===undefined?original.size:input.expectedSize});check(input,keys);
      }
      const result=await host.reliefReferenceCommit({context:input.context,idempotencyKey:input.idempotencyKey??crypto.randomUUID(),action:'document.reliefDesignReference',args:{designId:input.designId,expectedDraftRevision:input.expectedDraftRevision,action,...(source?{source}:{})}});
      return {...result,...(['committed','no_change'].includes(result.status)?host.reliefReferenceRead(input.designId):{})};
    }),
    reliefRetainedHint:(ctx,entry)=>reliefRetainedHint(ctx||{},entry),
    reliefDesignFit:guarded(async input=>{
      const s=check(input,['context','action','designId','expectedDraftRevision','options']);
      const action=input.action??'get',entry=host.state({include:['reliefDesigns']}).reliefDesigns?.find(d=>d.id===input.designId);
      if(!entry)fail('STALE_REFERENCE','设计草稿不存在，请读取当前工程中的设计草稿。');
      if(entry.revision!==input.expectedDraftRevision)fail('REVISION_CONFLICT','草稿已改变，请读取当前草稿修订。');
      if(!['fit','get','cancel','servicesFirst'].includes(action))fail('PARAM_SCHEMA_INVALID','拟合只接受 fit、get、cancel 或 servicesFirst。');
      if(input.options!==undefined&&!['fit','servicesFirst'].includes(action))fail('PARAM_SCHEMA_INVALID','只有 fit 接受 options；读取或取消不应携带拟合参数。');
      const latest=()=>{const state=host.state({include:['reliefDesigns']});return {context:state.context,entry:state.reliefDesigns?.find(d=>d.id===input.designId)};};
      const result=action==='fit'?await runReliefDesignFit(s.context,entry,input.options,latest):action==='servicesFirst'?provisionalReliefDesignFit(s.context,entry,input.options):action==='cancel'?cancelReliefDesignFit():readReliefDesignFit(s.context,entry);
      return {...result,context:current().context};
    }),
    // Read-only: retained fit + the caller's explicit current face/placement/datum/intent ->
    // ordinary relief preview.start args. Never previews, commits, picks a face or guesses a datum.
    prepareReliefDesignRelief:guarded(async input=>{
      const keys=['context','designId','expectedDraftRevision','target','placement','datum','machiningIntent'];
      const s=check(input,keys),entry=host.state({include:['reliefDesigns']}).reliefDesigns?.find(d=>d.id===input.designId);
      if(!entry)fail('STALE_REFERENCE','设计草稿不存在，请读取当前工程中的设计草稿。');
      if(entry.revision!==input.expectedDraftRevision)fail('REVISION_CONFLICT','草稿已改变，请读取当前草稿修订。');
      const t=input.target;
      if(!t||typeof t!=='object'||Array.isArray(t)||Object.keys(t).some(k=>!['bodyId','faceId','expectedSourceSha256'].includes(k))||typeof t.bodyId!=='string'||!Number.isInteger(t.faceId)||t.faceId<0)fail('PARAM_SCHEMA_INVALID','target 需要 {bodyId,faceId,expectedSourceSha256?}，来自当前选中的真实平面。');
      if(!s.bodies.some(b=>b.id===t.bodyId))fail('STALE_REFERENCE','目标实体不是当前实体，请重新选择支撑面。');
      for(const [key,allowed] of [['placement',['originMm','xDirection','alignTo']],['datum',['kind','baselineMm']]]){const v=input[key];if(v!==undefined&&(!v||typeof v!=='object'||Array.isArray(v)||Object.keys(v).some(k=>!allowed.includes(k))))fail('PARAM_SCHEMA_INVALID',`${key} 只接受 ${allowed.join('/')}`);}
      const support=await host.reliefDesignSupport(t.bodyId,t.faceId);
      if(current().context.revision!==s.context.revision)fail('REVISION_CONFLICT','读取支撑面期间工程已改变，请重新读取并选择。');
      // placement.alignTo:{kind:'circularEdge',edgeIndex} takes the exact centre of a real circular edge of the selected face.
      let placement=input.placement;
      if(placement?.alignTo!==undefined){
        const a=placement.alignTo;
        if(placement.originMm!==undefined)fail('PARAM_SCHEMA_INVALID','placement.alignTo 与 originMm 只能二选一。');
        if(!a||typeof a!=='object'||Array.isArray(a)||Object.keys(a).some(k=>!['kind','edgeIndex'].includes(k))||a.kind!=='circularEdge'||!Number.isInteger(a.edgeIndex))fail('PARAM_SCHEMA_INVALID','placement.alignTo 需要 {kind:"circularEdge",edgeIndex}，edgeIndex 取自 support.circularEdges。');
        const edge=support.circularEdges?.find(e=>e.edgeIndex===a.edgeIndex);
        if(!edge)fail('STALE_REFERENCE','所选面上没有该圆形边，请重新读取选面并从 support.circularEdges 中选择。');
        const {alignTo,...rest}=placement;placement={...rest,originMm:edge.centerMm};
      }
      const result=prepareReliefDesignReliefFromRetained(s.context,entry,{expectedDraftRevision:input.expectedDraftRevision,target:t,placement,datum:input.datum,machiningIntent:input.machiningIntent},support);
      if(result.status==='prepared'){const card=getTool({id:'relief'});result.previewArgs={...result.previewArgs,opVersion:card.version,schemaHash:card.schemaHash};}
      return {...result,support:{bodyId:support.bodyId,faceId:support.faceId,planar:support.planar,centerMm:support.centerMm,normal:support.normal,sourceSha256:support.sourceSha256,circularEdges:support.circularEdges??[]},...(placement?.originMm?{resolvedOriginMm:placement.originMm}:{}),context:current().context};
    }),
    reliefDesignField:guarded(async input=>{
      const s=check(input,['context','action','designId','expectedDraftRevision','options','baseMm','placement']);
      const action=input.action??'get',entry=host.state({include:['reliefDesigns']}).reliefDesigns?.find(d=>d.id===input.designId);
      if(!entry)fail('STALE_REFERENCE','Design draft not found');
      if(entry.revision!==input.expectedDraftRevision)fail('REVISION_CONFLICT','Read the current design draft revision');
      if(!['solve','get','cancel','candidate'].includes(action))fail('PARAM_SCHEMA_INVALID','Unknown design field action');
      if(input.options!==undefined&&action!=='solve'||(input.baseMm!==undefined||input.placement!==undefined)&&action!=='candidate')fail('PARAM_SCHEMA_INVALID','options only for solve; baseMm/placement only for candidate');
      const latest=()=>{const state=host.state({include:['reliefDesigns']});return {context:state.context,entry:state.reliefDesigns?.find(d=>d.id===input.designId)};};
      const result=action==='solve'?await runReliefDesignField(s.context,entry,input.options,latest):action==='cancel'?cancelReliefDesignField():action==='candidate'?candidateReliefDesignField(s.context,entry,input.baseMm,input.placement):readReliefDesignField(s.context,entry);
      if(action==='candidate'&&result.status==='candidate'){
        const card=getTool({id:result.args.op});
        result.args={...result.args,opVersion:card.version,schemaHash:card.schemaHash};
      }
      return {...result,context:current().context};
    }),
    readLogo:guarded(async input=>{
      if(input?.logoId!==undefined)fail('PARAM_SCHEMA_INVALID','readLogo creates a new draft and does not accept logoId. Use reviewLogo({context,logoId,action:"get"}) to inspect the existing draft, or pass logoId in logo operation params.','logoId');
      const keys=['context','resourceId','name','targetWidthMm','page','sizeConfirmed','allowUpload','raster','pdfJoinToleranceMm','machining','logo','sessionFileId','reviewPolicy'];check(input,keys);
      const policy=input.reviewPolicy??'automatic';if(!['automatic','preview'].includes(policy))fail('PARAM_SCHEMA_INVALID','Choose automatic or preview reviewPolicy');
      if(input.sessionFileId&&!input.logo&&!input.resourceId)fail('CAPABILITY_UNAVAILABLE','sessionFileId is resolved by the authorized native host, not the page.');
      let logo;
      if(input.logo){
        if(['resourceId','machining','targetWidthMm','raster','pdfJoinToleranceMm','page','sizeConfirmed','allowUpload'].some(key=>input[key]!==undefined)||input.logo.type!=='webcad-logo'||input.logo.version!==1||input.logo.units!=='mm')fail('PARAM_SCHEMA_INVALID','Provide one valid millimeter LOGO packet.');
        if(new TextEncoder().encode(JSON.stringify(input.logo)).length>2*1024*1024)fail('SIZE_LIMIT','LOGO packet exceeds 2 MiB');
        validateRegions(input.logo);logo=structuredClone(input.logo);
      }else{
        if(typeof input.resourceId!=='string'||!input.resourceId||typeof input.name!=='string'||!input.name||input.name.length>255)fail('PARAM_SCHEMA_INVALID','Provide selected LOGO resourceId and name');
        const blob=await rawFiles.read({resourceId:input.resourceId,as:'blob'});logo=await readBrowserLogo(new File([blob],input.name),x=>x,input);
      }
      check(input,keys);
      if(policy==='preview')logo={...logo,source:{...logo.source,reviewed:false,reviewRequired:true,...(logo.source?.contourReview?{contourReview:{...logo.source.contourReview,confirmed:false}}:{})}};
      const session=createLogoReviewSession(logo);
      if(policy==='automatic')session.act({action:'confirm',expectedRevision:session.get().revision,confirmed:true,acceptance:'automatic'});
      logo=session.get().logo;
      const cached={logo:structuredClone(logo),reviewSession:session,sourceResourceId:input.resourceId??null,sourceName:input.name??((logo.name||'logo')+'.logo.json'),documentInstanceId:current().context.documentInstanceId};
      const logoId=addLogoEntry(cached),review=session.get();
      return {status:'read',context:current().context,logoId,logo,machiningReadiness:inspectLogoMachiningCapacity(logo),review,sourceResourceId:input.resourceId??null,reviewRequired:review.reviewRequired,reviewPolicy:policy,nextAction:review.reviewRequired?'Use logoWizard action open with logoId to show the large editor; stop until the user confirms.':'Vectorization is complete. Keep vectors in host storage; use logo params.logoId for the authorized engraving. Do not echo contour arrays or ask for a redundant confirmation.'};
    }),
    reviewLogo:guarded(async input=>{
      const keys=['context','logoId','action','expectedRevision','regionIndex','holeIndex','pointIndex','pointMm','confirmed'],s=check(input,keys);
      if(typeof input.logoId!=='string'||!input.logoId)fail('PARAM_SCHEMA_INVALID','reviewLogo requires logoId from the current readLogo result; readLogo does not accept logoId.','logoId');
      const cached=cachedLogo(input.logoId,s),action=input.action??'get';
      if(typeof action!=='string')fail('PARAM_SCHEMA_INVALID','Provide a LOGO review action');
      if(cached.artifactPending&&action!=='get')fail('LOGO_WIZARD_BUSY','Wait for the original artifact request');
      if(action==='artifacts'){
        if(input.expectedRevision!==cached.reviewSession.get().revision)fail('LOGO_REVIEW_STALE','Read current review revision before exporting');
        const resources=await logoResources(cached,s);
        return {status:'generated',logoId:input.logoId,sourceResourceId:cached.sourceResourceId,review:cached.reviewSession.get(),resources,context:current().context};
      }
      const review=cached.reviewSession.act({...input,action});cached.logo=review.logo;
      if(action!=='get')refreshLogoWizardReview(cached.reviewSession);
      return {status:action==='get'?'read':'applied',logoId:input.logoId,sourceResourceId:cached.sourceResourceId,review,resources:cached.artifactRevision===review.revision?cached.resources||[]:[],context:current().context};
    }),
    logoWizard:guarded(async input=>{
      const keys=['context','action','expectedRevision','parameters','logoId','regionIndex','holeIndex','pointIndex','pointMm','confirmed','allowUpload','bodyId','faceId','point','placement','alignment'],s=check(input,keys),action=input.action??'get';
      if(input.allowUpload!==undefined&&typeof input.allowUpload!=='boolean')fail('PARAM_SCHEMA_INVALID','allowUpload must be boolean');
      if(action==='get')return {status:'read',wizard:getLogoWizardState(),context:s.context};
      if(action==='open'){if(!host.openLogoWizard)fail('CAPABILITY_UNAVAILABLE','This host cannot open the LOGO editor.');host.openLogoWizard();const cached=cachedLogo(input.logoId,s);await actLogoWizard({action:'load',expectedRevision:getLogoWizardState().revision,logo:cached.reviewSession.get().logo,reviewSession:cached.reviewSession});const binding=getLogoWizardReviewBinding();cached.wizardBinding=binding;binding.info={logoId:input.logoId,sourceResourceId:cached.sourceResourceId,sourceStatus:cached.sourceResourceId?'registered':'unavailable-original'};await actLogoWizard({action:'edit',expectedRevision:getLogoWizardState().revision});return {status:'applied',wizard:getLogoWizardState(),context:current().context};}
      if(action==='attach'||action==='artifacts'){
        const cached=await attachWizard(s,input.expectedRevision),review=cached.reviewSession.get(),resources=action==='artifacts'?await logoResources(cached,s):[];
        check(input,keys);
        return {status:action==='artifacts'?'generated':'attached',logoId:cached.logoId,sourceResourceId:cached.sourceResourceId,sourceResource:cached.sourceResource??null,sourceStatus:cached.sourceResourceId?'registered':'unavailable-original',review,resources,wizard:getLogoWizardState(),context:current().context};
      }
      let request={...input,action};
      if(action==='load'){
        const cached=cachedLogo(input.logoId,s),blob=cached.sourceResourceId?await rawFiles.read({resourceId:cached.sourceResourceId,as:'blob'}):null;check(input,keys);
        request={...request,logo:cached.reviewSession.get().logo,sourceFile:blob?new File([blob],cached.sourceName):null,reviewSession:cached.reviewSession};
      }
      const wizard=await actLogoWizard(request);check(input,keys);
      if(action==='load'){
        const binding=getLogoWizardReviewBinding(),cached=logoCache.get(input.logoId);if(!cached||cached.reviewSession!==request.reviewSession)fail('RESOURCE_EXPIRED','The LOGO cache changed during wizard loading');cached.wizardBinding=binding;binding.info={logoId:input.logoId,sourceResourceId:cached.sourceResourceId??null,sourceStatus:cached.sourceResourceId?'registered':'unavailable-original'};
        return {status:'applied',wizard:getLogoWizardState(),context:current().context};
      }
      return {status:'applied',wizard,context:current().context};
    }),
    reliefWizard:guarded(async input=>{
      const keys=['context','action','expectedRevision','parameters','placement','alignment','reliefId','resourceId','name','idempotencyKey','widthMm','heightMm','depthMm','precisionMm','invert','sourceInterpretation'];check(input,keys,'identity');
      const action=input.action??'get';
      if(action==='createDesign'){
        if(typeof input.idempotencyKey!=='string'||!input.idempotencyKey||input.idempotencyKey.length>80)fail('PARAM_SCHEMA_INVALID','createDesign需要唯一idempotencyKey。','idempotencyKey');
        const instance=current().context.documentInstanceId,key=instance+':'+input.idempotencyKey,{context,...payload}=input,fingerprint=JSON.stringify(payload),old=imageDesignRequests.get(key);
        if(old){if(old.fingerprint!==fingerprint)fail('IDEMPOTENCY_CONFLICT','同一图片浮雕请求编号不能改变参数。');return old.promise;}
        if(imageDesignRequests.size>=16)fail('RESOURCE_LIMIT','本页图片浮雕请求已达到16项，请核对现有设计。');
        const promise=(async()=>{
          const cached=input.reliefId?reliefCache.get(input.reliefId):null;
          if(input.reliefId&&(!cached||cached.documentInstanceId!==instance))fail('RESOURCE_EXPIRED','请使用当前工程的原始浮雕编号。');
          if(input.reliefId&&input.resourceId)fail('PARAM_SCHEMA_INVALID','reliefId与resourceId二选一。');
          const resourceId=input.resourceId??cached?.sourceResourceId;
          if(!resourceId)fail('RESOURCE_EXPIRED','需要登记的原始高度图，不能用采样网格冒充原图。');
          const blob=await rawFiles.read({resourceId,as:'blob'}),file=new File([blob],input.name??cached?.source?.name??'height.png',{type:blob.type});
          const result=await readReliefImageDesign(file,input,current().context);check(input,keys,'identity');
          const id=crypto.randomUUID(),receipt=await api.execute({context:requestContext(current().context),idempotencyKey:input.idempotencyKey,action:'document.reliefDesign',args:{id,expectedDraftRevision:0,draft:result.draft}});
          if(!['committed','no_change'].includes(receipt.status))return receipt;
          const entry=current().reliefDesigns?.find(d=>d.id===id);
          return {status:'created-design',commitState:'design_only',geometryReady:false,designId:id,draftRevision:entry?.revision??1,conversion:result.conversion,context:current().context,nextAction:'使用reliefDesignField solve、reliefDesignFit servicesFirst、prepareReliefDesignRelief读取所选平面并明确placement/datum/intent，再preview.start和commit；这是图片拟合链路，不提交到通用轮廓relief桥接。'};
        })();imageDesignRequests.set(key,{fingerprint,promise});return promise;
      }
      if(!['get','source','handoff','parameters','position','align'].includes(action))fail('PARAM_SCHEMA_INVALID','未知浮雕向导动作。','action');
      if(action==='get')return {status:'read',wizard:reliefEditorState(),context:current().context};
      const result=await actReliefEditor({...input,action:action==='handoff'?'source':action});check(input,keys,'identity');
      if(action==='source'||action==='handoff'){
        const wizard=reliefEditorState(),instance=current().context.documentInstanceId;
        let cached=[...reliefCache.values()].find(c=>c.documentInstanceId===instance&&c.uiRevision===wizard.revision&&c.uiEditorId===wizard.editorId);
        if(!cached){trimReliefCache();const reliefId=`relief_${++reliefSequence}`;cached={...structuredClone(result.data),reliefId,documentInstanceId:instance,uiRevision:wizard.revision,uiEditorId:wizard.editorId};reliefCache.set(reliefId,cached);}
        if(!cached.sourceResourceId&&result.file){const resource=await rawFiles.register({name:result.file.name,data:result.file});cached.sourceResourceId=resource.resourceId;cached.ownsSourceResource=true;}
        if(action==='handoff')await actReliefEditor({action:'dismiss'});
        return {status:'attached',editorClosed:action==='handoff',reliefId:cached.reliefId,bodyId:result.bodyId,params:{...result.params,reliefId:cached.reliefId},wizard,context:current().context};
      }
      return {status:'draft',wizard:reliefEditorState(),context:current().context};
    }),
    readRelief:guarded(async input=>{
      const keys=['context','reliefId','resourceId','name','samples','whiteHigh','style','threshold','sourceInterpretation','includeData'];check(input,keys);
      if(input.reliefId!==undefined){
        if(Object.keys(input).some(key=>!['context','reliefId','includeData'].includes(key)))fail('PARAM_SCHEMA_INVALID','读取已有浮雕原件只传context和reliefId。','reliefId');
        const cached=reliefCache.get(input.reliefId);if(!cached||cached.documentInstanceId!==current().context.documentInstanceId)fail('RESOURCE_EXPIRED','此浮雕编号不在当前页面/工程实例；请读取真实原件，不重构编号。','reliefId');
        const {documentInstanceId,...data}=structuredClone(cached);return {status:'read',...reliefReadResult(data,input),context:current().context};
      }
      if(typeof input.resourceId!=='string'||!input.resourceId||typeof input.name!=='string')fail('PARAM_SCHEMA_INVALID','Provide a registered image resourceId and its file name');
      const blob=await rawFiles.read({resourceId:input.resourceId,as:'blob'});
      if(!input.sourceInterpretation)fail('MACHINING_SOURCE_REQUIRED','Declare sourceInterpretation; shaded reference brightness is not depth.');
      const data=await readReliefImage(blob,input);check(input,keys);
      trimReliefCache();
      const reliefId=`relief_${++reliefSequence}`;reliefCache.set(reliefId,{...structuredClone(data),reliefId,sourceResourceId:input.resourceId,documentInstanceId:current().context.documentInstanceId});
      return {status:'read',reliefId,...reliefReadResult(data,input),context:current().context};
    }),
    readVector:guarded(async input=>{
      const keys=['context','resourceId','name','text','scaleMm','targetWidthMm','entityIds','bounds','layers','offset','limit'];check(input,keys);
      if((input.resourceId===undefined)===(input.text===undefined)||typeof input.name!=='string'||input.name.length>255)fail('PARAM_SCHEMA_INVALID','Provide name and exactly one of resourceId/text');
      const offset=input.offset??0,limit=input.limit??500;if(!Number.isInteger(offset)||offset<0||!Number.isInteger(limit)||limit<1||limit>10000)fail('PARAM_SCHEMA_INVALID','offset >= 0; limit 1..10000');
      const cacheKey=JSON.stringify([input.resourceId,input.name,input.scaleMm,input.targetWidthMm]);
      let dataset;if(input.resourceId){const bytes=await rawFiles.read({resourceId:input.resourceId,as:'bytes'});dataset=vectorCache.get(cacheKey);if(!dataset){dataset=await readVectorInput({...input,bytes});if(vectorCache.size>=2)vectorCache.delete(vectorCache.keys().next().value);vectorCache.set(cacheKey,dataset);}}else dataset=await readVectorInput(input);
      const selected=selectVector(dataset,input);check(input,keys);
      return {status:'read',...selected,entities:selected.entities.slice(offset,offset+limit),unsupported:selected.unsupported.slice(0,100),unsupportedCount:selected.unsupported.length,total:selected.entities.length,offset,truncated:offset+limit<selected.entities.length,context:current().context};
    }),
    connectVector:guarded(async input=>{
      check(input,['context','entities','toleranceMm','origin','flipY']);
      return {status:'read',...connectVector(input),context:current().context};
    }),
    fitProfile:guarded(async input=>{
      check(input,['context','kind','plane','points','maxResidualMm']);
      const result=fitProfilePoints(input);
      check(input,['context','kind','plane','points','maxResidualMm']);
      return {status:'read',context:current().context,...result};
    }),
    traceTwinWindow:guarded(async input=>{
      check(input,['context','outerLeft','outerRight','innerLeft','innerRight','barTopY','barBottomY','simplifyToleranceMm']);
      const {context,...curves}=input;
      const result=traceTwinWindowProfile(curves);
      check(input,['context','outerLeft','outerRight','innerLeft','innerRight','barTopY','barBottomY','simplifyToleranceMm']);
      return {...result,context:current().context};
    }),
    executeText:guarded(async input=>{
      check(input,['context','idempotencyKey','text','dryRun']);
      if(input.dryRun!==undefined&&typeof input.dryRun!=='boolean')fail('PARAM_SCHEMA_INVALID','dryRun must be boolean');
      const steps=compileTextCommands(input.text);
      if(input.dryRun)return {status:'read',source:'text-command-parser',steps,context:current().context};
      if(typeof input.idempotencyKey!=='string'||!input.idempotencyKey)fail('PARAM_SCHEMA_INVALID','idempotencyKey is required for execution');
      return api.run({context:input.context,idempotencyKey:input.idempotencyKey,steps});
    }),
    copySelection:guarded(async input=>{check(input,['context','bodyIds']);const ids=input.bodyIds;if(!Array.isArray(ids)||!ids.length||ids.length>200||new Set(ids).size!==ids.length||ids.some(id=>!current().bodies.some(b=>b.id===id)))fail('STALE_REFERENCE','Provide current unique bodyIds');await host.clipboard('copy',ids);return {status:'read',bodyIds:[...ids],context:current().context};}),
    pasteSelection:guarded(async input=>{
      const key=input.idempotencyKey,c=input.context;
      if(typeof key!=='string'||!key||key.length>200)fail('PARAM_SCHEMA_INVALID','idempotencyKey is required');
      const cacheKey=`${c?.documentInstanceId}:${key}`,fingerprint=JSON.stringify(input),cached=pasteReceipts.get(cacheKey);
      if(cached){if(cached.fingerprint!==fingerprint)fail('IDEMPOTENCY_KEY_REUSED','Paste key reused with different input');if(c?.documentInstanceId!==current().context.documentInstanceId||c?.sessionId!==current().context.sessionId||c?.documentId!==current().context.documentId)fail('INSTANCE_MISMATCH','Stale paste context');return cached.result;}
      check(input,['context','idempotencyKey']);if(pasteReceipts.size>=128)fail('RESOURCE_LIMIT','Reload after saving to clear paste receipt cache');
      const result=Promise.resolve().then(async()=>({status:'committed',createdBodyIds:await host.clipboard('paste'),context:current().context}));pasteReceipts.set(cacheKey,{fingerprint,result});
      try{return await result;}catch(error){pasteReceipts.delete(cacheKey);throw error;}
    }),
    setView:guarded(async input=>{
      check(input,viewKeys);
      if(input.experience!==undefined&&Object.keys(input).some(key=>key!=='context'&&key!=='experience'))
        fail('PARAM_SCHEMA_INVALID','Send one view experience action per request','experience');
      if(input.modelLibraryChange!==undefined){if(Object.keys(input).some(key=>!['context','modelLibraryChange'].includes(key))||!input.modelLibraryChange||typeof input.modelLibraryChange!=='object'||Array.isArray(input.modelLibraryChange)||Object.hasOwn(input.modelLibraryChange,'context'))fail('PARAM_SCHEMA_INVALID','Library change must be standalone with outer context');return api.updateModelLibrary({context:input.context,...input.modelLibraryChange});}
      if(input.interactionPhase!==undefined&&!['start','update','end'].includes(input.interactionPhase))fail('PARAM_SCHEMA_INVALID','interactionPhase must be start/update/end');
      for(const [key,values] of Object.entries({display:['solid','edges','wire','transparentEdges'],gizmo:['off','translate','rotate'],translationAxes:['xyz','xy'],selectionMode:['view','body','face','edge'],language:['zh','en'],temporaryDisplay:['normal','selectedOnly','transparentOthers']}))if(input[key]!==undefined&&!values.includes(input[key]))fail('PARAM_SCHEMA_INVALID',`Unknown ${key}`);
      if(input.gizmo!==undefined&&input.gizmo!=='off'&&input.selectionMode!==undefined&&input.selectionMode!=='body')fail('SELECTION_CONFLICT','Move/rotate handles require body selection; omit selectionMode or use body','selectionMode');
      for(const key of ['grid','snap','anchorVisible','toolbar','focus','header'])if(input[key]!==undefined&&typeof input[key]!=='boolean')fail('PARAM_SCHEMA_INVALID',`${key} must be boolean`);
      if(PUBLIC_EDITION&&input.workspace==='agent')requireIntegratedCapability();
      if(input.workspace!==undefined&&!['modeling','library','agent'].includes(input.workspace))fail('PARAM_SCHEMA_INVALID','workspace must be modeling/library/agent');
      if(input.libraryMode!==undefined&&!['cards','list'].includes(input.libraryMode))fail('PARAM_SCHEMA_INVALID','libraryMode must be cards/list');
      if(input.panels!==undefined&&(!input.panels||typeof input.panels!=='object'||Array.isArray(input.panels)||Object.entries(input.panels).some(([key,value])=>!['left','right'].includes(key)||typeof value!=='boolean')))fail('PARAM_SCHEMA_INVALID','panels requires left/right booleans');
      if(input.camera!==undefined){const c=input.camera;if(!c||typeof c!=='object'||Object.keys(c).some(k=>!['position','target','up','orthographicHeightMm'].includes(k))||[c.position,c.target].some(p=>!Array.isArray(p)||p.length!==3||p.some(v=>!Number.isFinite(v)))||c.position.every((v,i)=>v===c.target[i]))fail('PARAM_SCHEMA_INVALID','camera requires distinct finite XYZ position and target');if(c.up!==undefined&&c.up!=='inherit'){const view=c.position.map((v,i)=>c.target[i]-v),cross=[view[1]*c.up?.[2]-view[2]*c.up?.[1],view[2]*c.up?.[0]-view[0]*c.up?.[2],view[0]*c.up?.[1]-view[1]*c.up?.[0]];if(!Array.isArray(c.up)||c.up.length!==3||c.up.some(v=>!Number.isFinite(v))||Math.hypot(...c.up)<1e-9||Math.hypot(...cross)<1e-9*Math.hypot(...view)*Math.hypot(...c.up))fail('PARAM_SCHEMA_INVALID','camera.up must be a finite non-zero XYZ vector not parallel to the view direction, or "inherit"');}}
      if(input.camera?.orthographicHeightMm!==undefined&&(input.projection??current().view?.projection)!=='orthographic')
        fail('PARAM_SCHEMA_INVALID','camera.orthographicHeightMm requires orthographic projection','camera.orthographicHeightMm');
      if(input.direction&&!['top','bottom','front','back','left','right','side','iso'].includes(input.direction))fail('PARAM_SCHEMA_INVALID','Unknown view');
      if(input.projection&&!['orthographic','perspective'].includes(input.projection))fail('PARAM_SCHEMA_INVALID','Unknown projection');
      if(input.fit!==undefined&&typeof input.fit!=='boolean')fail('PARAM_SCHEMA_INVALID','fit must be boolean');
      if(input.section&&(!['X','Y','Z'].includes(input.section.axis)||!Number.isFinite(input.section.position)||typeof input.section.enabled!=='boolean'))fail('PARAM_SCHEMA_INVALID','Section requires axis, finite position and enabled boolean');
      if(input.selectedIds!==undefined){
        if(!Array.isArray(input.selectedIds)||input.selectedIds.length>200||input.selectedIds.some(id=>typeof id!=='string'||!id.length))fail('PARAM_SCHEMA_INVALID','selectedIds requires up to 200 current body IDs','selectedIds');
        if(new Set(input.selectedIds).size!==input.selectedIds.length||input.selectedIds.some(id=>!current().bodies.some(b=>b.id===id)))fail('STALE_REFERENCE','Unknown or duplicate selected body','selectedIds');
      }
      await host.view(input);check(input,viewKeys);return {status:'read',context:current().context,display:host.display(),view:current().view};
    }),
    getMetalMaterials:guarded((input={})=>{if(Object.keys(input).length)fail('PARAM_SCHEMA_INVALID','getMetalMaterials takes no fields');return {status:'read',configuration:getMetalMaterials(),defaults:structuredClone(DEFAULT_METAL_CONFIG),colorSpace:'linear-srgb',context:current().context};}),
    setMetalMaterials:guarded(async input=>{check(input,['context','configuration']);const configuration=validateMetalMaterials(input.configuration);if(!host.metalMaterials)fail('CAPABILITY_UNAVAILABLE','Material configuration is unavailable');const result=await host.metalMaterials(configuration);return {status:'applied',context:current().context,...result};}),
    setDisplayPreferences:guarded(async input=>{check(input,['context','values']);const values=validateDisplayPreferences(input.values);const result=await host.preferences(values);return {status:'applied',context:current().context,...result};}),
    getLogoConverter:async()=>getLogoConverterConfig(),
    getServices:async()=>getServicesConfig(),
    getServicesCapabilities:async()=>servicesClient.capabilities(),
    getServicesRequest:async input=>{if(!input||Object.keys(input).some(k=>k!=='idempotencyKey')||!/^[a-zA-Z0-9_-]{1,160}$/.test(input.idempotencyKey))fail('PARAM_SCHEMA_INVALID','Provide a Services idempotencyKey');return servicesClient.getRequest(input.idempotencyKey);},
    setServices:guarded(async input=>{const keys=['context','url','authMode','credential','enabled','computeMode','allowGeometryUploads','localTimeoutMs','serverWaitMs'];check(input,keys);const {context,...config}=input;if(config.enabled===undefined)config.enabled=!!config.url?.trim();const connection=config.enabled?await createServicesClient({config,credential:config.credential}).handshake():null;check(input,keys);return {status:'applied',context:current().context,...saveServicesConfig(config),connection};}),
    getServicesRouting:()=>host.servicesRouting?.()??{lastDecision:null,historyStorage:'bounded-session-memory'},
    decideServicesWait:guarded(async input=>{
      if(!input||Object.keys(input).some(key=>!['jobId','decision'].includes(key))||typeof input.jobId!=='string'||!/^[a-f0-9]{32}$/.test(input.jobId)||!['continue','stop'].includes(input.decision))fail('PARAM_SCHEMA_INVALID','选择当前任务的 continue 或 stop');
      return host.decideServicesWait(input);
    }),
    recoverServicesJob:guarded(async input=>{
      if(!input||Object.keys(input).some(key=>!['jobId','reason','approved','acknowledgedState','idempotencyKey'].includes(key))||typeof input.jobId!=='string'||!/^[a-f0-9]{32}$/.test(input.jobId)||input.approved!==true||input.acknowledgedState!=='interrupted'||typeof input.reason!=='string'||!input.reason.trim()||input.reason.length>240||typeof input.idempotencyKey!=='string'||!input.idempotencyKey||input.idempotencyKey.length>160)fail('RECOVERY_AUTH_REQUIRED','先核对旧 interrupted 任务，再明确授权一次环境恢复');
      const old=await servicesClient.getJob(input.jobId);if(old.execution!=='interrupted')fail('RECOVERY_NOT_ALLOWED','旧任务不是已停止的环境中断，禁止重算');
      return servicesClient.recoverJob(input.jobId,{reason:input.reason,approved:true,acknowledgedState:input.acknowledgedState},input.idempotencyKey);
    }),
    clearServicesCredential:guarded(async input=>{check(input,['context']);return {status:'applied',context:current().context,...clearServicesCredential()};}),
    getServicesJob:async input=>{if(!input||Object.keys(input).some(k=>k!=='jobId')||!/^[a-f0-9]{32}$/.test(input.jobId))fail('PARAM_SCHEMA_INVALID','Provide a Services jobId');return servicesClient.getJob(input.jobId);},
    cancelServicesJob:guarded(async input=>{check(input,['context','jobId']);if(!/^[a-f0-9]{32}$/.test(input.jobId))fail('PARAM_SCHEMA_INVALID','Provide a Services jobId');return servicesClient.cancelJob(input.jobId);}),
    setLogoConverter:guarded(async input=>{check(input,['context','url','key']);const result=setLogoConverterConfig(input);return {status:'applied',context:current().context,...result};}),
    convertLogoPdf:guarded(async input=>{check(input,['context','name','data','targetWidthMm','page','sizeConfirmed','allowUpload','pdfJoinToleranceMm']);if(typeof input.name!=='string'||!input.name.toLowerCase().endsWith('.pdf')||!(input.data instanceof Uint8Array||input.data instanceof ArrayBuffer||input.data instanceof Blob))fail('PARAM_SCHEMA_INVALID','Provide PDF bytes and filename');const file=new File([input.data],input.name,{type:'application/pdf'});const logo=await readBrowserLogo(file,x=>x,{targetWidthMm:input.targetWidthMm,page:input.page,pdfJoinToleranceMm:input.pdfJoinToleranceMm,sizeConfirmed:input.sizeConfirmed,allowUpload:input.allowUpload});return {status:'read',context:current().context,logo};}),
    redraw:guarded(async input=>{check(input,['context']);await host.redraw();check(input,['context']);return {status:'read',context:current().context,display:host.display()};}),
    getEvidenceImage:guarded(async input=>{
      check(input,['context','evidenceId','viewId','maxWidth','format','quality'],'identity');
      return evidence.read(input);
    }),
    capture:guarded(async input=>{
      check(input,['context','maxWidth','format','quality','detail','comparisonSlot']);
      const format=input.format??'png';
      if(input.detail!==undefined&&!['settled','current'].includes(input.detail))fail('PARAM_SCHEMA_INVALID','detail must be settled or current');
      if(!['png','webp'].includes(format))fail('PARAM_SCHEMA_INVALID','format must be png or webp');
      if(input.maxWidth!==undefined&&(!Number.isInteger(input.maxWidth)||input.maxWidth<64||input.maxWidth>4096))fail('PARAM_RANGE_INVALID','maxWidth must be 64..4096');
      if(input.quality!==undefined&&!(typeof input.quality==='number'&&input.quality>0&&input.quality<=1))fail('PARAM_RANGE_INVALID','quality must be 0..1');
      if(input.comparisonSlot!==undefined){
        if(input.detail!==undefined)fail('PARAM_SCHEMA_INVALID','保存的画面不接受当前视口的细节模式。','detail');
        if(!host.comparisonCapture)fail('CAPABILITY_UNAVAILABLE','当前页面不支持对照画面。');
        const shot=await host.comparisonCapture(input);
        const state=check(input,['context','maxWidth','format','quality','comparisonSlot']);
        return {status:'read',...shot,context:state.context,requestContext:requestContext(state.context)};
      }
      // Dedicated capture budget: a frame that never arrives fails fast with CAPTURE_TIMEOUT
      // (geometry receipts are unaffected) instead of holding the command slot for the full 90 s.
      let captureTimer;
      // Deferred mesh upload is display work. Time it outside the capture budget so a
      // large batch's first frame is not reported as opaque capture latency.
      const prepared=typeof host.prepareDisplay==='function'?host.prepareDisplay():{displayWaitMs:0,flushedDeferred:false};
      const frameStarted=performance.now();
      await Promise.race([host.frame(),new Promise((_,reject)=>{captureTimer=setTimeout(()=>reject(Object.assign(new Error(`No rendered frame within ${LIMITS.transport.captureTimeoutMs} ms; geometry is unaffected. Do not poll webcad_job for this capture; retry once later or report the view as unconfirmed.`),{code:'CAPTURE_TIMEOUT'})),LIMITS.transport.captureTimeoutMs);})]).finally(()=>clearTimeout(captureTimer));
      const frameMs=Math.round(performance.now()-frameStarted);
      check(input,['context','maxWidth','format','quality','detail','comparisonSlot']);
      const display=host.display(),state=current();
      if(display.status!=='rendered'||['documentId','documentInstanceId','revision'].some(k=>display.rendered?.[k]!==state.context[k]))fail('DISPLAY_FAILED','Rendered frame does not match the committed model; call redraw');
      const shot=host.capture({maxWidth:input.maxWidth,format,quality:input.quality??(format==='webp'?0.8:undefined),detail:input.detail??'settled'});
      const dataUrl=typeof shot==='string'?shot:shot.dataUrl;
      const mime=typeof shot==='string'?'image/png':shot.mime;
      return {status:'read',mime,dataUrl,context:current().context,requestContext:requestContext(current().context),display:host.display(),
        displayWaitMs:prepared.displayWaitMs??0,frameMs,flushedDeferred:prepared.flushedDeferred===true,scope:shot.scope||'modeling-viewport',
        ...(input.maxWidth?{maxWidth:input.maxWidth}:{}),...(shot.width?{width:shot.width,height:shot.height}:{}),...(shot.viewportCss?{viewportCss:shot.viewportCss,pixelRatio:shot.pixelRatio}:{}),...(Number.isFinite(shot.renderMs)?{renderMs:shot.renderMs,detailSource:shot.detailSource}:{}),...(shot.renderMs>LIMITS.transport.captureTimeoutMs?{warnings:[{code:'CAPTURE_SLOW',renderMs:shot.renderMs,message:`Synchronous settled render took ${shot.renderMs} ms (frame budget ${LIMITS.transport.captureTimeoutMs} ms only covers frame acquisition). Use detail:"current" for heavy scenes.`}]}:{}),format};
    }),files:Object.freeze(files),
  };
  operationPreparation=createOperationPreparation({state:current,getCard:getTool,normalize:normalizeOperationParams,execute:input=>api.execute(input),
    queryFaces:input=>api.queryGeometry({context:current().context,kind:'face',...input}),
    pointOnFace:(bodyId,topologyId,pointWorld)=>api.measureRelation({context:current().context,mode:'pointFace',face:{bodyId,kind:'face',topologyId},pointWorld}),
    measureBody:bodyId=>api.measure({context:current().context,bodyId,kind:'body'}),
    logoDrafts:()=>[...logoCache.values()].filter(c=>c.documentInstanceId===current().context.documentInstanceId&&c.wizardBinding?.valid!==false).map(c=>({...c.reviewSession.get(),logoId:c.logoId,name:c.sourceName})),
    reliefDrafts:()=>[...reliefCache.values()].filter(c=>c.documentInstanceId===current().context.documentInstanceId)});
  toolCallPreparation=createToolCallPreparation({state:current,getCard:getTool,normalizePatch:normalizeOperationPatch});
  const run=createPageBatch(api,{display:host.displayBatch,revisionStamp:host.revisionStamp});
  api.run=guarded(input=>run(input));
  attachWorkbenchAPI(api,{host,check,guarded,fail,current,requestContext,rawFiles,withIdentityContext});
  api.getBatchReceipt=guarded(input=>{if(!input||Object.keys(input).some(key=>!['idempotencyKey','documentInstanceId'].includes(key)))fail('PARAM_SCHEMA_INVALID','Provide only idempotencyKey and original documentInstanceId');return run.getReceipt(input);});
  const callable=new Set([...Object.keys(api),...Object.keys(files).map(k=>`files.${k}`),...Object.keys(api.workbench||{}).map(k=>`workbench.${k}`)]);
  api.invoke=async(input={})=>{
    try{
      if(!input||Object.keys(input).some(k=>!['method','args'].includes(k))||!callable.has(input.method))fail('PARAM_SCHEMA_INVALID','Unknown method; read info().methods');
      const [name,member]=input.method.split('.');
      return withErrorRecovery(await (member?api[name][member](input.args):api[name](input.args)));
    }catch(e){return withErrorRecovery(e.result||failure(e));}
  };
  Object.assign(api,createPageJobs(api,{runBatch:(args,control)=>run(args,control)}));
  api.waitFor=createPageWait({getState:()=>api.getState(),getJob:input=>api.getJob(input)});
  for(const name of ['submit','getJob','cancelJob','waitFor','awaitJob'])callable.add(name);
  for(const name of Object.keys(api))if(typeof api[name]==='function'&&contextPolicy(name)==='identity'){
    api[name]=withIdentityContext(api[name]);
  }
  for(const name of Object.keys(PAGE_METHOD_SCHEMAS))if(typeof api[name]==='function'){
    const original=api[name];api[name]=(...args)=>{try{const request=pageInput(args[0]??{});validatePageInput(name,request);return original(request,...args.slice(1));}catch(error){if(name==='getState')throw error;return failure(error);}};
  }
  api.contextPolicies=Object.freeze(Object.fromEntries([...Object.keys(api).filter(k=>typeof api[k]==='function'),...Object.keys(files).map(k=>'files.'+k),...Object.keys(api.workbench||{}).map(k=>'workbench.'+k)].map(name=>[name,contextPolicy(name)])));
  const quiet=new Set(['getDebugReport','setDebugPanel','getPerformanceState','info','getState','getUILayout','getAgentPanel','getJob','waitFor','getBatchReceipt','searchTools','getTools','getTool','readDocs','createRequestContext']);
  for(const name of Object.keys(api))if(typeof api[name]==='function'){
    const original=api[name];api[name]=explained(quiet.has(name)?original:(...args)=>traceDebug(name==='connect'?'agent':'api',name,args[0],()=>original(...args)));
  }
  // Native host mode (in-page only; not callable through invoke/agents and not part of the agent contract):
  // the embedding host is told when document identity, revision or readiness changes so it can push a fresh
  // compact snapshot. The page refresh event coalesces changes; idle subscriptions do not poll state.
  api.watchRevision=stateObserver.watch;
  return Object.freeze(api);
}
