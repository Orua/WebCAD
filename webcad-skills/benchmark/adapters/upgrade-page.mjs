import assert from 'node:assert/strict';
import {readFile,writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {createDeliverySession,finishDelivery} from '../../../src/agent/delivery-session.js';
import {preflightDelivery} from '../../../src/agent/delivery-preflight.js';
import {sha256} from '../runner.mjs';

export const state = api => api.getState({compact:true,include:['summary','features','bodies']});
const reportOptions = value => JSON.stringify(value).slice(0,1800);

export async function openArtifact({page,api}, name, bytes) {
  const data = Buffer.from(bytes).toString('base64');
  const resource = await page.evaluate(({name,data})=>window.webcad.api.files.register({name,data:Uint8Array.from(atob(data),char=>char.charCodeAt(0))}),{name,data});
  const context = (await state(api)).requestContext;
  const result = await api.files.open({context,resourceId:resource.resourceId,unsaved:'fail'});
  assert.equal(result.status,'committed',reportOptions(result));
  return result;
}

export async function writeArtifact(dir,{descriptor,bytes}) {
  const path = join(dir,descriptor.name);
  await writeFile(path,bytes);
  const written = await readFile(path);
  return {path,size:written.length,sha256:sha256(written)};
}

export async function saveReference(api, output, name, bodyId) {
  const context=(await state(api)).requestContext;
  const descriptor=await api.files.export({context,ids:[bodyId],format:'step',name});
  assert.equal(descriptor.status,'generated',reportOptions(descriptor));
  const bytes=Uint8Array.from(await api.files.read({resourceId:descriptor.resourceId,as:'bytes'}));
  const written=await writeArtifact(output,{descriptor,bytes});
  assert.equal(written.sha256,descriptor.sha256);
  return written;
}

function resultBody(current, id) {
  const body=current.bodies.find(body=>body.id===id);
  assert.ok(body,`Operation did not leave ${id} in the current document`);
  return body;
}

export async function modelUpgradeCase({fixture,caseInput,decision,source,output,observe}) {
  const {api}=fixture;
  if (caseInput.source) {
    const bytes=await readFile(source);
    assert.equal(sha256(bytes),caseInput.source.sha256,'Source fixture drifted');
    await openArtifact(fixture,`${caseInput.id}-source.webcad`,bytes);
  }
  const ready = await preflightDelivery(api,{requiredTools:['preview.start','preview.commit','files.save','files.export',...caseInput.tools]});
  await observe({kind:'preflight',ready});
  assert.equal(ready.status,'ready',reportOptions(ready.issues));
  const session=createDeliverySession(api,{context:ready.context});
  let reference=null;
  let finalId;
  const notes={};
  async function build(key,op,params,refs=[]) {
    const card=await api.getTool({id:op});
    return apply(key,{op,opVersion:card.version,schemaHash:card.schemaHash,params,refs});
  }
  async function apply(key,args) {
    const context=(await state(api)).requestContext;
    let preview=await session.preview({context,idempotencyKey:`${key}-preview`,args});
    if (preview.status==='unknown') {
      const original=await session.reconcile(`${key}-preview`,{wait:25000});
      preview={...original,result:original.receipt?.results?.[0]?.result};
    }
    await observe({kind:'preview',key,preview});
    assert.equal(preview.result?.status,'previewing',reportOptions(preview));
    let commit=await session.finishPreview({context,idempotencyKey:`${key}-commit`,previewKey:`${key}-preview`});
    if (commit.status==='unknown') {
      const original=await session.reconcile(`${key}-commit`,{wait:25000});
      commit={...original,result:original.receipt?.results?.[0]?.result};
    }
    await observe({kind:'commit',key,commit});
    assert.equal(commit.result?.status,'committed',reportOptions(commit));
    return commit.result.createdBodyIds?.[0] ?? commit.result.replacements?.[0]?.after ?? args.featureEdit?.featureId;
  }
  if (decision.create) finalId=await build('form','subdBody',decision.create);
  if (caseInput.id==='flower') {
    reference=await saveReference(api,output,'flower-original',finalId);
    finalId=await apply('curl',{featureEdit:{featureId:finalId,params:decision.edit}});
  }
  if (caseInput.id==='moon') {
    const context=(await state(api)).requestContext;
    const reports=[];
    const edgeIds=[];
    let cursor;
    do {
      const edges=await api.queryGeometry({context,bodyId:finalId,kind:'edge',limit:100,...(cursor ? {cursor} : {})});
      assert.equal(edges.status,'read',reportOptions(edges));
      edgeIds.push(...edges.items.map(item=>item.topologyId));
      cursor=edges.nextCursor;
    } while (cursor);
    for(let at=0;at<edgeIds.length;at+=12) {
      const report=await api.surfaceAnalysis({context,bodyId:finalId,mode:'seams',edgeIds:edgeIds.slice(at,at+12),samples:decision.seamSamples,showInView:false});
      assert.equal(report.status,'read',reportOptions(report));
      reports.push(report.continuity);
    }
    const worst = reports.map(item=>item.worstAngle ?? item.worst).filter(item=>Number.isFinite(item?.angleDeg)).sort((a,b)=>b.angleDeg-a.angleDeg)[0];
    assert.ok(worst?.pointMm?.length===3,reportOptions(reports[0]));
    const marked=await api.surfaceAnalysis({context,bodyId:finalId,mode:'seams',edgeIds:[worst.edgeId],samples:decision.seamSamples});
    assert.equal(marked.viewApplied,true,reportOptions(marked));
    const angleMarker=marked.samples.find(sample=>sample.pointMm?.every((value,i)=>Math.abs(value-worst.pointMm[i])<1e-8));
    assert.ok(angleMarker,'The view overlay does not include the worst normal-angle sample');
    const atProduct=await api.setView({context,experience:{action:'render',mode:'product'}});
    assert.equal(atProduct.status,'read');
    const located=await api.setView({context,experience:{action:'seamLocation',operation:'locate'}});
    assert.equal(located.status,'read');
    const diagnostic=(await api.getState({compact:true,fields:['view']})).view.experience.seamLocation;
    assert.equal(diagnostic.active,true);
    await saveCapture('moon-diagnostic-location');
    const returned=await api.setView({context,experience:{action:'seamLocation',operation:'return'}});
    assert.equal(returned.status,'read');
    const inspectMode=await api.setView({context,experience:{action:'render',mode:'inspect'}});
    assert.equal(inspectMode.status,'read');
    const {view}=await api.getState({compact:true,fields:['view']});
    const pose=view.camera;
    const target=worst.pointMm;
    const position=target.map((value,i)=>value+(pose.position[i]-pose.target[i])*.55);
    const focused=await api.setView({context,camera:{position,target,up:pose.up,
      ...(pose.orthographicHeightMm ? {orthographicHeightMm:pose.orthographicHeightMm*.55} : {})}});
    assert.equal(focused.status,'read');
    const centered=(await api.getState({compact:true,fields:['view']})).view.camera.target;
    assert.ok(centered.every((value,i)=>Math.abs(value-target[i])<1e-8));
    await saveCapture('moon-normal-angle-center');
    await api.setView({context,camera:pose});
    await api.setView({context,experience:{action:'render',mode:'product'}});
    async function saveCapture(name) {
      const capture=await api.capture({context,format:'png',detail:'current',maxWidth:1280});
      assert.equal(capture.status,'read');
      assert.match(capture.dataUrl,/^data:image\/png;base64,/);
      await writeFile(join(output,name+'.png'),Buffer.from(capture.dataUrl.split(',')[1],'base64'));
    }
    const draft=await api.inspectDraft({context,bodyId:finalId,pullDirection:decision.pullDirection,thresholdDeg:2,curveSamples:11});
    assert.equal(draft.status,'read',reportOptions(draft));
    assert.equal(draft.fullReleaseVerified,false,reportOptions(draft));
    assert.equal(draft.curved?.missingSamples,0,reportOptions(draft));
    assert.ok(draft.curved.counts.negative>0);
    notes.moon={reports,worst,normalAngleOverlay:{pointMm:angleMarker.pointMm,cameraTarget:centered},diagnosticLocator:diagnostic.location,draft};
  }
  if (caseInput.id==='frame') finalId=await build('drill','hole',decision.hole,[finalId]);
  if (caseInput.id==='rectangle') {
    const initial=await state(api), context=initial.requestContext;
    const history=await api.getHistory();
    const baseline=history.entries.filter(entry=>entry.label===decision.restoreHistoryLabel);
    assert.equal(baseline.length,1,reportOptions(history));
    const restored=await session.run({context,idempotencyKey:'restore-width',steps:[{id:'restore',method:'execute',args:{action:'history.restore',args:{stateId:baseline[0].id}}}]});
    await observe({kind:'restore',restored});
    assert.equal(restored.receipt?.results[0]?.result?.status,'committed',reportOptions(restored));
    const before=await state(api);
    const sketch=before.features.find(feature=>feature.op==='sketchProfile');
    const named=sketch.params.constraints.filter(constraint=>constraint.type==='length' && constraint.lengthMm===decision.restoreWidthMm);
    assert.equal(named.length,1);
    const constraints=sketch.params.constraints.map(item=>item.id===named[0].id?{...item,lengthMm:decision.replacementWidthMm}:item);
    await apply('resize',{featureEdit:{featureId:sketch.id,params:{constraints}}});
    const after=await state(api);
    assert.deepEqual(after.features.map(feature=>[feature.id,feature.refs]),before.features.map(feature=>[feature.id,feature.refs]));
    assert.deepEqual(after.features.filter(feature=>feature.id!==sketch.id).map(feature=>feature.params),before.features.filter(feature=>feature.id!==sketch.id).map(feature=>feature.params));
    finalId=after.features.find(feature=>feature.op==='chamfer').id;
    const inspection=await api.inspectConstraints({context:after.requestContext,bodyId:sketch.id});
    assert.equal(inspection.status,'read',reportOptions(inspection));
    notes.rectangle={inspection,before:before.features.map(({id,op,params,refs})=>({id,op,params,refs})),after:after.features.map(({id,op,params,refs})=>({id,op,params,refs}))};
  }
  if (caseInput.id==='fair') {
    const before=await state(api);
    const [body]=before.bodies;
    reference=await saveReference(api,output,'fair-original',body.id);
    const faces=await api.queryGeometry({context:before.requestContext,bodyId:body.id,kind:'face'});
    assert.equal(faces.items?.length,1,reportOptions(faces));
    finalId=await build('fair','surfaceSculpt',{...decision,faceId:faces.items[0].topologyId},[body.id]);
    const report=resultBody(await state(api),finalId).surfaceSculptReport;
    assert.equal(report.quality.improved,true,reportOptions(report));
    assert.equal(report.quality.protectedBoundary.holeCount,2);
    notes.fair=report;
  }
  const current=await state(api);
  return {current, finalId, reference, notes};
}

export async function exportUpgradeCase({fixture,caseInput,model,output,readback}) {
  const {api,page}=fixture;
  const {current,finalId,reference}=model;
  await page.screenshot({path:join(output,`${caseInput.id}.png`)});
  return finishDelivery(api,{context:current.requestContext,bodyIds:[finalId],name:caseInput.id,
    measure:async ({context})=>{
      const exact=await api.measure({context,bodyId:finalId});
      return {status:exact.status==='read'&&exact.solidCount===caseInput.target.solidCount?'PASS':'FAIL',exact};
    },
    writeArtifact:item=>writeArtifact(output,item),
    reopen:params=>readback({...params,caseInput,reference}),
  });
}
