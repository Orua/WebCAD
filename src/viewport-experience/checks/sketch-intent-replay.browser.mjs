import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {createHash} from 'node:crypto';
import {mkdir, readFile, writeFile} from 'node:fs/promises';
import {join} from 'node:path';

const require=createRequire(import.meta.url);
const {chromium}=require(process.env.E_PLAYWRIGHT_ROOT||'playwright');
const url=process.env.E_APP_URL||'http://127.0.0.1:18672/';
const channel=process.env.E_BROWSER_CHANNEL||'msedge';
const evidence=process.env.E_EVIDENCE_DIR;
assert.ok(evidence,'E_EVIDENCE_DIR must identify a directory for the saved projects and measurements');
await mkdir(evidence,{recursive:true});

const depth=8, height=30, diameter=4, bevel=.8;
const upright=Math.SQRT1_2;
const cases=[
  {name:'flat',origin:[0,0,0],quaternion:[0,0,0,1],normal:[0,0,1],rotate:([x,y,z])=>[x,y,z]},
  {name:'rotated',origin:[2,3,7],quaternion:[upright,0,0,upright],normal:[0,-1,0],rotate:([x,y,z])=>[x,-z,y]},
].filter(item=>!process.env.E_SKETCH_CASE||item.name===process.env.E_SKETCH_CASE);
assert.ok(cases.length);
const dot=(a,b)=>a.reduce((sum,value,i)=>sum+value*b[i],0);
const close=(actual,expected,tolerance=1e-5)=>assert.ok(Math.abs(actual-expected)<=tolerance,`${actual} versus ${expected}`);
const pointClose=(actual,expected,tolerance)=>actual.forEach((value,i)=>close(value,expected[i],tolerance));
const world=(frame,local)=>frame.rotate(local).map((value,i)=>value+frame.origin[i]);
const nearVector=(a,b)=>a?.every((value,i)=>Math.abs(value-b[i])<1e-5);
const ok=(result,status)=>assert.equal(result.status,status,JSON.stringify(result));
const launch=()=>chromium.launch({channel,headless:true,args:['--enable-unsafe-swiftshader']});
const state=page=>page.evaluate(()=>window.webcad.api.getState({compact:true,include:['summary','features','bodies']}));
const draft=page=>page.evaluate(()=>window.webcad.api.getState({fields:['inspection']}).inspection.profile);
const screenshot=(page,name)=>page.screenshot({path:join(evidence,name+'.png')});
const button=(scope,name)=>scope.getByRole('button',{name,exact:true});
const documentDialog=page=>page.locator('[data-command-id=sketchProfile]').filter({has:page.locator('form')});

async function readyPage(browser,errors){
  const page=await browser.newPage({viewport:{width:1600,height:1000}});
  page.setDefaultTimeout(18000);
  page.on('pageerror',error=>errors.push(error.message));
  await page.goto(url);
  await page.waitForFunction(()=>window.webcad?.api?.getState()?.summary?.kernelReady);
  return page;
}

const execute=(page,action,args={})=>page.evaluate(async ({action,args})=>{
  const api=window.webcad.api;
  return api.execute({context:api.createRequestContext(),idempotencyKey:crypto.randomUUID(),action,args});
},{action,args});
const add=(page,op,params,refs)=>page.evaluate(async ({op,params,refs})=>{
  const api=window.webcad.api;
  const {version,schemaHash}=api.getTool({id:op});
  return api.execute({context:api.createRequestContext(),idempotencyKey:crypto.randomUUID(),
    action:'feature.add',args:{op,opVersion:version,schemaHash,params,refs}});
},{op,params,refs});
const geometry=(page,bodyId,kind)=>page.evaluate(({bodyId,kind})=>{
  const api=window.webcad.api;
  return api.queryGeometry({context:api.createRequestContext(),bodyId,kind,limit:50});
},{bodyId,kind});

async function cursorAt(page,svg,x,y,click=false){
  await svg.scrollIntoViewIfNeeded();
  const point=await svg.evaluate((node,[x,y])=>new DOMPoint(x,-y).matrixTransform(node.getScreenCTM()).toJSON(),[x,y]);
  await page.mouse.move(point.x,point.y);
  if(click)await page.mouse.click(point.x,point.y);
}

async function dimensions(dialog,lineNumber,width){
  await button(dialog,`${lineNumber}. 直线`).click();
  const length=dialog.getByRole('spinbutton',{name:'驱动长度 mm',exact:true});
  await length.fill(String(width));
  await button(dialog,'应用驱动长度').click();
}

