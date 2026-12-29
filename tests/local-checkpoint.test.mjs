import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import init from 'replicad-opencascadejs';
import {markTopologySemantics} from '../src/legacy-topology-policy.js';
import {rebuildWithPool} from '../src/rebuild-dispatch.js';
import {CadKernel} from '../src/cad-kernel.js';
import {encodeProjectV4,decodeProject} from '../src/project-container.js';
import {hasSurfaceSolveReport} from '../src/local-checkpoint-reports.js';
import {contractHash} from '../src/contracts/operation-schema.js';
import {geometryRecipeFingerprint,localCheckpointFingerprint,LOCAL_REBUILD_SEMANTICS} from '../src/services/geometry-exchange.js';
test('solver guards reject old baked shapes and their descendants without expiring unchanged branches',()=>{
  for(const op of ['profileSweep','curveSweep','holeWizard','cut','projectedGroove','guidedLoft','surfaceFill','slopeContinue','joinSurfaces','flattenFace','gordonSurface','box']){
    const d={imports:{},features:[{id:'raw',op,params:{},refs:[]},{id:'m',op:'transform',params:{x:1},refs:['raw']}]};
    for(const id of ['raw','m']){
      const revised=op==='curveSweep'||op==='gordonSurface'||(id==='m'&&op==='cut');
      const old=contractHash({recipe:geometryRecipeFingerprint(d,id),upstreamArtifacts:[],semanticVersion:LOCAL_REBUILD_SEMANTICS,
        ...(revised?{solverRevision:'path-surface-2'}:{})});
      assert.equal(localCheckpointFingerprint(d,id)===old,op==='box',op+'/'+id);
    }
  }
});

test('a new surface support invalidates previously checked cap and trim descendants only',()=>{
  for(const [op,child,version,changed] of [
    ['surfaceFill','replaceSurfacePatch','bounded-surface-3',true],
    ['joinSurfaces','transform','bounded-surface-3',true],
    ['gordonSurface','surfaceTrim','path-surface-2',true],
    ['draftByPlane','shell',null,true],
    ['pathPattern','faceHole','path-surface-2',true],
    ['pathPattern','transform','path-surface-2',false],
    ['linearPattern','slot','path-surface-2',true],
    ['slot','transform',null,false],
    ['thickenFace','copy',null,true],
    ['joinSurfaces','transform','surface-support-4',true],
    ['gordonSurface','surfaceTrim','surface-support-4',true],
    ['guidedLoft','copy','bounded-surface-3',true],
    ['holeWizard','mirror','bounded-surface-3',true],
    ['cut','chamfer','bounded-surface-3',true],
    ['hole','linearPattern','path-surface-2',true],
    ['faceHole','pathPattern','surface-support-4',true],
    ['multiHole','mirror',null,true],
    ['flattenFace','copy','bounded-surface-3',true],
    ['slopeContinue','transform','bounded-surface-3',false],
    ['variableBridge','transform','path-surface-2',true],
    ['curveSweep','transform','bounded-surface-3',false]
  ]){
    const d={imports:{},features:[{id:'base',op,params:{},refs:[]},{id:'use',op:child,params:{},refs:['base']}]};
    const old=contractHash({recipe:geometryRecipeFingerprint(d,'use'),semanticVersion:LOCAL_REBUILD_SEMANTICS,
      upstreamArtifacts:[],...(version?{solverRevision:version}:{})});
    assert.equal(localCheckpointFingerprint(d,'use')!==old,changed,op+'/'+child);
  }
});

test('an open Gordon sheet needs a verified normal field, even when all sampled normals agree',()=>{
  const feature={op:'gordonSurface',params:{closedU:false,closedV:false}};
  const r={kind:feature.op,weightMode:'compatible',minWeight:1,maxDeviationMm:0,
    orientationCheck:'adjacent-uv-v1',areaMethod:'adaptive',areaMm2:120};
  const keep=regularity=>hasSurfaceSolveReport(feature,{freeformReport:{...r,regularity}});
  assert.equal(keep(),false);
  assert.equal(keep({method:'surface-jacobian-hull-v1',patches:0}),false);
  assert.equal(keep({method:'surface-jacobian-hull-v1',patches:12}),true);
});

