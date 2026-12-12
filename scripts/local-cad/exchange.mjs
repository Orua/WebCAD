const fs = await import('node:fs/promises');
const path = await import('node:path');
const {createHash,randomUUID} = await import('node:crypto');
const req = JSON.parse(Buffer.from(new URL(import.meta.url).hash.slice(1),'base64url'));
const digest = bytes => createHash('sha256').update(bytes).digest('hex');

async function exchange() {
  const task = await taskSpace(req.space);
  const page = task.page(req.page);
  const url = new URL(await page.url());
  if (url.origin !== 'http://localhost' || !url.pathname.startsWith('/webcad/'))
    throw Error('Expected http://localhost/webcad/');
  const state = await page.evaluate(() => {
    const api = window.webcad.api;
    const c = api.connect({queries:['files.import','files.export']});
    const s = api.getState();
    return {context:s.context,selection:s.selection,ready:c.canExecute,blockers:c.blockers,
      replace:api.files.capabilities().replaceExactSource,
      bodies:s.bodies.map(({id,name,bounds})=>({id,name,bounds})),
      features:s.features.map(({id,name,op})=>({id,name,op}))};
  });
  if (req.instance && req.instance !== state.context.documentInstanceId)
    throw Error('Document changed. Reconnect explicitly.');
  if (req.action === 'state') {
    delete state.context.sessionId;
    return state;
  }
  const {revision,...identity} = state.context;
  const context = {...identity,expectedRevision:revision};
  if (!state.ready) throw Error(JSON.stringify(state.blockers));
  const suffix = path.extname(req.path).toLowerCase();
  const format = ['.stp','.step'].includes(suffix)?'step':['.brp','.brep'].includes(suffix)?'brep':null;
  if (!format) throw Error('Use STEP or BRep');
  const key = randomUUID();
  try {
    if (req.action === 'pull') {
      if (!state.bodies.some(b=>b.id===req.id)) throw Error('Unknown body');
      const out = await page.evaluate(async args => {
        const files = window.webcad.api.files;
        const r = await files.export(args);
        if (!r.resourceId) throw Error(JSON.stringify(r.error));
        try {
          const bytes = await files.read({resourceId:r.resourceId,as:'bytes'});
          if (!(bytes instanceof Uint8Array)) throw Error('Read failed');
          const data = await new Promise((resolve,reject)=>{
            const reader = new FileReader();
            reader.onload=()=>resolve(reader.result.split(',')[1]);
            reader.onerror=()=>reject(reader.error);
            reader.readAsDataURL(new Blob([bytes]));
          });
          return {data,sha256:r.sha256};
        } finally { await files.release({resourceId:r.resourceId}); }
      },{context,format,ids:[req.id]});
      const bytes=Buffer.from(out.data,'base64');
      if(digest(bytes)!==out.sha256.replace(/^sha256:/,'')) throw Error('Export checksum mismatch');
      await fs.writeFile(req.path,bytes,{flag:'wx'});
      return {bytes:bytes.length,sha256:out.sha256,revision};
    }
    const update = req.action === 'update';
    if (update && (!state.replace || !req.id || revision!==req.revision))
      throw Error('Replacement unavailable, target missing or revision changed. Inspect state.');
    if (!update && req.action!=='push') throw Error('Unknown action');
    const bytes = await fs.readFile(req.path);
    const result = await page.evaluate(async ({context,key,data,name,id})=>{
      const files = window.webcad.api.files;
      const input = await files.register({name,data:Uint8Array.from(atob(data),c=>c.charCodeAt(0))});
      if (!input.resourceId) throw Error(JSON.stringify(input.error));
      try {
        const target = id ? {replaceFeatureId:id} :
          {placement:{version:1,frame:{kind:'world'},sourceAnchor:{kind:'model-origin'}}};
        const r = await files.import({context,resourceId:input.resourceId,idempotencyKey:key,...target});
        if (r.status!=='committed') throw Error(JSON.stringify([r.status,r.error]));
        return {id:r.inserted.objects[0]?.id,replaced:r.inserted.replacedFeatureId,
          sha256:r.inserted.sourceSha256,revision:r.context.revision,bounds:r.inserted.objects[0]?.bounds};
      } catch (e) {
        return {error:[e.code,e.message].filter(Boolean).join(' ')};
      } finally { await files.release({resourceId:input.resourceId}); }
    },{context,key,data:bytes.toString('base64'),name:path.basename(req.path),id:update?req.id:null});
    if (result.error) throw Error(result.error);
    if (!result.id || digest(bytes)!==result.sha256 || (update && result.replaced!==req.id))
      throw Error('Unexpected committed receipt. Inspect state before retrying.');
    await page.waitForFunction(({instance,revision})=>{
      const frame=window.webcad.api.getState().display?.rendered;
      return frame?.documentInstanceId===instance && frame.revision>=revision;
    },{instance:identity.documentInstanceId,revision:result.revision},{timeout:15000})
      .catch(()=>{throw Error('Committed revision '+result.revision+' but render unconfirmed. Inspect state before retrying.');});
    return result;
  } catch (err) {
    throw Error(key+' '+err.message);
  }
}

function send(value) {
  console.log('WEBCAD:'+Buffer.from(JSON.stringify(value)).toString('base64'));
}
try { send(await exchange()); }
catch (err) { send({error:err.message}); }
