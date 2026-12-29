import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import init from 'replicad-opencascadejs';
import * as cad from 'replicad';
import {buildSpineLoft} from '../src/loft-spine.js';
import {extractPlaneSection} from '../src/reference-curves.js';

const oc=await init({wasmBinary:fs.readFileSync(new URL('../node_modules/replicad-opencascadejs/dist/replicad_single.wasm',import.meta.url))});
cad.setOC(oc);
const law=samples=>({kind:'spline',samples});
const polyline=x=>({kind:'polyline',pointsMm:[[0,0,0],[x,0,0],[30,0,0]]});
const base={
  pathType:'spine',spine:polyline(3),stations:{count:5,distribution:'arcLength'},
  widthLaw:law([[0,2],[.5,4],[1,2]]),depthLaw:1,loftDegree:2,
  rollMode:'absolute',lawSampling:'preserveKnots'
};
const near=(actual,expected,tol=1e-8)=>assert.ok(Math.abs(actual-expected)<=tol,actual+' vs '+expected+' ± '+tol);
function check(options,verify){
  const shape=buildSpineLoft({...base,...options},cad);
  try{
    const analyzer=new oc.BRepCheck_Analyzer(shape.wrapped,true,false,false),solids=shape.solids;
    try{
      assert.ok(analyzer.IsValid());
      assert.equal(solids.length,1);
      assert.ok(cad.measureVolume(shape)>0);
    }finally{solids.forEach(s=>s.delete());analyzer.delete();}
    verify(shape.loftReport,shape);
  }finally{shape.delete();}
}

// Cut the finished solid, independently of station metadata or mesh bounds.
function sectionAt(shape,x,width){
  const section=extractPlaneSection(shape,{plane:'YZ',offset:x},cad),edges=section.edges;
  let yMin=Infinity,yMax=-Infinity,zMin=Infinity,zMax=-Infinity;
  try{
    for(const edge of edges){
      const curve=new oc.BRepAdaptor_Curve(edge.wrapped);
      try{
        const first=curve.FirstParameter(),last=curve.LastParameter();
        for(let i=0;i<=2048;i++){
          const p=curve.Value(first+(last-first)*i/2048);
          try{
            near(p.X(),x,.001);
            yMin=Math.min(yMin,p.Y());yMax=Math.max(yMax,p.Y());
            zMin=Math.min(zMin,p.Z());zMax=Math.max(zMax,p.Z());
          }finally{p.delete();}
        }
      }finally{curve.delete();}
    }
    console.log({x,widthY:yMax-yMin,depthZ:zMax-zMin});
    near(yMax-yMin,width,.01);
    near(zMax-zMin,1,.01);
  }finally{edges.forEach(e=>e.delete());section.delete();}
}

test('arcLength puts the flare at 15 mm independently of the intermediate input point',()=>{
  for(const x of [3,6])check({spine:polyline(x)},({spineFrames,spineSampling},shape)=>{
    assert.deepEqual(spineSampling,{coordinateSpace:'operation-local-before-placement',
      requestedCount:5,generatedCount:5,requiredKnots:[0,.5,1],distribution:'arcLength',totalLengthMm:30});
    assert.equal(spineFrames.length,5);
    spineFrames.forEach(({t,centerMm,distanceMm},i)=>{
      assert.equal(t,i/4);
      near(distanceMm,7.5*i);
      near(centerMm[0],7.5*i,.001);
    });
    console.log({via:x,stationsX:spineFrames.map(f=>f.centerMm[0]),volume:cad.measureVolume(shape)});
    sectionAt(shape,15,4);
  });
});