test('older smooth point fill and downstream cut checkpoints expire without changing other fill recipes',()=>{
  const base={id:'base',op:'surfaceFill',params:{boundary:{kind:'points',curve:'smooth'}},refs:[]};
  const d={imports:{},features:[base,{id:'use',op:'cut',params:{},refs:['base']}]};
  for(const [id,solverRevision] of [['base','surface-support-4'],['use','geometry-checks-5']]){
    const old=()=>contractHash({recipe:geometryRecipeFingerprint(d,id),semanticVersion:LOCAL_REBUILD_SEMANTICS,
      upstreamArtifacts:[],solverRevision});
    assert.notEqual(localCheckpointFingerprint(d,id),old());
    base.params.points=[[0,0,1]];
    assert.equal(localCheckpointFingerprint(d,id),old());
    delete base.params.points;
  }
});

test('old single-opening inward shell checkpoints and descendants are rebuilt',()=>{
  const shell={id:'cup',op:'shell',params:{},refs:['stock']};
  const d={imports:{},features:[{id:'stock',op:'cylinder',params:{radius:6.5,height:.85},refs:[]},
    shell,{id:'use',op:'cut',params:{},refs:['cup','tool']},{id:'tool',op:'box',params:{},refs:[]}]};
  for(const [params,changed] of [
    [{thickness:.85,faceIds:[1]},true],
    [{thickness:1.1,faceIds:[1,1]},true],
    [{thickness:1.1,faceIds:[1,2]},false],
    [{thickness:-1.1,faceIds:[1]},false],
  ]){
    shell.params=params;
    for(const [id,solverRevision] of [['stock',null],['cup',null],['use','geometry-checks-5']]){
      const old=contractHash({recipe:geometryRecipeFingerprint(d,id),semanticVersion:LOCAL_REBUILD_SEMANTICS,
        upstreamArtifacts:[],...(solverRevision?{solverRevision}:{})});
      assert.equal(localCheckpointFingerprint(d,id)!==old,id!=='stock'&&changed);
    }
  }
});

test('old plane drafts and their machined descendants recheck conical trims',()=>{
  const draft={id:'draft',op:'draftByPlane',params:{faceIds:[0],angleDeg:44},refs:['stock']};
  const d={imports:{},features:[{id:'stock',op:'cylinder',params:{radius:5.8,height:9.4},refs:[]},
    draft,{id:'cut',op:'cut',params:{},refs:['draft','tool']},{id:'tool',op:'box',params:{},refs:[]}]};
  for(const op of ['draftByPlane','draftFaces']){
    draft.op=op;
    for(const [id,solverRevision] of [['stock',null],['draft',null],['cut','geometry-checks-5']]){
      const old=contractHash({recipe:geometryRecipeFingerprint(d,id),semanticVersion:LOCAL_REBUILD_SEMANTICS,
        upstreamArtifacts:[],...(solverRevision?{solverRevision}:{})});
      assert.equal(localCheckpointFingerprint(d,id)!==old,id!=='stock'&&op==='draftByPlane');
    }
  }
});

test('implicit section cap tips and downstream bodies rebuild with their unit normals',()=>{
  const sweep={id:'sweep',op:'curveSweep',params:{pathType:'sections'},refs:[]};
  const d={imports:{},features:[sweep,{id:'copy',op:'copy',params:{},refs:['sweep']}]};
  for(const [cap,changed] of [[{kind:'round',lengthMm:.55},true],[{kind:'point'},true],
    [{kind:'point',pointMm:[0,0,10]},false],[{kind:'flat'},false]]){
    sweep.params.endCap=cap;
    for(const id of ['sweep','copy']){
      const old=contractHash({recipe:geometryRecipeFingerprint(d,id),semanticVersion:LOCAL_REBUILD_SEMANTICS,
        upstreamArtifacts:[],solverRevision:'bounded-surface-3'});
      assert.equal(localCheckpointFingerprint(d,id)!==old,changed);
    }
  }
});

