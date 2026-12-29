import test,{before} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import init from 'replicad-opencascadejs';
import * as cad from 'replicad';
import {construct} from '../src/modeling/freeform/construction.js';
import {validShape} from '../src/modeling/freeform/exact-input.js';
let oc;
before(async()=>{
  const wasmBinary=await fs.readFile(new URL('../node_modules/replicad-opencascadejs/dist/replicad_single.wasm',import.meta.url));
  oc=await init({wasmBinary});cad.setOC(oc);
});
const e=(refIndex,edgeId=0)=>({refIndex,edgeId});
const f=(refIndex,faceId=0)=>({refIndex,faceId});
const dispose=(...items)=>items.forEach(v=>v?.delete());
const near=(a,b,tol=1e-5)=>assert.ok(Math.abs(a-b)<=tol,a+' vs '+b);
import {surfaceOps} from '../src/modeling/freeform/surface-ops.js';
import {buildNetworkSurface} from '../src/modeling/freeform/network-surface.js';
import {variableBridge} from '../src/modeling/freeform/variable-bridge.js';
import {buildSurfaceFill} from '../src/modeling/manufacturing/surface-fill.js';
import {buildFittedSurface} from '../src/fitted-surface.js';
import {surfaceTrim} from '../src/surface-repair.js';
const run=(id,s,p)=>construct(id,surfaceOps[id],s,p,cad);
const gridPatch=fn=>buildFittedSurface({points:Array.from({length:5},(_,i)=>
  Array.from({length:5},(_,j)=>fn(i/4,j/4))),interpolation:'uniformCubic',tolerance:.001},cad);
