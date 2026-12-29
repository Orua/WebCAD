import test,{before} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import init from 'replicad-opencascadejs';
import * as cad from 'replicad';
import {zipSync} from 'three/addons/libs/fflate.module.js';
import {signedVolume} from '../src/modeling/precise-volume.js';
import {CadKernel} from '../src/cad-kernel.js';
import {fillParameterConstants,parameterQuestions} from '../src/parameter-questions.js';
import {binaryHash} from '../src/contracts/operation-schema.js';
import {getOperation,normalizeOperationParams} from '../src/operation-registry.js';
import {build as span} from '../src/modeling/details/raisedSpan.js';
import {build as trim} from '../src/modeling/details/boundedFillet.js';
import {build as cut} from '../src/modeling/details/groupedCut.js';
import {build as patch} from '../src/modeling/details/patchOpening.js';
import {reviewStages} from '../src/stage-review.js';
let oc;
before(async()=>{
  oc=await init({wasmBinary:fs.readFileSync(new URL('../node_modules/replicad-opencascadejs/dist/replicad_single.wasm',import.meta.url))});
  cad.setOC(oc);
});
function owned(run){
  const held=[];
  try{return run(x=>{held.push(x);return x;});}
  finally{held.reverse().forEach(x=>x.delete());}
}
test('detail tools require bounded parameters and local execution',()=>{
  for(const op of ['raisedSpan','groupedCut','boundedFillet','patchOpening']){
    const card=getOperation(op);
    assert.equal(card.contract.routing.class,'local-only');
    normalizeOperationParams(op,card.minimalExample.params);
    assert.throws(()=>normalizeOperationParams(op,{...card.minimalExample.params,extra:true}));
  }
  assert.throws(()=>normalizeOperationParams('groupedCut',{trimAirFraction:.3}));
});
test('Agent preparation does not insert optional automatic machining or turn on vertex blends',()=>{
  const check=(id,params)=>{
    const copy=structuredClone(params),schema=getOperation(id).inputSchema;
    assert.ok(schema);
    fillParameterConstants(schema,copy);
    assert.deepEqual(copy,params);
    assert.deepEqual(parameterQuestions(schema,copy),[]);
    normalizeOperationParams(id,copy);
  };
  const edge={edgeIds:[0],radius:.5},span={...edge,segments:[{from:.2,to:.75}]};
  for(const p of [edge,{...edge,autoRange:true},span,{...span,endMode:'smooth',transitionFraction:.2},
    {...span,radiusMode:'rolling'},{junction:true,edgeIds:[0,3,8],radius:.5}])check('boundedFillet',p);
  check('boundedFillet',{...span,radiusStations:[[0,0],[.2,.5],[.8,.5],[1,0]]});
  check('patchOpening',{mode:'polygon',layout:'network',boundary:[1,5,9,11].map(edgeId=>({sourceIndex:0,edgeId,supportFaceId:5})),bandFraction:.45,continuity:'G2',fairing:'optimize',maxDriftMm:.1});
  const pair={edges:[2,0],reverseSecond:false,minGapMm:.5,maxGapMm:2,preserveMm:[],continuity:'G2'};
  check('patchOpening',{mode:'bridge',baseZ:0,...pair,pairing:'adaptive',matches:[[.36,.35]],fairing:'optimize',maxDriftMm:.1});
  check('patchOpening',{mode:'spatial',...pair,output:'shell'});
  check('patchOpening',{mode:'polygon',boundary:[1,5,9,11].map(edgeId=>({sourceIndex:0,edgeId}))});
});
test('layout checks distinguish flat material overlap, pointwise front order and missed probes',()=>owned(hold=>{
  const kernel=new CadKernel(oc);
  const a=hold(cad.makeBox([0,0,0],[6,4,1])),b=hold(cad.makeBox([5,0,0],[8,4,2])),c=hold(cad.makeBox([0,0,3],[2,2,4]));
  kernel.activeShape=id=>({a,b,c})[id];
  const check=(u,v,expectation,probeXY)=>kernel.inspectFit(u,v,1e-5,1e-6,{expectation,probeXY});
  assert.equal(check('a','b','clearance').passes,false);
  assert.ok(Math.abs(check('a','b','allowOverlap').baseOverlapMm2-4)<1e-6);
  assert.equal(check('a','c','inFront',[1,1]).passes,false);
  assert.equal(check('c','a','inFront',[1,1]).passes,true);
  assert.equal(check('c','a','inFront',[4,3]).passes,null);
  kernel.dispose();
}));
test('suspended loft verifies shoulder area, cover and protected projection',()=>owned(hold=>{
  const root=hold(cad.makeSphere(1.5).translate([-5,0,1.6])),target=hold(cad.makeSphere(2.5).translate([0,0,2]));
  const p={stations:[[-5,0,2.6,1.2,1],[-4.05,.32,3.6,1.38,1.03],[-3,.7,4.45,1.55,1.1],[-2.1,.7,5,1.5,1.05],[-1.3,.72,5.2,1.32,.9]]
    .map(a=>({centerMm:a.slice(0,3),widthMm:a[3],thicknessMm:a[4]})),rootLengthMm:.68,tipLengthMm:.68,
    root:{sourceIndex:0,zone:{minMm:[-6.4,-1.3,1.4],maxMm:[-3.7,1.7,3.55]},minOverlapMm3:.15,maxOverlapMm3:6},
    coverage:[{sourceIndex:1,xyMm:[-1.55,.65],minGapMm:.1,maxGapMm:2.2}]};
  const result=hold(span([root,target],p,cad,oc));
  assert.equal(result.detailReport.volumeMm3,signedVolume(result,oc));
  assert.ok(result.detailReport.coverage[0].gapMm>.1);
  p.protectedXY=[{minMm:[-2,0],maxMm:[0,1]}];
  assert.throws(()=>span([root,target],p,cad,oc));
}));
test('local fillet stays on a single edge and refuses an excessive radius',()=>owned(hold=>{
  const base=hold(cad.makeBox([0,0,0],[12,8,4])),edges=base.edges.map(hold);
  const id=edges.findIndex(e=>[0,1].every(t=>{const [x,,z]=hold(e.pointAt(t)).toTuple();return x===12&&z===4;}));
  const next=hold(trim([base],{edgeIds:[id],radius:.6},cad,oc));
  assert.deepEqual(next.detailReport.expandedEdgeIds,[]);
  const [support]=next.detailReport.edges[0].supportFaceIds;
  assert.throws(()=>trim([base],{edgeIds:[id],radius:.6,protectedFaceIds:[support]},cad,oc),{code:'PROTECTED_FACE_CHANGED'});
  assert.ok(Math.abs(next.detailReport.removedVolumeMm3-8*.36*(1-Math.PI/4))<1e-6);
  assert.throws(()=>trim([base],{edgeIds:[id],radius:10},cad,oc));
}));
test('an oversized top-edge fillet reports the radius limit or the explicitly protected underside',()=>owned(hold=>{
  const base=hold(cad.makeBox([0,0,0],[30,20,12]));
  const edges=base.edges.map(hold),faces=base.faces.map(hold);
  const edge=edges.findIndex(edge=>Math.abs(hold(edge.pointAt(.5)).z-12)<1e-8);
  const underside=faces.findIndex(face=>Math.abs(hold(face.center).z)<1e-8);
  assert.ok(edge>=0&&underside>=0);
  const params={edgeIds:[edge],radius:15};
  assert.throws(()=>trim([base],params,cad,oc),{code:'BLEND_BUILD_FAILED',message:/圆角半径.*支承范围/});
  assert.throws(()=>trim([base],{...params,protectedFaceIds:[underside]},cad,oc),
    {code:'PROTECTED_FACE_CHANGED',message:/指定保护面/});
  const valid=hold(trim([base],{edgeIds:[edge],radius:3.5,segments:[{from:.15,to:.85}],
    radiusStations:[[0,0],[.5,3.5],[1,0]]},cad,oc));
  assert.ok(valid.detailReport.removedVolumeMm3>0);
  assert.ok(Math.abs(signedVolume(base,oc)-7200)<1e-7);
}));
test('one edge can receive disjoint planar stops atomically with traceable supports',()=>owned(hold=>{
  const source=hold(cad.makeBox([0,0,0],[12,8,8])),before=source.serialize();
  const p={edgeIds:[0],radius:.35,segments:[{from:.15,to:.37},{from:.58,to:.82}],protectedFaceIds:[1,5]};
  assert.throws(()=>normalizeOperationParams('boundedFillet',{...p,edgeIds:[0,1]}));
  assert.throws(()=>normalizeOperationParams('boundedFillet',{...p,segments:[{from:.3,to:1}]}));
  const result=hold(trim([source],normalizeOperationParams('boundedFillet',p),cad,oc));
  const q=result.detailReport,faces=result.faces.map(hold),edges=result.edges.map(hold);
  assert.equal(q.passes.length,2);
  assert.equal(q.radiusBasis,'circular-section');
  assert.ok(q.maxSectionRadiusErrorMm<1e-5);
  assert.ok(q.maxPrincipalRadiusDeviationMm<1e-5);
  assert.equal(faces.length,12);
  assert.deepEqual(q.expandedEdgeIds,[]);
  assert.deepEqual(q.protectedFaces.map(f=>f.faceId),p.protectedFaceIds);
  assert.ok(q.protectedFaces.every(f=>f.boundaryErrorMm<1e-6));
  assert.ok(Math.abs(q.removedVolumeMm3-8*.46*.35**2*(1-Math.PI/4))<1e-7);
  for(const [i,s] of q.segments.entries()){
    assert.deepEqual([s.from,s.to],[p.segments[i].from,p.segments[i].to]);
    assert.equal(s.endpoints.length,2);
    assert.equal(s.sectionMetrics.sections.length,5);
    assert.ok(s.sectionMetrics.maxRadiusErrorMm<1e-5);
    assert.ok(s.retainedSharpEdge.maxDistanceMm<2e-5);
    assert.ok(s.maxNormalSeamErrorDeg<.1);
    const boundary=faces[s.blendFaceId].edges.map(hold);
    assert.equal(s.resultEdgeIds.length,4);
    assert.ok(s.resultEdgeIds.every(i=>boundary.some(e=>e.isSame(edges[i]))));
    assert.ok(s.endpoints.every(e=>faces[e.capFaceId].geomType==='PLANE'));
  }
  for(const segments of [[],[{from:0,to:.5}],[{from:.2,to:1}],[{from:.2,to:.5},{from:.5,to:.7}],
    [{from:.2,to:.5},{from:.4,to:.9}],[{from:.2,to:.3,extra:true}]])
    assert.throws(()=>trim([source],{...p,segments},cad,oc),{code:'PARAM_SCHEMA_INVALID'});
  assert.throws(()=>trim([source],{...p,protectedFaceIds:[0]},cad,oc),{code:'PROTECTED_SUPPORT'});
  assert.throws(()=>trim([source],{...p,segments:[p.segments[0],{from:.8,to:.80000001}]},cad,oc),
    e=>e.code==='SEGMENT_TOO_SHORT'&&e.details.segmentIndex===1);
  assert.equal(before,source.serialize());
}));
test('automatic spans reserve ends, respect hole clearance and keep the requested radius',()=>owned(hold=>{
  const p={autoRange:true,radius:.5,edgeIds:[0]},normal=params=>normalizeOperationParams('boundedFillet',params);
  assert.throws(()=>normal({...p,segments:[{from:.2,to:.6}]}));
  assert.throws(()=>normal({...p,edgeIds:[0,1]}));
  const box=hold(cad.makeBox([0,0,0],[12,8,8])),before=box.serialize();
  const q=hold(trim([box],normal(p),cad,oc)).detailReport;
  assert.equal(q.radiusMm,.5);
  assert.deepEqual(q.rangePlan.windows.map(w=>w.state),['reserved','verified','reserved']);
  assert.ok(q.segments[0].from>0&&q.segments[0].to<1);
  assert.ok(q.maxSectionRadiusErrorMm<1e-5);
  assert.throws(()=>trim([box],{...p,radius:8},cad,oc),e=>e.code==='SEGMENT_NOT_ISOLATED'&&e.details.plan.windows.every(x=>x.state==='reserved'));
  assert.equal(box.serialize(),before);
  const hole=hold(cad.makeCylinder(1,14,[-1,1.2,4],[1,0,0]));
  const part=hold(box.cut(hole));
  const plan=hold(trim([part],normal(p),cad,oc)).detailReport;
  assert.equal(plan.segments.length,2);
  assert.ok(plan.rangePlan.windows.some(w=>w.reason==='trim-clearance'&&w.from<.5&&w.to>.5));
  assert.ok(plan.segments[0].to<.4&&plan.segments[1].from>.6);
  assert.equal(plan.verifiedUnchangedFaces.length,5);
}));
test('variable ends require explicit consent and measure both ramps on the final solid',()=>owned(hold=>{
  const source=hold(cad.makeBox([0,0,0],[12,8,8]));
  const p={edgeIds:[0],radius:.35,segments:[{from:.2,to:.75}],endMode:'taper',transitionFraction:.2};
  const normal=x=>normalizeOperationParams('boundedFillet',x);
  assert.throws(()=>normal({...p,transitionFraction:.5}));
  assert.throws(()=>normal({...p,segments:[{from:.1,to:.2},{from:.4,to:.8}]}));
  assert.throws(()=>normal({...p,autoRange:true}));
  const result=hold(trim([source],normal(p),cad,oc)),q=result.detailReport;
  assert.equal(result.faces.map(hold).length,7);
  assert.ok(q.segments[0].endpoints.every(x=>x.extentMm<2e-5));
  assert.ok(q.maxSectionRadiusErrorMm<1e-5&&q.segments[0].sectionMetrics.maxRampRadiusErrorMm<2e-5);
  const part=hold(trim([source],normal({...p,endMode:'smooth',protectedFaceIds:[1,5]}),cad,oc));
  const chain=part.detailReport.segments[0];
  assert.equal(part.faces.map(hold).length,8);
  assert.equal(chain.blendFaceIds.length,2);
  assert.equal(chain.joints.length,1);
  assert.ok(Math.abs(chain.joints[0].radiusMm-.35)<1e-5);
  assert.ok(chain.joints[0].maxAngleDeg<.1&&chain.joints[0].maxGapMm<1e-5);
  assert.ok(chain.endpoints.every(e=>e.anchorDistanceMm<2e-5));
  assert.ok(chain.sectionMetrics.maxRampRadiusErrorMm<2e-5);
  assert.ok(chain.sectionMetrics.maxMainRadiusErrorMm<1e-5);
  assert.ok(part.detailReport.removedVolumeMm3>0);
}));
test('piecewise axial profiles interpolate their radius stations exactly',()=>owned(hold=>{
  const s=hold(cad.makeBox([0,0,0],[12,8,8]));
  const radiusStations=[[0,0],[.15,.3],[.35,.8],[.6,1.2],[.85,.5],[1,0]];
  const p={radiusStations,edgeIds:[0],radius:1.2,segments:[{from:.2,to:.75}],protectedFaceIds:[1,5]};
  const q=hold(trim([s],normalizeOperationParams('boundedFillet',p),cad,oc)).detailReport;
  assert.equal(q.segments[0].blendFaceIds.length,5);
  assert.equal(q.segments[0].joints.length,4);
  for(const [i,j] of q.segments[0].joints.entries()){
    assert.ok(Math.abs(j.radiusMm-radiusStations[i+1][1])<1e-5);
    assert.ok(Math.abs(j.fraction-radiusStations[i+1][0])<1e-8);
  }
  assert.throws(()=>trim([s],{...p,radius:.75},cad,oc));
  assert.throws(()=>trim([s],{...p,radiusStations:[[0,0],[.5,1.2],[.4,.1],[1,0]]},cad,oc));
  assert.throws(()=>normalizeOperationParams('boundedFillet',{...p,endMode:'taper',transitionFraction:.1}));
}));
test('rolling mode checks the principal radius and keeps both sharp tails on a rotated body',()=>owned(hold=>{
  const box=hold(cad.makeBox([0,0,0],[12,8,5]).rotate(31,[0,0,0],[1,1,0]));
  const p={radiusMode:'rolling',edgeIds:[0],radius:.35,segments:[{from:.12,to:.38},{from:.56,to:.82}]};
  assert.throws(()=>normalizeOperationParams('boundedFillet',{...p,endMode:'smooth',transitionFraction:.2}));
  assert.throws(()=>normalizeOperationParams('boundedFillet',{radiusMode:'rolling',radius:.35,edgeIds:[0]}));
  const q=hold(trim([box],normalizeOperationParams('boundedFillet',p),cad,oc)).detailReport;
  assert.equal(q.segments.length,2);
  assert.ok(q.maxPrincipalRadiusDeviationMm<1e-5&&q.maxSectionRadiusErrorMm<1e-5);
  assert.ok(q.maxNormalSeamErrorDeg<.1&&q.removedVolumeMm3>0);
  assert.throws(()=>trim([box],{...p,protectedFaceIds:[q.affectedFaces[0].faceId]},cad,oc),{code:'PROTECTED_SUPPORT'});
}));
test('bounded fillet accepts an isolated circular span without changing whole-edge semantics',()=>owned(hold=>{
  const source=hold(cad.makeCylinder(6,5)),edges=source.edges.map(hold);
  const edgeIds=[edges.findIndex(e=>e.geomType==='CIRCLE')],radius=.35;
  assert.throws(()=>trim([source],{edgeIds,radius},cad,oc),{code:'UNSUPPORTED_EDGE'});
  const result=hold(trim([source],{edgeIds,radius,segments:[{from:.15,to:.37}]},cad,oc));
  assert.ok(result.detailReport.segments[0].sectionMetrics.maxRadiusErrorMm<1e-5);
  assert.ok(result.detailReport.maxPrincipalRadiusDeviationMm<1e-5);
  assert.equal(result.detailReport.verifiedUnchangedFaces.length,1);
}));
test('multi-edge vertex fillet and independent polygon shell verify input topology',()=>owned(hold=>{
  const box=hold(cad.makeBox([0,0,0],[12,8,8])),before=box.serialize();
  const p={junction:true,edgeIds:[0,3,8],radius:.5};
  const corner=hold(trim([box],normalizeOperationParams('boundedFillet',p),cad,oc)).detailReport;
  assert.equal(corner.centerTransition.faces[0].surfaceType,'SPHERE');
  assert.equal(corner.centerTransition.seamEdgeIds.length,3);
  assert.equal(corner.blendFaces.length,3);
  assert.ok(corner.seamValidation.maxTangentAngleDeg<=.1&&corner.seamValidation.maxGapMm<=1e-5);
  assert.ok(corner.removedVolumeMm3>0&&corner.expandedEdgeIds.length===0);
  assert.throws(()=>trim([box],{...p,edgeIds:[0,3,9]},cad,oc));
  assert.throws(()=>trim([box],{...p,protectedFaceIds:[0]},cad,oc));
  assert.throws(()=>normalizeOperationParams('boundedFillet',{...p,segments:[{from:.2,to:.75}]}));
  const boundary=[1,5,9,11].map(edgeId=>({sourceIndex:0,edgeId}));
  const q={mode:'polygon',boundary};
  const result=hold(patch([box],normalizeOperationParams('patchOpening',q),cad,oc));
  assert.ok(result instanceof cad.Shell);assert.equal(result.detailReport.solidCount,0);
  assert.ok(Math.abs(result.detailReport.areaMm2-96)<1e-7);
  assert.equal(result.detailReport.seamValidation.joinedEdges,4);
  const joint=hold(patch([box],{...q,layout:'network',boundary:boundary.map(b=>({...b,supportFaceId:5})),
    centerMm:[6,4,10],continuity:'G2',bandFraction:.45},cad,oc)).detailReport;
  assert.ok(joint.networkCheck.interiorPassed);
  assert.equal(joint.partition.monotonicitySamples,1089);
  assert.throws(()=>patch([box],{...q,centerMm:[35,23,8]},cad,oc));
  assert.throws(()=>patch([box],{...q,boundary:boundary.slice(0,3)},cad,oc));
  assert.equal(box.serialize(),before);
}));
test('one trimmed surface interpolates a nonplanar pentagon and an interior landmark',()=>owned(hold=>{
  function makeSources(points, curved = new Map()) {
  const sources = [], boundary = [];
  points.forEach((a, i) => {
    const b = points[(i + 1) % points.length], middle = curved.get(i);
    const edge = hold(middle ? cad.makeThreePointArc(a, middle, b) : cad.makeLine(a, b));
    const otherEdges = middle ? [hold(cad.makeLine(b, a))] : (() => {
      const shift = Math.abs(a[0] - b[0]) + Math.abs(a[1] - b[1]) > 1e-6 ? [0, 0, -1.8] : [1.8, 0, 0];
      const c = a.map((x, axis) => x + shift[axis]);
      return [hold(cad.makeLine(b, c)), hold(cad.makeLine(c, a))];
    })();
    const plate = hold(cad.makeFace(hold(cad.assembleWire([edge, ...otherEdges]))));
    const id = plate.edges.map(hold).findIndex(candidate => candidate.isSame(edge));
    assert.ok(id >= 0);
    sources.push(plate);
    boundary.push({ sourceIndex: i, edgeId: id });
  });
  return { sources, boundary };
}

const original5=[[0,0,0], [5,0,.8], [7,4,2], [3.5,7,-.5], [0,4,1]];
  const {sources,boundary}=makeSources(original5);
  const original=sources.map(s=>s.serialize());
  const p={mode:'polygon',layout:'single',boundary,centerMm:[3,3,1.3]};
  const q=hold(patch(sources,normalizeOperationParams('patchOpening',p),cad,oc));
  assert.ok(q instanceof cad.Face);
  assert.equal(q.detailReport.boundary.length,5);
  assert.equal(q.detailReport.seamValidation.joinedEdges,0);
  assert.ok(q.detailReport.seamValidation.maxBoundaryGapMm<1e-5);
  assert.throws(()=>patch(sources,{...p,centerMm:[30,20,2]},cad,oc));
  const band={mode:'polygon',layout:'collar',continuity:'G2',bandFraction:.45,centerMm:[3,3,1.8]};
  assert.throws(()=>patch(sources,{...band,boundary},cad,oc),e=>e.code==='E_ENDS'&&e.details.conflicts.length===5);
  const loop=[0,1,2,3,4].map(edgeId=>({sourceIndex:0,edgeId,supportFaceId:0}));
  const collar=hold(patch([q],normalizeOperationParams('patchOpening',{...band,boundary:loop}),cad,oc));
  assert.equal(collar.detailReport.networkCheck.outer.length,5);
  assert.ok(collar.detailReport.networkCheck.outer.every(j=>j.passes));
  assert.equal(collar.detailReport.networkCheck.interiorPassed,false);
  for(const continuity of ['G1','G2']){
    const network=hold(patch([q],normalizeOperationParams('patchOpening',{...band,layout:'network',continuity,boundary:loop}),cad,oc));
    const {networkCheck:c}=network.detailReport;
    assert.equal(c.interior.length,10);
    assert.ok(c.interiorPassed&&c.outer.every(s=>s.passes));
    if(continuity==='G2')assert.ok(c.maxInteriorCurvaturePerMm<.001&&c.maxBoundaryCurvaturePerMm<.001);
  }
  const adaptive={...band,layout:'network',boundary:loop,fairing:'optimize',maxDriftMm:.1};
  const repaired=hold(patch([q],normalizeOperationParams('patchOpening',adaptive),cad,oc)).detailReport;
  const f=repaired.fairing;
  assert.ok(f.applied&&f.repaired.length>0&&f.repaired.length<5);
  assert.ok(f.after.curvatureVariationRmsPerMm2<f.before.curvatureVariationRmsPerMm2);
  assert.ok(f.driftUpperBoundMm<=.1&&repaired.networkCheck.interiorPassed);
  assert.ok(f.panels.every(row=>row.resultFaceIds.length===1&&(row.applied||row.sampledDriftMm===0)));
  assert.throws(()=>normalizeOperationParams('patchOpening',{...adaptive,layout:'collar'}));
  // A flat, non-rectangular five-sided opening used to give two peaks on
  // each lateral traverse even though the radial derivative was monotone.
  const flat=makeSources(original5.map(([x,y])=>[x,y,2]));
  const base=hold(patch(flat.sources,{mode:'polygon',layout:'single',boundary:flat.boundary},cad,oc));
  const raised=hold(patch([base],{...adaptive,centerMm:[3,3,3.5]},cad,oc));
  const report=raised.detailReport;
  assert.equal(report.partition.strategy,'convex-distance-product');
  assert.ok(report.networkCheck.interiorPassed&&report.networkCheck.outer.every(e=>e.passes));
  assert.ok(report.partition.monotonicitySamples>1000);
  assert.equal(report.fairing.reason,'protected-monotone-field');
  for(const t of [.3,.4,.5,.6,.7]){
    const pos=hold(cad.makeVertex([.775*t*5+.225*3,.225*3,2.75]));
    assert.ok(cad.measureDistanceBetween(pos,raised)<1e-6);
  }
  const retreat={...band,layout:'setback',setbackMm:.3,centerMm:[3,3,3.4],boundary};
  assert.throws(()=>patch(sources,{...retreat,centerMm:[3,3,1.3]},cad,oc),{code:'E_FOLD'});
  assert.throws(()=>patch(sources,{...retreat,setbackMm:3},cad,oc),{code:'E_INTERVAL'});
  assert.throws(()=>normalizeOperationParams('patchOpening',{...band,setbackMm:.3,boundary}));
  const revised=hold(patch(sources,normalizeOperationParams('patchOpening',retreat),cad,oc)).detailReport;
  assert.equal(revised.bridgeFaces,11);
  assert.equal(revised.networkCheck.interior.length,20);
  assert.ok(revised.networkCheck.interiorPassed&&revised.networkCheck.outer.every(s=>s.passes));
  assert.ok(revised.setback.corners.every(c=>c.cornerEnvelopeMm<=.30000001));
  assert.deepEqual(sources.map(s=>s.serialize()),original);
}));
test('grouped cut accounts for each tool and refuses an empty or cancelled step',()=>owned(hold=>{
  const block=hold(cad.makeBox([0,0,0],[20,10,4])),a=hold(cad.makeCylinder(1,6,[3,3,-1])),b=hold(cad.makeCylinder(1,6,[15,4,-1]));
  const before=block.serialize();
  const result=hold(cut([block,a,b],{},cad,oc));
  assert.equal(result.detailReport.groups.length,2);
  assert.ok(Math.abs(result.detailReport.removedVolumeMm3-8*Math.PI)<1e-6);
  assert.throws(()=>cut([block,a,a],{},cad,oc),error=>{
    assert.equal(error.code,'NO_MATERIAL_REMOVED');
    assert.equal(error.details.tool,2);
    assert.equal(error.details.group,1);
    assert.ok(Math.abs(error.details.commonVolumeMm3-4*Math.PI)<1e-7);
    assert.equal(error.details.removedVolumeMm3,0);
    return true;
  });
  assert.throws(()=>cut([block,a,b],{},cad,oc,phase=>{if(phase==='group-verified')throw Object.assign(Error('cancelled'),{code:'CANCELLED'});}),{code:'CANCELLED'});
  assert.equal(before,block.serialize());
}));
test('grouped cut failure ties the actual cutter back to its request reference',async()=>{
  const kernel=new CadKernel(oc);
  const block=cad.makeBox([0,0,0],[30,18,4]),a=cad.makeBox([7,6,-1],[12,12,5]);
  const duplicate=cad.deserializeShape(a.serialize()),c=cad.makeCylinder(1.4,6,[22,9,-1]);
  const outside=cad.makeBox([40,0,0],[42,2,5]);
  const sources=new Map([['stock',block],['first',a],['separate',c],['repeat',duplicate],['outside',outside]]);
  try{
    const failure=async refs=>kernel.operation({op:'groupedCut',refs,params:{}},sources,{});
    for(const refs of [['stock','first','repeat'],['stock','first','separate','repeat'],['stock','first','outside']]){
      const index=refs.length-1,toolId=refs[index];
      await assert.rejects(failure(refs),error=>{
        assert.equal(error.code,'NO_MATERIAL_REMOVED');
        assert.equal(error.path,`args.refs[${index}]`);
        assert.ok(error.message.includes(`第 ${index} 把刀具`));
        const expected={tool:index,commonVolumeMm3:toolId==='repeat'?120:0,removedVolumeMm3:0,toolId};
        if(toolId==='repeat')expected.group=1;
        assert.deepEqual(error.details,expected);
        assert.equal(error.report.toolId,toolId);
        return true;
      });
    }
    assert.ok(Math.abs(cad.measureVolume(block)-2160)<1e-7);
  }finally{[outside,c,duplicate,a,block].forEach(shape=>shape.delete());kernel.dispose();}
});
test('two independent loops can be bridged and sealed without moving the protected surface',()=>owned(hold=>{
  const ring=(r,center)=>hold(cad.assembleWire([hold(cad.makeCircle(r,center))]));
  const top=hold(cad.addHolesInFace(hold(cad.makeFace(ring(8,[0,0,4]))),[ring(3.4,[1,-.2,4])]));
  const inner=hold(cad.makeFace(ring(2,[1.5,.3,2.4])));
  const p={mode:'bridge',baseZ:0,edges:[1,0],reverseSecond:false,minGapMm:.5,maxGapMm:3,preserveMm:[[-5,0,4],[1.5,.3,2.4]]};
  const result=hold(patch([top,inner],p,cad,oc));
  assert.equal(result.detailReport.volumeMm3,signedVolume(result,oc));
  assert.equal(result.detailReport.freeEdges,0);
  assert.ok(result.detailReport.maxWitnessDriftMm<1e-5);
  const loop=hold(patch([top,inner],{...p,continuity:'G2'},cad,oc)).detailReport;
  assert.equal(loop.freeEdges,0);
  assert.equal(loop.continuityCheck.joins.length,3*loop.bridgeFaces);
  assert.equal(loop.continuityCheck.joins.filter(j=>j.type==='division').length,loop.bridgeFaces);
  assert.throws(()=>patch([top,inner],{...p,preserveMm:[[20,20,20]]},cad,oc));
}));
test('smooth bridge checks the sewn mixed-degree rails and every intermediate joint',()=>owned(hold=>{
  function surface(rows){
    const u=rows.length,v=rows[0].length,point=hold(new oc.gp_Pnt());
    const poles=hold(new oc.NCollection_Array2_gp_Pnt(1,u,1,v));
    const knots=hold(new oc.NCollection_Array1_double(1,2));
    knots.SetValue(1,0);knots.SetValue(2,1);
    const mult=n=>{
      const a=hold(new oc.NCollection_Array1_int(1,2));
      a.SetValue(1,n);a.SetValue(2,n);return a;
    };
    rows.forEach((row,i)=>row.forEach((p,j)=>{point.SetCoord(...p);poles.SetValue(i+1,j+1,point);}));
    const s=hold(new oc.Geom_BSplineSurface(poles,knots,knots,mult(u),mult(v),u-1,v-1,false,false));
    return hold(new cad.Face(hold(new oc.BRepBuilderAPI_MakeFace(s,1e-7)).Face()));
  }
  const left=surface([[[-7,-4,4.3],[-7,0,4.8],[-7,4,4.2]],[[-.45,-4,3.9],[-.1,0,4.7],[-.55,4,4]]]);
  const right=surface([[[.25,-4,2.4],[.4,-1.2,3],[.15,1.7,2.45],[.32,4,2.65]],
    [[5.5,-4,2.8],[5.6,-1.2,3],[5.8,1.7,3.25],[5.9,4,3.1]]]);
  const p={mode:'bridge',baseZ:0,edges:[2,0],reverseSecond:false,minGapMm:.5,maxGapMm:1,
    preserveMm:[[-7,0,4.525],[5.7,.1875,3.08125]]};
  const before=[left.serialize(),right.serialize()];
  const run=options=>hold(patch([left,right],normalizeOperationParams('patchOpening',{...p,...options}),cad,oc)).detailReport;
  for(const extra of [{divisions:[.5]},{continuity:'G0',divisions:[.5]}])
    assert.throws(()=>normalizeOperationParams('patchOpening',{...p,...extra}));
  const base=run({});
  assert.equal(base.continuity,'G0');assert.equal(base.bridgeFaces,1);
  const g1=run({continuity:'G1',divisions:[.22,.7]}),g2=run({continuity:'G2'});
  const adaptive=run({continuity:'G2',pairing:'adaptive',matches:[[.36,.35]],divisions:[.67]});
  assert.equal(adaptive.bridgeFaces,3);
  assert.equal(adaptive.divisions[1].parameter,.36);
  assert.ok(Math.abs(adaptive.divisions[1].secondParameter-.35)<1e-10);
  assert.equal(adaptive.continuityCheck.joins.length,8);
  assert.equal(adaptive.freeEdges,0);
  assert.throws(()=>run({pairing:'adaptive',continuity:'G2',matches:[[.3,.8],[.8,.3]]}));
  assert.throws(()=>run({matches:[[.35,.4]],continuity:'G2'}));
  assert.deepEqual(g1.divisions.map(s=>s.parameter),[0,.22,.7,1]);
  assert.ok(g1.continuityCheck.maxCurvatureDifferencePerMm>.1);
  assert.ok(g2.continuityCheck.maxCurvatureDifferencePerMm<.001);
  for(const q of [g1,g2]){
    assert.equal(q.freeEdges,0);assert.equal(q.solidCount,1);
    assert.ok(q.maxWitnessDriftMm<1e-5);
    assert.ok(q.bridgeFaces>=2);assert.equal(q.passes.length,q.bridgeFaces);
    const c=q.continuityCheck;
    assert.equal(c.joins.filter(j=>j.type==='division').length,q.bridgeFaces-1);
    assert.equal(c.joins.filter(j=>j.type==='source').length,2*q.bridgeFaces);
    assert.ok(c.joins.every(j=>j.gapMm<=1e-5&&j.angleDeg<=.05&&j.samples===33));
  }
  for(const options of [{continuity:'G3'},{divisions:[.4]},{continuity:'G2',divisions:[.33,.335]},
    {continuity:'G2',divisions:[.75,.5]},{continuity:'G2',reverseSecond:true},{continuity:'G1',preserveMm:[[2,3,40]]}])
    assert.throws(()=>run(options));
  const review=run({continuity:'G2',fairing:'audit'}),optimized=run({continuity:'G2',fairing:'optimize',maxDriftMm:.1});
  assert.equal(review.fairing.applied,false);
  assert.ok(optimized.fairing.applied&&optimized.fairing.driftUpperBoundMm<=.1);
  assert.ok(optimized.fairing.sampledDriftMm>0&&optimized.fairing.sampledDriftMm<=.1);
  assert.equal(optimized.freeEdges,0);assert.ok(optimized.continuityCheck.maxCurvatureDifferencePerMm<=.001);
  assert.ok(optimized.fairing.after.curvatureVariationRmsPerMm2<review.fairing.before.curvatureVariationRmsPerMm2);
  assert.equal(run({continuity:'G2',fairing:'optimize',maxDriftMm:0}).fairing.applied,false);
  assert.throws(()=>run({continuity:'G2',fairing:'optimize'}));
  assert.throws(()=>run({continuity:'G0',fairing:'audit'}));
  assert.deepEqual([left.serialize(),right.serialize()],before);
  const vertical=[left,right].map(face=>hold(hold(face.clone()).rotate(90,[0,0,0],[1,0,0])));
  const space={mode:'spatial',edges:p.edges,continuity:'G2',reverseSecond:false,output:'shell',
    minGapMm:1.35,maxGapMm:1.9,preserveMm:p.preserveMm.map(([x,y,z])=>[x,-z,y])};
  const connect=over=>hold(patch(vertical,normalizeOperationParams('patchOpening',{...space,...over}),cad,oc));
  const shell=connect({divisions:[.22,.7]});
  assert.ok(shell instanceof cad.Shell);assert.equal(shell.detailReport.solidCount,0);
  assert.equal(shell.detailReport.continuityCheck.joins.length,8);
  assert.ok(shell.detailReport.maxSourceSurfaceDriftMm<1e-6);
  assert.ok(connect({output:'patch',divisions:[]}) instanceof cad.Face);
  assert.throws(()=>connect({baseZ:0}));assert.throws(()=>connect({maxGapMm:1.45}),{code:'E_GAP'});
}));
test('review rejects substituted artifacts and cannot approve screenshots or an incomplete chain',()=>{
  const files={},hash=bytes=>binaryHash(bytes).slice(7),artifacts={};
  for(const [kind,name,value] of [['image','view.png',Uint8Array.of(137,80,78,71,13,10,26,10)],['project','model.webcad',Buffer.from('project')],['step','model.step',Buffer.from('DATA;geometry')]]){
    files[name]=value;artifacts[kind]={sha256:hash(value),bytes:value.length};
  }
  assert.throws(()=>reviewStages(zipSync({'view.png':files['view.png']})));
  files['receipt.json']=Buffer.from(JSON.stringify({schema:2,sequence:1,stage:'parts',parentSha256:null,revision:1,caseId:'case',runId:'a',instanceFingerprint:'b',artifacts,
    snapshot:{bodies:[{solidCount:1},{solidCount:1}],operations:[{}]},geometryHash:artifacts.step.sha256,outcome:'verified',
    cold:{verified:true,projectSha256:artifacts.project.sha256},findings:{verified:true,stepSha256:artifacts.step.sha256,sections:[1],protections:[2],unresolved:[]}}));
  assert.equal(reviewStages(zipSync(files),{decision:'accept',note:'checked'}).disposition,'incomplete');
  assert.throws(()=>reviewStages(zipSync(files),{expectedChainHash:'0'.repeat(64)}),{code:'STALE_REFERENCE'});
  files['model.step']=Buffer.from('DATA;other');assert.throws(()=>reviewStages(zipSync(files)));
});