test('ruled reference and profile loft checkpoints recheck both overlap and seam contacts on load',()=>{
  const sections=['a','b','c'].map(id=>({id,op:'sketchProfile',params:{},refs:[]}));
  const loft={id:'loft',op:'referenceLoft',params:{},refs:[]};
  const d={imports:{},features:[...sections,loft,{id:'copy',op:'copy',params:{},refs:['loft']}]};
  for(const [op,ruled,refs,changed] of [
    ['referenceLoft',true,['a','b','c'],true],['profileLoft',true,['a','b','c'],true],
    ['referenceLoft',false,['a','b','c'],false],['referenceLoft',true,['a','b'],false],
  ]){
    Object.assign(loft,{op,params:{ruled},refs});
    for(const id of ['a','loft','copy']){
      const old=contractHash({recipe:geometryRecipeFingerprint(d,id),semanticVersion:LOCAL_REBUILD_SEMANTICS,upstreamArtifacts:[]});
      assert.equal(localCheckpointFingerprint(d,id)!==old,id!=='a'&&changed);
      if(id!=='a'&&changed)for(const ruledLoftOverlapRevision of [1,2]){
        const previous=contractHash({recipe:geometryRecipeFingerprint(d,id),semanticVersion:LOCAL_REBUILD_SEMANTICS,
          upstreamArtifacts:[],ruledLoftOverlapRevision});
        assert.notEqual(localCheckpointFingerprint(d,id),previous);
      }
    }
  }
});

test('rotation sweep and dependent copies recheck full path clearance on load',()=>{
  const d={imports:{},features:[{id:'path',op:'spatialSpline',params:{},refs:[]},
    {id:'sweep',op:'rotationSweep',params:{radialScale:true},refs:['path']},
    {id:'copy',op:'copy',params:{},refs:['sweep']}]};
  for(const id of ['path','sweep','copy']){
    const old=contractHash({recipe:geometryRecipeFingerprint(d,id),semanticVersion:LOCAL_REBUILD_SEMANTICS,upstreamArtifacts:[]});
    assert.equal(localCheckpointFingerprint(d,id)!==old,id!=='path');
  }
});

test('body outline checkpoints rebuild while face-only outlines keep their fingerprints',()=>{
  const outline={id:'outline',op:'reflectLines',params:{scope:'body'},refs:['stock']};
  const d={imports:{},features:[{id:'stock',op:'box',params:{},refs:[]},outline,
    {id:'copy',op:'copy',params:{},refs:['outline']}]};
  for(const scope of ['body','face']){
    outline.params.scope=scope;
    for(const id of ['stock','outline','copy']){
      const old=contractHash({recipe:geometryRecipeFingerprint(d,id),semanticVersion:LOCAL_REBUILD_SEMANTICS,upstreamArtifacts:[]});
      assert.equal(localCheckpointFingerprint(d,id)!==old,id!=='stock'&&scope==='body');
    }
  }
});

test('closed analytic wall validation also covers restored thickened bodies and their dependents',()=>{
  const d={imports:{},features:[{id:'ring',op:'torus',params:{majorRadius:6.2,minorRadius:1.1},refs:[]},
    {id:'wall',op:'thickenFace',params:{faceId:0,thickness:.4},refs:['ring']},
    {id:'copy',op:'copy',params:{},refs:['wall']}]};
  for(const id of ['ring','wall','copy']){
    const base={recipe:geometryRecipeFingerprint(d,id),semanticVersion:LOCAL_REBUILD_SEMANTICS,
      upstreamArtifacts:[],...(id==='ring'?{}:{solverRevision:'geometry-checks-5'})};
    const old=contractHash(base);
    assert.equal(localCheckpointFingerprint(d,id)!==old,id!=='ring');
    if(id!=='ring')for(const revision of [1,2])
      assert.notEqual(localCheckpointFingerprint(d,id),contractHash({...base,closedAnalyticThicknessRevision:revision}));
  }
});