test('a tiny window is still a hole when joining surfaces or developing a cylinder',()=>{
  const saddle=x0=>gridPatch((u,v)=>{const x=x0+100*u,y=100*v;return [x,y,.002*(x-50)*(y-50)];});
  const left=saddle(0),right=saddle(100),cyl=cad.makeCylinder(32,100),faces=cyl.faces;
  const wall=faces.find(x=>x.geomType==='CYLINDRE'),base=left.faces[0];
  try{
    for(const join of [true,false]){
      const op=join?part=>run('joinSurfaces',[part,right],{faces:[f(0),f(1)]}):part=>run('flattenFace',[part],{target:f(0)});
      const face=join?base:wall;
      dispose(op(face));
      const tool=join?cad.makeBox([49.9,49.9,-30],[50.1,50.1,30]):cad.makeBox([-35,-.1,49.9],[-30,.1,50.1]);
      const cut=surfaceTrim({face,tool,mode:'cut'},cad),wires=cut.wires;
      try{
        assert.equal(wires.length,2);
        assert.throws(()=>op(cut),e=>e.code==='FREEFORM_TOLERANCE'&&/内环/.test(e.message));
      }finally{dispose(...wires,cut,tool);}
    }
  }finally{dispose(base,...faces,cyl,left,right);}
});
test('an open edge notch cannot be filled by a join or a cylindrical development',()=>{
  const saddle=x0=>gridPatch((u,v)=>[x0+90*u,80*v,.0015*(x0+90*u-45)*(80*v-40)]);
  const left=saddle(0),right=saddle(90),cyl=cad.makeCylinder(24,80),faces=cyl.faces;
  const wall=faces.find(x=>x.geomType==='CYLINDRE'),base=left.faces[0];
  try{
    for(const join of [true,false]){
      const tool=join?cad.makeBox([44.975,-.025,-20],[45.025,.025,20]):cad.makeBox([-27,-.025,-.025],[-21,.025,.025]);
      const part=surfaceTrim({face:join?base:wall,tool,mode:'cut'},cad),wires=part.wires;
      const probe=cad.makeVertex(join?[45,.0125,0]:[-24,0,.0125]);
      try{
        assert.equal(wires.length,1);
        assert.throws(()=>join?run('joinSurfaces',[part,right],{faces:[f(0),f(1)]}):
          run('flattenFace',[part],{target:f(0)}),e=>e.code==='FREEFORM_TOLERANCE'&&/缺口/.test(e.message));
        near(cad.measureDistanceBetween(part,probe),.0125,1e-6);
      }finally{dispose(...wires,part,tool,probe);}
    }
  }finally{dispose(base,...faces,cyl,left,right);}
});
test('joining saddle charts rejects a double cover and retains a spatial crease',()=>{
  const patch=(x0,x1,slope=0)=>gridPatch((u,v)=>{
    const x=x0+(x1-x0)*u,y=v*30;
    return [x,y,.008*x*(y-15)+slope*x];
  });
  const l=patch(-40,0),r=patch(0,24),crease=patch(0,-24,.8),fold=patch(0,-24);
  const join=other=>run('joinSurfaces',[l,other],{faces:[f(0),f(1)]});
  try{
    for(const other of [r,crease]){
      const s=join(other);
      try{near(cad.measureArea(s),cad.measureArea(l)+cad.measureArea(other),.01);}
      finally{dispose(s);}
    }
    assert.throws(()=>join(fold),e=>e.code==='FREEFORM_TOLERANCE'&&/重叠/.test(e.message));
  }finally{dispose(l,r,crease,fold);}
});
test('a folded strip must not penetrate an earlier face, even at the last fraction of a span',()=>{
  function fold(points,reject){
    const pieces=points.slice(1).map(([x,z],i)=>gridPatch((u,v)=>
      [points[i][0]*(1-u)+x*u,8*v,points[i][1]*(1-u)+z*u]));
    const join=()=>run('joinSurfaces',pieces,{faces:pieces.map((p,i)=>f(i))});
    try{
      if(reject)assert.throws(join,e=>e.code==='FREEFORM_TOLERANCE'&&/内部交线/.test(e.message));
      else dispose(join());
    }finally{dispose(...pieces);}
  }
  const start=[[0,0],[12,0],[12,5]];
  fold([...start,[2,-5]],true);
  fold([...start,[2,-5]].reverse(),true);
  fold([...start,[2,-.03]],true);
  fold([...start,[2,.03]],false);
  fold([[0,0],[12,0],[20,5],[15,-5]],false);
});
test('a three-panel joined surface preserves two creases and their analytic slant areas',()=>{
  const xs=[-7.2,-2.5,4.1,9.3],slopes=[-.31,.16,-.11],width=8.55,z=[2.4];
  let area=0;
  for(const [i,m] of slopes.entries()){
    const dx=xs[i+1]-xs[i];
    area+=dx*width*Math.hypot(1,m);
    z.push(z[i]+dx*m);
  }
  const pieces=slopes.map((m,i)=>gridPatch((u,v)=>{
    const d=u*(xs[i+1]-xs[i]);
    return [xs[i]+d,v*width,z[i]+m*d];
  }));
  let result;
  try{
    result=run('joinSurfaces',pieces,{faces:pieces.map((_,i)=>f(i))});
    near(result.freeformReport.areaMm2,area,1e-6);
    assert.ok(result.freeformReport.joins.every(row=>row.knotMultiplicity>0));
    for(const [i,m] of slopes.entries())for(const t of [.01,.5,.99]){
      const dx=t*(xs[i+1]-xs[i]),v=cad.makeVertex([xs[i]+dx,width/2,z[i]+m*dx]);
      try{near(cad.measureDistanceBetween(result,v),0,1e-7);}finally{v.delete();}
    }
  }finally{dispose(result,...pieces);}
});
test('split a saddle along its V isocurve and recover one exact face, including its interior',()=>{
  const pt=(x,y)=>[x,y,.03*x*y],edges=[...[0,10].map(y=>cad.makeLine(pt(0,y),pt(16,y))),...[0,16].map(x=>cad.makeLine(pt(x,0),pt(x,10)))];
  const a=buildNetworkSurface(edges,{uEdges:[e(0),e(1)],vEdges:[e(2),e(3)]},cad);
  const split=run('splitSurface',[a],{target:f(0),axis:'V',positions:[.35]});
  assert.equal(split.freeformReport.faceCount,2);
  const joined=run('joinSurfaces',[split],{faces:[f(0,0),f(0,1)]});
  near(cad.measureArea(joined),cad.measureArea(a));
  const surface=oc.BRep_Tool.Surface(joined.wrapped),{UMin,UMax,VMin,VMax}=oc.BRepTools.UVBounds(joined.wrapped);
  for(let i=0;i<=10;i++)for(let j=0;j<=10;j++){
    const p=surface.Value(UMin+(UMax-UMin)*i/10,VMin+(VMax-VMin)*j/10);
    near(p.Z(),.03*p.X()*p.Y());p.delete();
  }
  const curve=run('curveOnSurface',[joined],{target:f(0),uvPoints:[[.1,.1],[.5,.7],[.9,.9]],closed:false});
  assert.ok(validShape(curve,oc)&&curve.length>10);
  dispose(surface,curve,joined,split,a,...edges);
});
test('split requires a distinct finished boundary for each requested isocurve',()=>{
  const plane=cad.makePolygon([[0,0,0],[16,0,0],[16,10,0],[0,10,0]]);
  const split=positions=>run('splitSurface',[plane],{target:f(0),axis:'V',positions});
  try {
    const separated=split([.7,.3,.8]);
    const faces=separated.faces;
    try {
      assert.equal(faces.length,4);
      const areas=faces.map(face=>cad.measureArea(face)).sort((a,b)=>a-b);
      [16,32,48,64].forEach((area,i)=>near(areas[i],area));
    } finally {dispose(...faces,separated);}
    assert.throws(()=>split([.3,.7,.70000002]),{code:'FREEFORM_TOLERANCE'});
  } finally {plane.delete();}
});

