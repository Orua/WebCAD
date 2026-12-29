import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import test,{before} from 'node:test';
import * as cad from 'replicad';
import init from 'replicad-opencascadejs';
import {buildFittedSurface} from '../src/fitted-surface.js';
import {construct} from '../src/modeling/freeform/construction.js';
import {scope,tuple,validShape} from '../src/modeling/freeform/exact-input.js';
import {variableBridge} from '../src/modeling/freeform/variable-bridge.js';
import {hasSurfaceSolveReport} from '../src/local-checkpoint-reports.js';
import {CadKernel} from '../src/cad-kernel.js';
import {queryShapeGeometry} from '../src/geometry-query.js';

test('weighted bridges with guides need both continuous checks on a saved result',()=>{
  const op='variableBridge',midGuides=[[.5,1,2,3]],params={localWeights:[[.5,.1,1,1]],midGuides};
  const regularity={method:'surface-jacobian-hull-v1',patches:1};
  const keep=(controls,overrides)=>hasSurfaceSolveReport({op,params},{freeformReport:{
    kind:op,areaMethod:'adaptive',areaMm2:96,seamQuality:{reached:true},controls:{regularity,midGuides,...controls},...overrides}});
  const foldGuard={method:'bridge-progress-bernstein-v1',patches:1};
  const tensionGuard={method:'bridge-tension-bernstein-v1',intervals:1};
  assert.equal(keep({foldGuard}),false);
  assert.equal(keep({tensionGuard}),false);
  assert.equal(keep({foldGuard,tensionGuard,regularity:null}),false);
  assert.equal(keep({foldGuard,tensionGuard},{areaMethod:undefined}),false);
  assert.equal(keep({foldGuard,tensionGuard},{areaMm2:0}),false);
  assert.equal(keep({foldGuard,tensionGuard}),true);
});

let oc;
before(async()=>{
  const wasmBinary=await fs.readFile(new URL('../node_modules/replicad-opencascadejs/dist/replicad_single.wasm',import.meta.url));
  oc=await init({wasmBinary});cad.setOC(oc);
});

const polys=[[[0,-4,0],[12,-4,0],[12,0,0],[0,0,0]],[[0,8,1],[12,8,1],[12,12,1],[0,12,1]]];
const pins=[[.237,9.156,4,.85],[.537,5.556,4,1.1],[.811,2.268,4,.35]];
const near=(a,b,tol=1e-8)=>assert.ok(Math.abs(a-b)<=tol,a+' vs '+b);
const gap=(a,b)=>Math.hypot(...a.map((x,i)=>x-b[i]));

function setup(t){
  const {hold,close}=scope();
  t.after(close);
  const sources=polys.map(poly=>hold(cad.makePolygon(poly)));
  function rail(face,refIndex,y){
    const edgeId=face.edges.map(hold).findIndex(e=>[e.startPoint,e.endPoint].map(hold).every(v=>Math.abs(v.y-y)<1e-7));
    assert.ok(edgeId>=0);
    return {refIndex,edgeId};
  }
  function make(params,parts=sources){
    return hold(construct('variableBridge',variableBridge,parts,{
      edgeA:rail(parts[0],0,0),faceA:{refIndex:0,faceId:0},
      edgeB:rail(parts[1],1,8),faceB:{refIndex:1,faceId:0},
      orderA:'G2',orderB:'G2',reverse:true,tensionsA:[.8],tensionsB:[.8],
      optimize:'manual',toleranceMm:.001,...params
    },cad));
  }
  // Read the resulting trimmed face in its actual UV domain.
  function reader(face){
    const s=hold(new oc.BRepAdaptor_Surface(face.wrapped,true)),p=hold(new oc.gp_Pnt());
    const vectors=Array.from({length:5},()=>hold(new oc.gp_Vec()));
    return {
      at(u,v=.5){s.D0(u,v,p);return tuple(p);},
      jet(u,v){s.D2(u,v,p,...vectors);return [p,...vectors].map(tuple);}
    };
  }
  return {make,reader,hold,sources};
}