async function drawRectangle(page,frame){
  if(frame.name!=='flat'){
    const changed=await execute(page,'reference.setWorkFrame',{origin:frame.origin,quaternion:frame.quaternion});
    assert.notEqual(changed.status,'failed',JSON.stringify(changed));
  }
  await page.getByRole('tab',{name:'路径',exact:true}).click();
  await button(page,'绘制轮廓').click();
  const dialog=documentDialog(page);
  const svg=dialog.getByRole('img',{name:'本任务轮廓平面绘图区'});
  const panel=dialog.getByRole('region',{name:'精确连线'});
  await button(dialog,'清空').click();
  await button(dialog,'连线工具').click();
  await cursorAt(page,svg,0,0,true);
  for(const {x,y,type} of [{x:40,y:.3,type:'horizontal'},{x:40.1,y:30,type:'vertical'},
    {x:0,y:30.2,type:'horizontal'},{x:0,y:0,type:'coincident'}]){
    await cursorAt(page,svg,x,y);
    for(let i=0;i<8;i++){
      if((await draft(page)).canvas.precision.relations.some(relation=>relation.type===type))break;
      await page.keyboard.press('Space');
    }
    const pointer=(await draft(page)).canvas.precision;
    assert.ok(pointer.relations.some(relation=>relation.type===type),JSON.stringify(pointer));
    await button(panel,'画线并接受约束').click();
  }
  const undimensioned=await draft(page);
  assert.equal(undimensioned.params.entities.length,4);
  assert.equal(undimensioned.constraintDiagnostics.underconstrained,true);
  assert.ok(undimensioned.params.constraints.some(relation=>relation.type==='coincident'));
  await dimensions(dialog,1,40);
  await dimensions(dialog,2,height);
  await button(dialog,'1. 直线').click();
  await button(dialog,'固定选中线起点').click();
  assert.equal((await draft(page)).constraintDiagnostics.degreesOfFreedom,0);
  await screenshot(page,`${frame.name}-sketch-40`);
  await button(dialog,'完成轮廓').click();
  await page.waitForFunction(()=>window.webcad.api.getState().features.some(feature=>feature.op==='sketchProfile'));
  const sketch=(await state(page)).features[0];
  assertSketch(sketch,frame,40);
  return sketch;
}

function assertSketch(sketch,frame,width,original){
  const {entities,loops,constraints}=sketch.params;
  assert.equal(entities.length,4);
  assert.ok(loops[0].edges.every(({entityId},i)=>entityId===entities[i].id));
  for(const [index,entity] of entities.entries()){
    assert.equal(entity.type,'line');
    pointClose(entity.endMm,entities[(index+1)%4].startMm);
    const delta=entity.endMm.map((value,i)=>value-entity.startMm[i]);
    close(Math.abs(delta[index%2]),index%2?height:width);
    close(delta[(index+1)%2],0);
  }
  pointClose(entities[0].startMm,[0,0]);
  pointClose(sketch.placement.frameSnapshot.origin,frame.origin);
  pointClose(sketch.placement.frameSnapshot.quaternion,frame.quaternion);
  if(original){
    assert.deepEqual(entities.map(item=>item.id),original.params.entities.map(item=>item.id));
    assert.deepEqual(constraints.map(item=>item.id),original.params.constraints.map(item=>item.id));
    assert.deepEqual(loops,original.params.loops);
  }
}

async function buildChain(page,frame,sketch){
  const extrude=await add(page,'profileExtrude',{operation:'newBody',extent:'distance',distanceMm:depth,direction:1},[sketch.id]);
  ok(extrude,'committed');
  const [plate]=extrude.createdBodyIds;
  const surfaces=await geometry(page,plate,'face');
  ok(surfaces,'read');
  const face=surfaces.items.find(item=>nearVector(item.normal,frame.normal)&&Math.abs(dot(item.center,frame.normal)-dot(world(frame,[0,0,depth]),frame.normal))<1e-5);
  assert.ok(face,JSON.stringify(surfaces.items));
  const hole=await add(page,'faceHole',{faceId:face.topologyId,point:world(frame,[8,8,depth]),radius:diameter/2,through:true},[plate]);
  ok(hole,'committed');
  const [drilled]=hole.createdBodyIds;
  const edges=await geometry(page,drilled,'edge');
  ok(edges,'read');
  const bevelCenter=world(frame,[20,0,depth]);
  const selected=edges.items.find(item=>item.geomType==='LINE'&&Math.abs(item.lengthMm-40)<1e-5&&nearVector(item.lengthMidpoint,bevelCenter));
  assert.ok(selected,JSON.stringify(edges.items));
  const chamfer=await add(page,'chamfer',{edgeIds:[selected.topologyId],distance:bevel},[drilled]);
  ok(chamfer,'committed');
  return {plate,drilled,finalId:chamfer.createdBodyIds[0],selectedEdgeId:selected.topologyId,selectedFaceId:face.topologyId};
}

