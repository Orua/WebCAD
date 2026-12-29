import test, {before} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import init from 'replicad-opencascadejs';
import {CadKernel} from '../src/cad-kernel.js';
import {bodyState} from '../src/body-state.js';
import {createCommandService} from '../src/command-service.js';
import {validateProject} from '../src/document-validation.js';
import {recordTimeline, restoreTimeline} from '../src/document-timeline.js';
import {applyReferenceUpdates} from '../src/apply-reference-updates.js';
import {assertHistoryEditSafe} from '../src/history-edit-safety.js';
import {getOperation, normalizeOperationParams, normalizeOperationPatch} from '../src/operation-registry.js';
import {decodeProject, encodeProjectV4} from '../src/project-container.js';
import {createReferenceSystem, resolvePlacement} from '../src/work-frame.js';
import {curveReader, distance, scope, tuple} from '../src/modeling/freeform/exact-input.js';

let oc;
before(async () => {
  oc = await init({wasmBinary:readFileSync(new URL('../node_modules/replicad-opencascadejs/dist/replicad_single.wasm',import.meta.url))});
});
const near = (a,b,tol=1e-5) => assert.ok(Math.abs(a-b)<=tol, a+' vs '+b);
const feature = (id, op, params, refs=[]) => ({id, op, params:normalizeOperationParams(op,params), refs});
const byId = (doc,id) => doc.features.find(f=>f.id===id);
const base = () => ({documentId:'surface-solve',version:4,imports:{},binaryAssets:{},features:[],referenceSystem:createReferenceSystem()});
const place = (f,origin,quaternion=[0,0,0,1]) => ({...f,semanticsVersion:2,placement:resolvePlacement({
  version:1,frame:{kind:'snapshot',origin,quaternion},sourceAnchor:{kind:'model-origin'}
},createReferenceSystem(),f.op,f.params)});
const grid = (us,vs,fn) => us.map(u=>vs.map(v=>fn(u,v)));
const polynomial = (u,v) => [18*u,12*v,3*u*u-2*v*v+u*v+.5*u**3];
const height = (i,j) => 1.6*(1-((i-4)/4)**2)*(1-((j-4)/4)**2);
function measuredGrid(){
  const uParameters=[0,.6/18,2.4/18,10/18,1],vParameters=[0,1/12,5/12,1];
  return {points:grid(uParameters,vParameters,polynomial),interpolation:'parameterCubic',tolerance:.001,uParameters,vParameters};
}
function calibratedGrid(){
  const axis=Array.from({length:9},(_,i)=>i);
  const points=grid(axis,axis,(i,j)=>[i*2,j*2,height(i,j)+(!i||!j||i===8||j===8?0:(i+j)%2?-.08:.08)]);
  points[4][4][2]=1.8;
  points[2][6][2]=.9;
  return {points,interpolation:'fairCubic',fairness:.1,tolerance:.15,lockedNodes:[[4,4],[2,6]]};
}
function wire(id,entity){
  return feature(id,'sketchProfile',{profileVersion:1,output:'wire',entities:[{id:'e',...entity}],
    loops:[],regions:[],chains:[{id:'path',edges:[{entityId:'e',reversed:false}]}]});
}
function sheet(id,y0,y1,z){
  const points=[[0,y0],[12,y0],[12,y1],[0,y1]];
  const entities=points.map((startMm,i)=>({id:'edge'+i,type:'line',startMm,endMm:points[(i+1)%4]}));
  return place(feature(id,'sketchProfile',{profileVersion:1,output:'face',entities,
    loops:[{id:'loop',edges:entities.map(e=>({entityId:e.id,reversed:false}))}],
    regions:[{id:'part',outerLoopId:'loop',holeLoopIds:[]}]}),[0,0,z]);
}
function sources(){
  const q=Math.SQRT1_2;
  return [
    ...[1,2,3].map((h,i)=>place(wire('arc'+i,{type:'arc3',startMm:[-6,0],midMm:[0,h],endMm:[6,0]}),[0,i*5,0],[q,0,0,q])),
    ...[-6,6].map((x,i)=>wire('line'+i,{type:'line',startMm:[x,0],endMm:[x,10]})),
    sheet('first',-4,0,0),sheet('second',8,12,1),
  ];
}

