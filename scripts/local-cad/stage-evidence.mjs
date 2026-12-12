import {createHash,randomUUID} from 'node:crypto';
import {mkdir,mkdtemp,readFile,readdir,rename,writeFile} from 'node:fs/promises';
import {join} from 'node:path';

export const stages=Object.freeze(['parts','fit','sharp','trial','plain','detail']);
const artifacts=Object.freeze({step:'model.step',project:'model.webcad',image:'view.png'});
function hash(data){return createHash('sha256').update(data).digest('hex');}
function ensure(condition,code){if(!condition)throw Object.assign(new Error(code),{code});}
const stageDir=(root,i)=>join(root,String(i+1).padStart(2,'0')+'-'+stages[i]);

function validateReceipt(receipt, parent) {
  const {snapshot,stage,findings,cold,artifacts}=receipt;
  const bodies=snapshot?.bodies;
  ensure(Array.isArray(bodies)&&bodies.length&&bodies.every(b=>b.solidCount===1),'STAGE_BODY_NOT_SOLID');
  if(stage==='parts'||stage==='fit'){
    ensure(bodies.length>=2,'STAGE_PARTS_REQUIRED');
    if(parent){
      const previous=parent.receipt.snapshot.bodies;
      ensure(bodies.length===previous.length&&bodies.every(b=>previous.some(old=>old.id===b.id)),'STAGE_PARTS_CHANGED');
    }
  }else ensure(bodies.length===1,'STAGE_SINGLE_BODY_REQUIRED');
  if(parent){
    const prior=parent.receipt;
    ensure(receipt.geometryHash!==prior.geometryHash,'STAGE_GEOMETRY_UNCHANGED');
    if(stage==='fit'){
      ensure(bodies.some(b=>JSON.stringify(b.bounds)!==JSON.stringify(prior.snapshot.bodies.find(x=>x.id===b.id).bounds)),'STAGE_GEOMETRY_UNCHANGED');
    }
  }
  ensure(cold?.verified===true&&cold.projectSha256===artifacts.project.sha256,'STAGE_REOPEN_UNVERIFIED');
  ensure(findings?.verified===true&&findings.stepSha256===artifacts.step.sha256&&
    Array.isArray(findings.sections)&&findings.sections.length&&Array.isArray(findings.protections)&&
    findings.protections.length&&Array.isArray(findings.unresolved)&&!findings.unresolved.length,'STAGE_REVIEW_UNVERIFIED');
}

function geometryHash(step) {
  // STEP headers include export time. Compare the payload rather than the header.
  const start=step.indexOf('DATA;');
  ensure(start>=0,'STAGE_ARTIFACT_INVALID');
  return hash(step.subarray(start));
}

export async function readStageChain(root){
  let entries;
  try{entries=await readdir(root,{withFileTypes:true});}
  catch(error){if(error.code==='ENOENT')return [];throw error;}
  const chain=[], numbered=entries.filter(e=>e.isDirectory()&&/^\d{2}-/.test(e.name)).length;
  for(const [index,stage] of stages.entries()){
    if(index>=numbered)break;
    const dir=stageDir(root,index);
    let bytes;
    try{bytes=await readFile(join(dir,'receipt.json'));}
    catch(error){if(error.code==='ENOENT')ensure(false,'STAGE_RECEIPT_MISSING');throw error;}
    const receipt=JSON.parse(bytes), parent=chain.at(-1);
    ensure(receipt.schema===2&&receipt.outcome==='verified'&&receipt.stage===stage&&receipt.sequence===index+1&&receipt.parentSha256===(parent?.sha256??null),'STAGE_CHAIN_INVALID');
    if(parent)ensure(receipt.runId===parent.receipt.runId&&receipt.caseId===parent.receipt.caseId&&receipt.revision>parent.receipt.revision&&
      receipt.instanceFingerprint===parent.receipt.instanceFingerprint,'STAGE_CHAIN_INVALID');
    validateReceipt(receipt,parent);
    for(const [kind,name] of Object.entries(artifacts)){
      const data=await readFile(join(dir,name)); const actual={sha256:hash(data),bytes:data.length};
      if(kind==='step')ensure(geometryHash(data)===receipt.geometryHash,'STAGE_ARTIFACT_INVALID');
      ensure(receipt.artifacts[kind]?.sha256===actual.sha256&&receipt.artifacts[kind]?.bytes===actual.bytes,'STAGE_ARTIFACT_INVALID');
    }
    chain.push({receipt,sha256:hash(bytes),dir});
  }
  ensure(chain.length===numbered,'STAGE_CHAIN_INVALID');
  return chain;
}