function flatSupports(hold){
  const uParameters=[0,.25,.7,1],vParameters=[0,.2,.7,1];
  return [v=>-4*v,v=>14-6*v].map(y=>hold(buildFittedSurface({
    points:uParameters.map(u=>vParameters.map(v=>[12*u,y(v),0])),
    uParameters,vParameters,interpolation:'parameterCubic',tolerance:1e-5
  },cad)));
}

function checkPins(face,read,rows){
  const c=face.freeformReport.controls;
  assert.equal(c.midGuides.length,rows.length);
  for(const [i,[t,...target]] of rows.entries()){
    const point=read.at(t),error=gap(point,target),g=c.midGuides[i];
    assert.equal(g.t,t);
    assert.deepEqual(g.targetMm,target);
    near(gap(g.pointMm,point),0,1e-10);
    near(g.errorMm,error,1e-10);
    assert.ok(error<=1e-5);
  }
  near(c.maxMidGuideErrorMm,Math.max(...c.midGuides.map(g=>g.errorMm)),1e-12);
  assert.ok(c.maxEndDriftMm<=1e-6);
  assert.ok(c.minSignedJacobian>0&&c.minRelativeJacobian>1e-10&&c.minProgress>0);
}

function checkG2(face){
  const q=face.freeformReport.seamQuality;
  assert.equal(q.method,'final-trim-pcurves');
  assert.ok(q.reached&&validShape(face,oc));
  assert.equal(q.validSamples,258);
  assert.notEqual(q.edges[0].edgeId,q.edges[1].edgeId);
  for(const [i,edge] of q.edges.entries()){
    assert.equal(edge.source.refIndex,i);
    assert.equal(edge.continuity,'G2');
    assert.equal(edge.validSamples,129);
    assert.ok(edge.maxGapMm<=.001&&edge.maxAngleDeg<=.1&&edge.maxCurvatureDeltaPerMm<=.001);
    assert.deepEqual(edge.endpoints.map(s=>s.t),[0,1]);
  }
}

test('off-station world targets and the original two ends survive on a single G2 face',t=>{
  const {make,reader,sources,hold}=setup(t),saved=sources.map(s=>s.serialize());
  const face=make({midGuides:pins}),read=reader(face),{controls:c,seamQuality:q}=face.freeformReport;
  assert.equal(face.faces.map(hold).length,1);
  assert.equal(face.solids.length,0);
  checkG2(face);
  checkPins(face,read,pins);
  for(const u of [0,1])near(gap(read.at(u),[12-12*u,4,.5]),0);
  for(const [u] of pins)assert.ok(gap(read.at(u),read.at(Math.round(u*32)/32))>.01);
  assert.equal(c.basis,'sampled');
  assert.deepEqual(c.sampling.uRange,[0,1]);assert.deepEqual(c.sampling.vRange,[0,1]);
  assert.ok(c.sampling.uCount>=129+pins.length+4&&c.sampling.vCount>=33);
  assert.equal(c.foldSamples,c.sampling.uCount*c.sampling.vCount);
  // Independent analytic check at a different spacing from the kernel.
  for(let i=0;i<=197;i++)for(const v of [0,1]){
    const u=i/197,[p,du,dv,,dvv]=read.jet(u,v);
    near(gap(p,[12-12*u,8*v,v]),0);
    near(du[2],0);near(dv[2],0);near(dvv[2],0);
  }
  assert.deepEqual(sources.map(s=>s.serialize()),saved);
  t.diagnostic(JSON.stringify({maxErrorMm:c.maxMidGuideErrorMm,endDriftMm:c.maxEndDriftMm,
    foldSamples:c.foldSamples,gapMm:q.maxGapMm,angleDeg:q.maxAngleDeg,curvature:q.maxCurvatureDeltaPerMm}));
});

