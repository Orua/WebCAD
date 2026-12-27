import assert from 'node:assert/strict';
import {mkdir, writeFile} from 'node:fs/promises';
import {createRequire} from 'node:module';
import {join} from 'node:path';
import {preflightDelivery, preflightPreview} from '../src/agent/delivery-preflight.js';

export async function launchDeliveryBrowser() {
  const {chromium} = createRequire(import.meta.url)(process.env.WEBCAD_PLAYWRIGHT_MODULE || 'playwright');
  return chromium.launch({channel:'msedge',headless:true,args:['--enable-unsafe-swiftshader']});
}

export async function openDeliveryPage(browser, url) {
  const context = await browser.newContext({viewport:{width:1440,height:900}, serviceWorkers:'block'});
  try {
    await context.route('**/*', route => new URL(route.request().url()).origin === new URL(url).origin ? route.continue() : route.abort());
    const page = await context.newPage();
    await page.goto(url, {waitUntil:'domcontentloaded', timeout:90000});
    await page.waitForFunction(() => window.webcad?.api?.getState({compact:true, fields:['summary']})?.summary?.kernelReady, null, {timeout:120000});
    return {page, close:()=>context.close(), api:browserPageApi(page)};
  } catch (error) {
    await context.close();
    throw error;
  }
}

export function browserPageApi(page) {
  const call = async (method,args) => {
    const response = await page.evaluate(async ({method,args}) => {
      const api = window.webcad.api;
      const [part, nested] = method.split('.');
      const target = nested ? api[part] : api;
      try {
        const result = await target[nested ?? part](args);
        return {result:result instanceof Uint8Array ? Array.from(result) : result};
      } catch ({code,message,path,result}) {return {error:{code,message,path,result}};}
    }, {method,args});
    if (response.error) throw Object.assign(new Error(response.error.message), response.error);
    return response.result;
  };
  const methods = ['info','connect','getState','getTool','getTools','getHistory','searchTools','readDocs','prepareOperation','prepareToolCall','run','submit','getBatchReceipt','getJob','cancelJob','awaitJob',
    'queryGeometry','measure','measureRelation','surfaceAnalysis','inspectConstraints','inspectDraft','prepareCageEdit','setView','selectRectangle','capture','execute'];
  const api = Object.fromEntries(methods.map(method => [method,args=>call(method,args)]));
  api.files = Object.fromEntries(['capabilities','save','export','read','open','register','confirmWritten','release'].map(method => [method,args=>call(`files.${method}`,args)]));
  return api;
}

export async function verifyDeliveryPreflight({api}) {
  const first = await api.info();
  const ready = await preflightDelivery(api, {expected:{buildId:first.buildId, pageApiVersion:first.pageApiVersion}, requiredTools:['preview.start','files.save','box','hole']});
  const wrong = await preflightDelivery(api, {expected:{buildId:'wrong-build'}, units:'inch', requiredTools:['heightfieldSculpt','fakeTool']});
  const card = await api.getTool({id:'box'});
  const args = {op:'box', opVersion:card.version, schemaHash:card.schemaHash, params:{width:20,depth:12,height:4}, refs:[]};
  const goodInput = await preflightPreview(api, {context:ready.context, args});
  const invalidInput = await preflightPreview(api, {context:ready.context, args:{...args,params:{...args.params,width:-4}}});
  const hole = await api.getTool({id:'hole'});
  const invalidReference = await preflightPreview(api, {context:ready.context, args:{op:'hole',opVersion:hole.version,schemaHash:hole.schemaHash,
    params:{radius:1,depth:8,x:0,y:0,z:-1,axis:'Z',direction:1}, refs:['missing-source']}});
  const state = await api.getState({compact:true, include:['summary'], fields:['summary']});
  const discovery = await api.getTools({ids:['inspectDraft','selectRectangle','capture','preview.start']});
  const search = await api.searchTools({query:'框选',limit:5});
  const actionPreflight = await api.prepareToolCall({context:ready.context,toolId:'selectRectangle',args:{rect:[0,0,1,1],mode:'crossing'}});
  const selection = await api.selectRectangle({context:ready.context,rect:[0,0,1,1],mode:'crossing'});
  const {dataUrl,...capture} = await api.capture({context:ready.context,maxWidth:320,format:'png',detail:'current'});
  const report = {ready, wrong, goodInput, invalidInput, invalidReference, state, discovery:discovery.items.map(({id,status})=>({id,status})),
    search:search.items.map(({id})=>id),actionPreflight, selection, capture:{...capture, png:dataUrl?.startsWith('data:image/png;base64,')}};
  return report;
}

if (process.argv[2] === '--preflight') {
  const output = process.env.WEBCAD_DELIVERY_OUTPUT;
  if (!output) throw Error('WEBCAD_DELIVERY_OUTPUT required');
  await mkdir(output,{recursive:true});
  const browser = await launchDeliveryBrowser();
  try {
    const fixture = await openDeliveryPage(browser, process.env.WEBCAD_TEST_URL ?? 'http://127.0.0.1:18678/');
    const report = await verifyDeliveryPreflight(fixture);
    await writeFile(join(output,'S6.1-browser.json'), JSON.stringify(report,null,2));
    assert.equal(report.ready.status,'ready', JSON.stringify(report.ready.issues));
    assert.equal(report.goodInput.status,'ready', JSON.stringify(report.goodInput.issues));
    assert.equal(report.wrong.status,'blocked');
    assert.equal(report.invalidInput.status,'blocked');
    assert.equal(report.invalidReference.status,'blocked');
    assert.deepEqual(report.invalidReference.issues[0].objects,['missing-source']);
    assert.equal(report.state.summary.featureCount,0);
    assert.equal(report.state.context.revision,report.ready.context.expectedRevision);
    assert.ok(report.discovery.every(card=>card.status==='read'));
    assert.ok(report.search.includes('selectRectangle'));
    assert.equal(report.actionPreflight.status,'prepared');
    assert.equal(report.selection.status,'read');
    assert.equal(report.capture.png,true);
    console.log(JSON.stringify({status:'PASS', identity:report.ready.identity, checks:11}));
  } finally {await browser.close();}
}
