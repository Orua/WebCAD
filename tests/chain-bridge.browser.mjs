// Run protected-fair.test.mjs with WEBCAD_CHAIN_EVIDENCE first to produce
// the source project, then run this script against a local Vite build.
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {readFile} from 'node:fs/promises';
import {join} from 'node:path';
import {preview} from 'vite';
import {profile,saveEvidence} from './chain-bridge-helpers.mjs';

const require=createRequire(import.meta.url);
const {chromium}=require(process.env.E_PLAYWRIGHT_ROOT||'playwright');
const evidence=process.env.WEBCAD_CHAIN_EVIDENCE;
const port=Number(process.env.WEBCAD_CHAIN_PORT||18675);
const server=await preview({preview:{host:'127.0.0.1',port,strictPort:true}});
const errors=[];
let browser,page;
try{
  browser=await chromium.launch({channel:process.env.E_BROWSER_CHANNEL||'msedge',headless:true,args:['--enable-unsafe-swiftshader']});
  async function blank(){
    page=await browser.newPage({viewport:{width:1600,height:1000}});
    page.setDefaultTimeout(11000);
    page.on('pageerror',error=>errors.push(String(error)));
    await page.goto('http://127.0.0.1:'+port+'/');
    await page.waitForFunction(()=>window.webcad?.api?.getState()?.summary.kernelReady);
    await page.getByRole('tab',{name:'曲面',exact:true}).click();
    const info=await page.evaluate(()=>window.webcad.api.info());
    console.log('build',info.buildId);
    return info.buildId;
  }
  async function setView(x,y,height){
    const result=await page.evaluate(async([x,y,height])=>{
      const api=window.webcad.api;
      await api.setView({context:api.createRequestContext(),projection:'orthographic',
        selectionMode:'face',selectedIds:[],grid:false,anchorVisible:false,fit:false,
        camera:{position:[x,y,70],target:[x,y,0],up:[0,1,0],orthographicHeightMm:height}});
      return api.getState().view.camera;
    },[x,y,height]);
    assert.ok(Math.abs(result.orthographicHeightMm-height)<1e-5);
  }
  async function clickXY(x,y){
    const box=await page.locator('#viewport canvas').boundingBox();
    const camera=await page.evaluate(()=>window.webcad.api.getState().view.camera);
    const factor=box.height/camera.orthographicHeightMm;
    const px=box.x+box.width/2+factor*(x-camera.target[0]);
    const py=box.y+box.height/2-factor*(y-camera.target[1]);
    await page.mouse.move(px,py);
    await page.mouse.click(px,py);
  }
  const clickButton=(scope,name)=>scope.getByRole('button',{name,exact:true}).click();
  async function openTool(action){
    const tool=page.locator('.ribbon [data-action="'+action+'"]');
    if(!await tool.isVisible())await page.locator('.ribbon-more:has([data-action="'+action+'"]) summary').click();
    await tool.click();
  }
  const screen=name=>page.screenshot({path:join(evidence,name+'.png')});
  const dialog=op=>page.locator('[data-command-id="'+op+'"]').filter({has:page.locator('form')});
  const readReport=key=>page.evaluate(k=>window.webcad.api.getState().bodies.find(b=>b[k])?.[k],key);
  async function apply(form,key){
    await clickButton(form,'预览');
    await form.locator('.preview-hint').filter({hasText:/采样|控点/}).waitFor({state:'visible'});
    const text=await form.locator('.preview-hint').innerText();
    console.log(text);
    await form.locator('.preview-hint').evaluate(el=>el.scrollIntoView({block:'center'}));
    await screen(key+'-preview');
    await clickButton(form,'应用');
    await form.waitFor({state:'hidden'});
    await page.waitForFunction(k=>window.webcad.api.getState().bodies.some(b=>b[k]),key);
    await screen(key+'-committed');
    return {text,report:await readReport(key)};
  }
  const buildId=await blank();
  const initial=await page.evaluate(async profiles=>{
    const api=window.webcad.api;
    for(const params of profiles){
      await api.run({context:api.createRequestContext(),idempotencyKey:crypto.randomUUID(),steps:[
        {id:'profile',method:'add',args:{op:'sketchProfile',params,refs:[]}}]});
    }
    return api.getState().bodies.map(b=>({id:b.id,edges:b.edgeCount}));
  },[profile([[0,0],[4,0],[12,0],[12,-3],[0,-3]]),profile([[0,8],[3,8],[7,8],[12,8],[12,12],[0,12]])]);
  console.log('profiles',initial);
  assert.equal(initial.length,2);
  await setView(6,4,22);
  await openTool('surfaceBridge');
  const bridge=dialog('surfaceBridge');
  await bridge.locator('[name="bridgeMode"]').selectOption('chain');
  for(const [side,y,inner,xs] of [['一',0,-1.5,[2,8]],['二',8,10,[1.5,5,9.5]]]){
    await clickButton(bridge,'选第'+side+'侧边链');
    for(const x of xs)await clickXY(x,y);
    await clickButton(bridge,'选第'+side+'侧邻面');
    await clickXY(5,inner);
    console.log(await bridge.locator('.task-target').innerText());
  }
  for(const side of ['A','B'])await bridge.locator('[name="continuity'+side+'"]').selectOption('G2');
  const chain=await apply(bridge,'freeformReport');
  assert.equal(chain.report.kind,'chain-bridge');
  assert.equal(chain.report.segmentCount,4);
  assert.equal(chain.report.seamQuality.validSamples,561);
  assert.ok(chain.report.seamQuality.reached);
  saveEvidence('bridge-browser.json',{buildId,initial,chain,errors});
  await page.close();

  await blank();
  const data=await readFile(join(evidence,'double-source.webcad'));
  const loadSource=()=>page.evaluate(async base64=>{
    const api=window.webcad.api;
    const file=await api.files.register({name:'perforated.webcad',data:Uint8Array.from(atob(base64),v=>v.charCodeAt(0))});
    try{await api.files.open({context:api.createRequestContext(),resourceId:file.resourceId,unsaved:'fail'});}
    finally{await api.files.release({resourceId:file.resourceId});}
  },data.toString('base64'));
  await loadSource();
  await setView(10,10,28);
  await page.getByRole('tab',{name:'曲面',exact:true}).click();
  await openTool('surfaceSculpt');
  const sculpt=dialog('surfaceSculpt');
  await sculpt.locator('[name="strategy"]').selectOption('fair');
  await sculpt.locator('[name="boundedFairing"]').check();
  for(const [field,value] of Object.entries({amountMm:.045,influenceMm:5,fairStrength:.7,fairIterations:8}))
    await sculpt.locator('[name="'+field+'"]').fill(String(value));
  await clickXY(6,10);
  const standardPick=await page.evaluate(()=>window.webcad.api.getState().selection.topology?.point);
  console.log('standard display point',standardPick);
  const fair=await apply(sculpt,'surfaceSculptReport');
  assert.ok(fair.report.quality.improved&&fair.report.quality.maxDeviationMm<=.045);
  assert.equal(fair.report.quality.protectedBoundary.holeCount,2);
  assert.equal(fair.report.pick.method,'trimmed-face-ray');
  assert.ok(Math.abs(fair.report.sourcePointMm[2]-.42)<1e-4);
  const params=await page.evaluate(()=>window.webcad.api.getState().features.find(f=>f.op==='surfaceSculpt').params);
  assert.deepEqual(params.scope.pointMm,standardPick);
  await page.close();
  await blank();
  await loadSource();
  const receipt=await page.evaluate(async params=>{
    const api=window.webcad.api;
    const result=await api.run({context:api.createRequestContext(),idempotencyKey:crypto.randomUUID(),steps:[
      {id:'sculpt',method:'add',args:{op:'surfaceSculpt',params,refs:['base']}}]});
    return {status:result.status,revision:api.getState().context.revision,error:result.error};
  },params);
  const apiReport=await readReport('surfaceSculptReport');
  assert.ok(apiReport,JSON.stringify(receipt));
  assert.deepEqual(apiReport.pick,fair.report.pick);
  assert.deepEqual(apiReport.quality,fair.report.quality);
  console.log('ray',fair.report.pick,'same API measurement',receipt);
  saveEvidence('fair-browser.json',{buildId,standardPick,fair,params,apiReport,receipt,errors});
  assert.deepEqual(errors,[]);
  console.log('verified',chain.report.seamQuality.validSamples,fair.report.quality.maxDeviationMm);
}catch(error){
  if(page&&!page.isClosed()){
    console.log((await page.locator('body').innerText()).slice(-1900),errors);
    await page.screenshot({path:join(evidence,'browser-probe.png')});
  }
  throw error;
}finally{await browser?.close();await server.close();}