test('strict multi-edge joins and only their dependent checkpoints recheck shared intervals on reopen',()=>{
  const references=[{refIndex:0,edgeId:0},{refIndex:1,edgeId:0},{refIndex:2,edgeId:0}];
  const inputs=references.map(({refIndex})=>({id:`line${refIndex}`,op:'sketchProfile',params:{},refs:[]}));
  const join={id:'joined',op:'joinCurves',refs:inputs.map(row=>row.id)};
  const d={imports:{},features:[...inputs,join,{id:'copy',op:'copy',params:{},refs:['joined']}]};
  for(const [check,count] of [['strict',3],['strict',2],['report',3],[undefined,3]]){
    join.params={check,curves:references.slice(0,count)};
    for(const id of ['line0','joined','copy']){
      const previous=contractHash({recipe:geometryRecipeFingerprint(d,id),semanticVersion:LOCAL_REBUILD_SEMANTICS,upstreamArtifacts:[]});
      assert.equal(localCheckpointFingerprint(d,id)!==previous,id!=='line0'&&check==='strict'&&count===3);
    }
  }
});

test('joined curve extensions and dependent checkpoints revalidate overlap on reopen',()=>{
  const extension={id:'extension',op:'extendCurve',params:{output:'joined'},refs:['profile']};
  const d={imports:{},features:[{id:'profile',op:'sketchProfile',params:{},refs:[]},extension,
    {id:'copy',op:'copy',params:{},refs:['extension']}]};
  for(const output of ['joined','extension']){
    extension.params.output=output;
    for(const id of ['profile','extension','copy']){
      const old=contractHash({recipe:geometryRecipeFingerprint(d,id),semanticVersion:LOCAL_REBUILD_SEMANTICS,upstreamArtifacts:[]});
      assert.equal(localCheckpointFingerprint(d,id)!==old,id!=='profile'&&output==='joined');
    }
  }
});