async function readPage(page,{revision,instance}){
  return page.evaluate(async ({revision,instance})=>{
    const api=window.webcad.api, before=api.getState(), ctx=before.requestContext;
    if(before.context.documentInstanceId!==instance)throw Error('STAGE_INSTANCE_MISMATCH');
    if(before.context.revision!==revision)throw Error('STAGE_REVISION_MISMATCH');
    if(before.display.rendered?.revision!==revision)throw Error('STAGE_RENDER_PENDING');
    const identity=state=>[state.context.documentInstanceId,state.context.revision].join('/');
    const detach=async (method,args)=>{
      const result=await api.files[method]({context:ctx,...args});
      if(!result.resourceId)throw Error('STAGE_FILE_PENDING');
      try{
        const data=await api.files.read({resourceId:result.resourceId,as:'bytes'});
        const base64=await new Promise((resolve,reject)=>{
          const reader=new FileReader();
          reader.onload=()=>resolve(reader.result.split(',')[1]);reader.onerror=()=>reject(reader.error);
          reader.readAsDataURL(new Blob([data]));
        });
        return {base64,sha256:result.sha256.replace(/^sha256:/,'')};
      }finally{await api.files.release({resourceId:result.resourceId});}
    };
    const measured=[];
    for(const b of before.bodies){
      if(b.solidCount!==1)throw Error('STAGE_BODY_NOT_SOLID');
      if(b.metricsDeferred||b.boundsSource!=='exact-brep'){
        const result=await api.measure({context:ctx,bodyId:b.id});
        if(result.status!=='read'||!result.bounds||!Number.isFinite(result.volume))throw Error('STAGE_MEASUREMENT_PENDING');
        measured.push({...b,bounds:result.bounds,volume:result.volume});
      }else measured.push(b);
    }
    const step=await detach('export',{format:'step'}),project=await detach('save',{mode:'editable'});
    const image=await api.capture({context:ctx,format:'png',maxWidth:1080});
    if(image.status!=='read'||!image.dataUrl?.startsWith('data:image/png;base64,'))throw Error('STAGE_CAPTURE_PENDING');
    if(identity(before)!==identity(api.getState()))throw Error('STAGE_REVISION_MISMATCH');
    return {snapshot:{bodies:measured.map(b=>({
      id:b.id,name:b.name,solidCount:b.solidCount,faceCount:b.faceCount,bounds:b.bounds,volume:b.volume
    })),operations:before.features.map(f=>({id:f.id,op:f.op}))},
      artifacts:{step,project,image:{base64:image.dataUrl.split(',')[1]}}};
  },{revision,instance});
}