// Read the parameter direction of the actual edges, independent of wire order.
function rail(kernel,id,y){
  const {hold,close}=scope();
  try {
    const shape=kernel.activeShape(id);
    assert.equal(shape.faces.map(hold).length,1);
    const edges=shape.edges.map(hold).map((edge,edgeId)=>{
      const {at}=curveReader(edge,oc,hold);
      return {edgeId,start:at(0),end:at(1)};
    }).filter(e=>[e.start,e.end].every(p=>Math.abs(p[1]-y)<1e-7));
    assert.equal(edges.length,1);
    return {edgeId:edges[0].edgeId,backward:edges[0].start[0]>edges[0].end[0]};
  } finally { close(); }
}
async function buildHistory(kernel){
  const initial={...base(),features:sources()};
  validateProject(initial);
  const built=await kernel.rebuild(initial,{captureReferences:true});
  const refs=initial.features.slice(0,5).map(f=>f.id);
  for(const id of refs)assert.equal(bodyState(built.bodies.find(b=>b.id===id)).edgeCount,1);
  const a=rail(kernel,'first',0),b=rail(kernel,'second',8);
  const bridge=getOperation('variableBridge').normalExample.params;
  assert.deepEqual(bridge.midGuides,[[.237,9.156,4,.85],[.537,5.556,4,1.1],[.811,2.268,4,.35]]);
  bridge.edgeA.edgeId=a.edgeId;
  bridge.edgeB.edgeId=b.edgeId;
  bridge.reverse=a.backward!==b.backward;
  if(!a.backward)bridge.midGuides=bridge.midGuides.reverse().map(([t,...p])=>[1-t,...p]);
  const doc={...initial,features:[...initial.features,
    place(feature('A','fittedSurface',measuredGrid()),[25,3,7],[0,0,Math.SQRT1_2,Math.SQRT1_2]),
    feature('B','gordonSurface',getOperation('gordonSurface').normalExample.params,refs),
    feature('C','variableBridge',bridge,['first','second']),
    place(feature('D','fittedSurface',calibratedGrid()),[50,0,0]),
  ]};
  validateProject(doc);
  const result=await kernel.rebuild(doc,{captureReferences:true});
  const accepted=applyReferenceUpdates(doc,result.referenceUpdates);
  kernel.adoptHistorySignature(accepted);
  recordTimeline(initial,accepted);
  return {accepted,result};
}

function verify(kernel,doc,result){
  assert.equal(result.bodies.length,11);
  for(const id of ['A','B','C','D']){
    const body=bodyState(result.bodies.find(b=>b.id===id));
    assert.equal(body.faceCount,1);
    assert.equal(body.solidCount,0);
    const {hold,close}=scope();
    try {
      const shape=kernel.activeShape(id);
      assert.ok(hold(new oc.BRepCheck_Analyzer(shape.wrapped,true)).IsValid());
      const face=shape.faces.map(hold)[0];
      const surface=hold(new oc.BRepAdaptor_Surface(face.wrapped,true)),point=hold(new oc.gp_Pnt());
      const at=(u,v)=>{surface.D0(u,v,point);return tuple(point);};
      const r=body.freeformReport,p=byId(doc,id).params;
      assert.equal(r.kind,byId(doc,id).op);
      if(id==='A'){
        assert.equal(r.frame,'prePlacement');
        assert.equal(r.interpolation,'parameterCubic');
        assert.deepEqual(r.uParameters,p.uParameters);
        assert.deepEqual(r.vParameters,p.vParameters);
        assert.ok(r.minNormalizedJacobian>0&&r.maxCorrespondenceErrorMm<1e-5&&r.sampleCount>=1681);
        for(let i=0;i<=40;i++)for(let j=0;j<=40;j++){
          const [x,y,z]=polynomial(i/40,j/40);
          near(distance(at(i/40,j/40),[25-y,3+x,7+z]),0);
        }
      }else if(id==='B'){
        assert.equal(r.weightMode,'homogeneous');
        assert.ok(r.minWeight>0&&r.maxWeight>=r.minWeight&&r.samplesPerCurve>=129);
        assert.ok(r.uWorst.deviationMm<1e-5&&r.vWorst.deviationMm<1e-5);
        assert.equal(r.vStations.length,3);
        assert.equal(r.uStations.length,2);
        for(const [i,v] of r.vStations.entries()){
          const h=i+1,radius=[18.5,10,7.5][i];
          for(let j=0;j<=128;j++){
            const [x,y,z]=at(j/128,v);
            near(y,5*i);
            near(Math.hypot(x,z-h+radius),radius);
            if(j===64)near(z,h);
          }
        }
      }else if(id==='C'){
        const {controls,seamQuality}=r;
        assert.ok(seamQuality.reached&&seamQuality.edges.length===2);
        for(const e of seamQuality.edges)assert.ok(e.maxGapMm<=.001&&e.maxAngleDeg<=.1&&e.maxCurvatureDeltaPerMm<=.001);
        assert.ok(controls.foldSamples>=129*33&&controls.minSignedJacobian>0);
        assert.ok(controls.maxMidGuideErrorMm<=1e-5&&controls.maxEndDriftMm<=1e-5);
        for(const [i,[t,...target]] of p.midGuides.entries()){
          near(distance(at(t,.5),target),0);
          near(distance(controls.midGuides[i].pointMm,target),0);
        }
        for(const t of [0,1])near(at(t,.5)[2],.5);
      }else{
        assert.equal(r.interpolation,'fairCubic');
        assert.equal(r.lockedNodeCount,34);
        assert.ok(r.maxLockedErrorMm<1e-5);
        near(r.energyBefore,11.68155);
        near(r.energyAfter,3.21744252);
        near(r.maxCorrespondenceErrorMm,.09675834);
        let sum=0,n=0;
        for(let i=1;i<=7;i++)for(let j=1;j<=7;j++)if(Math.abs(i-4)+Math.abs(j-4)>1){
          sum+=(at(i/8,j/8)[2]-height(i,j))**2;
          n++;
        }
        assert.equal(n,44);
        near(Math.sqrt(sum/n),.0249061);
        near(distance(at(.5,.5),[58,8,1.8]),0);
        near(distance(at(.25,.75),[54,12,.9]),0);
      }
    } finally { close(); }
  }
}

