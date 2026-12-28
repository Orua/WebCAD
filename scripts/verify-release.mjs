import {PUBLIC_EDITION, EDITION_CAPABILITIES} from '../src/edition.js';
import {assertPublicModules,verifyPublicOutput} from './edition-build.mjs';
import {verifyQuickModelPreviews} from './quick-model-preview-contracts.mjs';
import { readFile, readdir } from 'node:fs/promises';
import { resolve } from 'node:path';
import {readBuildIdentity,assertBuildSourceIdentity} from './build-identity.mjs';
import {verifyOpenSource} from './generate-open-source.mjs';
import {reportReleaseReview} from './report-release-review.mjs';
import {checkLicensePolicy} from './license-policy.mjs';
import { infoMetadata, getTool, readDocs } from '../src/page-api-docs.js';
import {assertAutomationParity} from '../src/automation-parity.js';
import {auditAgentInterfaces} from './agent-interface-audit.mjs';
import { listOperations } from '../src/operation-registry.js';
import { assertPlacementCoverage } from '../src/placement-policy.js';
import { UI_API_ROUTES } from '../src/ui-api-coverage.js';
import {createHash} from 'node:crypto';
import {gunzipSync} from 'node:zlib';
import {isDeepStrictEqual} from 'node:util';
import {AGENT_ONBOARDING} from '../src/agent-onboarding.js';
import {verifyOperationContracts} from './verify-operation-contracts.mjs';
import {spawnSync} from 'node:child_process';
import {unzipSync} from 'three/addons/libs/fflate.module.js';
import {assertAcceptedCapabilities} from './accepted-capabilities.mjs';

const root = resolve(import.meta.dirname, '..');
const json = async path => JSON.parse(await readFile(resolve(root, path), 'utf8'));
const outputDirectory=resolve(root,process.argv[2]||process.env.WEBCAD_DIST_DIR||'dist');
const outputJson=path=>json(resolve(outputDirectory,path));
// A requested scope is a constraint, never a way to select a different profile.
const configuredScope = process.env.WEBCAD_DISTRIBUTION_SCOPE;
const scope = process.argv[3] ?? configuredScope;
if (process.argv.length > 4 || (configuredScope !== undefined && scope !== configuredScope))
  throw Error('Unexpected arguments or conflicting distribution scopes');
if (scope !== undefined && !['public-web', 'integrated-web'].includes(scope))
  throw Error(`Invalid static distribution scope: ${scope}`);

const edition = await outputJson('edition.json');
const candidateEdition = edition.edition;
if (!['public', 'integrated'].includes(candidateEdition)) throw Error('Invalid candidate edition');
const candidateScope = candidateEdition + '-web';
if (scope !== undefined && scope !== candidateScope)
  throw Error(`Distribution scope mismatch: ${candidateEdition} requires ${candidateScope}, got ${scope}`);
if (process.env.WEBCAD_EDITION !== undefined && process.env.WEBCAD_EDITION !== candidateEdition)
  throw Error('Configured edition differs from candidate edition');

// Standalone verification with no build profile must load the actual runtime.
if (candidateEdition !== EDITION_CAPABILITIES.edition) {
  const child = spawnSync(process.execPath, [import.meta.filename, outputDirectory, ...process.argv.slice(3)], {
    cwd: root, env: {...process.env, WEBCAD_EDITION: candidateEdition}, stdio: 'inherit', windowsHide: true,
  });
  if (child.error) throw child.error;
  process.exit(child.status ?? 1);
}
const graph = await outputJson('build-modules.json');
if (graph.edition !== candidateEdition || !Array.isArray(graph.modules) || !Array.isArray(graph.emittedFiles))
  throw Error('Module inventory differs from candidate edition');
if (edition.schemaVersion !== 1 || edition.services !== EDITION_CAPABILITIES.servicesPolicy ||
    ['localPageApi', 'agentWorkspace', 'hostChannels'].some(key => edition[key] !== EDITION_CAPABILITIES[key]))
  throw Error('Invalid candidate capability manifest');
// Recheck the shipped helpers even when generated public/ files are absent
// from the checkout. A clean diagnostic cannot replace the full policy gate.
if (!PUBLIC_EDITION) {
  const review = reportReleaseReview(outputDirectory);
  const issues = [];
  if (review.differences.length) issues.push('Reviewed bytes changed: ' + review.differences.map(file => file.path).join(', '));
  if (review.inventoryMismatches.length) issues.push('Inventory mismatch: ' + review.inventoryMismatches.join(', '));
  if (issues.length) throw Error('Integrated helper review blocked. ' + issues.join('\n'));
}
const metadata = infoMetadata();
assertAutomationParity();
await auditAgentInterfaces(root);
assertAcceptedCapabilities();
const currentSourceIdentity=readBuildIdentity(root);
const [index, manifest, report] = await Promise.all([
  outputJson('automation/index.json'), outputJson('automation/manifest.json'),
  json(resolve(root,process.env.WEBCAD_BUILD_STAGING_DIR||'agent/output','API_REFERENCE_COVERAGE.json')),
]);
const buildIdentity=assertBuildSourceIdentity((await outputJson('open-source/manifest.json')).identity,currentSourceIdentity);
const {buildId}=buildIdentity;
if (edition.buildId !== buildId || !isDeepStrictEqual(index.metadata.edition, EDITION_CAPABILITIES))
  throw Error('Candidate edition or build ID differs from release artifacts');