test('two end guides, local weights and automatic tension retain their original sections and support jets',t=>{
  const {make,reader}=setup(t);
  const p={startGuideMm:[12,4.1,.75],endGuideMm:[0,3.9,.25],localWeights:[[.5,.25,1.4,.8]],
    tensionsA:[.7,.9,.6],tensionsB:[.8,.6,.85],optimize:'curvature'};
  const midGuides=[[.237,9.21,4,.85],[.537,5.47,4.1,1.1],[.811,2.38,3.9,.35]];
  const base=make(p),face=make({...p,midGuides}),before=reader(base),after=reader(face);
  checkG2(face);checkPins(face,after,midGuides);
  assert.equal(face.freeformReport.factor,base.freeformReport.factor);
  near(gap(after.at(0),p.startGuideMm),0);near(gap(after.at(1),p.endGuideMm),0);
  for(const end of [0,1])for(let i=0;i<=63;i++){
    const t=i/63;
    near(gap(before.at(end,t),after.at(end,t)),0);
    const old=before.jet(t,end),now=after.jet(t,end);
    for(const j of [0,1,2,4])near(gap(old[j],now[j]),0);
  }
});

test('reversing the first rail maps t to 1-t and preserves the world geometry',t=>{
  const {make,reader,sources,hold}=setup(t);
  const orig=reader(make({midGuides:pins}));
  const flipped=hold(cad.makePolygon([...polys[0]].reverse()));
  const midGuides=pins.map(([u,...xyz])=>[1-u,...xyz]).reverse();
  const face=make({reverse:false,midGuides},[flipped,sources[1]]),read=reader(face);
  checkPins(face,read,midGuides);checkG2(face);
  for(let i=0;i<=80;i++)near(gap(read.at(i/80),orig.at(1-i/80)),0);
});

test('a cylindrical support retains R4 transverse curvature at G2 and its real G1 and G0 jumps',t=>{
  const {make,reader,hold}=setup(t);
  const body=hold(cad.makeCylinder(4,12)),wall=body.faces.map(hold).find(f=>f.geomType==='CYLINDRE');
  const raw=hold(oc.BRep_Tool.Surface(wall.wrapped));
  const bounded=hold(new oc.BRepBuilderAPI_MakeFace(raw,1.5*Math.PI,2*Math.PI,0,12,1e-7));
  const a=hold(cad.cast(bounded.Face())),b=hold(cad.makePolygon([[4,8,0],[4,8,12],[4,12,12],[4,12,0]]));
  const midGuides=[[.237,3.72,4,.237*12],[.711,3.89,4,.711*12]];
  for(const orderA of ['G2','G1','G0']){
    const face=make({orderA,reverse:false,midGuides},[a,b]),q=face.freeformReport.seamQuality;
    checkPins(face,reader(face),midGuides);
    assert.ok(q.reached);
    if(orderA==='G2')checkG2(face);
    if(orderA==='G0')assert.equal(q.edges[0].maxAngleDeg,null);
    for(const end of q.edges[0].endpoints){
      near(Math.abs(end.curvatureAPerMm),.25);
      near(end.curvatureDeltaPerMm,orderA==='G2'?0:.25);
    }
  }
});

test('empty guides preserve legacy results and eight guides can share old knots or lie close together',t=>{
  const {make,reader}=setup(t);
  const old=make({}),empty=make({midGuides:[]});
  assert.deepEqual(empty.freeformReport,old.freeformReport);
  assert.equal(old.freeformReport.controls.foldSamples,33*17);
  const base=reader(old);
  for(const [u] of pins)near(base.at(u)[2],.5);
  const midGuides=[.05,.125,.25,.501,.502,.503,.504,.94].map(u=>[u,12-12*u,4,.5+.4*Math.sin(3*u)]);
  const face=make({midGuides});
  checkPins(face,reader(face),midGuides);checkG2(face);
});

test('bad rows, non-finite coordinates, duplicate, unordered or out-of-range stations are rejected',t=>{
  const {make}=setup(t),[a,b]=pins;
  for(const midGuides of [null,{},[null],[[.5,0,1]],[[.5,1,2,NaN]],[[Infinity,1,2,3]],[['.5',1,2,3]],
    [[0,1,2,3]],[[1,1,2,3]],[a,a],[b,a],Array.from({length:9},(_,i)=>[(i+1)/10,1,2,3])]){
    assert.throws(()=>make({midGuides}),{code:'FREEFORM_CURVE',message:/midGuides/});
  }
});

