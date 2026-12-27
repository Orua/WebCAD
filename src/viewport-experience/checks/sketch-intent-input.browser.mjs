import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {mkdir, writeFile} from 'node:fs/promises';
import {join} from 'node:path';

const require = createRequire(import.meta.url);
const {chromium} = require(process.env.E_PLAYWRIGHT_ROOT || 'playwright');
const url = process.env.E_APP_URL || 'http://127.0.0.1:18672/';
const channel = process.env.E_BROWSER_CHANNEL || 'msedge';
const evidence = process.env.E_EVIDENCE_DIR;
const browser = await chromium.launch({channel,headless:true,args:['--enable-unsafe-swiftshader']});
const errors = [];

try {
  const page = await browser.newPage({viewport:{width:1600,height:1000}});
  page.setDefaultTimeout(14000);
  page.on('pageerror',error=>errors.push(error.message));
  await page.goto(url);
  await page.waitForFunction(()=>window.webcad?.api?.getState()?.summary?.kernelReady);
  await page.getByRole('tab',{name:'路径',exact:true}).click();
  await page.getByRole('button',{name:'绘制轮廓',exact:true}).click();
  const dialog=page.locator('[data-command-id=sketchProfile]').filter({has:page.locator('form')});
  const svg=dialog.getByRole('img',{name:'本任务轮廓平面绘图区'});
  const panel=dialog.getByRole('region',{name:'精确连线'});
  const button=(name,scope=dialog)=>scope.getByRole('button',{name,exact:true});
  const select=()=>button('选择工具').click();
  const line=()=>button('连线工具').click();
  const draft=()=>page.evaluate(()=>window.webcad.api.getState({fields:['inspection']}).inspection.profile);
  const state=()=>page.evaluate(()=>window.webcad.api.getState());
  const screenshot=async name=>{
    if(evidence)await page.screenshot({path:join(evidence,name)});
  };
  if(evidence)await mkdir(evidence,{recursive:true});
  const move=async (x,y)=>{
    await svg.scrollIntoViewIfNeeded();
    const point=await svg.evaluate((svg,[x,y])=>new DOMPoint(x,-y).matrixTransform(svg.getScreenCTM()).toJSON(),[x,y]);
    await page.mouse.move(point.x,point.y,{steps:4});
    return point;
  };
  const click=async (x,y)=>{
    const point=await move(x,y);
    await page.mouse.click(point.x,point.y);
  };
  const accept=()=>button('画线并接受约束',panel).click();
  const relationTypes=async ()=>(await draft()).canvas.precision.relations.map(item=>item.type);
  const storedTypes=async ()=>(await draft()).params.constraints?.map(item=>item.type)??[];

  await button('清空').click();
  await button('输出线框').click();
  await line();
  await move(1,1);
  await page.mouse.down();
  await move(20,1.2);
  await page.mouse.up();
  const drag=(await draft()).canvas.precision;
  assert.equal(drag.awaitingDragDecision,true,JSON.stringify(drag));
  assert.ok(drag.relations.some(item=>item.type==='horizontal'));
  assert.equal((await draft()).params.entities.length,0);
  await screenshot('mouse-drag-candidate.png');
  await accept();
  assert.deepEqual(await storedTypes(),['horizontal']);
  assert.ok((await draft()).constraintDiagnostics.underconstrained);
  await button('撤销绘制').click();
  assert.equal((await draft()).params.entities.length,0);
  assert.deepEqual(await storedTypes(),[]);
  await button('重做绘制').click();
  assert.equal((await draft()).params.entities.length,1);
  assert.deepEqual(await storedTypes(),['horizontal']);
  await button('约束为水平').click();
  assert.match((await draft()).constraintMessage,/已存在相同约束/);
  assert.deepEqual(await storedTypes(),['horizontal']);

  await line();
  await click(20,1);
  await move(20.3,10);
  const cancelled=(await draft()).params;
  assert.ok((await relationTypes()).includes('vertical'));
  await page.keyboard.press('Escape');
  assert.equal((await draft()).canvas.precision.startMm,null);
  assert.deepEqual((await draft()).params,cancelled);
  await click(20,1);
  await move(20.3,10);
  await button('仅画线',panel).click();
  assert.equal((await draft()).params.entities.length,2);
  assert.deepEqual(await storedTypes(),['horizontal']);
  await page.keyboard.press('Escape');

  await button('清空').click();
  await dialog.getByRole('spinbutton',{name:'绘制吸附间距 mm'}).fill('.5');
  await line();
  await click(3,6);
  await click(3,15);
  await page.keyboard.press('Escape');
  await button('固定选中线起点').click();
  await button('新增外框').click();
  await click(25,6.5);
  await click(25,16);
  await page.keyboard.press('Escape');
  await select();
  await click(25,12);
  await button('固定选中线起点').click();
  const locked=(await draft()).params;
  assert.equal(locked.constraints.filter(item=>item.type==='fixPoint').length,2);
  await button('新增外框').click();
  await line();
  await click(3,6);
  await move(25,6.5);
  assert.deepEqual(await relationTypes(),['coincident','coincident','horizontal']);
  await accept();
  const rejected=await draft();
  assert.match(rejected.canvas.precision.error,/水平.*仅画线/);
  assert.deepEqual(rejected.params,locked);
  await screenshot('capture-conflict.png');
  await button('仅画线',panel).click();
  assert.equal((await draft()).params.entities.length,3);
  assert.deepEqual(await storedTypes(),['fixPoint','fixPoint']);
  await page.keyboard.press('Escape');
  await button('完成轮廓').click();
  await page.waitForFunction(()=>window.webcad.api.getState().features.some(feature=>feature.op==='sketchProfile'));
  const result=await state();
  assert.equal(result.features[0].params.entities.length,3);
  assert.equal(result.features[0].params.constraints.length,2);
  assert.equal(result.features[0].params.constraints[0].type,'fixPoint');
  assert.deepEqual(errors,[]);

  // Start from a fresh browser context for an independent circle tangency.
  const anglePage=await browser.newPage({viewport:{width:1600,height:1000}});
  anglePage.on('pageerror',error=>errors.push(error.message));
  await anglePage.goto(url);
  await anglePage.waitForFunction(()=>window.webcad?.api?.getState()?.summary?.kernelReady);
  await anglePage.getByRole('tab',{name:'路径',exact:true}).click();
  await anglePage.getByRole('button',{name:'绘制轮廓',exact:true}).click();
  const tangentDialog=anglePage.locator('[data-command-id=sketchProfile]').filter({has:anglePage.locator('form')});
  await button('清空',tangentDialog).click();
  await button('圆',tangentDialog).click();
  await button('输出线框',tangentDialog).click();
  await button('连线工具',tangentDialog).click();
  const tangentSvg=tangentDialog.getByRole('img',{name:'本任务轮廓平面绘图区'});
  const tangentMove=async (x,y,click=false)=>{
    const screen=await tangentSvg.evaluate((svg,[x,y])=>new DOMPoint(x,-y).matrixTransform(svg.getScreenCTM()).toJSON(),[x,y]);
    if(click)await anglePage.mouse.click(screen.x,screen.y);
    else await anglePage.mouse.move(screen.x,screen.y);
  };
  // Fit view of the circle covers ±12 mm. Starting near the diagonal allows
  // an exterior start while keeping both the start and contact in the canvas.
  const tangentDefinition=await tangentSvg.evaluate(svg=>svg.getAttribute('viewBox'));
  assert.ok(tangentDefinition);
  const start=[11,8];
  const radius=10, length=Math.hypot(...start);
  const angle=Math.atan2(start[1],start[0])+Math.acos(radius/length);
  const contact=[radius*Math.cos(angle),radius*Math.sin(angle)];
  await tangentMove(...start,true);
  await tangentMove(...contact);
  const angleDraft=()=>anglePage.evaluate(()=>window.webcad.api.getState({fields:['inspection']}).inspection.profile);
  for(let i=0;i<8&&!(await angleDraft()).canvas.precision.relations.some(item=>item.type==='tangent');i++){
    await anglePage.keyboard.press('Space');
  }
  const tangentCandidate=(await angleDraft()).canvas.precision;
  assert.ok(tangentCandidate.relations.some(item=>item.type==='tangent'),JSON.stringify(tangentCandidate));
  if(evidence)await anglePage.screenshot({path:join(evidence,'circle-tangent-candidate.png')});
  await button('画线并接受约束',tangentDialog).click();
  const tangentParams=(await angleDraft()).params;
  assert.deepEqual(tangentParams.constraints.map(item=>item.type),['tangent']);
  assert.equal(tangentParams.constraints[0].circleId,tangentParams.entities[0].id);
  assert.equal(tangentParams.constraints[0].lineId,tangentParams.entities[1].id);
  await button('完成轮廓',tangentDialog).click();
  await anglePage.waitForFunction(()=>window.webcad.api.getState().features.some(feature=>feature.params.constraints?.some(item=>item.type==='tangent')));
  assert.deepEqual(errors,[]);
  if(evidence)await writeFile(join(evidence,'S2.1-result.json'),JSON.stringify({
    channel,url,drag,rejected,committed:result.features[0],tangentCandidate,tangent:tangentParams,
  },null,2));
  console.log(JSON.stringify({status:'PASS',drag:true,escaped:true,undoRedo:true,duplicate:true,conflictFallback:true,tangent:true}));
} finally {
  await browser.close();
}