assertPlacementCoverage();
await verifyOpenSource({root,outputDirectory});
await verifyQuickModelPreviews(outputDirectory);
const assets=resolve(outputDirectory,'assets');
const wasmAssets=(await readdir(assets)).filter(name=>/^replicad_single-[\w-]+\.wasm$/.test(name));
if(wasmAssets.length!==1)throw Error('Expected one released OpenCascade WASM asset');
const wasm=await readFile(resolve(assets,wasmAssets[0]));
const compressed=await readFile(resolve(assets,wasmAssets[0]+'.gzip.wasm'));
const kernelManifest=await json('vendor/replicad-opencascadejs/dist/build-manifest.json');
if(kernelManifest.occtVersion!=='8.0.1'||!kernelManifest.bindingAdded.includes('computeGeometry')||!kernelManifest.bindingAdded.includes('importIges')||
   kernelManifest.files['replicad_single.wasm'].sha256!==createHash('sha256').update(wasm).digest('hex'))
  throw Error('Rebuild the browser geometry kernel from the pinned sources before packaging');
if(edition.geometry!=='browser-worker')throw Error('Expected local geometry execution');
if(compressed.length>=wasm.length||!gunzipSync(compressed).equals(wasm))throw Error('Compressed OpenCascade WASM differs from the released kernel');
for (const [label, actual] of [['index', index.metadata], ['manifest', manifest], ['coverage', report]]) {
  for (const key of ['catalogHash', 'docsHash']) {
    if (actual[key] !== metadata[key]) throw new Error(`${label} ${key} differs from runtime`);
  }
}
if (manifest.version !== metadata.pageApiVersion || report.pageApiVersion !== metadata.pageApiVersion)
  throw new Error('Page API version differs across release artifacts');
if (index.metadata.buildId !== buildId || manifest.buildId !== buildId)
  throw new Error('Build ID differs across page and static discovery artifacts');
