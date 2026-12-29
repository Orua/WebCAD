import test,{before} from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import init from 'replicad-opencascadejs';
import * as cad from 'replicad';
import {array,construct,edgeOf} from '../src/modeling/freeform/construction.js';
import {scope,validShape} from '../src/modeling/freeform/exact-input.js';
import {gordonSurface} from '../src/modeling/freeform/gordon.js';
import {CadKernel} from '../src/cad-kernel.js';
import {queryShapeGeometry} from '../src/geometry-query.js';

let oc;
before(async()=>{
  const wasmBinary=await readFile(new URL('../node_modules/replicad-opencascadejs/dist/replicad_single.wasm',import.meta.url));
  oc=await init({wasmBinary});cad.setOC(oc);
});
const ref=refIndex=>({refIndex,edgeId:0});
const params={uEdges:[0,1,2].map(ref),vEdges:[3,4].map(ref),closedU:false,closedV:false,toleranceMm:.001};
const run=(edges,p)=>construct('gordonSurface',gordonSurface,edges,p,cad);
const closeTo=(a,b,tol=1e-5)=>assert.ok(Math.abs(a-b)<=tol,`${a} vs ${b}`);
test('Gordon area follows short knot intervals in reports, body and selected face measurements',()=>{
  const {hold,close}=scope(),kernel=new CadKernel(oc);
  try{
    // Independent knot-by-knot integration of |Su x Sv|, mm².
    for(const [ys,hs,area] of [[[0,.08,11],[.6,2.1,3.4],162.102061],
      [[0,1.7,1.9,6,11],[.5,1.4,5.6,.9,2.9],209.286544]]){
      const edges=ys.map((y,i)=>hold(cad.makeThreePointArc([-6,y,0],[0,y,hs[i]],[6,y,0])));
      for(const x of [-6,6])edges.push(hold(cad.makeLine([x,0,0],[x,11,0])));
      const face=hold(run(edges,{...params,weightMode:'homogeneous',uEdges:ys.map((_,i)=>ref(i)),
        vEdges:[ys.length,ys.length+1].map(ref)}));
      const measured=kernel.exactMassProperties(face,0);
      closeTo(measured.area,area,.0002);
      closeTo(face.freeformReport.areaMm2,measured.area,1e-7);
      closeTo(queryShapeGeometry(face,oc,'face').items[0].areaMm2,measured.area,1e-7);
    }
  }finally{kernel.dispose();close();}
});
test('opposing parameterizations of a planar frame cannot produce a triply covered face',()=>{
  const {hold,close}=scope();
  try{
    const build=(low,mode)=>{
      const high=low.map((_,i)=>1-low[4-i]);
      const edges=[0,1,2,3].map(i=>{
        const h=i%2?12:0;
        const pts=(i%2?high:low).map(t=>hold(new oc.gp_Pnt(...(i<2?[t*12,h,0]:[h,t*12,0]))));
        const c=hold(new oc.Geom_BSplineCurve(array(oc.NCollection_Array1_gp_Pnt,pts,hold),
          array(oc.NCollection_Array1_double,[1,1.15,1.15,1.15,1],hold),
          array(oc.NCollection_Array1_double,[0,1],hold),array(oc.NCollection_Array1_int,[5,5],hold),4,false,true));
        return edgeOf(c,{oc,hold,cad});
      });
      return hold(run(edges,{...params,uEdges:[0,1].map(ref),vEdges:[2,3].map(ref),weightMode:mode}));
    };
    for(const mode of ['compatible','homogeneous']){
      assert.throws(()=>build([0,.001,.002,.003,1],mode),e=>e.code==='FREEFORM_NETWORK'&&/折返|退化/.test(e.message));
      const flat=build([0,.25,.5,.75,1],mode);
      closeTo(flat.freeformReport.areaMm2,144);
      assert.equal(flat.freeformReport.orientationCheck,'adjacent-uv-v1');
    }
  }finally{close();}
});
test('an inverted pocket wholly between Gordon grid samples is rejected in both weight modes',()=>{
  const {hold,close}=scope();
  try{
    function solve(a,b,weightMode,reverse=false,nudge=0,size=120){
      const edges=[0,1,2,3].map(i=>{
        // Monotone degree-four parameterizations of the four straight sides.
        // Tilt and translate the plane so its normal is not a world axis.
        const pts=[0,1,2,3,4].map(j=>{
          const t=j/4,x=size*(i%2?t*(1-b)+(j?b:0):t*(1-a)+(j===4?a:0));
          const h=i%2?size:0,[u,v]=i<2?[x,h]:[h,x];
          return hold(new oc.gp_Pnt(u+13,v*.6-19,v*.8+4));
        });
        if(reverse&&(i===0||i===3))pts.reverse();
        const curve=hold(new oc.Geom_BSplineCurve(array(oc.NCollection_Array1_gp_Pnt,pts,hold),
          array(oc.NCollection_Array1_double,[1,1+nudge,1+nudge,1+nudge,1],hold),
          array(oc.NCollection_Array1_double,[0,1],hold),array(oc.NCollection_Array1_int,[5,5],hold),4,false,true));
        return edgeOf(curve,{oc,hold,cad});
      });
      return hold(run(edges,{...params,uEdges:[0,1].map(ref),vEdges:[2,3].map(ref),weightMode}));
    }
    for(const mode of ['compatible','homogeneous']){
      for(const args of [[.83,.606,mode],[.83,.606,mode,true,1e-5],[.75,.70415,mode,true,0,12]]){
        assert.throws(()=>solve(...args),e=>e.code==='FREEFORM_NETWORK'&&
          e.report?.regularity?.method==='surface-jacobian-hull-v1');
      }
      const good=solve(.83,.603,mode,true,1e-5);
      assert.ok(validShape(good,oc)&&good.freeformReport.regularity.patches>1);
      closeTo(good.freeformReport.areaMm2,14400,.0001);
    }
  }finally{close();}
});
function guides(hold,heights=[1,2,3],reverse=-1){
  const arcs=heights.map((h,i)=>{
    const x=i===reverse?6:-6,y=i*5;
    return hold(cad.makeThreePointArc([x,y,0],[0,y,h],[-x,y,0]));
  });
  return [...arcs,...[-6,6].map(x=>hold(cad.makeLine([x,0,0],[x,10,0])))];
}

