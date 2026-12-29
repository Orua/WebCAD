import {translateIges} from './iges-import-client.js';
import {convertImage} from './modeling/exact-geometry.js';
import {loadKernelWasm} from './kernel-wasm.js';
import {encodeProjectV4,decodeProject,decodedProjectTransfers} from './project-container.js';
import { CadKernel } from './cad-kernel.js';
import {upgradeSphereSelections} from './modeling/io/step-history.js';
import {rebuildWithPool} from './rebuild-dispatch.js';
import initManifold from 'manifold-3d';
import manifoldWasmURL from 'manifold-3d/manifold.wasm?url';
import {setManifoldLoader} from './mesh/mesh-boolean.js';
// Loaded lazily on the first mesh boolean.
setManifoldLoader(()=>initManifold({locateFile:()=>manifoldWasmURL}));
import {refineExactDisplay} from './modeling/io/adaptive-display.js';
import {boundedDiagnosticReport} from './modeling/diagnostic-report.js';
import {snapshotDelta} from './geometry-snapshot.js';
import {unpackWorkerDocument} from './worker-assets.js';
import {finalStateProject} from './project-final-state.js';
import * as cadlib from 'replicad';
import {captureViewportSelectionReferences,resolveViewportSelectionReferences} from './modeling/feature-references/selection.js';