// The caller owns the page, work directory and read-only measurement callbacks.
// A pending job is reconciled by ID. Never submit another modeling command here.
export async function sealStage({root,page,caseId,stage,revision,parameters,review,readback,jobId}){
  if(jobId!==undefined){
    const status=await page.evaluate(async jobId=>{
      const job=await window.webcad.api.getJob({jobId});
      return job?.status;
    },jobId);
    ensure(['completed','committed'].includes(status),'STAGE_JOB_UNCONFIRMED');
  }
  const chain=await readStageChain(root),index=chain.length,parent=chain.at(-1);
  ensure(index<stages.length&&stages[index]===stage,'STAGE_OUT_OF_ORDER');
  ensure(!parent||parent.receipt.caseId===caseId&&parent.receipt.outcome==='verified','STAGE_PARENT_UNVERIFIED');
  ensure(typeof caseId==='string'&&caseId.length>0&&caseId.length<=80,'STAGE_CASE_INVALID');
  const actual=await page.evaluate(()=>{
    const {documentInstanceId,revision}=window.webcad.api.getState().context;
    return {instance:documentInstanceId,revision};
  });
  const runId=parent?.receipt.runId??randomUUID();
  const instanceFingerprint=hash(runId+'/'+actual.instance);
  ensure(!parent||parent.receipt.instanceFingerprint===instanceFingerprint,'STAGE_INSTANCE_MISMATCH');
  ensure(Number.isSafeInteger(revision)&&revision===actual.revision&&(!parent||revision>parent.receipt.revision),'STAGE_REVISION_MISMATCH');
  const pageData=await readPage(page,{revision,instance:actual.instance});
  ensure(pageData.snapshot.bodies.length>0&&pageData.snapshot.bodies.every(b=>b.solidCount===1),'STAGE_BODY_NOT_SOLID');
  ensure(pageData.snapshot.operations.length>0,'STAGE_SOURCE_REQUIRED');
  ensure(typeof readback==='function'&&typeof review==='function','STAGE_CALLBACK_MISSING');
  await mkdir(root,{recursive:true});
  const candidate=await mkdtemp(join(root,'.stage-'));
  try{
    const verified={};
    for(const [kind,name] of Object.entries(artifacts)){
      const item=pageData.artifacts[kind], bytes=Buffer.from(item.base64,'base64'),sha256=hash(bytes);
      ensure(bytes.length>0&&(!item.sha256||item.sha256===sha256),'STAGE_ARTIFACT_INVALID');
      ensure(kind!=='step'||!parent||parent.receipt.artifacts.step.sha256!==sha256,'STAGE_ARTIFACT_UNCHANGED');
      await writeFile(join(candidate,name),bytes,{flag:'wx'});
      verified[kind]={sha256,bytes:bytes.length};
    }
    const cold=await readback({dir:candidate,artifacts:verified,snapshot:pageData.snapshot});

    const findings=await review({dir:candidate,live:pageData.snapshot,cold,stepSha256:verified.step.sha256});

    const receipt={schema:2,geometryHash:geometryHash(await readFile(join(candidate,artifacts.step))),runId,caseId,sequence:index+1,stage,units:'mm',instanceFingerprint,
      parentSha256:parent?.sha256??null,revision,snapshot:pageData.snapshot,parameters,artifacts:verified,
      cold,findings,outcome:'verified',at:new Date().toISOString()};
    validateReceipt(receipt,parent);
    for(const [kind,name] of Object.entries(artifacts)){
      ensure(hash(await readFile(join(candidate,name)))===verified[kind].sha256,'STAGE_ARTIFACT_INVALID');
    }
    const unchanged=await page.evaluate(({revision,instance})=>{
      const live=window.webcad.api.getState().context;
      return live.revision===revision&&live.documentInstanceId===instance;
    },actual);
    ensure(unchanged,'STAGE_REVISION_MISMATCH');
    const current=await readStageChain(root);
    ensure(current.length===index&&current.at(-1)?.sha256===parent?.sha256,'STAGE_CHAIN_CHANGED');
    await writeFile(join(candidate,'receipt.json'),JSON.stringify(receipt,null,2)+'\n',{flag:'wx'});
    // Publish a single directory only after all files and independent checks complete.
    const dir=stageDir(root,index);await rename(candidate,dir);
    return {receipt,dir};
  }catch(error){
    // Keep failure artifacts in the temporary directory for diagnosis. Absence of
    // a numbered receipt means the sequence cannot advance.
    error.candidateDirectory=candidate;throw error;
  }
}
