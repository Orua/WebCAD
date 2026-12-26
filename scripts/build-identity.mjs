import {createHash} from 'node:crypto';
import {execFileSync} from 'node:child_process';
import {readdirSync,readFileSync,existsSync,lstatSync} from 'node:fs';
import {resolve} from 'node:path';

// Source inputs only. Generated discovery snapshots, reports, test outputs and
// timestamps must not change identity when the same source is rebuilt.
const inputs=['src','scripts','docs','skills','LICENSES','public','contracts','services','host',
  'cad-viewer/bindings','cad-viewer/wasm','cad-viewer/open-source-notices.html',
  'index.html','package.json','package-lock.json','vite.config.mjs','PROJECT.md',
  'vendor/replicad-opencascadejs/package.json','vendor/replicad-opencascadejs/README.md','vendor/replicad-opencascadejs/LICENSE'];
const generated=['public/automation','public/docs','public/llms.txt'];
// These ignored handoffs and standalone vendor demo do not participate in
// the application build. Never exclude ignored files generally: an ignored
// runtime module must fail the committed-source check.
const nonBuild=['docs/rounding-upgrade','docs/upgrade-backlog-20261018.md',
  'services/WebCADServices/AGENTS.md','services/WebCADServices/modules/LogoVector/samples/FrameworkConsole'];
const excluded=path=>[...generated,...nonBuild].some(prefix=>path===prefix||path.startsWith(prefix+'/'))||/(?:^|\/)__pycache__(?:\/|$)|\.pyc$/.test(path);

export function fingerprintBuildInputs(root){
  const paths=[];
  const visit=relative=>{
    if(excluded(relative)||!existsSync(resolve(root,relative)))return;
    const entry=lstatSync(resolve(root,relative));
    if(entry.isDirectory()){
      for(const child of readdirSync(resolve(root,relative),{withFileTypes:true})){
        if(child.isSymbolicLink())throw new Error(`Build input cannot be a symbolic link: ${relative}/${child.name}`);
        visit(relative+'/'+child.name);
      }
    }else if(entry.isFile())paths.push(relative);
    else throw new Error(`Unsupported build input: ${relative}`);
  };
  for(const input of inputs)visit(input);
  paths.sort();
  const hash=createHash('sha256');
  for(const path of paths){
    const bytes=readFileSync(resolve(root,path));
    hash.update(path+'\0'+bytes.length+'\0').update(bytes);
  }
  return {sourceHash:hash.digest('hex'),paths};
}

function git(root,args){
  return execFileSync('git',args,{cwd:root,encoding:'utf8',windowsHide:true,maxBuffer:32*1024*1024});
}

export function uncommittedInputs(root,paths=fingerprintBuildInputs(root).paths,{tests=false}={}){
  const scope=tests?[...inputs,'tests']:inputs;
  const tracked=new Set(git(root,['ls-tree','-rz','--name-only','HEAD','--',...scope]).split('\0'));
  // Compare content to HEAD, not only the index or stat cache. On Windows
  // generated LF files may have replaced CRLF checkouts without a Git diff.
  const diff=git(root,['-c','core.safecrlf=false','diff','--name-only','--no-renames','-z','HEAD','--',...scope]);
  const extra=tests?git(root,['ls-files','--others','--exclude-standard','-z','--','tests']):'';
  return [...new Set([...diff.split('\0'),...extra.split('\0'),...paths.filter(p=>!tracked.has(p))])]
    .filter(p=>p&&!excluded(p)).sort();
}

export function readBuildIdentity(root){
  const {sourceHash,paths}=fingerprintBuildInputs(root);
  const commit=git(root,['rev-parse','HEAD']).trim();
  const dirty=uncommittedInputs(root,paths).length>0;
  const edition=process.env.WEBCAD_EDITION||'integrated';
  if(!['public','integrated'].includes(edition))throw new Error('Invalid WebCAD edition');
  return {edition,buildId:`${commit}${edition==='public'?'-public':''}-src-${sourceHash.slice(0,16)}${dirty?'-working':''}`,commit,sourceHash,sourceFileCount:paths.length,dirty};
}

// A commit changes Git metadata, not the already-built source bytes.
export function assertBuildSourceIdentity(recorded,current){
 const expected=recorded&&`${recorded.commit}${recorded.edition==='public'?'-public':''}-src-${recorded.sourceHash?.slice(0,16)}${recorded.dirty?'-working':''}`;
 if(!recorded||!/^([a-f0-9]{40})$/.test(recorded.commit||'')||!/^[a-f0-9]{64}$/.test(recorded.sourceHash||'')||typeof recorded.dirty!=='boolean'||recorded.buildId!==expected||!['public','integrated'].includes(recorded.edition)||['sourceHash','sourceFileCount','edition'].some(k=>recorded[k]!==current[k]))throw Error('Build source fingerprint or recorded identity differs from current source');
 return recorded;
}