const html=await readFile(resolve(outputDirectory,'index.html'),'utf8');
const modulePath=html.match(/<script[^>]*\bsrc="([^"]+)"[^>]*>/)?.[1];
if(!modulePath)throw new Error('Built page has no entry module');
const entry=await readFile(resolve(outputDirectory,modulePath.replace(/^\.\//,'').replace(/^\//,'')),'utf8');
if(!entry.includes(buildId))throw new Error('Built page JavaScript does not contain the current source build identity');
const cards = new Map(index.cards.map(card => [card.id, card]));
for (const op of listOperations()) {
  const id = ['import', 'remove'].includes(op.id) ? (op.id === 'import' ? 'files.import' : 'feature.remove') : op.id;
  if(op.legacyOnly){
    const legacy=getTool({id:op.id});
    if(!legacy.legacyOnly||legacy.replacedBy!==op.replacedBy||!cards.has(op.replacedBy)||cards.has(op.id))throw new Error(`Legacy operation ${op.id} must remain addressable and expose only its replacement in new discovery`);
  }else if (!cards.has(id)||!cards.has(op.id)) throw new Error(`Operation ${op.id} has no discoverable card or route`);
  if (!report.operations.some(item => item.id === op.id && item.placementPolicy))
    throw new Error(`Operation ${op.id} absent from coverage`);
}
for (const [id, route] of Object.entries(UI_API_ROUTES)) {
  if (!report.uiRoutes.some(item => item.id === id)) throw new Error(`UI route ${id} absent from coverage`);
  for (const tool of route.tools) if (!cards.has(tool)) throw new Error(`UI route ${id} misses ${tool}`);
}
const expected = new Set(manifest.tools.map(item => item.id + '.json'));
const actual = (await readdir(resolve(outputDirectory, 'automation/tools'))).filter(name => name.endsWith('.json'));
if (actual.length !== expected.size || actual.some(name => !expected.has(name)))
  throw new Error('Stale or missing generated tool card');
for (const path of ['docs/USER-GUIDE.zh-CN.md', 'automation/frame-placement.js',
  'automation/hardware-practice.js',
  'automation/adjustable-hardware.js', 'automation/adjustable-hardware-guide.js',
  'automation/clevis-practice.js',
  'automation/quickstart.md', 'automation/knowledge.md', 'automation/tool-library.mjs',
  'llms.txt']) await readFile(resolve(outputDirectory, path));
if(!PUBLIC_EDITION){
const bootstrap=await outputJson('automation/agent-start.json');
if(bootstrap.pageApiVersion!==metadata.pageApiVersion||bootstrap.catalogHash!==metadata.catalogHash||bootstrap.docsHash!==metadata.docsHash)
  throw new Error('Agent entry differs from current page contracts');
for(const [key,value] of Object.entries(AGENT_ONBOARDING))if(JSON.stringify(bootstrap[key])!==JSON.stringify(value))throw new Error(`Agent entry ${key} differs from handshake`);
for(const path of [bootstrap.startUrl,bootstrap.bootstrapUrl,...Object.entries(bootstrap.localKit).filter(([key])=>key.endsWith('Url')).map(([,value])=>value)])
  await readFile(resolve(outputDirectory,path));
const kit=await outputJson('automation/agent-kit.json');
for(const file of [...kit.files,kit.installer]){
  if(typeof file.url!=='string'||file.url.includes('..')||file.url.startsWith('/')||file.url.includes(':'))throw new Error('Invalid agent kit URL');
  const bytes=await readFile(resolve(outputDirectory,'automation',file.url));
  if(file.sha256!==`sha256:${createHash('sha256').update(bytes).digest('hex')}`||file.sizeBytes!==bytes.length)throw new Error(`Agent kit file verification failed: ${file.url}`);
}
}else{
 assertPublicModules(graph.modules);
 await verifyPublicOutput(outputDirectory);
 for(const path of ['automation/install-agent.ps1','automation/agent-kit.json','automation/remote-agent.json']){
   try{await readFile(resolve(outputDirectory,path));}catch(error){if(error.code==='ENOENT')continue;throw error;}
   throw Error('Host software leaked into public build: '+path);
 }
}
// Contract and skill text changes must ship in the same complete knowledge ZIP.
const knowledgeManifest=await outputJson('automation/agent-knowledge.json');
for(const key of ['buildId','catalogHash','docsHash']){
  const expected=key==='buildId'?buildId:metadata[key];
  if(knowledgeManifest[key]!==expected)throw Error(`Knowledge package ${key} is stale`);
}
const digest=bytes=>'sha256:'+createHash('sha256').update(bytes).digest('hex');
const zipBytes=await readFile(resolve(outputDirectory,'automation',knowledgeManifest.archive.url));
if(zipBytes.length!==knowledgeManifest.archive.sizeBytes||digest(zipBytes)!==knowledgeManifest.archive.sha256)throw Error('Knowledge ZIP identity mismatch');
const unpacked=unzipSync(zipBytes);
if(Object.keys(unpacked).length!==knowledgeManifest.archive.files.length)throw Error('Knowledge ZIP file list mismatch');
for(const file of knowledgeManifest.archive.files){
  const archived=unpacked[file.name],published=await readFile(resolve(outputDirectory,'automation',file.name));
  if(!archived||archived.length!==file.sizeBytes||digest(archived)!==file.sha256||!Buffer.from(archived).equals(published))throw Error(`Stale knowledge ZIP member: ${file.name}`);
}
if(digest(Buffer.from(JSON.stringify(knowledgeManifest.archive.files)))!==knowledgeManifest.knowledgeVersion)throw Error('Knowledge version mismatch');
const skillSource=await readFile(resolve(root,'skills/webcad-page-api/SKILL.md'));
if(!Buffer.from(unpacked['webcad-page-api/SKILL.md']).equals(skillSource))throw Error('Knowledge ZIP skill differs from current source');
for(const [id,text] of Object.entries(index.docs)){
  let live='',cursor;do{const page=readDocs({docId:id,limitChars:16000,...(cursor?{cursor}:{})});live+=page.text;cursor=page.nextCursor;}while(cursor);
  if(text!==live)throw Error(`Stale knowledge doc: ${id}`);
}
const routes=await outputJson('automation/routes.json');
if(!isDeepStrictEqual(routes.routes,UI_API_ROUTES))throw new Error('Agent operation routes differ from UI API routes');
verifyOperationContracts();
for(const method of metadata.methods)if(!cards.get(method)?.contextPolicy)throw Error(`Missing method contextPolicy: ${method}`);
const contextTest=spawnSync(process.execPath,['--test','tests/page-context-policy.test.mjs'],{cwd:root,encoding:'utf8',windowsHide:true});if(contextTest.status!==0)throw Error('Runtime context policy check failed: '+contextTest.stdout+contextTest.stderr);
if (scope !== undefined) {
  checkLicensePolicy(root, outputDirectory, scope);
  console.log(`Distribution check passed for ${scope} (${buildId})`);
} else {
  const policy = await outputJson('open-source/distribution-policy.json');
  const result = policy.scopes.find(item => item.scope === candidateScope);
  console.log(`Distribution policy for ${candidateScope}: ${result?.allowed ? 'APPROVED' : 'BLOCKED'}. Run verify-public-release.mjs before publication.`);
}
console.log(`Release integrity gate passed: ${report.operations.length} operations, ${report.executeActions.length} actions, ${report.uiRoutes.length} UI routes; ${PUBLIC_EDITION?'public module/asset boundary':'agent entry and kit'} and operation contracts verified (distribution approval is separate)`);