// Read the actual trimmed face. The source edge parameter is independent
// of the surface parameter (in particular after conic conversion).
function audit(face,edges,hold,swapped=false,heights=[1,2,3]){
  assert.ok(face instanceof cad.Face&&validShape(face,oc));
  assert.equal(face.faces.map(hold).length,1);
  assert.equal(face.solids.map(hold).length,0);
  const s=hold(new oc.BRepAdaptor_Surface(face.wrapped,true)),b=hold(s.BSpline());
  const r=face.freeformReport;
  assert.deepEqual(r.grid,[b.NbUPoles(),b.NbVPoles()]);
  assert.deepEqual(r.degrees,[b.UDegree(),b.VDegree()]);
  const weights=[];
  for(let i=1;i<=b.NbUPoles();i++)for(let j=1;j<=b.NbVPoles();j++){
    const w=b.Weight(i,j);
    assert.ok(Number.isFinite(w)&&w>0);weights.push(w);
  }
  closeTo(r.minWeight,Math.min(...weights),1e-12);
  closeTo(r.maxWeight,Math.max(...weights),1e-12);
  const arcStations=[0,.5,1],lineStations=[0,1];
  assert.deepEqual(r.uStations,swapped?arcStations:lineStations);
  assert.deepEqual(r.vStations,swapped?lineStations:arcStations);
  assert.equal(r.basis,'sampled');
  assert.ok(r.maxDeviationMm<=1e-5);
  assert.equal(r.uWorst.station,r.vStations[r.uWorst.curveIndex]);
  assert.equal(r.vWorst.station,r.uStations[r.vWorst.curveIndex]);
  assert.equal(r.uWorst.deviationMm,r.uDeviationMm);
  assert.equal(r.vWorst.deviationMm,r.vDeviationMm);
  const p=hold(new oc.gp_Pnt()),toFace=hold(new cad.DistanceQuery(face));
  const [du,dv,duu,dvv,duv]=Array.from({length:5},()=>hold(new oc.gp_Vec()));
  function distanceTo(query){
    const vertex=cad.makeVertex([p.X(),p.Y(),p.Z()]);
    try{return query.distanceTo(vertex);}finally{vertex.delete();}
  }
  const radii=heights.map(h=>({1:18.5,2:10,3:7.5})[h]);
  let guideToFace=0,isoToGuide=0,radiusError=0,minSignedJacobian=Infinity;
  for(const [i,edge] of edges.entries()){
    const source=hold(new oc.BRepAdaptor_Curve(edge.wrapped)),toGuide=hold(new cad.DistanceQuery(edge));
    const start=source.FirstParameter(),width=source.LastParameter()-start;
    for(let k=0;k<=128;k++){
      const t=k/128;
      source.D0(start+t*width,p);
      guideToFace=Math.max(guideToFace,distanceTo(toFace));
      const a=i<3?t:lineStations[i-3],b=i<3?arcStations[i]:t;
      s.D2(swapped?b:a,swapped?a:b,p,du,dv,duu,dvv,duv);
      isoToGuide=Math.max(isoToGuide,distanceTo(toGuide));
      if(i<3){
        const d=swapped?dv:du,dd=swapped?dvv:duu;
        const radius=d.Magnitude()**3/d.CrossMagnitude(dd);
        radiusError=Math.max(radiusError,Math.abs(radius-radii[i]));
        closeTo(p.Y(),i*5);
        if(k===64){closeTo(p.X(),0);closeTo(p.Z(),heights[i]);}
        if(k===0||k===128){closeTo(p.X(),k?6:-6);closeTo(p.Z(),0);}
      }
    }
  }
  for(let i=0;i<=64;i++)for(let j=0;j<=64;j++){
    s.D1(i/64,j/64,p,du,dv);
    const z=du.X()*dv.Y()-du.Y()*dv.X();
    minSignedJacobian=Math.min(minSignedJacobian,swapped?-z:z);
  }
  closeTo(guideToFace,0);closeTo(isoToGuide,0);closeTo(radiusError,0);
  assert.ok(minSignedJacobian>0);
  return {guideToFace,isoToGuide,radiusError,minSignedJacobian};
}