test('reject transverse and longitudinal folds even when the hard constraints were met',t=>{
  const {make,sources}=setup(t),saved=sources.map(s=>s.serialize());
  assert.throws(()=>make({midGuides:[[.23,9.24,-.1,.5]]}),e=>
    e.code==='FREEFORM_TOLERANCE'&&e.report.controls.minProgress<0);
  assert.throws(()=>make({midGuides:[[.35,7.8,4,.5],[.45,8.4,4,.5]]}),e=>{
    const c=e.report.controls;
    return e.code==='FREEFORM_TOLERANCE'&&c.minProgress>0&&c.minSignedJacobian<0&&c.maxMidGuideErrorMm<1e-6;
  });
  // A pair of cubic B-spline bumps inside a single 1/128 cell. The offsets
  // at all six guides are <=2.25 mm but reach 2.5875 mm between the crests.
  const midGuides=[0,1,5,5,1,0].map((d,i)=>{
    const t=.501+i*.001;return [t,12-12*t,4+d*.45,.5];
  });
  assert.throws(()=>make({midGuides}),e=>{
    const c=e.report.controls;
    near(c.worstProgress.t,.5035);
    return e.code==='FREEFORM_TOLERANCE'&&c.minProgress<0&&c.maxMidGuideErrorMm<1e-6&&e.report.seamQuality.reached;
  });
  assert.deepEqual(sources.map(s=>s.serialize()),saved);
});

test('closely spaced mid-guides retain the same integrated area in the report, body and face',t=>{
  const {make,hold}=setup(t),kernel=new CadKernel(oc);
  const parts=polys.map(poly=>hold(cad.makePolygon(poly.map(([x,y])=>[x,y,0]))));
  try{
    // Integrals of |Su × Sv| over individual U knot spans, with each
    // narrow ridge independently subdivided to convergence.
    for(const [h,amplitude,expected] of [[.001,.43,561.32218414],[.026,.52,103.68252626]]){
      const midGuides=[0,.35,1,-.35,0].map((z,i)=>{
        const u=.53+(i-2)*h;
        return [u,12-12*u,4,z*amplitude];
      });
      const face=make({midGuides},parts),report=face.freeformReport;
      assert.equal(report.areaMethod,'adaptive');
      near(report.areaMm2,expected,1e-5);
      near(kernel.exactMassProperties(face,0).area,report.areaMm2,1e-7);
      near(queryShapeGeometry(face,oc,'face').items[0].areaMm2,report.areaMm2,1e-7);
      checkG2(face);
    }
  }finally{kernel.dispose();}
});

test('a guided bridge must remain regular along the rail between successive U checks',t=>{
  const {make,reader,hold}=setup(t);
  const parts=polys.map(poly=>hold(cad.makePolygon(poly.map(([x,y])=>[x,y,0]))));
  const saved=parts.map(s=>s.serialize());
  const bridge=(d,order)=>make({orderA:order,orderB:order,
    midGuides:[.267,.306,.437,.532,.648].map((u,i)=>[u,12*(1-u)+d*[1,1,0,1,-1][i],4,0])
  },parts);
  // At d=.824 the old input grid showed positive signed area while three
  // parameters near (.4795,.5) mapped to the same point on the finished face.
  for(const order of ['G0','G1','G2']){
    assert.throws(()=>bridge(.824,order),e=>{
      const r=e.report?.regularity;
      return e.code==='FREEFORM_TOLERANCE'&&r?.method==='surface-jacobian-hull-v1'&&
        r.uRange[0]>.45&&r.uRange[1]<.51&&r.vRange[0]>.4&&r.vRange[1]<.6;
    });
    const valid=bridge(.81,order);
    assert.ok(valid.freeformReport.controls.regularity.patches>0);
    near(reader(valid).jet(.4795,.5)[1][0],-.182678805576,1e-6);
  }
  assert.deepEqual(parts.map(s=>s.serialize()),saved);
});

