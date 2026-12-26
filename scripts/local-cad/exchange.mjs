import fs from 'node:fs/promises';
import path from 'node:path';
import {createHash} from 'node:crypto';

const digest=bytes=>createHash('sha256').update(bytes).digest('hex');
const problem=(code,message,details={})=>Object.assign(new Error(message),{code,...details});
const discovery=new Set(['getState','searchTools','getTool','getTools','readDocs','info']);
const inspection=new Set(['measure','measureRelation','surfaceAnalysis','queryGeometry','queryReferences',
  'inspectFit','inspectThickness','inspectDraft','inspectPrintability','workbench.read','workbench.status',
  'workbench.list','workbench.modelCapabilities','workbench.listDefinitions','workbench.readDefinition']);

async function transfer(page,req,state){
  const {revision,...identity}=state.context;
  const context={...identity,expectedRevision:revision};
  const {key}=req;
  const name=req.path?path.basename(req.path):req.name??'Model.brep';
  const suffix=path.extname(name).toLowerCase();
  const format=['.step','.stp'].includes(suffix)?'step':['.brep','.brp'].includes(suffix)?'brep':null;
  if(!format)throw problem('FORMAT_UNSUPPORTED','Use STEP or BRep');
  if(req.action==='pull'){
    if(!state.bodies.some(b=>b.id===req.id))throw problem('STALE_REFERENCE','Unknown current body');
    const out=await page.evaluate(async args=>{
      const files=window.webcad.api.files;
      let r;
      try{r=await files.export(args);}
      catch(e){return {error:{code:e.code??'EXPORT_FAILED',message:e.message,path:e.path}};}
      if(!r.resourceId)return {error:r.error};
      try{
        const bytes=await files.read({resourceId:r.resourceId,as:'bytes'});
        if(!(bytes instanceof Uint8Array))throw Error('Export read failed');
        const data=await new Promise((resolve,reject)=>{
          const reader=new FileReader();
          reader.onload=()=>resolve(reader.result.split(',')[1]);
          reader.onerror=()=>reject(reader.error);
          reader.readAsDataURL(new Blob([bytes]));
        });
        return {data,sha256:r.sha256};
      }finally{await files.release({resourceId:r.resourceId});}
    },{context,format,ids:[req.id]});
    if(out.error)return out;
    const bytes=Buffer.from(out.data,'base64');
    if(digest(bytes)!==out.sha256.replace(/^sha256:/,''))throw problem('CHECKSUM_MISMATCH','Export checksum mismatch');
    if(req.path)await fs.writeFile(req.path,bytes,{flag:'wx'});
    return {bytes:bytes.length,sha256:out.sha256,revision,...(!req.path?{data:out.data}:{})};
  }
  const update=req.action==='update';
  if(!update&&req.action!=='push')throw problem('UNKNOWN_ACTION','Unknown operation');
  if(update&&(!state.replace||!req.id||revision!==req.revision))
    throw problem('STALE_REFERENCE','Check the target import and current revision');
  if(update){
    const affectedFeatureIds=state.features.filter(f=>f.refs?.includes(req.id)).map(f=>f.id);
    if(affectedFeatureIds.length)throw problem('UNSAFE_LEGACY_REFERENCE',
      'Downstream features reference this import. Append a comparison or edit the downstream features.',
      {affectedFeatureIds,revision});
  }
  const bytes=req.path?await fs.readFile(req.path):Buffer.from(req.data,'base64');
  const hash=digest(bytes);
  if(!bytes.length||bytes.length>state.limits[format])throw problem('SIZE_LIMIT','Invalid model byte count');
  // Only a temporary byte buffer crosses the browser boundary. Each chunk
  // checks both the origin and the live page identity before being accepted.
  const bufferKey='__webcadUpload_'+key;
  let result;
  try{
    for(let offset=0;offset<bytes.length;offset+=524288){
      const ok=await page.evaluate(({context,bufferKey,data,offset,total})=>{
        if(location.origin!=='http://localhost'||!location.pathname.startsWith('/webcad/'))return false;
        const live=window.webcad.api.createRequestContext();
        if(Object.keys(context).some(k=>live[k]!==context[k]))return false;
        if(!offset)window[bufferKey]=new Uint8Array(total);
        window[bufferKey].set(Uint8Array.from(atob(data),c=>c.charCodeAt(0)),offset);
        return true;
      },{context,bufferKey,offset,total:bytes.length,data:bytes.subarray(offset,offset+524288).toString('base64')});
      if(!ok)throw problem('REVISION_CONFLICT','Document changed during transfer');
    }
    result=await page.evaluate(async({context,key,bufferKey,name,hash,id})=>{
      const api=window.webcad.api,files=api.files;
      const data=window[bufferKey];
      delete window[bufferKey];
      let input;
      try{input=await files.register({name,data});}
      catch(e){return {error:{code:e.code??'REGISTER_FAILED',message:e.message}};}
      if(!input.resourceId)return {error:input.error};
      try{
        if(input.sha256?.replace(/^sha256:/,'')!==hash)throw Error('Registered source checksum mismatch');
        const target=id?{replaceFeatureId:id}:
          {placement:{version:1,frame:{kind:'world'},sourceAnchor:{kind:'model-origin'}}};
        const r=await files.import({context,resourceId:input.resourceId,idempotencyKey:key,...target});
        if(r.status!=='committed')return {error:r.error??{code:r.status,message:'Check the current document before retrying'}};
        const item=r.inserted.objects[0];
        return {id:item?.id,replaced:r.inserted.replacedFeatureId,sha256:r.inserted.sourceSha256,
          revision:r.context.revision,bounds:item?.bounds,objects:r.inserted.objects};
      }catch(e){
        return {error:{code:e.code??'RECEIPT_UNKNOWN',message:e.message,path:e.path,
          affectedFeatureIds:e.affectedFeatureIds,details:e.details}};
      }finally{await files.release({resourceId:input.resourceId});}
    },{context,key,bufferKey,name,hash,id:update?req.id:null});
  }finally{
    await page.evaluate(k=>{delete window[k];},bufferKey).catch(()=>{});
  }
  if(result.error)return result;
  if(!result.id||hash!==result.sha256||(update&&result.replaced!==req.id))
    throw problem('RECEIPT_UNKNOWN','Unexpected import receipt. Inspect state before retrying.');
  const rendered=await page.waitForFunction(({instance,revision})=>{
    const f=window.webcad.api.getState().display?.rendered;
    return f?.documentInstanceId===instance&&f.revision===revision;
  },{instance:identity.documentInstanceId,revision:result.revision},{timeout:15000}).then(()=>true,()=>false);
  return {...result,status:'committed',instance:identity.documentInstanceId,bytes:bytes.length,key,rendered};
}