test('nonuniform 3D spline stations agree with independent composite Simpson integration',()=>{
  const spine={kind:'bspline',pointsMm:[[0,0,0],[1,.7,0],[4,2,.3],[10,2.5,1],
    [14,1,1.5],[18,-1.3,1.9],[25,-2,1],[30,.5,0]]};
  const tolerance=.001;
  check({spine,tolerance,stations:{count:13,distribution:'arcLength'},widthLaw:.6,depthLaw:.4,
    rollLawDeg:law([[0,0],[.37,8],[1,0]])},({spineSampling,spineFrames})=>{
    const edge=cad.makeBSplineApproximation(spine.pointsMm,{tolerance});
    const curve=new oc.BRepAdaptor_Curve(edge.wrapped),p=new oc.gp_Pnt(),v=new oc.gp_Vec();
    try{
      const first=curve.FirstParameter(),last=curve.LastParameter();
      const lengthTo=u=>{
        const n=4096,h=(u-first)/n;
        let sum=0;
        for(let i=0;i<=n;i++){
          curve.D1(first+i*h,p,v);
          assert.ok(v.X()>0,'reference curve must be monotone in X');
          const weight=i===0||i===n?1:i%2?4:2;
          sum+=weight*Math.hypot(v.X(),v.Y(),v.Z());
        }
        return sum*h/3;
      };
      const total=lengthTo(last);
      near(spineSampling.totalLengthMm,total,.001);
      assert.equal(spineFrames.length,13);
      assert.ok(spineFrames.some(f=>f.t===.37));
      let maxError=0,rawError=0;
      for(const {t,centerMm,distanceMm,normal} of spineFrames){
        // Recover the OCCT parameter from the actual center, without using
        // the solver's distance or its inverse as the reference.
        let lo=first,hi=last;
        for(let j=0;j<48;j++){
          const u=(lo+hi)/2;
          curve.D1(u,p,v);
          if(p.X()<centerMm[0])lo=u;else hi=u;
        }
        const u=(lo+hi)/2;
        curve.D1(u,p,v);
        const speed=Math.hypot(v.X(),v.Y(),v.Z());
        [p.X(),p.Y(),p.Z()].forEach((x,i)=>near(x,centerMm[i]));
        [v.X(),v.Y(),v.Z()].forEach((x,i)=>near(x/speed,normal[i]));
        near(distanceMm,total*t,.001);
        maxError=Math.max(maxError,Math.abs(lengthTo(u)-t*total));
        rawError=Math.max(rawError,Math.abs(lengthTo(first+t*(last-first))-t*total));
      }
      console.log({integralMm:total,reportedMm:spineSampling.totalLengthMm,maxError,rawError});
      assert.ok(rawError>.01,'fixture must distinguish raw parameters from arc lengths');
      assert.ok(maxError<=.001);
    }finally{v.delete();p.delete();curve.delete();edge.delete();}
  });
});

test('preserveKnots reserves the actual flare at 12 mm, stations keeps the regular grid',()=>{
  const widthLaw=law([[0,2],[.4,4],[1,2]]);
  check({widthLaw},({spineFrames,spineSampling},shape)=>{
    assert.deepEqual(spineSampling.requiredKnots,[0,.4,1]);
    assert.deepEqual(spineFrames.map(f=>f.t),[0,.25,.4,.75,1]);
    near(spineFrames[2].centerMm[0],12);
    sectionAt(shape,12,4);
  });
  check({widthLaw,lawSampling:'stations'},({spineFrames})=>{
    assert.deepEqual(spineFrames.map(f=>f.t),[0,.25,.5,.75,1]);
    near(spineFrames[2].widthMm,4-2/6);
  });
});

test('depth and absolute roll knots share s with the width law, incremental roll still accumulates',()=>{
  check({depthLaw:law([[0,1],[.2,1.4],[1,1]]),rollLawDeg:law([[0,0],[.7,14],[1,0]])},
    ({spineFrames,spineSampling,diagnostics})=>{
      assert.equal(diagnostics.correspondence,'explicit-order');
      assert.deepEqual(spineSampling.requiredKnots,[0,.2,.5,.7,1]);
      assert.deepEqual(spineFrames.map(f=>f.centerMm[0]),[0,6,15,21,30]);
      near(spineFrames[1].depthMm,1.4);
      near(spineFrames[3].widthDirection[2],Math.sin(14*Math.PI/180));
    });
  check({rollMode:'incremental',rollLawDeg:5},({spineFrames})=>{
    spineFrames.forEach((f,i)=>near(f.widthDirection[2],Math.sin((i+1)*5*Math.PI/180)));
  });
  check({autoAlign:true},({diagnostics})=>assert.equal(diagnostics.correspondence,'native-compatibility'));
});