test('four solves in editable history survive display reuse, cold V4 and local BRep checkpoints',async()=>{
  const kernel=new CadKernel(oc),cold=new CadKernel(oc),cached=new CadKernel(oc);
  try{
    const {accepted,result}=await buildHistory(kernel);
    verify(kernel,accepted,result);
    assert.deepEqual(byId(accepted,'D').params,calibratedGrid());
    const hot=await kernel.rebuild(accepted);
    assert.ok(hot.perFeatureMs.every(f=>f.reused));
    verify(kernel,accepted,hot);
    const loaded=await decodeProject(encodeProjectV4(accepted));
    validateProject(loaded);
    const reopened=await cold.rebuild(loaded,{headless:true});
    verify(cold,loaded,reopened);
    const baked=kernel.bakeProject(accepted,{thresholdMs:0});
    const restored=await decodeProject(encodeProjectV4(baked.document));
    validateProject(restored);
    const replay=await cached.rebuild(restored);
    for(const id of ['A','B','C','D'])assert.ok(replay.compiledReuse.includes(id),'checkpoint '+id);
    verify(cached,restored,replay);
    // Simulate a missing measurement and a damaged receipt. Trust neither
    // as an indication of successful verification of the accepted geometry.
    delete byId(restored,'D').compiledCheckpoint.reports;
    byId(restored,'C').compiledCheckpoint.reports.reports.freeformReport.controls.maxMidGuideErrorMm=4;
    const repaired=await cached.rebuild(restored);
    assert.deepEqual(repaired.compiledInvalidated,['C','D']);
    verify(cached,restored,repaired);
  }finally{kernel.dispose();cold.dispose();cached.dispose();}
});

test('upstream support edit rebuilds the referenced bridge, V4 history restores both states',async()=>{
  const kernel=new CadKernel(oc),reader=new CadKernel(oc);
  try{
    const {accepted}=await buildHistory(kernel);
    for(const id of ['B','C'])assert.ok(byId(accepted,id).topologyReferences,'captured '+id);
    const original=accepted.timeline.entries.at(-1).id;
    const changed=structuredClone(accepted);
    byId(changed,'first').params=sheet('first',-5,0,0).params;
    assertHistoryEditSafe(accepted,changed);
    const edited=await kernel.rebuild(changed,{captureReferences:true});
    assert.deepEqual(edited.perFeatureMs.filter(row=>!row.reused).map(row=>row.featureId),['first','C']);
    const next=applyReferenceUpdates(changed,edited.referenceUpdates);
    verify(kernel,next,edited);
    byId(next,'C').params=structuredClone(byId(next,'C').params);
    byId(next,'C').params.midGuides[1][3]=1.05;
    const final=await kernel.rebuild(next);
    verify(kernel,next,final);
    recordTimeline(accepted,next);
    const loaded=await decodeProject(encodeProjectV4(next));
    validateProject(loaded);
    for(const [step,z,area] of [[original,1.1,48],[loaded.timeline.entries.at(-1).id,1.05,60]]){
      const state=restoreTimeline(loaded,step);
      const rebuilt=await reader.rebuild(state);
      verify(reader,state,rebuilt);
      near(rebuilt.bodies.find(b=>b.id==='first').area,area);
      near(rebuilt.bodies.find(b=>b.id==='C').freeformReport.controls.midGuides[1].pointMm[2],z);
    }
  }finally{kernel.dispose();reader.dispose();}
});

