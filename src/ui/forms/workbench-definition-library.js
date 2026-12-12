export function createWorkbenchLibrary({element,button,call,write,loadInstances,currentInstance,setStatus}) {
  const root=element('details',{class:'stack workbench-library'});
  root.append(element('summary',{},'脚本定义库'));
  const search=element('input',{type:'search',placeholder:'名称、版本或编号','aria-label':'检索脚本定义'});
  const records=element('select',{'aria-label':'库中定义版本'});
  const file=element('input',{type:'file',accept:'.json,application/json','aria-label':'选择脚本定义包'});
  const version=element('input',{type:'text',value:'1',maxlength:80,'aria-label':'导出版本编号'});
  const versionRow=element('label',{class:'field'});versionRow.append(element('span',{},'导出版本'),version);
  const preview=element('p',{class:'report','aria-live':'polite'});
  let items=[], pending=null, upgrade=null, active=false, generation=0;

  async function refresh(){
    const at=++generation;
    const {items:found}=await call('listDefinitions',{query:search.value.trim()});
    if(at!==generation)return;
    items=found;
    records.replaceChildren(new Option('选择库中版本',''),...items.map((item,i)=>
      new Option(item.title+' · '+item.version,String(i))));
    toggle();
  }
  const toggle=()=>{
    const available=!!pending||records.value!=='';
    install.disabled=active||!available;
    diff.disabled=active||!available||!currentInstance();
    confirm.disabled=active||!upgrade;
    exportPack.disabled=active||!currentInstance();
  };
  async function run(action){
    if(active)return;
    active=true;toggle();
    try{await action();}catch(error){setStatus(error.message);}
    finally{active=false;toggle();}
  }
  async function readPack(){
    const record=items[Number(records.value)];
    if(pending)return pending;
    if(records.value===''||!record)throw Error('请先选择一个定义版本。');
    return (await call('readDefinition',{definitionId:record.definitionId,version:record.version})).pack;
  }
  const install=button('新建实例',()=>void run(async()=>{
    const pack=await readPack();
    const result=await write('importDefinition',{pack});
    await loadInstances(result.workbenchId);await refresh();
    setStatus('定义已安装。预览生成结果后再应用。');
  }),'secondary');
  const diff=button('预览版本差异',()=>void run(async()=>{
    const wb=currentInstance(),pack=await readPack();
    const r=await call('previewUpgrade',{workbenchId:wb,pack});
    const changes=r.diff?.changes??[];
    preview.textContent=(r.fromVersion||'当前')+' → '+r.toVersion+
      (changes.length?' · '+changes.map(c=>c.key||c.toKey||c.fromKey).filter(Boolean).join('、'):' · 字段兼容');
    upgrade=r.canApply?{workbenchId:wb,pack}:null;
    if(!upgrade)setStatus('此版本需要明确的参数迁移，请保留当前版本。');
  }),'secondary');
  const confirm=button('更新到所选版本',()=>void run(async()=>{
    if(!upgrade||currentInstance()!==upgrade.workbenchId)throw Error('请重新预览版本差异。');
    const r=await write('applyUpgrade',upgrade);
    upgrade=null;preview.textContent='';
    await loadInstances(r.workbenchId);await refresh();
    setStatus('新版本已写入。可预览后应用，或撤销版本调整。');
  }),'secondary');
  const exportPack=button('导出定义',()=>void run(async()=>{
    const {pack}=await call('exportDefinition',{workbenchId:currentInstance(),version:version.value.trim()});
    const url=URL.createObjectURL(new Blob([JSON.stringify(pack,null,2)],{type:'application/json'}));
    const link=document.createElement('a');link.href=url;link.download=pack.definitionId+'-'+pack.version+'.json';
    link.click();setTimeout(()=>URL.revokeObjectURL(url),1000);
  }),'secondary');
  search.addEventListener('input',()=>{upgrade=null;preview.textContent='';void refresh().catch(error=>setStatus(error.message));});
  records.addEventListener('change',()=>{pending=null;file.value='';upgrade=null;preview.textContent='';toggle();});
  file.addEventListener('change',()=>void run(async()=>{
    pending=null;upgrade=null;records.value='';preview.textContent='';
    const selected=file.files[0];
    if(!selected)return;
    if(selected.size>1024*1024)throw Error('脚本定义包最多 1 MiB。');
    pending=JSON.parse(await selected.text());
    preview.textContent=(typeof pending?.title==='string'?pending.title:'读取定义')+' · '+String(pending?.version||'');
  }));
  root.addEventListener('toggle',()=>{if(root.open)void refresh().catch(error=>setStatus(error.message));});
  const controls=element('div',{class:'dialog-footer wide'});controls.append(install,diff,confirm,exportPack);
  root.append(search,records,file,versionRow,controls,preview);toggle();
  return {root,selectionChanged(){upgrade=null;preview.textContent='';toggle();}};
}