function checkOwnership(features,chain){
  assert.equal(features.length,4);
  assert.deepEqual(features.map(item=>item.op),['sketchProfile','profileExtrude','faceHole','chamfer']);
  assert.deepEqual(features.map(item=>item.refs),[[],[features[0].id],[chain.plate],[chain.drilled]]);
  for(const [featureId,source,path] of [[chain.drilled,chain.plate,['faceId']],[chain.finalId,chain.drilled,['edgeIds',0]]]){
    const feature=features.find(item=>item.id===featureId);
    assert.equal(feature.topologyReferences.sourceFeatureId,source);
    const binding=feature.topologyReferences.bindings.find(item=>JSON.stringify(item.path)===JSON.stringify(path));
    assert.ok(binding,JSON.stringify(feature.topologyReferences));
    assert.equal(binding.selection.sourceFeatureId,source);
  }
}

async function inspectSolid(page,frame,id,width){
  const measure=await page.evaluate(bodyId=>{
    const api=window.webcad.api;
    return api.measure({context:api.createRequestContext(),kind:'body',bodyId});
  },id);
  ok(measure,'read');
  assert.equal(measure.solidCount,1);
  assert.ok(measure.volume>0);
  close(measure.volume,width*height*depth-Math.PI*(diameter/2)**2*depth-.5*bevel**2*width,1e-3);
  const spread=frame.name==='flat'?[width,height,depth]:[width,depth,height];
  pointClose(measure.bounds.max.map((value,i)=>value-measure.bounds.min[i]),spread);
  const faces=await geometry(page,id,'face'),edges=await geometry(page,id,'edge');
  ok(faces,'read');
  ok(edges,'read');
  const bores=faces.items.filter(item=>item.cylinder);
  assert.equal(bores.length,1);
  const {axis,radiusMm,origin}=bores[0].cylinder;
  close(radiusMm,diameter/2);
  close(Math.abs(dot(axis,frame.normal)),1);
  const holeCenter=world(frame,[8,8,0]);
  const along=dot(holeCenter.map((value,i)=>value-origin[i]),axis);
  pointClose(origin.map((value,i)=>value+along*axis[i]),holeCenter);
  const rims=edges.items.filter(item=>item.geomType==='CIRCLE'&&Math.abs(item.radiusMm-diameter/2)<1e-5);
  assert.equal(rims.length,2);
  const offsets=rims.map(rim=>dot(rim.center.map((value,i)=>value-holeCenter[i]),frame.normal)).sort((a,b)=>a-b);
  pointClose(offsets,[0,depth]);
  const holeLoops=faces.items.filter(item=>item.planar&&item.innerLoopCount===1);
  assert.equal(holeLoops.length,2);
  const bevelFaces=faces.items.filter(item=>item.planar&&nearVector(item.normal,frame.rotate([0,-upright,upright])));
  assert.equal(bevelFaces.length,1);
  close(bevelFaces[0].areaMm2,width*bevel*Math.SQRT2,1e-3);
  return {measure,bores,rims,bevelFaces,holeLoopCount:holeLoops.length};
}

async function editWidth(page,sketch,width){
  const feature=page.locator(`[data-feature-id="${sketch.id}"]`);
  if(!(await feature.isVisible()))await page.getByText('历史',{exact:true}).click();
  await feature.click();
  await button(page,'编辑轮廓').click();
  const dialog=documentDialog(page);
  await dimensions(dialog,1,width);
  const edited=await draft(page);
  assert.equal(edited.params.constraints.find(item=>item.type==='length'&&item.entityId===sketch.params.entities[0].id).lengthMm,width);
  await button(dialog,'应用轮廓修改').click();
  await page.waitForFunction(({id,width})=>window.webcad.api.getState().features.find(feature=>feature.id===id)
    ?.params.constraints?.some(item=>item.type==='length'&&item.lengthMm===width),{id:sketch.id,width});
}