test('pre-revision local BReps and their machined descendants rebuild without invalidating unrelated solids',async()=>{
  const oc=await init({wasmBinary:fs.readFileSync(new URL('../node_modules/replicad-opencascadejs/dist/replicad_single.wasm',import.meta.url))});
  const a=new CadKernel(oc),b=new CadKernel(oc);
  const doc={version:2,imports:{},features:[
    {id:'pipe',op:'curveSweep',params:{pathType:'arc',radius:1,points:[[10,0,0],[0,10,0],[-10,0,0]]},refs:[]},
    {id:'moved',op:'transform',params:{z:5},refs:['pipe']},
    {id:'other',op:'box',params:{width:3,depth:4,height:5},refs:[]}]};
  try{
    await a.rebuild(doc,{headless:true});
    const saved=a.bakeProject(doc,{thresholdMs:0}).document;
    const upstream=saved.features[0].compiledCheckpoint;
    for(const feature of saved.features){
      const oldHash=contractHash({recipe:geometryRecipeFingerprint(saved,feature.id),semanticVersion:LOCAL_REBUILD_SEMANTICS,
        upstreamArtifacts:feature.refs.map(id=>[id,upstream.artifactSha256,upstream.kernelBuildId,upstream.semanticVersion])});
      assert.equal(oldHash===localCheckpointFingerprint(saved,feature.id),feature.id==='other');
      feature.compiledCheckpoint.recipeFingerprint=oldHash;
    }
    const loaded=await decodeProject(encodeProjectV4(saved));
    const result=await b.rebuild(loaded,{headless:true});
    assert.deepEqual(result.compiledInvalidated,['pipe','moved']);
    assert.deepEqual(result.compiledReuse,['other']);
    assert.ok(Math.abs(result.bodies.find(body=>body.id==='moved').volume-10*Math.PI**2)<1e-5);
  }finally{a.dispose();b.dispose();}
});
test('spine checkpoints must match the rail solver and prove continuous rail coverage',()=>{
  const p={pathType:'spine',spine:{kind:'bspline',pointsMm:[[0,0,0],[3,1,0],[6,0,0]]},
    stations:{count:9,distribution:'arcLength'},widthLaw:1,depthLaw:.5};
  const keep=(params,diagnostics)=>hasSurfaceSolveReport({op:'curveSweep',params},{loftReport:{diagnostics,spineSolveVersion:2}});
  assert.equal(hasSurfaceSolveReport({op:'curveSweep',params:p},{loftReport:{diagnostics:{spineCovered:true,construction:'spine-pipe'}}}),false);
  assert.equal(keep(p,{}),false);
  assert.equal(keep(p,{spineCovered:true}),false);
  assert.equal(keep(p,{spineCovered:true,construction:'spine-pipe'}),true);
  assert.equal(keep({...p,loftDegree:2},{spineCovered:true}),true);
  assert.equal(keep({...p,stations:{count:9}}),true);
});
test('local checkpoints persist exact geometry and invalidate dependent recipes',async()=>{
  const oc=await init({wasmBinary:fs.readFileSync(new URL('../node_modules/replicad-opencascadejs/dist/replicad_single.wasm',import.meta.url))}),a=new CadKernel(oc),b=new CadKernel(oc);
  const doc={version:2,imports:{},features:[{id:'a',op:'box',params:{width:10,depth:8,height:6},refs:[]},{id:'b',op:'transform',params:{x:2},refs:['a']},{id:'c',op:'transform',params:{z:3},refs:['b']}]};
  try{
    const original=await a.rebuild(doc,{headless:true}),baked=a.bakeProject(doc,{thresholdMs:0});assert.equal(baked.baked.length,3);
    const loaded=await decodeProject(encodeProjectV4(baked.document)),restored=await b.rebuild(loaded,{headless:true});
    assert.deepEqual(restored.compiledReuse,['a','b','c']);assert.equal(restored.bodies[0].faceCount,original.bodies[0].faceCount);assert(Math.abs(restored.bodies[0].volume-original.bodies[0].volume)<1e-8);
    loaded.features[1].params.x=4;const edited=await b.rebuild(loaded,{headless:true});assert.deepEqual(edited.compiledInvalidated,['b','c']);assert.equal(edited.perFeatureMs[0].reused,true);assert.equal(edited.perFeatureMs[1].reused,false);assert(Math.abs(edited.bodies[0].volume-480)<1e-8);
  }finally{a.dispose();b.dispose();}
});

test('checkpoint reports preserve used radius without reusing topology indices',async()=>{
  const oc=await init({wasmBinary:fs.readFileSync(new URL('../node_modules/replicad-opencascadejs/dist/replicad_single.wasm',import.meta.url))}),a=new CadKernel(oc),b=new CadKernel(oc);
  const doc={version:2,imports:{},features:[{id:'a',op:'box',params:{width:20,depth:10,height:6},refs:[]},{id:'r',op:'fillet',params:{allEdges:true,radius:{maxMm:1,minMm:.5}},refs:['a']}]};
  try{
    await a.rebuild(doc);const baked=a.bakeProject(doc,{thresholdMs:0}),loaded=await decodeProject(encodeProjectV4(baked.document));
    const report=loaded.features[1].compiledCheckpoint.reports;assert.equal(report.reports.radiusSearchReport.radiusUsedMm,1);assert(!JSON.stringify(report).includes('resolvedEdgeIds'));
    const restored=await b.rebuild(loaded);assert.equal(restored.bodies[0].radiusSearchReport.radiusUsedMm,1);assert.equal(restored.bodies[0].blendRadiusReport.radiusMm,1);assert.deepEqual(restored.compiledReuse,['a','r']);
  }finally{a.dispose();b.dispose();}
});

