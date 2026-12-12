// 打开 (open) always replaces the current document; 导入/插入 (insert) always adds into it.
// Nothing here chooses by file extension alone: the caller states the intent.
export const PROJECT_EXTENSIONS=Object.freeze(['webcad','json']);
export const MODEL_EXTENSIONS=Object.freeze(['step','stp','brep','brp','stl','mesh','sculta']);
export const INSERT_EXTENSIONS=Object.freeze([...MODEL_EXTENSIONS,'webcad']);
export const UNSAVED_MODES=Object.freeze(['fail','discard']);
const fail=(code,message,path)=>{throw Object.assign(new Error(message),{code,...(path?{path}:{})});};
export const extensionOf=name=>String(name||'').split('.').pop().toLowerCase();
export function classifyFile(name){const ext=extensionOf(name);return PROJECT_EXTENSIONS.includes(ext)?'project':MODEL_EXTENSIONS.includes(ext)?'model':['igs','iges'].includes(ext)?'iges':null;}

// Agent/API rule: replacing a document with unsaved edits needs an explicit decision.
export function assertReplacementAllowed({unsaved,dirty,action='open'}){
  const isNew=action==='new';
  if(!UNSAVED_MODES.includes(unsaved))fail('PARAM_SCHEMA_INVALID',isNew
    ? 'files.new 的 unsaved 须为 "fail" 或 "discard"（省略时视为 fail）。新建会替换当前设计。'
    : 'files.open 需要显式 unsaved:"fail"|"discard"；打开会替换当前设计，从不合并。要加入当前设计请用 files.import。','unsaved');
  if(dirty&&unsaved==='fail')fail('UNSAVED_REPLACEMENT',isNew
    ? '当前设计有未保存修改。files.save 只在页面内存生成文件，不会清除未保存标记；请 files.write 或 files.download 后 files.confirmWritten，或显式传 unsaved:"discard" 放弃修改后再新建。'
    : '当前设计有未保存修改；请先保存（save → write/download → confirmWritten），或显式传 unsaved:"discard" 放弃修改后再打开。');
}
export function assertOpenAllowed({unsaved,dirty}){return assertReplacementAllowed({unsaved,dirty,action:'open'});}
export function assertNewAllowed({unsaved,dirty}){return assertReplacementAllowed({unsaved:unsaved??'fail',dirty,action:'new'});}
export function assertInsertable(name){
  const kind=classifyFile(name);
  if(kind==='iges')fail('CAPABILITY_UNAVAILABLE','静态版不支持 IGES；请离线转换为 STEP / BREP。');
  if(!INSERT_EXTENSIONS.includes(extensionOf(name)))fail('FORMAT_UNSUPPORTED','请选择 WebCAD、STEP、BRep、STL、typed mesh 或 Sculta 原件。');
}
export function assertOpenable(name){
  const kind=classifyFile(name);
  if(kind==='iges')fail('CAPABILITY_UNAVAILABLE','静态版不支持 IGES；请离线转换为 STEP / BREP。');
  if(!kind)fail('FORMAT_UNSUPPORTED','请选择 .webcad 工程或 STEP/BREP/STL/Sculta 模型文件。');
}
// Drag-and-drop cannot express intent. Only an empty, clean document opens directly;
// otherwise the user chooses, and Cancel is the default.
export function dropDecision({files,documentEmpty,dirty}){
  const kinds=files.map(f=>classifyFile(f.name));
  if(!files.length||kinds.some(k=>!k||k==='iges'))return {mode:'reject',reason:'FORMAT_UNSUPPORTED'};
  const hasProject=kinds.includes('project');
  if(hasProject&&files.length>1)return {mode:'reject',reason:'ONE_PROJECT_ONLY'};
  if(documentEmpty&&!dirty&&files.length===1)return {mode:'open'};
  return {mode:'ask',choices:hasProject&&!INSERT_EXTENSIONS.includes(extensionOf(files[0].name))?['open','cancel']:files.length>1?['insert','cancel']:['open','insert','cancel'],defaultChoice:'cancel'};
}
export const FILE_MENU_LABELS=Object.freeze({open:'打开…（替换当前设计）',importAtFrame:'插入到当前设计…'});