test('the nearest profile is selected by travelled fraction, with ties going to the earlier profile',()=>{
  const rectangle=w=>({kind:'spline',closed:true,interpolation:'polyline',
    points2d:[[-w/2,-.5],[w/2,-.5],[w/2,.5],[-w/2,.5]]});
  check({widthLaw:3,profileLaw:[[0,rectangle(2)],[1,rectangle(4)]]},(_,shape)=>{
    sectionAt(shape,15,2);
    sectionAt(shape,22.5,4);
  });
});

test('unequal segments use the bisector of unit tangents at a spatial corner',()=>{
  const spine={kind:'polyline',pointsMm:[[0,0,0],[5,0,0],[5,9,12]]};
  check({spine,widthLaw:.4,depthLaw:.3},({spineFrames,spineSampling})=>{
    near(spineSampling.totalLengthMm,20);
    assert.deepEqual(spineFrames[1].centerMm,[5,0,0]);
    [1,.6,.8].forEach((x,i)=>near(spineFrames[1].normal[i],x/Math.SQRT2));
    [5,3,4].forEach((x,i)=>near(spineFrames[2].centerMm[i],x));
  });
});

test('zero end remains a point and the 64-station limit includes endpoints',()=>{
  check({widthLaw:1,depthLaw:law([[0,1],[1,0]])},({tipPoints,spineFrames,spineSampling,diagnostics})=>{
    assert.deepEqual(tipPoints,{start:null,end:[30,0,0]});
    assert.equal(diagnostics.capKinds.end,'point');
    assert.equal(spineSampling.generatedCount,5);
    assert.deepEqual(spineFrames.map(f=>f.distanceMm),[0,7.5,15,22.5]);
  });
  check({widthLaw:2,stations:{count:64,distribution:'arcLength'}},({spineFrames})=>{
    assert.equal(spineFrames.length,64);
    spineFrames.forEach((f,i)=>near(f.centerMm[0],30*i/63));
  });
});

test('reject lost law knots, degenerate segments, reversals between stations and invalid data',()=>{
  const rejects=(options,message)=>assert.throws(()=>buildSpineLoft({...base,...options},cad),message);
  rejects({stations:{count:65,distribution:'arcLength'}},/2–64/);
  rejects({stations:{count:64,distribution:'arcLength'},widthLaw:law(Array.from({length:63},(_,i)=>[(i+1)/64,1]))},
    e=>e.path==='params.stations.count'&&/65/.test(e.message));
  rejects({spine:polyline(0)},/重合/);
  rejects({spine:polyline(34)},/反向重合/);
  rejects({spine:polyline(Infinity)},/有限/);
  rejects({rollLawDeg:NaN,lawSampling:'stations'},/有限/);
  rejects({tolerance:Infinity},/公差/);
  rejects({depthLaw:law([[0,1],[.3,0],[1,1]])},/内部/);
});

test('omission, uniform and legacy curvature retain the old parameter domain and BRep',()=>{
  for(const distribution of [undefined,'uniform','curvature']){
    const stations=distribution?{count:5,distribution}:{count:5};
    check({stations},({spineFrames,spineSampling},shape)=>{
      assert.equal(spineSampling.totalLengthMm,undefined);
      assert.equal(spineFrames[2].distanceMm,undefined);
      [0,1.5,3,16.5,30].forEach((x,i)=>near(spineFrames[i].centerMm[0],x));
      near(cad.measureVolume(shape),77.51542279673802,1e-5);
      if(distribution==='uniform'){
        sectionAt(shape,3,4);
        sectionAt(shape,15,3.465042541083844);
      }
    });
  }
});
