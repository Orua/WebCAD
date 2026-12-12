import {unzipSync} from 'three/addons/libs/fflate.module.js';
import {binaryHash} from './contracts/operation-schema.js';

const stages=['parts','fit','sharp','trial','plain','detail'];
const older=['parts','fit','boundary','pilot','joined','final'];
const digest=data=>binaryHash(data).slice(7);
function requireEvidence(ok,reason){
  if(!ok)throw Object.assign(new Error(reason),{code:'ARTIFACT_CORRUPT'});
}
function json(bytes){
  requireEvidence(bytes?.length && bytes.length<=2*1024*1024,'回执缺失或过大。');
  try{return JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(bytes));}
  catch{requireEvidence(false,'无法读取阶段记录。');}
}
function summary(rows){
  return rows.slice(0,24).map(row=>JSON.stringify(row).slice(0,420));
}
// All names are opaque. Never follow a receipt's relative path on disk.
export function reviewStages(bytes,{decision='pending',note='',expectedChainHash}={},images){
  requireEvidence(bytes.length<=96*1024*1024,'压缩包超过 96 MiB。');
  let total=0,count=0;
  const seen=new Set();
  const files=unzipSync(bytes,{filter:entry=>{
    requireEvidence(!seen.has(entry.name)&&!entry.name.includes('..')&&!/[\\:]/.test(entry.name)&&
      !entry.name.startsWith('/')&&!['__proto__','constructor','prototype'].includes(entry.name),'压缩包路径无效或重复。');
    seen.add(entry.name);
    if(entry.name.endsWith('/'))return false;
    requireEvidence(++count<=120 && entry.originalSize<=64*1024*1024 &&
      (total+=entry.originalSize)<=160*1024*1024,'阶段证据超过文件数量或解包上限。');
    return true;
  }});
  const byHash=new Map(),receipts=[];
  for(const [name,data] of Object.entries(files)){
    const sha=digest(data);
    byHash.set(sha,data);
    if(/(?:^|\/)(receipt|0[1-6])\.json$/i.test(name))receipts.push({record:json(data),sha});
  }
  requireEvidence(receipts.length>=1&&receipts.length<=6,'请选择一个案例的阶段回执及对应文件。');
  const sequence=r=>r.schema===2?r.sequence:r.stage;
  receipts.sort((a,b)=>sequence(a.record)-sequence(b.record));
  const timeline=[],first=receipts[0].record,modern=first.schema===2;
  let parent=null,previous;
  function get(ref){
    const data=byHash.get(ref?.sha256);
    requireEvidence(data?.length>0&&(!modern||data.length===ref.bytes),'证据缺失、被替换或长度不符。');
    return data;
  }
  for(const {record:r,sha} of receipts){
    const i=timeline.length,stage=stages[i],views=[];
    requireEvidence(sequence(r)===i+1&&(r.schema===2)===modern&&
      (modern?r.parentSha256:r.previous_sha256)===parent,'工序跳步、顺序或父回执摘要错误。');
    const image=(ref,label)=>{
      const data=get(ref);
      requireEvidence([137,80,78,71,13,10,26,10].every((v,j)=>v===data[j]),'画面不是有效的 PNG 文件。');
      views.push({label,sha256:ref.sha256});images?.set(ref.sha256,data);
    };
    let solids,sections,protections,stepHash;
    if(modern){
      requireEvidence(r.stage===stage&&r.caseId&&r.caseId===first.caseId&&r.runId&&r.runId===first.runId&&
        r.instanceFingerprint&&r.instanceFingerprint===first.instanceFingerprint&&Number.isSafeInteger(r.revision)&&
        (!previous||r.revision>previous.revision),'工程实例或修订不连续。');
      const {artifacts,cold,findings}=r,step=get(artifacts?.step);
      stepHash=artifacts.step.sha256;
      const start=new TextDecoder('latin1').decode(step).indexOf('DATA;');
      requireEvidence(start>=0&&digest(step.subarray(start))===r.geometryHash&&r.geometryHash!==previous?.geometryHash,'STEP 几何未变或摘要不符。');
      get(artifacts.project);image(artifacts.image,'阶段画面');
      requireEvidence(r.outcome==='verified'&&cold?.verified===true&&cold.projectSha256===artifacts.project.sha256&&
        findings?.verified===true&&findings.stepSha256===stepHash&&findings.unresolved?.length===0,'未完成独立重开或有未解决的复核项。');
      requireEvidence(r.snapshot?.bodies?.every(b=>b.solidCount===1)&&r.snapshot.operations?.length,'快照缺少独立实体或建模历史。');
      solids=r.snapshot.bodies.length;
      if(i===1)requireEvidence(solids===previous.snapshot.bodies.length&&r.snapshot.bodies.every(b=>previous.snapshot.bodies.some(p=>p.id===b.id)),'摆位后对象身份变化。');
      sections=findings.sections;protections=findings.protections;
    }else{
      requireEvidence(r.name===older[i]&&r.valid===true&&r.geometry_outside_solids===false&&
        r.shell_closed?.length&&r.shell_closed.every(Boolean),'旧版阶段名称或闭壳验证无效。');
      get(r.step);stepHash=r.step.sha256;
      let measured;
      for(const ref of r.evidence){
        const data=get(ref);
        if(/verification\.json$/i.test(ref.file))measured=json(data);
        if(/\.png$/i.test(ref.file))image(ref,ref.file.split(/[\\/]/).at(-1).slice(-48));
      }
      requireEvidence(measured?.pass===true&&measured.sha256===stepHash&&measured.face===r.counts.face&&measured.solid===r.counts.solid,'实测记录与 STEP 或拓扑不一致。');
      solids=measured.solid;sections=measured.sections;
      protections=[{planeBack:measured.planeBack,dimensions:[measured.x_mm,measured.y_mm,measured.z_mm],maxPreserved:measured.maxPreserved}];
    }
    requireEvidence(views.length&&Array.isArray(sections)&&sections.length&&Array.isArray(protections)&&protections.length&&
      (i<2?solids>=2:solids===1),'阶段实体数不符或缺少画面、截面和保护位证据。');
    timeline.push({stage,solids,revision:r.revision,views,stepHash,sections:summary(sections),protections:summary(protections),
      note:String(r.note||r.findings?.note||'').slice(0,1000)});
    parent=sha;previous=r;
  }
  if(expectedChainHash&&expectedChainHash!==parent)throw Object.assign(new Error('阶段版本已变化，请重新审稿。'),{code:'STALE_REFERENCE'});
  const complete=timeline.length===6;
  // A historical chain has no independent project-reopen binding.
  const disposition=decision==='reject'?'rejected':!complete?'incomplete':!modern?'legacy-review':
    decision==='accept'&&note.trim()&&expectedChainHash===parent?'reviewed':'pending';
  return {timeline,complete,chainHash:parent,format:modern?'editable-v2':'legacy-step',disposition,
    note,manufacturing:'not-evaluated'};
}