test('homogeneous Gordon interpolates three unequal circular arcs and both straight rails',t=>{
  const {hold,close}=scope();
  try{
    const edges=guides(hold),face=hold(run(edges,{...params,weightMode:'homogeneous'}));
    const r=face.freeformReport;
    assert.equal(r.weightMode,'homogeneous');
    assert.ok(r.samplesPerCurve>=129&&r.minNormalizedJacobian>0);
    const measured=audit(face,edges,hold);
    t.diagnostic(JSON.stringify({measured,report:r}));
  }finally{close();}
});

test('reversing the middle arc or exchanging the two families preserves all five loci',()=>{
  for(const swapped of [false,true]){
    const {hold,close}=scope();
    try{
      const edges=guides(hold,[1,2,3],swapped?-1:1);
      const axes=swapped?{uEdges:params.vEdges,vEdges:params.uEdges}:{};
      const face=hold(run(edges,{...params,...axes,weightMode:'homogeneous'}));
      audit(face,edges,hold,swapped);
    }finally{close();}
  }
});

test('the default and explicit compatible paths preserve the equal-weight cylinder and reject unequal arcs',()=>{
  const {hold,close}=scope();
  try{
    const unequal=guides(hold),heights=[2,2,2],equal=guides(hold,heights);
    for(const p of [params,{...params,weightMode:'compatible'}]){
      assert.throws(()=>run(unequal,p),/同组有理边权重不同.*weightMode: homogeneous/);
      const face=hold(run(equal,p)),r=face.freeformReport;
      assert.equal(r.weightMode,'compatible');
      assert.equal(r.samplesPerCurve,65);
      closeTo(cad.measureArea(face),200*Math.asin(.6),.001);
      audit(face,equal,hold,false,heights);
    }
    audit(hold(run(equal,{...params,weightMode:'homogeneous'})),equal,hold,false,heights);
  }finally{close();}
});