test('editing feature 30 retains exactly the first 29 and invalidates only its dependent suffix',async()=>{
  const oc=await init({wasmBinary:fs.readFileSync(new URL('../node_modules/replicad-opencascadejs/dist/replicad_single.wasm',import.meta.url))}),a=new CadKernel(oc),b=new CadKernel(oc);
  const features=[{id:'f1',op:'box',params:{width:10,depth:8,height:6},refs:[]}];
  for(let n=2;n<=32;n++)features.push({id:'f'+n,op:'transform',params:{x:1},refs:['f'+(n-1)]});
  try{
    const doc={version:2,imports:{},features};await a.rebuild(doc,{headless:true});const baked=a.bakeProject(doc,{thresholdMs:0}),loaded=await decodeProject(encodeProjectV4(baked.document));await b.rebuild(loaded,{headless:true});
    loaded.features[29].params.x=2;const edited=await b.rebuild(loaded,{headless:true});
    assert.equal(edited.perFeatureMs.filter(row=>row.reused).length,29);assert(edited.perFeatureMs.slice(0,29).every(row=>row.reused));assert.deepEqual(edited.compiledInvalidated,['f30','f31','f32']);assert(Math.abs(edited.bodies[0].volume-480)<1e-8);
  }finally{a.dispose();b.dispose();}
});

test('display reuse retains pending build costs without reporting them as elapsed time',async()=>{
  const oc=await init({wasmBinary:fs.readFileSync(new URL('../node_modules/replicad-opencascadejs/dist/replicad_single.wasm',import.meta.url))});
  const kernel=new CadKernel(oc),reader=new CadKernel(oc);
  const doc={version:2,imports:{},features:['a','b'].map(id=>({id,op:'box',params:{width:10,depth:8,height:6},refs:[]}))};
  try{
    const initial=await kernel.rebuild(doc,{headless:true});
    // Inject worker costs to exercise the page's 1 s threshold deterministically.
    kernel.rememberConstructionCosts(initial.perFeatureMs.map(row=>({...row,ms:2000})));
    const hit=await kernel.rebuild(doc,{headless:true});
    assert(hit.perFeatureMs.every(row=>row.reused&&row.ms===0));
    assert.deepEqual(hit.stats.checkpointCandidates,['a','b']);
    assert.deepEqual(kernel.bakeProject(doc).baked,['a','b']);
    doc.features[1].params.width=12;
    assert.deepEqual(kernel.bakeProject(doc).baked,['a'],'never checkpoint an unbuilt change');
    const edit=await kernel.rebuild(doc,{headless:true});
    assert.deepEqual(edit.perFeatureMs.map(row=>row.reused),[true,false]);
    assert.deepEqual(kernel.bakeProject(doc,{thresholdMs:2000}).baked,['a']);
    const baked=kernel.bakeProject(doc,{thresholdMs:0});
    kernel.adoptHistorySignature(baked.document);
    assert.deepEqual((await kernel.rebuild(baked.document,{headless:true})).stats.checkpointCandidates,[]);
    const loaded=await decodeProject(encodeProjectV4(baked.document));
    const reopened=await reader.rebuild(loaded,{headless:true});
    assert.deepEqual(reopened.compiledReuse,['a','b']);
    assert(Math.abs(reopened.stats.volume-1056)<1e-6);
    loaded.features[1].params.width=14;
    const invalid=await reader.rebuild(loaded,{headless:true});
    assert.deepEqual(invalid.compiledInvalidated,['b']);
    await reader.rebuild(loaded,{headless:true});
    const replacement=reader.bakeProject(loaded,{thresholdMs:0});
    assert.deepEqual(replacement.baked,['b']);
    reader.adoptHistorySignature(replacement.document);
    assert.deepEqual(reader.bakeProject(replacement.document,{thresholdMs:0}).baked,[]);
    const restored=await kernel.rebuild(await decodeProject(encodeProjectV4(replacement.document)),{headless:true});
    assert.deepEqual(restored.compiledReuse,['b']);
    assert(Math.abs(restored.stats.volume-1152)<1e-6);
  }finally{kernel.dispose();reader.dispose();}
});

test('worker costs follow the original graph after temporary checkpoint adoption',async()=>{
  const oc=await init({wasmBinary:fs.readFileSync(new URL('../node_modules/replicad-opencascadejs/dist/replicad_single.wasm',import.meta.url))});
  const kernel=new CadKernel(oc);
  const doc={version:2,imports:{},features:['a','b'].map(id=>({id,op:'box',params:{width:6,depth:4,height:3},refs:[]})).map(markTopologySemantics)};
  try{
    const first=await rebuildWithPool(kernel,doc,{workers:2,headless:true});
    assert.equal(first.parallelRebuild.completed,2);
    const hot=await rebuildWithPool(kernel,doc,{workers:2,headless:true});
    assert(hot.perFeatureMs.every(row=>row.reused));
    assert.deepEqual(kernel.bakeProject(doc,{thresholdMs:0}).baked,['a','b']);
  }finally{kernel.dispose();}
});

