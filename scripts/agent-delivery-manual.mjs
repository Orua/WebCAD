import assert from 'node:assert/strict';
import {execFile} from 'node:child_process';
import {mkdir,readFile,writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {promisify} from 'node:util';
import {Quaternion,Vector3} from 'three';
import {launchDeliveryBrowser,openDeliveryPage} from './agent-delivery-browser.mjs';
import {openArtifact,saveReference,state,writeArtifact} from '../webcad-skills/benchmark/adapters/upgrade-page.mjs';
import {upgradeCases} from '../webcad-skills/benchmark/input/upgrade-cases.mjs';
import {sha256} from '../webcad-skills/benchmark/runner.mjs';

const env=process.env;
const output=env.WEBCAD_DELIVERY_OUTPUT;
const url=env.WEBCAD_TEST_URL??'http://127.0.0.1:18678/';
const oracle=fileURLToPath(new URL('../webcad-skills/benchmark/oracle/upgrade-check.py',import.meta.url));
const run=promisify(execFile);
const field=(page,name)=>page.locator(`[name="${name}"]:visible`).last();
const btn=(page,name)=>page.getByRole('button',{name,exact:true}).last();
const action=(page,name)=>page.locator(`[data-action="${name}"]:visible`).first();
const tab=(page,name)=>page.getByRole('tab',{name,exact:true}).click();
const shot=(page,output,name)=>page.screenshot({path:join(output,name+'.png')});
const settle=(page,op,count=1)=>page.waitForFunction(({op,count})=>window.webcad.api.getState({include:['features']}).features.filter(feature=>feature.op===op).length===count,{op,count},{timeout:60000});
async function previewAndApply(page,dir,name,applyLabel='应用'){
  await btn(page,'预览').click();
  await page.waitForFunction(()=>window.webcad.api.getState({compact:true}).preview?.active,null,{timeout:60000});
  await shot(page,dir,name+'-preview');
  await btn(page,applyLabel).click();
}

async function subdForm(page,caseId){
  await tab(page,'曲面');
  await page.locator('summary[aria-label="曲面生成：更多工具"]').click();
  await action(page,'subdBody').click();
  const preset={flower:'naturalFlower',moon:'crescentMoon',frame:'irregularFrame'}[caseId];
  await field(page,'cageTemplate').selectOption(preset);
  const dims={flower:{widthMm:25,lengthMm:25,thicknessMm:5.8},moon:{widthMm:19,lengthMm:25,thicknessMm:4.5},frame:{widthMm:35,lengthMm:25,sectionWidthMm:4,thicknessMm:4}}[caseId];
  for (const [key,value] of Object.entries(dims)) await field(page,'template_'+key).fill(String(value));
  const mode=field(page,'conversionMode');
  if (await mode.count()) await mode.selectOption(caseId==='moon'?'adaptiveStrict':'exactRegular');
}

async function hitWorld(fixture, point){
  const {api,page}=fixture;
  const {view}=await api.getState({compact:true,fields:['view']});
  const pose=view.experience.camera;
  const viewport=await page.locator('canvas:visible').first().boundingBox();
  const cameraPoint=new Vector3(...point).sub(new Vector3(...pose.position)).applyQuaternion(new Quaternion(...pose.orientation).invert());
  const span=pose.projection==='orthographic'?pose.orthographicHeightMm:2*Math.tan(pose.perspectiveFovDeg*Math.PI/360)*(-cameraPoint.z);
  await page.mouse.click(viewport.x+viewport.width/2+cameraPoint.x*viewport.height/span,viewport.y+viewport.height/2-cameraPoint.y*viewport.height/span);
}

async function modelWithUi(fixture,caseId,dir){
  const {api,page}=fixture;
  let reference,finalId,inspection;
  if (['flower','frame','moon'].includes(caseId)) {
    await subdForm(page,caseId);
    await previewAndApply(page,dir,'base');
    await settle(page,'subdBody');
    finalId=(await state(api)).features[0].id;
  }
  if (caseId==='flower') {
    reference=await saveReference(api,dir,'flower-baseline',finalId);
    await page.getByText((await state(api)).bodies.find(body=>body.id===finalId).name,{exact:true}).first().click();
    await field(page,'detailEnabled').check();
    await btn(page,'添加花瓣调整').click();
    await field(page,'petalIndex0').selectOption('2');
    for(const [key,value] of [['liftMm0','.50'],['curlMm0','.18'],['deflectMm0','.12']]) await field(page,key).fill(value);
    for(const key of ['bottom','centerHole','outline']) await field(page,'protect_'+key).check();
    await btn(page,'应用参数').click();
    await page.waitForFunction(()=>window.webcad.api.getState().features[0]?.params.detailLayer?.petals?.length===1,null,{timeout:60000});
  }
  if (caseId==='frame') {
    await page.getByText((await state(api)).bodies.find(body=>body.id===finalId).name,{exact:true}).first().click();
    await tab(page,'实体加工');
    await action(page,'hole').click();
    for(const [key,value] of [['radius','1.2'],['depth','10'],['x','0'],['y','10.5'],['z','-2']]) await field(page,key).fill(value);
    await field(page,'axis').selectOption('Z');
    await field(page,'direction').selectOption('1');
    await previewAndApply(page,dir,'drill','创建孔');
    await settle(page,'hole');
    finalId=(await state(api)).features.find(feature=>feature.op==='hole').id;
  }
  if (caseId==='moon') {
    const current=await state(api);
    const edges=await api.queryGeometry({context:current.requestContext,bodyId:finalId,kind:'edge',limit:100});
    let worst;
    for(let at=0;at<edges.items.length;at+=12){
      const analysis=await api.surfaceAnalysis({context:current.requestContext,bodyId:finalId,mode:'seams',
        edgeIds:edges.items.slice(at,at+12).map(item=>item.topologyId),samples:51,showInView:false});
      const point=analysis.continuity?.worstAngle;
      if(point&&(!worst||point.angleDeg>worst.angleDeg))worst=point;
    }
    assert.ok(worst);
    await api.surfaceAnalysis({context:current.requestContext,bodyId:finalId,mode:'seams',edgeIds:[worst.edgeId],samples:51});
    // The locator itself is a UI interaction, using the all-edge diagnostic
    // as its source because the ribbon currently selects one edge at a time.
    await page.locator('.file-menu > summary').click();
    await page.locator('[data-viewport-panel="display"]').click();
    const display=page.getByLabel('当前显示模式',{exact:true});
    await display.selectOption('product');
    const locate=btn(page,'定位最差接缝');
    await locate.click();
    assert.equal(await display.inputValue(),'inspect');
    const locator=(await api.getState({compact:true,fields:['view']})).view.experience.seamLocation;
    assert.equal(locator.active,true);
    await shot(page,dir,'moon-seam');
    await btn(page,'返回产品视图').click();
    assert.equal(await display.inputValue(),'product');
    inspection={worst,locator:locator.location,uiLocatorUsed:true,restoredProductView:true};
  }
  if (caseId==='rectangle') {
    const bytes=await readFile(env.WEBCAD_DELIVERY_RECTANGLE_SOURCE);
    assert.equal(sha256(bytes),upgradeCases.find(item=>item.id===caseId).source.sha256);
    await openArtifact(fixture,'rectangle-saved.webcad',bytes);
    const context=(await state(api)).requestContext;
    const history=await page.evaluate(()=>window.webcad.api.getHistory());
    const row=history.entries.find(item=>item.label==='倒角 1');
    assert.ok(row);
    assert.equal((await api.execute({context,action:'history.restore',idempotencyKey:'manual-restore-40',args:{stateId:row.id}})).status,'committed');
    const sketch=(await state(api)).features.find(feature=>feature.op==='sketchProfile');
    const item=page.locator(`[data-feature-id="${sketch.id}"]`);
    if (!(await item.isVisible())) await page.getByText('历史',{exact:true}).click();
    await item.click();
    await btn(page,'编辑轮廓').click();
    await btn(page,'1. 直线').click();
    await page.getByRole('spinbutton',{name:'驱动长度 mm',exact:true}).fill('46');
    await btn(page,'应用驱动长度').click();
    await shot(page,dir,'rectangle-width');
    await btn(page,'应用轮廓修改').click();
    await page.waitForFunction(()=>window.webcad.api.getState().features.find(feature=>feature.op==='sketchProfile')?.params.constraints?.some(item=>item.type==='length'&&item.lengthMm===46));
    finalId=(await state(api)).features.find(feature=>feature.op==='chamfer').id;
  }
  if (caseId==='fair') {
    const bytes=await readFile(env.WEBCAD_DELIVERY_FAIR_SOURCE);
    assert.equal(sha256(bytes),upgradeCases.find(item=>item.id===caseId).source.sha256);
    await openArtifact(fixture,'double-hole-source.webcad',bytes);
    const before=await state(api);
    reference=await saveReference(api,dir,'fair-baseline',before.bodies[0].id);
    await api.setView({context:before.requestContext,direction:'top',projection:'orthographic',fit:true});
    await tab(page,'曲面');
    await action(page,'surfaceSculpt').click();
    await field(page,'strategy').selectOption('fair');
    await field(page,'boundedFairing').check();
    for(const [key,value] of [['influenceMm','5'],['amountMm','.045'],['fairStrength','.7'],['fairIterations','8']]) await field(page,key).fill(value);
    await hitWorld(fixture,[6,10,.42000000952]);
    await previewAndApply(page,dir,'fair');
    await settle(page,'surfaceSculpt');
    finalId=(await state(api)).features.find(feature=>feature.op==='surfaceSculpt').id;
  }
  if (caseId!=='moon') await action(page,'fit').click();
  await shot(page,dir,caseId+'-ui');
  return {finalId,reference,inspection};
}

await mkdir(output,{recursive:true});
const browser=await launchDeliveryBrowser();
const results=[];
try {
  const cases=process.argv.slice(2).length?process.argv.slice(2):upgradeCases.map(item=>item.id);
  for(const caseId of cases){
    const dir=join(output,caseId);
    await mkdir(dir,{recursive:true});
    const fixture=await openDeliveryPage(browser,url);
    const report={caseId,path:'interactive modeling UI',buildId:(await fixture.api.info()).buildId};
    try {
      assert.equal(report.buildId,env.WEBCAD_DELIVERY_EXPECTED_BUILD);
      const {finalId,reference,inspection}=await modelWithUi(fixture,caseId,dir);
      const saved=await saveReference(fixture.api,dir,caseId,finalId);
      report.measurement=await fixture.api.measure({context:(await state(fixture.api)).requestContext,bodyId:finalId});
      report.inspection=inspection;
      const {stdout}=await run(env.WEBCAD_ORACLE_PYTHON,[oracle,caseId,saved.path,reference?.path??''],{timeout:120000});
      report.oracle=JSON.parse(stdout);
      report.status=report.oracle.status;
      for(const mode of ['editable','final']){
        const descriptor=await fixture.api.files.save({context:(await state(fixture.api)).requestContext,mode,name:`${caseId}-${mode}`});
        assert.equal(descriptor.status,'generated');
        const bytes=Uint8Array.from(await fixture.api.files.read({resourceId:descriptor.resourceId,as:'bytes'}));
        const written=await writeArtifact(dir,{descriptor,bytes});
        assert.equal(written.sha256,descriptor.sha256);
      }
    } catch(error){report.status='FAIL';report.error=error.message; await shot(fixture.page,dir,'failure').catch(()=>{});}
    finally {await fixture.close(); await writeFile(join(dir,'report.json'),JSON.stringify(report,null,2));}
    results.push({caseId,status:report.status,error:report.error});
    console.log(JSON.stringify(results.at(-1)));
  }
} finally {await browser.close();}
await writeFile(join(output,'summary.json'),JSON.stringify(results,null,2));
if(results.some(item=>item.status!=='PASS'))process.exitCode=1;