test('split smooth trimmed fill with one and two full isoparametric boundaries',()=>{
  const dome=buildSurfaceFill([],{boundary:{kind:'points',curve:'smooth',
    points:[[-15,-10,0],[0,-12,0],[15,-10,0],[15,10,0],[0,12,0],[-15,10,0]]},
    points:[[0,0,3]],output:{kind:'surface'}},cad);
  try {
    const {UMin,UMax}=oc.BRepTools.UVBounds(dome.wrapped);
    for (const positions of [[.5],[.7,.3]]) {
      const split=run('splitSurface',[dome],{target:f(0),axis:'U',positions});
      const faces=split.faces, borders=faces.map(face=>face.edges);
      try {
        assert.equal(faces.length,positions.length+1);
        assert.ok(faces.every(face=>face.geomType==='BSPLINE_SURFACE' && validShape(face,oc)));
        assert.ok(split.freeformReport.areaErrorMm2<1e-3);
        const shared=borders.flatMap((edges,index)=>edges.filter(edge=>borders.slice(index+1).some(next=>next.some(other=>other.isSame(edge)))));
        assert.equal(shared.length,positions.length);
        const cuts=shared.map(edge=>{
          const adjacent=faces[borders.findIndex(edges=>edges.includes(edge))];
          const curve=new oc.BRepAdaptor_Curve2d(edge.wrapped,adjacent.wrapped);
          const uv=curve.Value((curve.FirstParameter()+curve.LastParameter())/2);
          try{return (uv.X()-UMin)/(UMax-UMin);}finally{dispose(uv,curve);}
        }).sort((a,b)=>a-b);
        [...positions].sort((a,b)=>a-b).forEach((position,i)=>near(cuts[i],position,1e-7));
      } finally {dispose(...borders.flat(),...faces,split);}
    }
  } finally {dome.delete();}
});
test('cylindrical waterlines, missing levels, cylindrical and conical developments',()=>{
  const cylinder=cad.makeCylinder(5,12),faces=cylinder.faces,side=faces.find(x=>x.geomType==='CYLINDRE');
  const water=run('waterlines',[side],{target:f(0),origin:[0,0,0],direction:[0,0,1],offsetsMm:[3,6,9,13]});
  assert.deepEqual(water.freeformReport.levels.map(l=>l.count),[1,1,1,0]);near(water.freeformReport.lengthMm,30*Math.PI);
  const flat=run('flattenFace',[side],{target:f(0)});
  near(cad.measureArea(flat),120*Math.PI);
  const cone=cad.draw().movePointerTo([0,0]).lineTo([5,0]).lineTo([2,4]).lineTo([0,4]).close().sketchOnPlane('XZ').revolve();
  const coneFaces=cone.faces,wall=coneFaces.find(x=>x.geomType!=='PLANE');
  const sector=run('flattenFace',[wall],{target:f(0)});
  near(cad.measureArea(sector),35*Math.PI);
  assert.throws(()=>run('flattenFace',[faces.find(x=>x.geomType==='PLANE')],{target:f(0)}));
  dispose(sector,flat,water,...faces,...coneFaces,cone,cylinder);
});

