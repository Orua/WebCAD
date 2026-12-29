import test, {before} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import init from 'replicad-opencascadejs';
import * as cad from 'replicad';
import {CadKernel} from '../src/cad-kernel.js';
import {buildSurfaceFill} from '../src/modeling/manufacturing/surface-fill.js';
import {surfaceFillExample} from '../src/modeling/manufacturing/surface-fill-contract.js';
import {getTool,searchTools} from '../src/page-api-docs.js';

let oc;
before(async () => {
  const wasmBinary = await fs.readFile(new URL('../node_modules/replicad-opencascadejs/dist/replicad_single.wasm',import.meta.url));
  oc = await init({wasmBinary});
  cad.setOC(oc);
});

function expectValid(shape,kind) {
  const check = new oc.BRepCheck_Analyzer(shape.wrapped,true,false,false);
  try {
    assert.ok(check.IsValid());
    assert.ok(shape instanceof kind);
  } finally {check.delete();}
}

test('Agent can discover and build an exact planar ellipse in one fill operation',async()=>{
  assert.equal(searchTools({query:'做一个椭圆形平面',limit:1}).items[0]?.id,'surfaceFill');
  assert.equal(getTool({id:'surfaceFill'}).ellipseExample.boundary.kind,'ellipse');
  const params={boundary:{kind:'ellipse',centerMm:[2,-3,5],majorDiameterMm:100,minorDiameterMm:60},output:{kind:'surface'}};
  const kernel=new CadKernel(oc);
  try{
    const {bodies}=await kernel.rebuild({version:2,imports:{},features:[{id:'oval',op:'surfaceFill',params,refs:[]}]});
    assert.equal(bodies[0].solidCount,0);
    const face=kernel.shapes.get('oval');
    expectValid(face,cad.Face);
    assert.equal(face.geomType,'PLANE');
    assert.ok(Math.abs(cad.measureArea(face)-1500*Math.PI)<1e-7);
    const edges=face.edges;
    try{assert.deepEqual(edges.map(edge=>edge.geomType),['ELLIPSE']);}finally{edges.forEach(edge=>edge.delete());}
    assert.throws(()=>buildSurfaceFill([],{...params,points:[[2,-3,7]]},cad),{code:'SURFACE_FILL_BOUNDARY'});
  }finally{kernel.dispose();}
});

test('the document worker keeps a smooth XYZ outline and makes a new solid',async () => {
  const kernel = new CadKernel(oc);
  const document = {version:2, imports:{}, features:[
    {id:'shield',op:'surfaceFill',params:surfaceFillExample,refs:[]},
  ]};
  const {bodies} = await kernel.rebuild(document);
  assert.equal(bodies.length,1);
  assert.equal(bodies[0].solidCount,1);
  const solid = kernel.shapes.get('shield');
  expectValid(solid,cad.Solid);
  assert.ok(cad.measureVolume(solid)>0);
  const report = bodies[0].surfaceFillReport;
  assert.ok(report.boundaryDeviationMm<0.001);
  assert.ok(report.pointDeviationMm<0.01);
  assert.equal(report.thicknessMm,-1.2);
});

test('an exact guide and a selected edge endpoint both constrain the patch',() => {
  const ridge = cad.makeThreePointArc([-10,0,1],[0,0,3],[10,0,1]);
  const vertex = {refIndex:0,edgeId:0,nearMm:[-10,0,1]};
  const outline = [[-15,0,0],[-8,-6,0],[7,-6,0],[15,0,0],[8,6,0],[-7,6,0]];
  const params = {boundary:{kind:'points',curve:'smooth',points:outline},points:[vertex],
    guideEdges:[{refIndex:0,edgeId:0}],output:{kind:'surface'}};
  const face = buildSurfaceFill([ridge],params,cad);
  try {
    expectValid(face,cad.Face);
    assert.equal(face.surfaceFillReport.guideCount,1);
    assert.ok(face.surfaceFillReport.guideDeviationMm<0.01);
    assert.equal(face.surfaceFillReport.initialGuideDeviationMm,undefined);
    assert.ok(face.surfaceFillReport.pointDeviationMm<0.01);
    assert.throws(()=>buildSurfaceFill([ridge],{...params,points:[{...vertex,nearMm:[1,1,1]}]},cad),
      {code:'SURFACE_FILL_REFERENCE'});
  } finally {face.delete();ridge.delete();}
});

