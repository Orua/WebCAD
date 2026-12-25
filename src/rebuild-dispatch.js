import {supportedReferencePaths} from './modeling/feature-references/contract.js';
import {effectiveDocument} from './feature-suppression.js';
import {RebuildPool} from './rebuild-pool.js';
import {geometryFeatureSignature} from './services/geometry-signature.js';
import {isLegacyTopologyProject} from './legacy-topology-policy.js';

export async function rebuildWithPool(kernel,document,{workers,headless=false,displayCoarsen=1,deferMassProperties=false,captureReferences=false}={}){
  if(workers!==undefined&&(!Number.isInteger(workers)||workers<0||workers>4))throw new RangeError('workers 必须是0–4；0为串行');
  document=effectiveDocument(document);
  const cold=kernel.historySignature[0]!==geometryFeatureSignature(document.features[0]||{});
  const roots=document.features.filter(row=>!row.refs?.length).length;
  const assembly=Object.values(document.imports||{}).some(item=>item.format==='assembly'||item.importTransform);
  // Parallel branch checkpoints currently do not transport topology evidence.
  const needsReferences=document.features.some(f=>f.topologyReferences!==undefined||
    (captureReferences&&supportedReferencePaths(f)!==null));
  const eligible=!needsReferences&&workers!==0&&cold&&!assembly&&!isLegacyTopologyProject(document.features)&&!document.features.some(row=>row.compiledCheckpoint)&&roots>1&&(workers!==undefined||document.features.length>=8);
  if(!eligible)return kernel.rebuild(document,{headless,displayCoarsen,deferMassProperties,captureReferences});
  const pool=new RebuildPool(workers===undefined?{}:{workers}),started=performance.now();
  kernel.rebuildStarted=started;
  try{
    const out=await pool.rebuild(document,{kernel,headless,displayCoarsen,deferMassProperties,onProgress:progress=>kernel.reportRebuildProgress('feature','重建特征',progress)});
    if(!out.completionOrder)return out.result; // Asset/mesh plans were selected as serial before dispatch.
    const perFeatureMs=out.perFeatureMs.map(row=>({...row,op:document.features.find(feature=>feature.id===row.featureId).op,reused:false,checkpoint:false,worker:true}));
    // The temporary checkpoint document only carries worker results. The page
    // still owns the original recipes; persistent checkpoints are baked from
    // these accepted shapes using actual worker timings and the original graph.
    kernel.historySignature=document.features.map(geometryFeatureSignature);
    kernel.lastFeatureTimings=perFeatureMs;kernel.lastCompiledInvalidated=[];
    return {...out.result,perFeatureMs,parallelRebuild:{workers:pool.size,wallMs:performance.now()-started,completed:out.completionOrder.length},stats:{...out.result.stats,checkpointCandidates:perFeatureMs.filter(row=>row.ms>1000).map(row=>row.featureId)}};
  }finally{kernel.rebuildStarted=undefined;await pool.dispose();}
}