import {buildSurfaceBridge} from '../src/modeling/freeform/surface-bridge.js';

test('translated semicircular rims on coaxial cylinders retain exact curvature on both trims',()=>{
 const wall=z=>{
  const arc=cad.makeThreePointArc([18,-6,z],[24,0,z],[18,6,z]);
  const vector=new oc.gp_Vec(0,0,3),prism=new oc.BRepPrimAPI_MakePrism(arc.wrapped,vector,true,true);
  try{return cad.cast(prism.Shape());}finally{dispose(prism,vector,arc);}
 };
 const sides=[wall(0),wall(9)];
 try{
  const pick=(refIndex,z)=>{
   const edges=sides[refIndex].edges;
   try{return {refIndex,faceId:0,edgeId:edges.findIndex(edge=>edge.geomType==='CIRCLE'&&Math.abs(edge.startPoint.z-z)<1e-6)};}
   finally{dispose(...edges);}
  };
  const a=pick(0,3),b=pick(1,9);
  for(const continuity of ['G1','G2']){
   const patch=buildSurfaceBridge(sides,{a:{...a,continuity},b:{...b,continuity},tension:1,pairing:'direct',toleranceMm:.01},cad);
   try{
    assert.equal(patch.geomType,'CYLINDRE');near(cad.measureArea(patch),36*Math.PI);
    const q=patch.freeformReport.seamQuality;
    assert.ok(q.reached&&q.validSamples===82&&q.maxGapMm<1e-7&&q.maxAngleDeg<1e-6&&q.maxCurvatureDeltaPerMm<1e-7);
   }finally{dispose(patch);}
  }
 }finally{dispose(...sides);}
});

test('periodic U explicitly chooses the short direction while old paths retain their turns',()=>{
 const shaft=cad.makeCylinder(17,4),faces=shaft.faces;
 const faceId=faces.findIndex(face=>face.geomType==='CYLINDRE');
 const draw=(a,b,extra={})=>run('curveOnSurface',[shaft],{target:f(0,faceId),uvPoints:[[a,.5],[b,.5]],closed:false,...extra});
 try{
  for(const [a,b,shortestU,fraction] of [[.98,.02,false,.96],[.98,.02,true,.04],[.02,.98,true,.04],[0,1,false,1]]){
   const line=draw(a,b,shortestU?{shortestU}:{});
   try{near(line.length,34*Math.PI*fraction);}finally{line.delete();}
  }
  assert.throws(()=>draw(0,1,{shortestU:true}),{code:'FREEFORM_CURVE'});
  assert.throws(()=>draw(.98,.02,{shortestU:true,target:f(0,faces.findIndex(face=>face.geomType==='PLANE'))}),{code:'FREEFORM_CURVE'});
 }finally{dispose(...faces,shaft);}
});

test('closed surface curves require three distinct points on the actual cylinder',()=>{
  const shaft=cad.makeCylinder(10,20),faces=shaft.faces;
  const faceId=faces.findIndex(face=>face.geomType==='CYLINDRE');
  const draw=(uvPoints,closed)=>run('curveOnSurface',[shaft],{target:f(0,faceId),uvPoints,closed});
  try {
    assert.throws(()=>draw([[.2,.2],[.5,.5]],true),{code:'FREEFORM_CURVE'});
    assert.throws(()=>draw([[0,.2],[.5,.5],[1,.2]],true),{code:'FREEFORM_CURVE'});
    const open=draw([[.2,.2],[.5,.5]],false);
    const loop=draw([[.2,.2],[.5,.5],[.3,.7]],true);
    try {
      assert.ok(open.length>0&&validShape(open,oc));
      const a=loop.startPoint,b=loop.endPoint;
      try {near(Math.hypot(a.x-b.x,a.y-b.y,a.z-b.z),0);assert.ok(validShape(loop,oc));}
      finally {dispose(a,b);}
    } finally {dispose(open,loop);}
  } finally {dispose(...faces,shaft);}
});