test('guide deviations between the original stations trigger a tighter fit before normal thickening',()=>{
  const guide=[[-7,-.5,.4],[0,0,1.65],[8,.65,.38]];
  const params={
    boundary:{kind:'points',curve:'smooth',points:[[-10,-5,0],[-2,-7,0],[8,-6,0],[12,0,0],[7,7,0],[-3,8,0],[-11,3,0]]},
    points:[{refIndex:0,edgeId:0,nearMm:guide[0]},[.6,-2.3,1.2]],
    guideEdges:[{refIndex:0,edgeId:0}],toleranceMm:.01,output:{kind:'surface'},
  };
  const [hold,release]=cad.localGC();
  try {
    const ridge=hold(cad.makeThreePointArc(...guide));
    const face=hold(buildSurfaceFill([ridge],params,cad));
    const solid=hold(buildSurfaceFill([ridge],{...params,output:{kind:'thickened',thicknessMm:-.68}},cad));
    expectValid(face,cad.Face);
    expectValid(solid,cad.Solid);
    for(const {surfaceFillReport:r} of [face,solid]){
      assert.ok(r.initialGuideDeviationMm>.014);
      assert.ok(r.guideCheckSamples>25);
      assert.ok(r.guideDeviationMm<=params.toleranceMm);
    }
    const query=hold(new cad.DistanceQuery(face));
    for(let i=0;i<=256;i++){
      const point=hold(ridge.pointAt(i/256)),vertex=hold(cad.makeVertex(point.toTuple()));
      assert.ok(query.distanceTo(vertex)<=params.toleranceMm,'guide sample '+i);
    }
    for (const [u,v] of [[.36,.45],[.48,.53],[.61,.58],[.71,.51]]) {
      const p=hold(face.pointOnSurface(u,v)).toTuple(),n=hold(face.normalAt(p)).toTuple();
      const normal=hold(cad.makeLine(p.map((x,i)=>x-2*n[i]),p.map((x,i)=>x+2*n[i])));
      const edges=hold(solid.intersect(normal)).edges.map(hold);
      assert.equal(edges.length,1);
      assert.ok(Math.abs(edges[0].length-.68)<1e-4);
    }
    // A surface extension outside the trim cannot satisfy the guide.
    const outside=hold(cad.makeThreePointArc(guide[0],guide[1],[14,.65,.38]));
    assert.throws(()=>buildSurfaceFill([outside],params,cad),{code:'SURFACE_FILL_TOLERANCE'});
  } finally {release();}
});

test('a selected G2 seam matches actual surface derivatives and an open boundary is rejected',() => {
  const a=[-12,-7,0], b=[12,-7,0], c=[15,0,0], d=[9,8,0], e=[-6,8,0], f=[-14,1,0];
  const support = cad.makePolygon([b,a,[-12,-13,0],[12,-13,0]]);
  const edges = support.edges;
  const edgeId = edges.findIndex(edge=>Math.abs(edge.length-24)<1e-6);
  edges.forEach(edge=>edge.delete());
  const rim = [[b,c],[c,d],[d,e],[e,f],[f,a]].map(([from,to])=>cad.makeLine(from,to));
  const seam = {kind:'G2',refIndex:0,edgeId,supportFaceId:0};
  const others = rim.map((_,i)=>({kind:'G0',refIndex:i+1,edgeId:0}));
  const params = {boundary:{kind:'edges',edges:[others[2],seam,others[4],others[0],others[3],others[1]]},
    points:[[0,2,2.1]],output:{kind:'thickened',thicknessMm:-1}};
  const sources = [support,...rim], solid = buildSurfaceFill(sources,params,cad);
  try {
    expectValid(solid,cad.Solid);
    assert.equal(solid.surfaceFillReport.g2EdgeCount,1);
    assert.ok(solid.surfaceFillReport.maxNormalAngleDeg<0.1);
    assert.ok(solid.surfaceFillReport.curvatureErrorPerMm<0.01);
    assert.throws(()=>buildSurfaceFill(sources.slice(0,-1),{...params,
      boundary:{kind:'edges',edges:[seam,...others.slice(0,-1)]}},cad),{code:'SURFACE_FILL_BOUNDARY'});
    assert.throws(()=>buildSurfaceFill(sources,{...params,
      boundary:{kind:'edges',edges:[{...seam,supportFaceId:2},...others]}},cad),{code:'SURFACE_FILL_SUPPORT'});
  } finally {solid.delete();sources.forEach(shape=>shape.delete());}
});