let kernel;
// Serialize requests: imports await file reads, so onmessage alone is not a lock.
let queue = Promise.resolve();
const assetCache=new Map();
export function handleKernelRequest({data}) {
  const enqueuedAt=performance.now();
  queue = queue.then(async () => {
    const { requestId, type } = data;
    const startedAt=performance.now();self.postMessage({requestId,kind:'started',queueMs:startedAt-enqueuedAt});
    try {
      kernel??=loadKernelWasm(progress=>self.postMessage({requestId,kind:'startup',progress}))
        .then(oc=>{cadlib.setOC(oc);return new CadKernel(oc);});
      const engine = await kernel;
      if(data.document)data.document=unpackWorkerDocument(data,assetCache);
      engine.onProgress=progress=>{const p=progress.partial;self.postMessage({requestId,kind:'progress',progress},p?[p.positions.buffer,p.normals.buffer,p.indices.buffer]:[]);};
      let result;
      if(type==='ready')result={ready:true};
      else if(type==='translateIges'){
        engine.onProgress({kind:'rebuild',phase:'iges',label:'转换并校验 IGES 曲面'});
        result=translateIges(engine.oc,data.bytes);
      }
      else if(type==='convertImage')result=convertImage(engine.oc,data.rgba,data.params);
      else if(type==='encodeProject')result={bytes:encodeProjectV4(data.document)};
      else if(type==='bakeProject')result=engine.bakeProject(data.document,data.options);
      else if(type==='adoptHistorySignature')result=engine.adoptHistorySignature(data.document);
      else if(type==='probeBlendRadius')result=engine.probeBlendRadius(data.input);
      else if(type==='decodeProject')result={document:await upgradeSphereSelections(await decodeProject(data.bytes))};
      else if(type==='freezeProjectSource'){
        const source=new CadKernel(engine.oc);
        source.quality=engine.quality;source.onProgress=engine.onProgress;
        try{
          await source.rebuild(data.document,{headless:true,deferMassProperties:true});
          result={document:finalStateProject(data.document,source.finalShapeSources())};
        }finally{source.dispose();}
      }
      else if(type==='projectSourceBounds')result={bounds:await engine.sourceProjectBounds(data.document)};
      else if(type==='rebuild'){
        const selectedShape=id=>engine.active.has(id)?engine.activeShape(id):null;
        const ticket=data.selectionTicket??(data.selectionIntent?
          captureViewportSelectionReferences(selectedShape(data.selectionIntent.bodyId),cadlib,data.selectionIntent,engine):null);
        const deferMassProperties=data.deferMassProperties==='adaptive'?'adaptive':data.deferMassProperties===true;
        result=await rebuildWithPool(engine,data.document,{captureReferences:true,displayCoarsen:data.displayCoarsen||1,deferMassProperties});
        if(ticket){
          result.selectionTicket=ticket;
          result.selectionRecovery=resolveViewportSelectionReferences(selectedShape(ticket.intent.bodyId),cadlib,ticket,engine);
        }
        if(data.workbenchOutputIds)result.workbenchOutputs=engine.workbenchOutputMeasurements(data.workbenchOutputIds);
        const snapshotStart=performance.now(),before=engine.snapshotEncodeCount||0;
        engine.rebuildStarted=startedAt;engine.reportRebuildProgress('save-snapshot','准备保存快照');
        result.finalSourceDelta=snapshotDelta(engine.finalShapeSources(),data.knownSourceHashes,data.snapshotContext);
        engine.reportRebuildProgress('snapshot-ready','保存快照已就绪');
        const phaseWall=performance.now()-startedAt,classified=Object.values(engine.phaseTimings||{}).reduce((n,ms)=>n+ms,0);result.phaseTimings={phases:{...engine.phaseTimings},snapshotMs:performance.now()-snapshotStart,unclassifiedMs:Math.max(0,phaseWall-classified),coveredMs:classified,wallMs:phaseWall};
        result.snapshotStats={encoded:(engine.snapshotEncodeCount||0)-before,addedBytes:Object.values(result.finalSourceDelta.assets).reduce((n,b)=>n+b.byteLength,0),active:result.finalSourceDelta.entries.length};
        const known=data.knownRenderVersions||{};
        result.bodyDelta={entries:result.bodies.map(({id,name,renderVersion})=>({id,name,renderVersion})),changed:result.bodies.filter(body=>!body.renderVersion||known[body.id]!==body.renderVersion)};delete result.bodies;
        result.workerTiming={queueMs:startedAt-enqueuedAt,totalMs:performance.now()-startedAt};engine.rebuildStarted=undefined;
      }
      else if(type==='remesh')result=engine.remesh(data.quality);
      else if(type==='refineDisplay')result=refineExactDisplay(engine,data);
      else if(type==='export')result=await engine.export(data.format,data.ids,data.appearance);
      else if(type==='technicalDrawing')result={drawing:engine.technicalDrawing(data.input)};
      else if(type==='faceInfo')result=engine.faceInfo(data.bodyId,data.faceId,{allowPlanarSpline:data.allowPlanarSpline===true});
      else if(type==='logoTarget')result=await engine.logoTarget(data.bodyId,data.faceId);
      else if(type==='grooveSupport')result=engine.grooveSupport(data.bodyId,data.faceId,data.points);
      else if(type==='queryGeometry')result=await engine.queryGeometry(data.bodyId,data.kind,data.filter);
      else if(type==='anchorGeometry')result=await engine.anchorGeometry(data.bodyId,data.placement);
      else if(type==='resolveProfileEdges')result=engine.resolveProfileEdges(data.bodyId,data.edgeIds,data.features);
      else if(type==='dragSnap')result=engine.dragSnap(data.input);
      else if(type==='nearestGeometry')result=await engine.nearestGeometry(data.bodyId,data.kind,data.point,data.options);
      else if(type==='inspectDesign')result=engine.inspectDesign(data.input);
      else if(type==='inspectFit')result=engine.inspectFit(data.bodyAId,data.bodyBId,data.toleranceMm,data.volumeThresholdMm3,data.options);
      else if(type==='inspectThickness')result=engine.inspectThickness(data.input);
      else if(type==='surfaceAnalysis')result=engine.surfaceAnalysis(data.input);
      else if(type==='analyzeSlopeContinue')result=engine.analyzeSlopeContinue(data.input);
      else if(type==='inspectMeshReconstruction')result=engine.inspectMeshReconstruction(data.input);
      else if(type==='sampleMeshRelief')result=engine.sampleMeshRelief(data.input);
      else if(type==='inspectDraft')result=engine.inspectDraft(data.input);
      else if(type==='inspectRound')result=engine.inspectRound(data.input);
      else if(type==='serializeFeature')result=engine.serializeFeatureShape(data.featureId);
      else if(type==='reliefDesignSupport')result=engine.reliefDesignSupport(data.featureId,data.faceId);
      else if(type==='measureRelation')result=engine.measureRelation(data.input);
      else if(type==='planAlignment')result={plan:engine.planAlignment(data.input,data.referenceSystem)};
      else if(type==='measure'){
        if(data.topologyType==='region'||data.kind==='region')result=engine.measureRegion(data.bodyId,data.minMm,data.maxMm);
        else if(Array.isArray(data.ids)){
          const items=data.ids.map(id=>engine.measure(data.bodyId,data.selectionType||data.topologyType,id));
          result={items,length:items.reduce((n,v)=>n+(v.length||0),0),area:items.reduce((n,v)=>n+(v.area||0),0)};
        } else {
          if(!data.topologyType||data.topologyType==='body')engine.onProgress({kind:'measure',phase:'body-measurement',featureId:data.bodyId});
          result=engine.measure(data.bodyId,data.topologyType,data.topologyId);
        }
      } else throw new Error(`未知请求 ${type}`);
      if(data.assetRefs){const retained=new Set(Object.entries(data.assetRefs).flatMap(([table,hashes])=>hashes.map(hash=>`${table}:${hash}`)));for(const key of assetCache.keys())if(!retained.has(key))assetCache.delete(key);}
      const transfers=type==='translateIges'?[result.data.buffer]:type==='export'&&result.data instanceof Uint8Array&&!result.meshReport?.sourceBytesUnchanged?[result.data.buffer]
        :type==='refineDisplay'?result.patches.flatMap(p=>p.limited?[]:[p.positions.buffer,p.normals.buffer,p.indices.buffer])
        :type==='encodeProject'?[result.bytes.buffer]:['decodeProject','freezeProjectSource'].includes(type)?decodedProjectTransfers(result.document):[];
      self.postMessage({ requestId, ok: true, ...result,wasmHeapBytes:engine.oc.wasmMemory?.buffer.byteLength,registeredAssets:[...assetCache.keys()] },transfers);
    } catch (error) { const report=boundedDiagnosticReport(error?.report),details=boundedDiagnosticReport(error?.details);self.postMessage({ requestId, ok: false, error: error?.message || String(error), featureId: error?.featureId, featureFailure:boundedDiagnosticReport(error?.featureFailure), code: error?.code, path: error?.path, recoveryAction: error?.recoveryAction,report,details }); }
  }).catch(()=>{});
}