test('collinear UV stations remain valid as open curves and are rejected as closed loops',()=>{
  const shaft=cad.makeCylinder(10,20), box=cad.makeBox([0,0,0],[20,20,10]);
  const cases=[
    [shaft,[[.2,.2],[.35,.35],[.5,.5]],19.78145],
    [shaft,[[.1,.1],[.3,.3],[.6,.6],[.9,.9]],52.75053],
    [shaft,[[.1,.5],[.4,.5],[.8,.5]],43.98230],
    [box,[[.2,.2],[.5,.5],[.8,.8]],Math.hypot(12,6)]
  ];
  try{
    for(const [source,uvPoints,length] of cases){
      const draw=closed=>run('curveOnSurface',[source],{target:f(0),shortestU:false,uvPoints,closed});
      const open=draw(false);
      try{near(open.length,length,1e-4);assert.ok(validShape(open,oc));}
      finally{open.delete();}
      assert.throws(()=>draw(true),{code:'FREEFORM_CURVE',message:/不共线/});
    }
  }finally{dispose(shaft,box);}
});

test('variable bridges reject crossed rails whose middle collapses even with neutral weights',()=>{
  const supports=[0,8].map(y=>cad.makePolygon([[0,y,0],[12,y,0],[12,y,4],[0,y,4]]));
  const rails=supports.map((face,refIndex)=>{
    const edges=face.edges;
    try {
      return e(refIndex,edges.findIndex(edge=>{
        const a=edge.startPoint,b=edge.endPoint;
        try{return a.z===0&&b.z===0;}finally{dispose(a,b);}
      }));
    } finally {dispose(...edges);}
  });
  const params={faceA:f(0),faceB:f(1),edgeA:rails[0],edgeB:rails[1],orderA:'G0',orderB:'G0',
    tensionsA:[1],tensionsB:[1],optimize:'manual',toleranceMm:.01};
  const bridge=(reverse,localWeights)=>construct('variableBridge',variableBridge,supports,{...params,reverse,localWeights},cad);
  try {
    for(const weights of [undefined,[[.5,.125,1,1]]]){
      const patch=bridge(false,weights);
      try{near(cad.measureArea(patch),96);}finally{patch.delete();}
      assert.throws(()=>bridge(true,weights),{code:'FREEFORM_TOLERANCE'});
    }
  } finally {dispose(...supports);}
});

test('G0 bridge aligns oppositely wound parallel edges and reports position continuity',()=>{
  const supports=[[0,0],[25,5]].map(([y,z])=>buildSurfaceFill([],{
    boundary:{kind:'points',curve:'segments',points:[[0,y,z],[20,y,z],[20,y+10,z],[0,y+10,z]]},
    output:{kind:'surface'},
  },cad));
  const refs=supports.map((face,refIndex)=>{
    const edges=face.edges;
    try {
      const y=refIndex?25:10;
      return e(refIndex,edges.findIndex(edge=>{
        const point=edge.pointAt(.5);
        try {return Math.abs(point.y-y)<1e-7;} finally {point.delete();}
      }));
    } finally {dispose(...edges);}
  });
  const params={faceA:f(0),faceB:f(1),edgeA:refs[0],edgeB:refs[1],orderA:'G0',orderB:'G0',
    tensionsA:[.5],tensionsB:[.5],optimize:'manual',toleranceMm:.05};
  try {
    for(const reverse of [false,true]){
      const patch=construct('variableBridge',variableBridge,supports,{...params,reverse},cad);
      try {
        const {maxAngleDeg,seamQuality,controls,pairing}=patch.freeformReport;
        assert.ok(validShape(patch,oc));
        near(cad.measureArea(patch),20*Math.hypot(15,5));
        assert.ok(controls.minRelativeJacobian>.99);
        assert.deepEqual(pairing,{reverseSecond:true,autoAligned:!reverse});
        assert.equal(maxAngleDeg,null);
        assert.equal(seamQuality.maxAngleDeg,null);
        assert.ok(seamQuality.edges.every(edge=>edge.reached&&edge.maxAngleDeg===null));
      } finally {patch.delete();}
    }
  } finally {dispose(...supports);}
});