test('freeform and sculpt evidence survives an exact V4 checkpoint without retaining topology picks',async()=>{
  const oc=await init({wasmBinary:fs.readFileSync(new URL('../node_modules/replicad-opencascadejs/dist/replicad_single.wasm',import.meta.url))});
  const kernel=new CadKernel(oc),reader=new CadKernel(oc);
  const doc={version:2,imports:{},features:[
    {id:'ridge',op:'spatialSpline',params:{closed:false,method:'interpolate',points:[[-8,0,.7],[0,0,2.4],[8,0,1]]},refs:[]},
    {id:'petal',op:'surfaceFill',params:{
      boundary:{kind:'points',curve:'smooth',points:[[-13,0,0],[-7,-6,0],[7,-6,0],[13,0,0],[7,6,0],[-7,6,0]]},
      guideEdges:[{refIndex:0,edgeId:0}],output:{kind:'surface'}
    },refs:['ridge']},
    {id:'lift',op:'surfaceSculpt',params:{faceId:0,scope:{kind:'point',pointMm:[0,0,2.4]},
      direction:{kind:'normal'},amountMm:.2,influenceMm:3},refs:['petal']}
  ]};
  try{
    const initial=await kernel.rebuild(doc);
    const saved=kernel.bakeProject(doc,{thresholdMs:0}).document;
    const restored=await reader.rebuild(await decodeProject(encodeProjectV4(saved)));
    assert.deepEqual(restored.compiledReuse,['ridge','petal','lift']);
    assert(restored.bodies.find(body=>body.id==='ridge').freeformReport);
    const sculpt=bodies=>bodies.find(body=>body.id==='lift').surfaceSculptReport;
    assert.equal(sculpt(restored.bodies).actualDisplacementMm,sculpt(initial.bodies).actualDisplacementMm);
    assert.equal(sculpt(restored.bodies).faceId,undefined);
  }finally{kernel.dispose();reader.dispose();}
});

test('cold project open restores exact box metrics even after display-only reuse',async()=>{
  const oc=await init({wasmBinary:fs.readFileSync(new URL('../node_modules/replicad-opencascadejs/dist/replicad_single.wasm',import.meta.url))});
  const writer=new CadKernel(oc),reader=new CadKernel(oc);
  const doc={version:4,documentId:'cold-box-metrics',binaryAssets:{},imports:{},
    features:[{id:'box',op:'box',params:{width:20,depth:20,height:10},refs:[]}]};
  try{
    await writer.rebuild(doc);
    const loaded=await decodeProject(encodeProjectV4(writer.bakeProject(doc,{thresholdMs:0}).document));
    const exact=await reader.rebuild(loaded,{deferMassProperties:'adaptive'});
    assert.deepEqual(exact.compiledReuse,['box']);
    assert.equal(exact.bodies[0].metricsDeferred,false);
    assert.ok(Math.abs(exact.bodies[0].volume-4000)<1e-8);
    assert.ok(Math.abs(exact.bodies[0].area-1600)<1e-8);

    const displayOnly=new CadKernel(oc);
    try{
      assert.equal((await displayOnly.rebuild(loaded,{deferMassProperties:true})).bodies[0].volume,null);
      const restored=await displayOnly.rebuild(loaded,{deferMassProperties:'adaptive'});
      assert.equal(restored.bodies[0].metricsDeferred,false);
      assert.ok(Math.abs(restored.bodies[0].volume-4000)<1e-8);
      assert.equal(restored.perFeatureMs[0].reused,true);
    }finally{displayOnly.dispose();}
  }finally{writer.dispose();reader.dispose();}
});
