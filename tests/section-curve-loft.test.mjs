import assert from 'node:assert/strict';
import test from 'node:test';
import fs from 'node:fs';
import init from 'replicad-opencascadejs';
import * as cad from 'replicad';
import {buildSectionCurveLoft} from '../src/section-curve-loft.js';
import {extractPlaneSection} from '../src/reference-curves.js';
const oc=await init({wasmBinary:fs.readFileSync(new URL('../node_modules/replicad-opencascadejs/dist/replicad_single.wasm',import.meta.url))});cad.setOC(oc);
test('matched kernel returns serializable native ThruSections statuses',()=>{
 const builder=new oc.BRepOffsetAPI_ThruSections(true,false,1e-6);
 try{
  assert.equal(builder.GetStatus(),oc.BRepFill_ThruSectionErrorStatus.BRepFill_ThruSectionErrorStatus_NotDone);
  builder.Build();assert.equal(builder.IsDone(),false);
  assert.equal(builder.GetStatus(),oc.BRepFill_ThruSectionErrorStatus.BRepFill_ThruSectionErrorStatus_WrongUsage);
  assert.equal(JSON.parse(JSON.stringify(builder.GetStatus())),builder.GetStatus());
 }finally{builder.delete();}
});
test('bounded degree keeps a symmetric rounded frame within its measured envelope',async()=>{
  const right=[
    [2.304,2.5,5,1,0],[7.467,2.5,5.001,1,.015],
    [12.739,2.521,5.158,.978,.211],[15.712,4.243,6.586,.426,.904],
    [14.937,7.333,5.002,-.258,.966],[14.137,9.967,4.999,-.291,.957],
    [13.074,13.470,5,-.291,.957],[12.029,16.912,5.001,-.311,.950],
    [10.745,20.697,5.005,-.465,.885],[8.221,24.198,5,-.725,.689],
    [4.465,26.630,5.001,-.927,.374],
  ];
  const rows=[...right,[0,27.5,5,-1,0],...right.toReversed().map(([x,y,w,nx,ny])=>[-x,y,w,nx,-ny])];
  const stations=rows.map(([x,y,w,nx,ny])=>{const n=Math.hypot(nx,ny);return {centerMm:[x,y,0],normal:[nx/n,ny/n,0],widthDirection:[ny/n,-nx/n,0],widthMm:w,depthMm:5};});
  const shape=buildSectionCurveLoft({stations,loftDegree:2},cad);
  try{
    const [min,max]=shape.boundingBox.bounds;
    assert.ok(Math.abs(max[0]-min[0]-37.4)<.04);
    assert.ok(min[1]>-.06&&max[1]<30.01);
    assert.ok(Math.abs(max[0]+min[0])<.01);
    assert.ok(Math.abs(max[2]-min[2]-5)<1e-5);
    assert.ok(await cad.exportSTEP([{shape}]));
  }finally{shape.delete();}
});
test('section loft rejects invalid degree before building',()=>{
  assert.throws(()=>buildSectionCurveLoft({stations:[{},{}],loftDegree:1},cad),/2–8/);
  assert.throws(()=>buildSectionCurveLoft({stations:[{},{}],loftDegree:2.5},cad),/2–8/);
});

const straight=(count=3,profile)=>Array.from({length:count},(_,i)=>({centerMm:[0,0,i*5],normal:[0,0,1],widthDirection:[1,0,0],widthMm:2,depthMm:2,...(profile?{profile}:{})}));
const diamond={kind:'spline',closed:true,points2d:[[-2,0],[0,-1],[2,0],[0,1]]};
const axial=profile=>Array.from({length:5},(_,i)=>({centerMm:[10*i,0,0],normal:[1,0,0],
  widthDirection:[0,1,0],widthMm:4,depthMm:2,profile}));
