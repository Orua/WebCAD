import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import init from 'replicad-opencascadejs';
import * as cad from 'replicad';
import {buildSpineLoft} from '../src/loft-spine.js';
import {extractPlaneSection} from '../src/reference-curves.js';
import {CadKernel} from '../src/cad-kernel.js';
import {decodeProject,encodeProjectV4} from '../src/project-container.js';
import {validateProject} from '../src/document-validation.js';
import {checksSpineCoverage,usesSpinePipe} from '../src/spine-pipe-policy.js';
import {spinePlateauTransition} from '../src/spine-plateau.js';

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
function sectionAt(shape,x,width,depth=1,tolerance=.01){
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
    near(yMax-yMin,width,tolerance);
    near(zMax-zMin,depth,tolerance);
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

const shoulder=(end,width=4.2)=>({
  spine:{kind:'polyline',pointsMm:[[0,0,0],[40,0,0]]},
  stations:{count:6,distribution:'arcLength'},volumeCheck:'error',
  widthLaw:law([[0,4],[.5,4],[end,width],[1,width]]),depthLaw:2
});

test('a narrow transition keeps both constant spans and all original arc-length stations',()=>{
  for(const [end,width] of [[.50005,4.2],[.501,4.2],[.505,4.1],[.5075,4.2]]){
    const params=shoulder(end,width),original=structuredClone(params);
    check(params,({diagnostics,spineSampling,spineFrames,volumeMm3,ratio},shape)=>{
      assert.deepEqual(params,original);
      assert.equal(diagnostics.construction,'spine-plateau');
      assert.deepEqual(diagnostics.transition,{startT:.5,endT:end,degree:2,continuity:'C1'});
      assert.equal(spineSampling.generatedCount,6);
      assert.deepEqual(spineFrames.map(s=>s.t),[0,.2,.5,end,.8,1]);
      const length=40*(end-.5);
      near(volumeMm3,Math.PI/2*(4*20+(4+width)*length/2+width*(20-length)),1e-6);
      near(ratio,1,1e-8);
      for(const [x,w] of [[14,4],[20,4],[20+length/2,(4+width)/2],[40*end,width],[26,width]])
        sectionAt(shape,x,w,2,.0001);
    });
  }
});

test('reversed, rotated shoulders support both dimension changes and preserve the authored seam',()=>{
  const end=.505;
  check({...shoulder(end,3),spine:{kind:'polyline',pointsMm:[[40,0,0],[28,0,0],[0,0,0]]},
    depthLaw:law([[0,2],[.5,2],[end,3.5],[1,3.5]]),rollLawDeg:32,seamAngleDeg:58,loftDegree:3},
    ({diagnostics,ratio},shape)=>{
      assert.equal(diagnostics.construction,'spine-plateau');
      near(ratio,1,1e-8);
      sectionAt(shape,26,2,4,.0001);
      sectionAt(shape,19.9,2.75,3.5,.0001);
      sectionAt(shape,14,3.5,3,.0001);
    });
});

test('a narrow interval alone never selects the shoulder surface for legacy, rolled or bent sweeps',()=>{
  check(shoulder(.50005,4),({diagnostics})=>assert.equal(diagnostics.construction,undefined));
  const p={...base,...shoulder(.505)};
  check(p,({spineFrames})=>{
    assert.ok(spinePlateauTransition(p,spineFrames));
    for(const change of [{lawSampling:'stations'},{stations:{count:6}},{stations:{count:6,distribution:'curvature'}},
      {rollLawDeg:law([[0,0],[1,360]])},{rollMode:'incremental',rollLawDeg:10},
      {endCap:{kind:'round',lengthMm:2}},{spine:{pointsMm:[[0,0,0],[20,.01,0],[40,0,0]]}}]){
      assert.equal(spinePlateauTransition({...p,...change},spineFrames),null);
    }
  });
});

test('the nearest profile is selected by travelled fraction, with ties going to the earlier profile',()=>{
  const rectangle=w=>({kind:'spline',closed:true,interpolation:'polyline',
    points2d:[[-w/2,-.5],[w/2,-.5],[w/2,.5],[-w/2,.5]]});
  check({widthLaw:3,profileLaw:[[0,rectangle(2)],[1,rectangle(4)]]},(_,shape)=>{
    sectionAt(shape,15,2);
    sectionAt(shape,22.5,4);
  });
});

test('decimal profile ties choose the earlier section without masking a closer or exact station',()=>{
  const diamond=w=>({kind:'spline',closed:true,interpolation:'polyline',
    points2d:[[-w/2,0],[0,-1],[w/2,0],[0,1]]});
  const options={spine:{kind:'polyline',pointsMm:[[0,0,0],[40,0,0]]},
    stations:{count:6,distribution:'arcLength'},widthLaw:4,depthLaw:2};
  for(const [left,right,expected] of [[0,.4,2],[.1,.3,2],[.11,.3,2],[.09,.3,6],
    [.1-1e-12,.3,6],[.19999999999999998,.2,6]]){
    check({...options,profileLaw:[[left,diamond(2)],[right,diamond(6)]]},({spineFrames},shape)=>{
      assert.equal(spineFrames[1].t,.2);
      sectionAt(shape,8,expected,2);
    });
  }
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

const tightBend={
  ...base,spine:{kind:'bspline',pointsMm:[[0,0,0],[.8,.12,.04],[3,.9,.23],[9,2.8,1.12],
    [16,3.1,2.7],[28,-.7,3.3],[41,-1.9,1.8]]},
  stations:{count:9,distribution:'arcLength'},widthLaw:.9,depthLaw:.55,loftDegree:3,tolerance:.001
};
function materialInterval(shape,origin,direction,reach){
  const at=t=>origin.map((x,i)=>x+direction[i]*t);
  const line=cad.makeLine(at(-reach),at(reach));
  let cut,edges;
  try{
    cut=shape.intersect(line);edges=cut.edges;
    const hits=edges.map(e=>{
      const a=e.startPoint,b=e.endPoint;
      try{return [a,b].map(p=>p.toTuple().reduce((d,x,i)=>d+(x-origin[i])*direction[i],0)).sort((x,y)=>x-y);}
      finally{a.delete();b.delete();}
    }).filter(([lo,hi])=>-reach<lo&&lo<0&&hi>0&&hi<reach);
    assert.equal(hits.length,1,'Expected bounded material bracketing '+origin);
    return hits[0];
  }finally{edges?.forEach(e=>e.delete());cut?.delete();line.delete();}
}

test('reported width follows seam and roll on the solid, including with a leading round cap',()=>{
  for(const seamAngleDeg of [0,35,90,-35]){
    const params={spine:{kind:'polyline',pointsMm:[[0,0,0],[40,0,0]]},
      widthLaw:4,depthLaw:2,rollLawDeg:21,seamAngleDeg,
      ...(seamAngleDeg<0?{startCap:{kind:'round',lengthMm:8}}:{})};
    check(params,({spineFrames,spineSolveVersion},shape)=>{
      assert.equal(spineSolveVersion,2);
      const rad=(21+seamAngleDeg)*Math.PI/180;
      for(const {widthDirection:w} of spineFrames){
        near(w[0],0);near(w[1],Math.cos(rad));near(w[2],Math.sin(rad));
      }
      const {centerMm:center,widthDirection:w}=spineFrames[2];
      for(const [axis,radius] of [[w,2],[[0,-w[2],w[1]],1]]){
        const [lo,hi]=materialInterval(shape,center,axis,5);
        near(lo,-radius,.001);near(hi,radius,.001);
      }
    });
  }
});

test('the full fitted axis remains in the nine-section sweep in either direction',()=>{
  // Independent chord-length integration (16384 chords). At s=13/16
  // the old loft missed the rail, despite matching all nine stations.
  const witness=[37.4125185268447,-9.45648783015989,.101939770334917];
  const station=[40.0240738745107,-8.22444815153378,.16585349086185];
  for(const reverse of [false,true]){
    const params=structuredClone(tightBend);
    if(reverse)params.spine.pointsMm.reverse();
    check(params,({spineSampling,spineFrames,diagnostics,stationsResolved,ratio},shape)=>{
      assert.equal(diagnostics.construction,'spine-pipe');
      assert.equal(diagnostics.spineCovered,true);
      assert.ok(diagnostics.pipeErrorMm<=params.tolerance);
      assert.equal(spineSampling.requestedCount,9);
      assert.equal(spineSampling.generatedCount,9);
      assert.equal(stationsResolved.length,9);
      assert.ok(stationsResolved.every(s=>s.directionSign===1));
      const center=spineFrames[reverse?1:7].centerMm;
      center.forEach((x,i)=>near(x,station[i],1e-6));
      for(const xyz of [witness,station]){
        const [lo,hi]=materialInterval(shape,xyz,[0,0,1],20);
        assert.ok(lo<-.2&&hi>.2);
      }
      near(cad.measureVolume(shape),53.1096969*Math.PI*.45*.275,.002);
      near(ratio,1,.0001);
    });
  }
  assert.throws(()=>buildSpineLoft({...tightBend,loftDegree:2,volumeCheck:'off'},cad),
    e=>e.code==='GEOMETRY_INVALID'&&e.report?.diagnostics?.phase==='spine-coverage');
});

test('curve edits and V4 preserve actual rolled widths and depths without changing the station budget',async()=>{
  const pointsMm=[[0,0,0],[1,.2,0],[6,1.2,0],[12,3.7,0],[21,7.5,0],[31,9.8,0],[42,11,0]];
  const p={...tightBend,spine:{kind:'bspline',pointsMm},widthLaw:2,depthLaw:1,rollLawDeg:13};
  const doc={version:4,documentId:'spine-history',imports:{},binaryAssets:{},
    features:[{op:'curveSweep',name:'Sweep',id:'s',refs:[],params:p}]};
  const k=new CadKernel(oc),cold=new CadKernel(oc);
  async function inspect(kernel,document,width,depth,pipe){
    await kernel.rebuild(document,{headless:true});
    const s=kernel.activeShape('s'),r=s.loftReport;
    assert.equal(r.diagnostics.spineCovered,true);
    assert.equal(r.diagnostics.construction==='spine-pipe',pipe);
    assert.equal(r.spineFrames.length,9);
    const {centerMm:center,normal:n,widthDirection:w}=r.spineFrames[4];
    const d=n.map((_,i)=>n[(i+1)%3]*w[(i+2)%3]-n[(i+2)%3]*w[(i+1)%3]);
    for(const [axis,size] of [[w,width],[d,depth]]){
      const [lo,hi]=materialInterval(s,center,axis,4);
      near(lo,-size/2,.001);near(hi,size/2,.001);
    }
    return cad.measureVolume(s);
  }
  try{
    await inspect(k,doc,2,1,true);
    const edited=structuredClone(doc);
    Object.assign(edited.features[0].params,{widthLaw:law([[0,2],[.5,2.2],[1,2]]),
      depthLaw:law([[0,1],[.5,.85],[1,1]]),rollLawDeg:law([[0,12],[.5,23],[1,8]])});
    const volume=await inspect(k,edited,2.2,.85,false);
    const opened=await decodeProject(encodeProjectV4(edited));validateProject(opened);
    near(await inspect(cold,opened,2.2,.85,false),volume,.00001);
  }finally{k.dispose();cold.dispose();}
});

test('only supported oriented elliptical splines select the pipe builder',()=>{
  assert.ok(usesSpinePipe(tightBend));
  for(const options of [{loftDegree:2},{autoAlign:true},{rollMode:'incremental',rollLawDeg:5},
      {widthLaw:law([[0,1],[1,2]])},{rollLawDeg:law([[0,0],[1,22]])}]){
    assert.ok(checksSpineCoverage({...tightBend,...options}));
    assert.ok(!usesSpinePipe({...tightBend,...options}));
  }
  for(const options of [{stations:{count:9}},{stations:{count:9,distribution:'curvature'}},
      {spine:polyline(6)},{endCap:{kind:'round',lengthMm:2}},{depthLaw:law([[0,1],[1,0]])},
      {profileLaw:[[0,{kind:'ellipse'}],[1,{kind:'superellipse'}]]}]){
    assert.ok(!checksSpineCoverage({...tightBend,...options}));
  }
});