async function dispatch(req){
  const task=await useTaskSpace(req.space),page=task.page(req.page);
  const url=new URL(await page.url());
  if(url.origin!=='http://localhost'||!url.pathname.startsWith('/webcad/'))
    throw problem('WRONG_PAGE','Expected http://localhost/webcad/');
  const state=await page.evaluate(action=>{
    const api=window.webcad.api;
    const c=api.connect();
    const basic={context:c.context,ready:c.canExecute,blockers:c.blockers,version:c.pageApiVersion,buildId:c.buildId};
    if(['run','read','readMany','workbench'].includes(action))return basic;
    const caps=api.files.capabilities();
    const full=action==='state';
    const s=api.getState({compact:!full,include:full?['bodies','features','selection']:
      action==='update'?['features']:action==='pull'?['bodies']:['summary'],
      ...(full||action==='update'?{featureFields:['id','name','op','refs']}:{}),
      ...(full||action==='pull'?{bodyFields:full?['id','name','bounds','volume','solidCount']:['id']}:{} )});
    return {...basic,selection:s.selection,manualTask:c.manualTask??null,preview:s.previewInfo?.owner??null,
      limits:caps.typedByteBudgets,replace:caps.replaceExactSource,renderRevision:s.display?.rendered?.revision,
      bodies:s.bodies??[],features:s.features??[]};
  },req.action);
  req.sessionId=state.context.sessionId;
  const {revision,documentInstanceId}=state.context;
  if(req.instance&&req.instance!==documentInstanceId)
    throw problem('INSTANCE_MISMATCH','Document changed. Reconnect explicitly.');
  if(req.revision!=null&&req.revision!==revision)
    throw problem('REVISION_CONFLICT','Read current state before editing.',{revision});
  if(req.action==='state')return state;
  if(req.action==='read'||req.action==='readMany'){
    const many=req.action==='readMany';
    const requests=many?req.requests:[req];
    if(!Array.isArray(requests)||requests.length<1||requests.length>20)
      throw problem('PARAM_SCHEMA_INVALID','Expected 1–20 read requests');
    const queries=requests.map(({method,args={}})=>{
      if(!discovery.has(method)&&!inspection.has(method))throw problem('UNKNOWN_ACTION','Not an inspection method');
      const input={...args};
      if(inspection.has(method))input.context=state.context;
      if(method==='surfaceAnalysis'){
        if(input.mode==='clear')throw problem('UNKNOWN_ACTION','Display changes are not read-only');
        input.showInView=false;
      }
      return {method,args:input};
    });
    const receipt=await page.evaluate(async({queries,context})=>{
      const a=window.webcad.api;
      const {revision,...identity}=context;
      const valid=()=>{
        const live=a.createRequestContext();
        return live.expectedRevision===revision&&Object.keys(identity).every(k=>live[k]===identity[k]);
      };
      const items=[];
      for(const query of queries){
        if(!valid())break;
        items.push(await a.invoke(query));
      }
      if(items.length!==queries.length||!valid())
        return {error:{code:'REVISION_CONFLICT',message:'Document changed during read. Refresh state.'}};
      return {revision,items};
    },{queries,context:state.context});
    return many||receipt.error?receipt:receipt.items[0];
  }
  if(req.action==='workbench'){
    if(req.revision!==revision)throw problem('REVISION_CONFLICT','An explicit revision is required');
    if(!state.ready&&!['apply','cancel'].includes(req.method))
      throw problem('NOT_READY','Review the active task or preview first.',{blockers:state.blockers});
    if(!['importDefinition','putScript','setParameters','preview','apply','cancel'].includes(req.method))
      throw problem('UNKNOWN_ACTION','Invalid workbench operation');
    return page.evaluate(({method,args,context,key})=>{
      const a=window.webcad.api;
      a.getTool({id:method});
      const {revision,...identity}=context;
      return a.invoke({method,args:{...args,context:{...identity,expectedRevision:revision},idempotencyKey:key}});
    },{method:'workbench.'+req.method,args:req.args,context:state.context,key:req.key});
  }
  if(!state.ready)throw problem('NOT_READY','WebCAD is busy or blocked',{blockers:state.blockers});
  if(req.action==='run'){
    if(req.revision!==revision)throw problem('REVISION_CONFLICT','An explicit revision is required');
    return page.evaluate(async({steps,key,context})=>{
      const a=window.webcad.api;
      const ids=new Set(['run']);
      for(const step of steps)ids.add(step.method==='add'?step.args.op:step.method);
      for(const id of ids)a.getTool({id});
      let cursor;
      do{
        const page=a.readDocs({docId:'api.run',...(cursor?{cursor}:{})});
        if(!page.text||cursor&&cursor===page.nextCursor)throw Error('Cannot read api.run contract');
        cursor=page.nextCursor;
      }while(cursor);
      const {revision,...identity}=context;
      return a.run({steps,context:{...identity,expectedRevision:revision},idempotencyKey:key});
    },{context:state.context,key:req.key,steps:req.steps});
  }
  return transfer(page,req,state);
}

export async function exchange(req){
  let result;
  try{result=await dispatch(req);}
  catch(e){result={error:{code:e.code||'RECEIPT_UNKNOWN',message:e.message,revision:e.revision,blockers:e.blockers,affectedFeatureIds:e.affectedFeatureIds}};}
  if(result.error&&result.status!=='read')result={...result,error:{...result.error,key:req.key,runId:result.runId,revision:result.context?.revision??result.error.revision}};
  const json=JSON.stringify(result,(k,v)=>k==='sessionId'&&v===req.sessionId?undefined:v);
  console.log('WEBCAD:'+Buffer.from(json).toString('base64'));
}