function cutSize(shape,x){
  const cut=extractPlaneSection(shape,{plane:'YZ',offset:x},cad);
  const bounds=cut.boundingBox;
  try{
    const [min,max]=bounds.bounds;
    return [max[1]-min[1],max[2]-min[2]];
  }finally{bounds.delete();cut.delete();}
}
test('periodic loft volume is checked against the interpolated section, not its fit polygon',()=>{
  for(const profile of [
    {...diamond,interpolation:'polyline'},
    {...diamond,interpolation:'periodicSpline'},
    {...diamond,interpolation:'periodicSpline',coordinateMode:'normalized'}
  ]){
    const shape=buildSectionCurveLoft({stations:axial(profile),loftDegree:2,volumeCheck:'error'},cad);
    const faces=shape.faces;
    try{
      const ends=faces.filter(f=>f.geomType==='PLANE');
      assert.equal(ends.length,2);
      const {estimatedVolumeMm3,volumeMm3,ratio,warning}=shape.loftReport;
      for(const end of ends)assert.ok(Math.abs(cad.measureArea(end)*40-estimatedVolumeMm3)<.002);
      if(!profile.coordinateMode)assert.ok(Math.abs(volumeMm3-(profile.interpolation==='polyline'?160:256))<1e-5);
      assert.ok(Math.abs(ratio-1)<1e-6);
      assert.equal(warning,null);
    }finally{faces.forEach(f=>f.delete());shape.delete();}
  }
});
test('point cap estimates include the missing cone at either end and each positive frustum',()=>{
  const point=x=>({kind:'point',pointMm:[x,0,0]});
  const station=(x,w)=>({...axial()[0],centerMm:[x,0,0],widthMm:w,depthMm:w/2});
  for(const taper of [
    {stations:[station(0,4),station(10,3)],endCap:point(40)},
    {stations:[station(30,3),station(40,4)],startCap:point(0)}
  ]){
    const shape=buildSectionCurveLoft({...taper,loftDegree:2,volumeCheck:'error'},cad);
    try{
      const {estimatedVolumeMm3,volumeMm3,warning}=shape.loftReport;
      const analytic=Math.PI*2*1*40/3;
      assert.ok(Math.abs(estimatedVolumeMm3-analytic)<1e-10);
      assert.ok(Math.abs(volumeMm3-analytic)<1e-5);
      assert.equal(warning,null);
      const [width,depth]=cutSize(shape,20);
      assert.ok(Math.abs(width-2)<1e-5&&Math.abs(depth-1)<1e-5);
    }finally{shape.delete();}
  }
  // Two short caps on a wide span genuinely overshoot. Counting both caps
  // must not bypass the same strict independent volume comparison.
  const params={stations:[station(0,4),station(10,4)],startCap:point(-1),endCap:point(14),loftDegree:2};
  assert.throws(()=>buildSectionCurveLoft({...params,volumeCheck:'error'},cad),
    e=>e.code==='LOFT_VOLUME_MISMATCH'&&e.report.ratio>1.15&&
       Math.abs(e.report.estimatedVolumeMm3-2*Math.PI*(10+(1+4)/3))<1e-10);
});

test('rounded section loft tips follow unit tangents and retain the requested length',()=>{
  const turn=126*Math.PI/180,length=.55;
  const stations=Array.from({length:10},(_,i)=>{
    const t=i/9,theta=-34*Math.PI/180+turn*t,radius=5.75+4.05*t;
    const c=Math.cos(theta),s=Math.sin(theta),q=Math.sin(Math.PI*t);
    const dx=4.05*c-radius*turn*s,dy=4.05*s+radius*turn*c;
    return {centerMm:[radius*c,radius*s,1.8+length*q],normal:[dx,dy,length*Math.PI*Math.cos(Math.PI*t)],
      widthDirection:[dy,-dx,0],widthMm:1.15+1.18*q,depthMm:1.02+2.55*q};
  });
  const cap={kind:'round',lengthMm:length};
  const shape=buildSectionCurveLoft({stations,startCap:cap,endCap:cap,loftDegree:4},cad);
  const vertices=Array.from(cad.iterTopo(shape.wrapped,'vertex'),raw=>cad.cast(raw));
  try{
    assert.ok(Math.abs(shape.loftReport.volumeMm3-74.522425195)<1e-4);
    assert.equal(shape.loftReport.warning,null);
    assert.equal(shape.loftReport.envelopeWarning,null);
    const positions=vertices.map(vertex=>vertex.asTuple());
    for(const [station,sign] of [[stations[0],-1],[stations.at(-1),1]]){
      const magnitude=Math.hypot(...station.normal);
      const expected=station.centerMm.map((v,i)=>v+sign*length*station.normal[i]/magnitude);
      assert.ok(positions.some(point=>Math.hypot(...point.map((v,i)=>v-expected[i]))<1e-6));
    }
  }finally{vertices.forEach(vertex=>vertex.delete());shape.delete();}
});