test('a rational spline with unequal end weights and an interior knot retains its exact locus',()=>{
  const {hold,close}=scope();
  try{
    const points=[[-6,0,0],[-5,0,1],[3,0,2],[6,0,0]].map(p=>hold(new oc.gp_Pnt(...p)));
    const curve=hold(new oc.Geom_BSplineCurve(array(oc.NCollection_Array1_gp_Pnt,points,hold),
      array(oc.NCollection_Array1_double,[2,1.5,2.6,3],hold),array(oc.NCollection_Array1_double,[0,.4,1],hold),
      array(oc.NCollection_Array1_int,[3,1,3],hold),2,false,true));
    const edges=guides(hold);
    edges[0]=edgeOf(curve,{oc,hold,cad});
    const face=hold(run(edges,{...params,weightMode:'homogeneous'})),s=hold(new oc.BRepAdaptor_Surface(face.wrapped,true));
    const p=hold(new oc.gp_Pnt()),q=hold(new oc.gp_Pnt());
    const ratio=Math.sqrt(2/3);
    for(let k=0;k<=128;k++){
      const x=k/128;
      curve.D0(x,p);s.D0(x/(x+(1-x)*ratio),0,q);
      closeTo(p.Distance(q),0,1e-8);
    }
    assert.ok(face.freeformReport.maxDeviationMm<=1e-5);
  }finally{close();}
});

test('open homogeneous mode rejects unsupported networks before interpolation',()=>{
  const {hold,close}=scope();
  try{
    const edges=guides(hold),p={...params,weightMode:'homogeneous'};
    const withRail=rail=>[...edges.slice(0,3),hold(rail),edges[4]];
    assert.throws(()=>run(withRail(cad.makeLine([-6,0,0],[-6,9,0])),p),/未相交/);
    assert.throws(()=>run(withRail(cad.makeLine([-8,0,.5],[8,0,.5])),p),/一个明确交点/);
    assert.throws(()=>run(edges,{...p,closedU:true}),/开放边/);
    assert.throws(()=>run(edges,{...p,closedV:true}),/开放边/);
    assert.throws(()=>run(edges,{...p,uEdges:[0,2,1].map(ref)}),/两个端点|错序/);
    assert.throws(()=>run(edges,{...p,uEdges:[0,0,2].map(ref)}),/重复/);
    assert.throws(()=>run(edges,{...p,vEdges:[ref(3)]}),/2–8/);
    assert.throws(()=>run(edges,{...p,uEdges:Array(9).fill(ref(0))}),/2–8/);
    assert.throws(()=>run(edges,{...p,weightMode:'approximate'}),/weightMode/);
  }finally{close();}
});

test('positive guide weights cannot mask a negative combined control weight',()=>{
  const {hold,close}=scope();
  try{
    function side(alongU,h){
      const points=[0,3,6,9].map(x=>hold(new oc.gp_Pnt(alongU?x:h,alongU?h:x,0)));
      const curve=hold(new oc.Geom_BSplineCurve(array(oc.NCollection_Array1_gp_Pnt,points,hold),
        array(oc.NCollection_Array1_double,[1,.2,.2,1],hold),array(oc.NCollection_Array1_double,[0,1],hold),
        array(oc.NCollection_Array1_int,[4,4],hold),3,false,true));
      return edgeOf(curve,{oc,hold,cad});
    }
    const edges=[side(true,0),side(true,9),side(false,0),side(false,9)];
    const p={...params,weightMode:'homogeneous',uEdges:[0,1].map(ref),vEdges:[2,3].map(ref)};
    assert.throws(()=>run(edges,p),/组合后的权重必须有限且为正/);
  }finally{close();}
});
