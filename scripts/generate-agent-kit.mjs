import {mkdir,readFile,copyFile,stat} from 'node:fs/promises';
import {writeGeneratedFile as writeFile} from './generated-file-write.mjs';
import {resolve,relative,dirname,isAbsolute} from 'node:path';
import {createHash} from 'node:crypto';
import {build} from 'esbuild';
import {TOOL_LABELS} from '../src/tool-labels.js';
import {UI_LAYOUT} from '../src/ui-layout.js';
import {getTool} from '../src/page-api-docs.js';

const sha256=bytes=>'sha256:'+createHash('sha256').update(bytes).digest('hex');
const json=value=>Buffer.from(JSON.stringify(value,null,2)+'\n','utf8');

/** Publish a finite installable skill package from the actual UI/API routes. */
export async function generateAgentKit({root,target,metadata,routes}){
  if(!root||!target||!metadata||!routes||typeof routes!=='object'||Array.isArray(routes))throw new TypeError('root, target, metadata and the actual UI_API_ROUTES object are required');
  const rootPath=resolve(root),targetPath=resolve(target);
  const routeIndex={schemaVersion:1,generatedFrom:'src/ui-api-coverage.js',pageApiVersion:metadata.pageApiVersion,buildId:metadata.buildId,catalogHash:metadata.catalogHash,docsHash:metadata.docsHash,
    routes:Object.fromEntries(Object.entries(routes).sort(([a],[b])=>a.localeCompare(b)).map(([action,route])=>[action,{...route}])),
    labels:Object.fromEntries(Object.entries(routes).map(([action,route])=>[action,[...new Set([TOOL_LABELS[action],UI_LAYOUT.shortLabels[action],...(route.tools||[]).map(id=>{const tool=getTool({id});return tool.label||tool.title;})].filter(Boolean))].join(' / ')]))};
  const sources=[['SKILL.md','skills/webcad-page-api/SKILL.md'],['references/connection.md','skills/webcad-page-api/references/connection.md'],['scripts/page-client.mjs','skills/webcad-page-api/scripts/page-client.mjs'],['scripts/knowledge-cache.mjs','skills/webcad-page-api/scripts/knowledge-cache.mjs'],['scripts/static-archive.mjs','skills/webcad-page-api/scripts/static-archive.mjs']];
  const outputs=[];
  // Expose reviewed host sources as inert UTF-8 strings. Never run them at import.
  const localCadSources=Object.fromEntries(await Promise.all(['webcad.py','exchange.mjs','demo.py'].map(async name=>
    [name,(await readFile(resolve(rootPath,'scripts/local-cad',name),'utf8')).replaceAll('\r\n','\n')])));
  // Existing installers and verified offline caches require exact file sets.
  // Ship both host modules through the same Node entry, keeping the optional
  // knowledge cache as a sibling and the page bundle free of filesystem code.
  const client=await build({
    absWorkingDir:rootPath,platform:'node',format:'esm',bundle:true,write:false,
    stdin:{resolveDir:rootPath,contents:[
      'export const localCadSources='+JSON.stringify(localCadSources)+';',
      "export * from './skills/webcad-page-api/scripts/page-client.mjs';",
      "export {stages,sealStage,readStageChain} from './scripts/local-cad/stage-evidence.mjs';",
    ].join('\n')},external:['./knowledge-cache.mjs'],
  });
  for(const [relativePath,source]of sources)outputs.push({relativePath,url:`webcad-page-api/${relativePath}`,
    bytes:relativePath==='scripts/page-client.mjs'?client.outputFiles[0].contents:await readFile(resolve(rootPath,source))});
  outputs.push({relativePath:'routes.json',url:'routes.json',bytes:json(routeIndex)});
  const installer={relativePath:'install-agent.ps1',url:'install-agent.ps1',bytes:await readFile(resolve(rootPath,'scripts/agent-kit/install-agent.ps1'))};
  const descriptor=({bytes,...file})=>({...file,sizeBytes:bytes.length,sha256:sha256(bytes)});
  const manifest={schemaVersion:1,id:'webcad-page-api',version:metadata.pageApiVersion,buildId:metadata.buildId,catalogHash:metadata.catalogHash,docsHash:metadata.docsHash,
    entrypoints:{browser:'agent-start.html',machine:'agent-start.json',routes:'routes.json',skill:'webcad-page-api/SKILL.md',client:'webcad-page-api/scripts/page-client.mjs',install:'install-agent.ps1'},
    stageEvidence:{module:'scripts/page-client.mjs',exports:['stages','readStageChain','sealStage'],docId:'api.stage-evidence',runtime:'node'},
    files:outputs.map(descriptor),installer:descriptor(installer),
    installation:{defaultDestination:'%USERPROFILE%/.codex/skills/webcad-page-api',explicitExecutionRequired:true,hashAlgorithm:'SHA-256',backupBeforeUpdate:true,backgroundService:false},
    cache:{optional:true,index:'index.json',library:'tool-library.mjs',scope:'static contracts only; live context, body IDs and topology are never reusable cache'}};
  const all=[...outputs,installer,{url:'agent-kit.json',bytes:json(manifest)}];
  // Sandboxed builds may supply a writable staging root for the backup.
  const backupParent=process.env.WEBCAD_BUILD_STAGING_DIR?resolve(process.env.WEBCAD_BUILD_STAGING_DIR,'kit-backups'):resolve(rootPath,'agent/backups');
  const backupRoot=resolve(backupParent,new Date().toISOString().replace(/[:.]/g,'-')+'-agent-kit-generated');
  for(const output of all){const destination=resolve(targetPath,output.url);await mkdir(dirname(destination),{recursive:true});try{if((await stat(destination)).isFile()){const rel=relative(rootPath,destination);if(rel.startsWith('..')||isAbsolute(rel))throw new Error('Generated target must be within root when replacing an existing package');const backup=resolve(backupRoot,rel);await mkdir(dirname(backup),{recursive:true});await copyFile(destination,backup);}}catch(error){if(error.code!=='ENOENT')throw error;}await writeFile(destination,output.bytes);}
  return manifest;
}
