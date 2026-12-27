// Run against a dedicated loopback server with WEBCAD_TEST_URL and WEBCAD_DELIVERY_OUTPUT.
import assert from 'node:assert/strict';
import {mkdir,writeFile,readFile} from 'node:fs/promises';
import {join} from 'node:path';
import {launchDeliveryBrowser,openDeliveryPage} from './agent-delivery-browser.mjs';
import {openArtifact} from '../webcad-skills/benchmark/adapters/upgrade-page.mjs';

const url=process.env.WEBCAD_TEST_URL,out=process.env.WEBCAD_DELIVERY_OUTPUT;
assert.equal(new URL(url).hostname,'127.0.0.1');
await mkdir(out,{recursive:true});
const line={id:'source',type:'line',startMm:[-10,0],endMm:[10,0]};
const circle={id:'target',type:'circle',centerMm:[0,0],diameterMm:10,construction:true};
function wire(source,target){
  return {profileVersion:1,output:'wire',entities:[source,target],loops:[],regions:[],
    chains:[{id:'path',edges:[{entityId:source.id,reversed:false}]}]};
}
async function add(page,params,op='sketchProfile',refs=[]){
  return page.evaluate(async ({op,params,refs})=>{
    const api=window.webcad.api,{version,schemaHash}=api.getTool({id:op});
    return api.execute({context:api.createRequestContext(),idempotencyKey:crypto.randomUUID(),
      action:'feature.add',args:{op,opVersion:version,schemaHash,params,refs}});
  },{op,params,refs});
}
const draft=page=>page.evaluate(()=>window.webcad.api.getState({fields:['inspection']}).inspection.profile);
const button=(scope,name)=>scope.getByRole('button',{name,exact:true});
let browser=await launchDeliveryBrowser();
try{
  const {page,api}=await openDeliveryPage(browser,url);
  page.setDefaultTimeout(5500);
  const created=await add(page,wire(line,circle));
  assert.equal(created.status,'committed',JSON.stringify(created));
  const bodyId=created.createdBodyIds[0];
  const edit=await page.evaluate(bodyId=>{
    const api=window.webcad.api;
    return api.prepareProfileEdit({context:api.createRequestContext(),bodyId,mode:'trim',
      entityId:'source',targetId:'target',candidateId:'intersection-2'});
  },bodyId);
  assert.deepEqual(edit.profile.entities[0].endMm,[5,0]);
  const feature=page.locator('[data-feature-id="'+edit.sourceFeatureId+'"]');
  if(!await feature.isVisible())await page.getByText('历史',{exact:true}).click();
  await feature.click();
  await button(page,'编辑轮廓').click();
  const dialog=page.locator('[data-command-id=sketchProfile]').filter({has:page.locator('form')});
  await dialog.locator('[data-edit-mode=trim]').click();
  await dialog.getByLabel('选定交点',{exact:true}).selectOption('intersection-2');
  const selection=(await draft(page)).edit;
  console.log('selected',selection);
  const apply=button(dialog,'应用到轮廓草稿');
  await apply.hover();
  const preview=await dialog.locator('path[stroke="#cf493c"]').getAttribute('d');
  console.log('preview',preview);
  await page.screenshot({path:join(out,'trim.png')});
  await apply.click();
  const end=async()=>(await draft(page)).params.entities[0].endMm;
  console.log('applied',await end());
  assert.deepEqual(await end(),[5,0]);
  assert.equal(selection.selected,'intersection-2');
  assert.equal(preview,'M 10 0 L 5 0');
  await button(dialog,'撤销绘制').click();
  assert.deepEqual(await end(),[10,0]);
  await button(dialog,'重做绘制').click();
  assert.deepEqual(await end(),[5,0]);
  await button(dialog,'应用轮廓修改').click();
  await page.waitForFunction(()=>window.webcad.api.getState().features[0].params.entities[0].endMm[0]===5);
  const save=await api.files.save({context:(await api.getState()).requestContext,name:'trim.webcad',mode:'editable'});
  assert.equal(save.status,'generated');
  const path=join(out,'trim.webcad');
  await writeFile(path,Uint8Array.from(await api.files.read({resourceId:save.resourceId,as:'bytes'})));
  await browser.close();
  browser=await launchDeliveryBrowser();
  const cold=await openDeliveryPage(browser,url);
  await openArtifact(cold,'trim.webcad',await readFile(path));
  const state=await cold.api.getState();
  assert.deepEqual(state.features[0].params.entities[0].endMm,[5,0]);
  const geometry=await cold.api.queryGeometry({context:state.requestContext,bodyId:state.bodies[0].id,kind:'edge'});
  console.log('cold',JSON.stringify(geometry.items));
  assert.equal(geometry.items[0].lengthMm,15);
  const arc={id:'source',type:'arc3',startMm:[5,0],midMm:[0,5],endMm:[-5,0]};
  const axis={id:'target',type:'line',startMm:[0,-10],endMm:[0,10],construction:true};
  for(const [mode,n,expected] of [['trim',2,5*Math.PI/2],['extend',1,15*Math.PI/2]]){
    const added=await add(cold.page,wire(arc,axis));
    assert.equal(added.status,'committed');
    const id=added.createdBodyIds[0];
    const edited=await cold.page.evaluate(async ({mode,n,id})=>{
      const api=window.webcad.api;
      const input={context:api.createRequestContext(),bodyId:id,entityId:'source',targetId:'target',mode};
      const proposal=await api.prepareProfileEdit({...input,candidateId:'intersection-'+n});
      return api.execute({context:input.context,idempotencyKey:crypto.randomUUID(),action:'feature.edit',
        args:{featureId:proposal.sourceFeatureId,params:proposal.profile}});
    },{mode,n,id});
    assert.equal(edited.status,'committed',JSON.stringify(edited));
    const current=await cold.api.getState();
    const edges=await cold.api.queryGeometry({context:current.requestContext,bodyId:id,kind:'edge'});
    console.log(mode,JSON.stringify(edges.items));
    assert.ok(Math.abs(edges.items[0].lengthMm-expected)<1e-6);
  }
  const makeLine=async (startMm,endMm)=>{
    const result=await add(cold.page,wire({...line,startMm,endMm},circle));
    assert.equal(result.status,'committed',JSON.stringify(result));
    return result.createdBodyIds[0];
  };
  const rail=await makeLine([0,0],[20,0]),cut=await makeLine([5,0],[15,0]);
  const back=await makeLine([20,0],[3,0]),right=await makeLine([20,10],[20,0]);
  const e=refIndex=>({refIndex,edgeId:0});
  async function reject(op,params,refs,reason){
    const before=await cold.api.getState();
    const receipt=await add(cold.page,params,op,refs);
    console.log('rejected',op,JSON.stringify(receipt).slice(0,450));
    assert.equal(receipt.status,'failed');
    assert.match(JSON.stringify(receipt),reason);
    const after=await cold.api.getState();
    assert.equal(after.context.revision,before.context.revision);
    assert.deepEqual(after.features,before.features);
  }
  await reject('splitCurve',{source:e(0),cutters:[e(1)],positions:[],unit:'mm',check:'strict'},[rail,cut],/重叠/);
  const params={curves:[e(0),e(1)],check:'strict'};
  await reject('joinCurves',params,[rail,back],/重叠/);
  const joined=await add(cold.page,params,'joinCurves',[rail,right]);
  assert.equal(joined.status,'committed',JSON.stringify(joined));
  const joint=(await cold.api.getState()).bodies.find(b=>b.id===joined.createdBodyIds[0]).freeformReport.junctions[0];
  console.log('joint',joint);
  assert.equal(joint.angleDeg,90);
  assert.equal(joint.continuity,'G0');
  function polygon(points){
    const entities=points.map((startMm,i)=>({id:'e'+i,type:'line',startMm,endMm:points[(i+1)%points.length]}));
    return {profileVersion:1,output:'face',entities,chains:[],
      loops:[{id:'outer',edges:entities.map(({id})=>({entityId:id,reversed:false}))}],
      regions:[{id:'r',outerLoopId:'outer',holeLoopIds:[]}]};
  }
  await reject('sketchProfile',polygon([[0,0],[20,0],[10,0],[10,10],[0,10]]),[],/共线区间重叠/);
  await reject('sketchProfile',polygon([[0,0],[10,0],[5,5],[10,10],[0,10],[5,5]]),[],/非相邻/);
  const neck=polygon([[0,0],[10,0],[10,4],[16,4],[16,0],[26,0],[26,10],[16,10],[16,6],[10,6],[10,10],[0,10]]);
  const source=await add(cold.page,neck);
  assert.equal(source.status,'committed',JSON.stringify(source));
  const refs=source.createdBodyIds;
  const inspection=await cold.page.evaluate(bodyId=>{
    const api=window.webcad.api;
    return api.inspectProfile({context:api.createRequestContext(),bodyId});
  },refs[0]);
  console.log('inspection',JSON.stringify(inspection).slice(0,500));
  assert.equal(inspection.status,'clear');
  assert.equal(inspection.summary.canMakeFace,true);
  const inset={side:'inside',join:'intersection',output:'face',distanceMm:.5};
  for(const output of ['wire','face','band']){
    await reject('profileOffset',{...inset,output,distanceMm:1},refs,/窄颈坍缩/);
    await reject('profileOffset',{...inset,output,distanceMm:1.2},refs,/多片/);
  }
  const valid=await add(cold.page,inset,'profileOffset',refs);
  assert.equal(valid.status,'committed',JSON.stringify(valid));
  const faces=await cold.api.queryGeometry({context:(await cold.api.getState()).requestContext,bodyId:valid.createdBodyIds[0],kind:'face'});
  console.log('area',faces.items[0].areaMm2);
  assert.ok(Math.abs(faces.items[0].areaMm2-169)<1e-6);
  console.log('PASS',browser.version(),(await cold.api.info()).buildId);
}finally{await browser.close();}