test('failed candidates never replace the committed face or its sampled report',async()=>{
  const kernel=new CadKernel(oc);
  try{
    const {accepted,result}=await buildHistory(kernel);
    const uParameters=[0,.1,.1,.8,1];
    for(const [id,patch,pattern] of [
      ['A',{uParameters},/uParameters/],
      ['B',{weightMode:'compatible'},/权重/],
      ['C',{midGuides:[[.5,6,25,.5]]},/折返/],
      ['D',{tolerance:.01},/tolerance/],
    ]){
      const candidate=structuredClone(accepted);
      Object.assign(byId(candidate,id).params,patch);
      const prior=kernel.activeShape(id);
      await assert.rejects(kernel.rebuild(candidate),error=>{
        assert.equal(error.featureId,id);
        assert.match(error.message,pattern);
        if(id==='D')near(error.report.maxCorrespondenceErrorMm,.09675834);
        return true;
      });
      assert.equal(kernel.activeShape(id),prior);
      verify(kernel,accepted,result);
    }
  }finally{kernel.dispose();}
});

test('the command service keeps one accepted grid, discards cancelled previews and reports the committed solution',async()=>{
  const kernel=new CadKernel(oc);
  try{
    const s={...base(),sessionId:'s',documentInstanceId:'i',revision:0,kernelReady:true,bodies:[]};
    const card=getOperation('fittedSurface');
    let pending;
    const service=createCommandService({snapshot:()=>structuredClone(s),execute:async(command,args)=>{
      if(command==='preview.cancel'){
        await kernel.rebuild(s);
      }else{
        if(command!=='preview.commit'){
          const f={id:'grid',op:card.id,refs:[],params:args.params};
          const {bodies}=await kernel.rebuild({...s,features:[f]});
          pending={features:[f],bodies:bodies.map(bodyState)};
          if(command.startsWith('preview_')){
            Object.assign(s,{preview:true,previewDraft:f,previewInfo:args.previewIdentity,previewScope:bodies[0].freeformReport});
            return;
          }
        }
        Object.assign(s,pending);
        s.revision++;
      }
      pending=null;
      Object.assign(s,{preview:false,previewInfo:null,previewDraft:null,previewScope:null});
    }});
    const request=(action,args)=>({action,args,idempotencyKey:crypto.randomUUID(),
      context:{sessionId:'s',documentId:s.documentId,documentInstanceId:'i',expectedRevision:s.revision}});
    const run=(action,args)=>service.execute(request(action,args));
    const current=r=>({previewId:r.previewId,expectedGeneration:r.generation});
    const add=await run('feature.add',{op:card.id,opVersion:card.version,schemaHash:card.schemaHash,refs:[],params:measuredGrid()});
    assert.equal(add.status,'committed');
    assert.equal(add.freeformReport.interpolation,'parameterCubic');
    const edit={featureId:'grid',params:calibratedGrid()};
    const preview=await run('preview.start',{featureEdit:edit});
    assert.equal(preview.status,'previewing');
    assert.deepEqual(preview.numericInput.requestedParams,edit.params);
    assert.deepEqual(preview.numericInput.effectiveParams,edit.params);
    near(preview.preview.scope.maxCorrespondenceErrorMm,.09675834);
    const update=await run('preview.update',{...current(preview),patch:{params:{interpolation:'uniformCubic'}}});
    assert.deepEqual(Object.keys(update.numericInput.effectiveParams).sort(),['interpolation','points','tolerance']);
    await run('preview.cancel',current(update));
    assert.equal(s.revision,1);
    assert.equal(s.preview,false);
    assert.deepEqual(kernel.activeShape('grid').freeformReport,add.freeformReport);
    const retry=await run('preview.start',{featureEdit:edit});
    const commit=request('preview.commit',current(retry));
    const receipt=await service.execute(commit);
    assert.equal(receipt.status,'committed');
    assert.deepEqual(receipt.freeformReport,retry.preview.scope);
    assert.deepEqual(await service.execute(commit),receipt);
    const failure=await run('feature.edit',{featureId:'grid',params:{tolerance:.01}});
    assert.equal(failure.status,'failed');
    assert.equal(failure.commitState,'not_committed');
    assert.equal(failure.error.code,'FREEFORM_TOLERANCE');
    assert.equal(s.revision,2);
    assert.deepEqual(s.features[0].params,edit.params);
    assert.deepEqual(s.bodies[0].freeformReport,receipt.freeformReport);
    assert.deepEqual(normalizeOperationPatch(card.id,edit.params,measuredGrid()),measuredGrid());
  }finally{kernel.dispose();}
});