test('reject double G2 bridges reversing between V samples on the final guided surface',t=>{
  const {make,reader,hold}=setup(t),parts=flatSupports(hold),saved=parts.map(s=>s.serialize());
  const bridge=(k,y)=>make({reverse:false,tensionsA:[k],tensionsB:[k],midGuides:[[.5,6,y,0]]},parts);
  const method='bridge-progress-bernstein-v1';
  for(const [k,y] of [[.24,6.2045],[.56,6.3966],[.8,6.3957],[1.2,6.2156]]){
    assert.throws(()=>bridge(k,y),e=>{
      assert.equal(e.code,'FREEFORM_TOLERANCE');
      const c=e.report.controls,g=c.foldGuard;
      assert.ok(c.minProgress>0&&c.minSignedJacobian>0&&e.report.seamQuality.reached);
      assert.equal(g.method,method);
      assert.equal(g.reason,'nonpositive');
      const {u,v,projectedMm2}=g.witness;
      assert.ok(projectedMm2<0&&!Number.isInteger(32*v));
      // Natural cubic through [0, 1, 0] times the exact sextic guide bump.
      const a=Math.min(u,1-u),shift=(y-4)*(3*a-4*a**3),b=v*v*(1-v)**2;
      const dy=8*(k+(1-k)*30*b)+192*b*(1-2*v)*shift;
      near(projectedMm2,8*dy,1e-9);
      return true;
    });
  }
  const good=bridge(1.2,6.20),read=reader(good),guard=good.freeformReport.controls.foldGuard;
  checkG2(good);
  assert.equal(guard.method,method);
  assert.ok(guard.patches>0&&!guard.reason);
  near(read.at(.5)[1],6.20);
  assert.ok(read.jet(.5,.702)[2][1]>0);
  assert.throws(()=>bridge(1.2,6.23),e=>e.code==='FREEFORM_TOLERANCE'&&e.report.controls.minProgress<0);
  assert.deepEqual(parts.map(s=>s.serialize()),saved);
});

test('weighted tensions are checked between stations, including overlaps and inclusive bounds',t=>{
  const {make,reader,hold}=setup(t),parts=flatSupports(hold),saved=parts.map(s=>s.serialize());
  const method='bridge-tension-bernstein-v1',mid=.50390625,width=1/16;
  const bridge=p=>make({reverse:false,...p},parts);
  const weight=(a,c=mid)=>({tensionsA:[a],localWeights:[[c,width,1.5,1]]});
  function reject(p,side,check){
    assert.throws(()=>bridge(p),e=>{
      assert.equal(e.code,'FREEFORM_CURVE');
      assert.match(e.message,/局部加权后的张力/);
      const g=e.report.controls.tensionGuard;
      assert.equal(g.method,method);
      assert.equal(g.reason,'out-of-range');
      assert.equal(g.side,side);
      check(g.t,g.value);
      return true;
    });
  }
  for(const c of [mid,.5])reject(weight(1.335,c),'A',(u,v)=>{near(u,c);near(v,2.0025);});
  const midGuides=[[mid,6.046875,5.498567614747834,0]];
  reject({...weight(1.335),midGuides},'A',(u,v)=>{near(u,mid);near(v,2.0025);});
  // The two weight centers are individually safe. Their product peaks
  // halfway between them, on neither a center nor a sampled station.
  const pair=(a,b)=>[.5,.5078125].map(c=>[c,width,a,b]);
  reject({tensionsA:[1.191],localWeights:pair(1.3,1)},'A',(u,v)=>{near(u,mid);near(v,2.001960591260842);});
  reject({tensionsB:[.155],localWeights:pair(1,.8)},'B',(u,v)=>{near(u,mid);near(v,.09977982725874865);});
  // Even a single bump can peak off-center on a nonconstant base law.
  reject({...weight(1,.5),tensionsA:[1.033,1.633]},'A',(u,v)=>{
    assert.ok(u>.5&&u<.5078125&&v>2);
    near(v,(1.033+.6*u*u*(3-2*u))*(1+.5*(1-((u-.5)/width)**2)**3));
  });
  const safe=bridge(weight(1.33)),boundary=bridge({
    tensionsA:[4/3],tensionsB:[.2],localWeights:[[mid,width,1.5,.5]]
  });
  for(const face of [safe,boundary]){
    checkG2(face);
    const g=face.freeformReport.controls.tensionGuard;
    assert.equal(g.method,method);
    assert.ok(g.intervals>0&&!g.reason);
  }
  near(reader(safe).at(mid)[1],5.489209683606456);
  assert.deepEqual(parts.map(s=>s.serialize()),saved);
});