test('implicit point tips follow the oriented section sequence when normals differ in length and sign',()=>{
  const stations=straight().map((station,i)=>({...station,normal:[0,0,i===0?5:-3]}));
  const cap={kind:'point'};
  const shape=buildSectionCurveLoft({stations,startCap:cap,endCap:cap,loftDegree:2},cad);
  const bounds=shape.boundingBox;
  try{
    const [min,max]=bounds.bounds;
    assert.ok(Math.abs(min[2]+2.5)<1e-6);
    assert.ok(Math.abs(max[2]-12.5)<1e-6);
  }finally{bounds.delete();shape.delete();}
});
test('both round ends scale literal and normalized sections exactly once',()=>{
  const round={kind:'round',lengthMm:8};
  for(const profile of [
    {...diamond,interpolation:'polyline'},
    {...diamond,interpolation:'periodicSpline'},
    {...diamond,interpolation:'periodicSpline',coordinateMode:'normalized'},
    {kind:'asymmetric',depthUpMm:1.3,depthDownMm:.7,widthLeftMm:1.8,widthRightMm:2.2}
  ]){
    const stations=axial(profile),original=structuredClone(stations);
    const shape=buildSectionCurveLoft({stations,startCap:round,endCap:round,loftDegree:2},cad);
    try{
      if(profile.kind==='asymmetric'){
        // The 64-edge section has explicit +/- radii. One cross-cut is
        // sufficient to catch absolute dimensions bypassing the cap scale.
        const [width,depth]=cutSize(shape,-4.4);
        assert.ok(Math.abs(width-4*.62)<.001&&Math.abs(depth-2*.62)<.001);
        assert.deepEqual(stations,original);
        continue;
      }
      const measured=cutSize(shape,20);
      for(const [offset,factor] of [[0,1],[2,.88],[4.4,.62],[6.56,.3]]){
        for(const x of [-offset,40+offset]){
          const span=cutSize(shape,x);
          for(const i of [0,1])assert.ok(Math.abs(span[i]-factor*measured[i])<.001,
            JSON.stringify({profile,x,span,measured,factor}));
        }
      }
      assert.deepEqual(stations,original);
    }finally{shape.delete();}
  }
});
test('ordered parametric profiles preserve correspondence through changing aspect ratios and a point cap',()=>{
 const stations=straight(5,{kind:'superellipse',exponent:3}).map((s,i)=>({...s,widthMm:[.7,4,12,18,10][i],depthMm:[.6,3,6,5,2][i]}));
 const shape=buildSectionCurveLoft({stations,loftDegree:3,autoAlign:true,startCap:{kind:'point',pointMm:[0,0,-.75]}},cad);
 try{
  const d=shape.loftReport.diagnostics;
  assert.equal(d.correspondence,'ordered-parametric-vertices');assert.equal(d.nativeCompatibility,false);
  assert.deepEqual(d.profileEdgeCounts,[64,64,64,64,64]);assert.equal(d.solidCount,1);assert.equal(d.valid,true);
  assert.ok(cad.measureVolume(shape)>0);assert.ok(Math.abs(shape.boundingBox.bounds[0][2]+.75)<1e-5);
 }finally{shape.delete();}
});
test('native section status is readable in the failure message and serializable diagnostics',()=>{
 class Inconsistent {
  SetMaxDegree(){} CheckCompatibility(){} AddWire(){} Build(){} IsDone(){return false;}
  GetStatus(){return 'BRepFill_ThruSectionErrorStatus_ProfilesInconsistent';} delete(){}
 }
 assert.throws(()=>buildSectionCurveLoft({stations:straight()}, {...cad,getOC:()=>({...oc,BRepOffsetAPI_ThruSections:Inconsistent})}),e=>{
  assert.match(e.message,/ProfilesInconsistent/);assert.match(e.message,/对应关系不一致/);
  assert.equal(e.report.diagnostics.correspondence,'native-compatibility');return true;
 });
});
test('unfinished build never reads Shape or measures and preserves diagnostics when status binding fails',()=>{
 let shapeCalls=0,measureCalls=0,deleted=0;
 class Unfinished {
  SetMaxDegree(){} CheckCompatibility(){} AddWire(){} Build(){} IsDone(){return false;}
  GetStatus(){throw Error('unbound enum');}
  Shape(){shapeCalls++;throw Error('must not call');} delete(){deleted++;}
 }
 const fake={...cad,getOC:()=>({...oc,BRepOffsetAPI_ThruSections:Unfinished}),measureVolume:()=>{measureCalls++;}};
 assert.throws(()=>buildSectionCurveLoft({stations:straight(),loftDegree:3},fake),e=>{
  assert.equal(e.code,'LOFT_BUILD_FAILED');
  const d=e.report.diagnostics;assert.equal(d.phase,'build');assert.equal(d.nativeStatusUnavailable,true);
  assert.equal(d.nativeDetailAvailable,false);assert.equal(d.stationCount,3);assert.equal(d.degree,3);
  assert.ok(d.buildElapsedMs>=0);assert.ok(d.timings.wires>=0);return true;
 });
 assert.equal(shapeCalls,0);assert.equal(measureCalls,0);assert.equal(deleted,1);
});
test('UP-18 explicit seam, compatibility switch and measured volume diagnostic',()=>{
 const shape=buildSectionCurveLoft({stations:straight(),seamAngleDeg:90,autoAlign:false},cad);
 try{assert.equal(shape.loftReport.stationsResolved[0].startAngleDeg,90);assert.equal(shape.loftReport.autoAlign,false);assert.ok(Math.abs(shape.loftReport.ratio-1)<.08);assert.equal(shape.loftReport.diagnostics.phase,'complete');assert.equal(shape.loftReport.diagnostics.valid,true);}finally{shape.delete();}
 assert.throws(()=>buildSectionCurveLoft({stations:straight().map((s,i)=>({...s,widthMm:i===1?8:2})),volumeCheck:'error'},cad),e=>e.code==='LOFT_VOLUME_MISMATCH'&&e.report.ratio>1.15);
});
