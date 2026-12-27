import {createRequire} from 'node:module';
import {mkdirSync,writeFileSync} from 'node:fs';
import {join} from 'node:path';
import assert from 'node:assert/strict';
import {preview} from 'vite';

const {chromium}=createRequire(import.meta.url)(process.env.WEBCAD_PLAYWRIGHT_MODULE||'playwright');
const out=process.env.WEBCAD_DETAIL_OUTPUT;
if(out)mkdirSync(out,{recursive:true});
const server=process.env.WEBCAD_TEST_URL?null:await preview({
  configFile:false,build:{outDir:process.env.WEBCAD_DIST_DIR||'dist'},
  preview:{host:'127.0.0.1',port:18674,strictPort:true}
});
let browser;
try{
  browser=await chromium.launch({channel:process.env.E_BROWSER_CHANNEL||'msedge',
    headless:true,args:['--enable-unsafe-swiftshader']});
  const page=await browser.newPage({viewport:{width:1520,height:980},deviceScaleFactor:1});
  const errors=[];
  const shot=name=>out&&page.screenshot({path:join(out,name+'.png')});
  page.on('pageerror',error=>errors.push(error.message));
  const field=name=>page.locator('[name="'+name+'"]:visible').last();
  const btn=name=>page.getByRole('button',{name,exact:true}).last();
  const state=()=>page.evaluate(()=>webcad.api.getState({include:['features','bodies','summary']}));
  async function flowerForm(target){
    await target.goto(process.env.WEBCAD_TEST_URL||'http://127.0.0.1:18674/');
    await target.waitForFunction(()=>{
      const summary=window.webcad?.api?.getState()?.summary;
      return summary?.kernelReady&&!summary.busy;
    },null,{timeout:45000});
    assert.equal(await target.evaluate(()=>webcad.api.getState({include:['features']}).features.length),0);
    await target.getByText('曲面',{exact:true}).first().click();
    await target.locator('summary[aria-label="曲面生成：更多工具"]').click();
    await target.locator('[data-action=subdBody]').click();
    await target.locator('[name=cageTemplate]:visible').last().selectOption('naturalFlower');
  }
  await flowerForm(page);
  const edition=await page.evaluate(async()=>await (await fetch('./edition.json')).json());
  await field('detailEnabled').check();
  await btn('添加花瓣调整').click();
  await field('petalIndex0').selectOption('2');
  await field('liftMm0').fill('0.5');
  await field('curlMm0').fill('0.18');
  await field('deflectMm0').fill('0.12');
  for (const key of ['bottom','centerHole','outline']) await field('protect_'+key).check();
  assert.match(await field('protect_bottom').locator('..').innerText(),/底面接触带/);
  await page.getByText(/底面保护仅检查接触带.*其余下侧.*整底/).last().waitFor();
  await shot('controls');
  await btn('预览').click();
  await page.getByText('预览已生成。',{exact:false}).first().waitFor({timeout:30000});
  assert.equal((await state()).features.length,0);
  await shot('preview');
  await btn('应用').click();
  await page.waitForFunction(()=>webcad.api.getState({include:['features']}).features.length===1,null,{timeout:30000});
  await page.locator('[data-action=fit]:visible').first().click();
  await shot('flower-25');
  const current=await state();
  const record=[current];
  const body=page.getByText('细分曲面体 1',{exact:true}).first();
  await body.click();
  const protection=page.locator('[data-detail-report]:visible').last();
  await protection.waitFor();
  assert.match(await protection.innerText(),/孔沿.*底面接触带.*外轮廓 XY.*最大偏移.*1.75–2.25.*最低 Z.*其余下侧.*未验证整底/);
  await shot('protection-report');
  await field('template_widthMm').fill('28');
  await btn('应用参数').click();
  const waitFeature=async(width,enabled)=>{
    await page.waitForFunction(([w,on])=>{
      const s=webcad.api.getState({include:['features','bodies']});
      return s.features[0]?.params?.cage.widthMm===w&&s.bodies[0]?.subdApproximation?.detailLayer?.enabled===on;
    },[width,enabled],{timeout:20000});
    record.push(await state());
  };
  await waitFeature(28,true);
  await shot('flower-28');
  if(!await field('detailEnabled').count())await body.click();
  await field('detailEnabled').uncheck();
  await btn('应用参数').click();
  await waitFeature(28,false);
  await shot('flower-28-disabled');
  await page.locator('.quick-history button[title^="撤销"]').first().click();
  await waitFeature(28,true);
  await shot('flower-28-undo');
  await page.locator('.quick-history button[title^="重做"]').first().click();
  await waitFeature(28,false);
  await page.locator('.quick-history button[title^="撤销"]').first().click();
  await waitFeature(28,true);
  if(!await field('detailEnabled').count())await body.click();
  await field('cageTemplate').selectOption('irregularFrame');
  await btn('应用参数').click();
  await page.getByText('操作未完成',{exact:true}).last().waitFor();
  await page.getByText(/花瓣引用已失效/).last().waitFor();
  await shot('stale-template');
  assert.deepEqual((await state()).features,record.at(-1).features);
  const samples=record.map(({context,features,bodies})=>{
    const {subdApproximation:report,bounds,volume}=bodies[0];
    const {cage,detailLayer}=features[0].params;
    assert.equal(report.conversionSummary.exactPatchCount,64);
    assert.ok(Math.abs(bounds.max[0]-bounds.min[0]-cage.widthMm)<.05);
    const protection=report.detailLayer.protection;
    if(detailLayer.enabled){
      assert.ok(protection.maxOffsetMm<=.02);
      assert.equal(protection.wholeUndersideVerified,false);
      const bottom=protection.regions.bottom,rest=protection.remainingUnderside;
      assert.equal(bottom.samples,2448);
      assert.equal(rest.samples,6528);
      for(const part of [bottom,rest]){
        assert.equal(part.samples,part.expectedSamples);
        assert.equal(part.missingSamples,0);
        assert.ok(part.complete);
      }
      assert.ok(bottom.maxOffsetMm<=.02&&bottom.envelopeOffsetMm<=.02);
      assert.ok(rest.maxOffsetMm>.02);
      assert.equal(rest.scope,'diagnostic-only');
    } else assert.equal(protection,undefined);
    assert.deepEqual(report.detailLayer.selectedPetals,[2]);
    return {revision:context.revision,params:features[0].params,volume,bounds,report:report.detailLayer};
  });
  assert.deepEqual(samples[1].params,samples[3].params);
  assert.deepEqual(samples[3].params,samples[5].params);
  assert.deepEqual(samples[2].params,samples[4].params);
  // Independently create the plain 28 mm form, without any layer history.
  const plain=await browser.newPage({viewport:{width:1520,height:980}});
  plain.on('pageerror',error=>errors.push(error.message));
  await flowerForm(plain);
  await plain.locator('[name=template_widthMm]:visible').last().fill('28');
  await plain.getByRole('button',{name:'应用',exact:true}).last().click();
  await plain.waitForFunction(()=>webcad.api.getState({include:['bodies']}).bodies.length===1,null,{timeout:30000});
  const baseline=await plain.evaluate(()=>{
    const {features,bodies}=webcad.api.getState({include:['features','bodies']});
    return {params:features[0].params,bounds:bodies[0].bounds,volume:bodies[0].volume};
  });
  assert.equal(baseline.params.detailLayer,undefined);
  assert.deepEqual(baseline.params.cage,samples[2].params.cage);
  assert.ok(baseline.volume>0);
  for(const disabled of [samples[2],samples[4]]){
    assert.deepEqual(disabled.bounds,baseline.bounds);
    assert.equal(disabled.volume,baseline.volume);
  }
  assert.deepEqual(errors,[]);
  console.log(edition.buildId,samples.map(s=>[s.revision,s.params.cage.widthMm,s.report.enabled]));
  if(out)writeFileSync(join(out,'browser.json'),JSON.stringify({buildId:edition.buildId,samples,baseline,errors},null,2));
}finally{
  await browser?.close();
  await server?.close();
}