async function save(page,name,mode){
  const result=await page.evaluate(async ({name,mode})=>{
    const api=window.webcad.api;
    const receipt=await api.files.save({context:api.createRequestContext(),name,mode});
    if(receipt.status!=='generated')return {receipt};
    const bytes=await api.files.read({resourceId:receipt.resourceId,as:'bytes'});
    return {receipt,bytes:[...bytes]};
  },{name,mode});
  ok(result.receipt,'generated');
  if(mode==='editable')assert.equal(result.receipt.report.saveMode,mode);
  else assert.notEqual(result.receipt.report?.saveMode,'recovery');
  const bytes=Buffer.from(result.bytes);
  const path=join(evidence,name);
  await writeFile(path,bytes);
  return {path,size:bytes.length,sha256:createHash('sha256').update(bytes).digest('hex')};
}

async function open(page,artifact){
  const bytes=[...await readFile(artifact.path)];
  const receipt=await page.evaluate(async bytes=>{
    const api=window.webcad.api;
    const resource=await api.files.register({name:'candidate.webcad',data:Uint8Array.from(bytes)});
    return api.files.open({context:api.createRequestContext(),resourceId:resource.resourceId,unsaved:'discard'});
  },bytes);
  assert.notEqual(receipt.status,'failed',JSON.stringify(receipt));
  return receipt;
}

for(const frame of cases){
  const errors=[];
  const browser=await launch();
  let chain,sketch,baseline,changed,undo,redo,editable,final,previous,identity;
  try{
    const page=await readyPage(browser,errors);
    identity=await page.evaluate(()=>window.webcad.api.info());
    sketch=await drawRectangle(page,frame);
    chain=await buildChain(page,frame,sketch);
    checkOwnership((await state(page)).features,chain);
    baseline=await inspectSolid(page,frame,chain.finalId,40);
    await screenshot(page,`${frame.name}-model-40`);
    await editWidth(page,sketch,46);
    previous=await state(page);
    assertSketch(previous.features[0],frame,46,sketch);
    checkOwnership(previous.features,chain);
    changed=await inspectSolid(page,frame,chain.finalId,46);
    await screenshot(page,`${frame.name}-model-46`);
    ok(await execute(page,'history.undo'),'committed');
    undo=await inspectSolid(page,frame,chain.finalId,40);
    assertSketch((await state(page)).features[0],frame,40,sketch);
    ok(await execute(page,'history.redo'),'committed');
    redo=await inspectSolid(page,frame,chain.finalId,46);
    assertSketch((await state(page)).features[0],frame,46,sketch);
    editable=await save(page,`${frame.name}-editable.webcad`,'editable');
    final=await save(page,`${frame.name}-final.webcad`,'final');
  }finally{
    await browser.close();
  }

  const cold=await launch();
  try{
    const page=await readyPage(cold,errors);
    const beforeOpen=await state(page);
    assert.equal(beforeOpen.features.length,0);
    const opened=await open(page,editable);
    const restored=await state(page);
    assert.notEqual(restored.context.sessionId,previous.context.sessionId);
    assert.notEqual(restored.context.documentInstanceId,previous.context.documentInstanceId);
    assertSketch(restored.features[0],frame,46,sketch);
    assert.deepEqual(restored.features[0].params,previous.features[0].params);
    checkOwnership(restored.features,chain);
    const reopened=await inspectSolid(page,frame,chain.finalId,46);
    await editWidth(page,sketch,43);
    assertSketch((await state(page)).features[0],frame,43,sketch);
    checkOwnership((await state(page)).features,chain);
    const editedAfterReopen=await inspectSolid(page,frame,chain.finalId,43);
    await screenshot(page,`${frame.name}-cold-reopen-edit-43`);
    const openedFinal=await open(page,final);
    const frozen=await state(page);
    assert.ok(frozen.features.every(item=>item.op==='import'));
    const frozenSolid=frozen.bodies.find(item=>item.solidCount===1);
    assert.ok(frozenSolid);
    const frozenGeometry=await inspectSolid(page,frame,frozenSolid.id,46);
    assert.deepEqual(errors,[]);
    const report={status:'PASS',identity,frame:frame.name,chain,original:sketch,edited:previous.features[0],
      editable,final,opened,openedFinal,baseline,changed,undo,redo,reopened,editedAfterReopen,frozenGeometry};
    await writeFile(join(evidence,`${frame.name}-result.json`),JSON.stringify(report,null,2));
    console.log(JSON.stringify({status:'PASS',frame:frame.name,volumesMm3:[baseline,changed,reopened,editedAfterReopen].map(item=>item.measure.volume),
      holes:reopened.bores.length,bevelFaces:reopened.bevelFaces.length,editable:editable.path,final:final.path}));
  }finally{
    await cold.close();
  }
}
