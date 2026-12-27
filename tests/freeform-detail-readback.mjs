import assert from 'node:assert/strict';
import {fork} from 'node:child_process';
import * as cad from 'replicad';
import {decodeProject} from '../src/project-container.js';
import {validateProject} from '../src/document-validation.js';
import {resolveCage} from '../src/subd-templates.js';
import {samplePeriodicQuadLimit} from '../src/modeling/freeform-editor/periodic-quad-cage.js';
import {createKernel,measureExact,surfaceEvidence} from './freeform-exchange.mjs';

const distance=(a,b,n=3)=>Math.hypot(...a.slice(0,n).map((x,i)=>x-b[i]));
const at=(face,u,v)=>{
  const point=face.pointOnSurface(u,v);
  try{return point.toTuple();}finally{point.delete();}
};

// Associate each face by its physical center, not its transient OCCT ID.
// A separate periodic cubic evaluator supplies unedited reference locations.
function readRing(shape,spec) {
  const faces=shape.faces,base=resolveCage(spec.cage);
  const ref=(sector,r)=>samplePeriodicQuadLimit(base,sector,r);
  try{
    const centers=faces.map(f=>at(f,.5,.5));
    const charts=Array.from({length:64},(_,i)=>{
      const expected=ref(i%16+.5,Math.floor(i/16)+.5);
      const errors=centers.map(p=>distance(p,expected));
      assert.ok(Math.min(...errors)<.8);
      return faces[errors.indexOf(Math.min(...errors))];
    });
    assert.equal(new Set(charts).size,64,'bijective independent chart matching');
    const point=(s,r)=>{
      const t=(s+16)%16,q=(r+4)%4;
      return at(charts[16*Math.floor(q)+Math.floor(t)],q%1,t%1);
    };
    const regions={};
    for(const [key,low,high,n] of [['bore',2.5,3.25,3],['bottom',1.75,2.25,3],['outline',.75,1.25,2]]){
      let maxMm=0,count=0;
      for(let i=0;i<16*13;i++)for(let r=low;r<=high;r+=1/32){
        maxMm=Math.max(maxMm,distance(point(i/13,r),ref(i/13,r),n));
        count++;
      }
      assert.ok(maxMm<=.02,key+' '+maxMm);
      regions[key]={count,maxMm,axes:n===2?'XY':'XYZ'};
    }
    let fullGridMaxMm=0;
    for(let i=0;i<16*8;i++)for(let j=0;j<4*8;j++)
      fullGridMaxMm=Math.max(fullGridMaxMm,distance(point(i/8,j/8),ref(i/8,j/8)));
    if(!spec.enabled)assert.ok(fullGridMaxMm<1e-7,'disabled layer is the unedited limit surface');
    const sections=[0,4,8,12].map(sector=>({
      sector,points:Array.from({length:33},(_,j)=>point(sector,j/8))
    }));
    if(spec.cage.template==='irregularFrame'){
      const rise=point(4,0)[2]-ref(4,0)[2];
      if(spec.enabled)assert.ok(rise>.3);
      return {sections,regions,rise,fullGridMaxMm};
    }
    // Seek each physical tip by maximizing its cardinal projection across
    // an entire lobe. The peak need not coincide with an integer sector.
    const tips=[0,4,8,12].map((center,k)=>{
      const direction=[[1,0],[0,1],[-1,0],[0,-1]][k];
      let best={extent:-Infinity};
      function seek(s,r){
        const p=point(s,r),extent=p[0]*direction[0]+p[1]*direction[1];
        if(extent>best.extent)best={sector:s,ring:r,point:p,extent};
      }
      for(let i=-16;i<=16;i++)for(let j=0;j<32;j++)seek(center+i/8,j/8);
      for(let step=1/16;step>1e-8;step/=2){
        const {sector,ring}=best;
        for(const ds of [-step,0,step])for(const dr of [-step,0,step])seek(sector+ds,ring+dr);
      }
      return best;
    });
    return {sections,tips,regions,fullGridMaxMm};
  }finally{faces.forEach(f=>f.delete());}
}

function probe(shape,radius,y) {
  const gauge=cad.makeCylinder(radius,14,[0,y,-3]);
  let common;
  try{
    common=shape.intersect(gauge);
    const vertices=Array.from(cad.iterTopo(common.wrapped,'vertex'));
    try{
      assert.equal(vertices.length,0,'full height gauge must clear');
      return {diameterMm:2*radius,center:[0,y],heightMm:14,contactVertices:vertices.length};
    }finally{vertices.forEach(p=>p.delete());}
  }finally{common?.delete();gauge.delete();}
}

function pullReport(shape,bounds) {
  const faces=shape.faces;
  const points=[],counts={positive:0,negative:0,critical:0};
  try{
    const mid=(bounds.min[2]+bounds.max[2])/2;
    for(const [faceId,face] of faces.entries())for(let i=1;i<12;i++)for(let j=1;j<12;j++){
      const p=face.pointOnSurface(i/12,j/12);
      let normal;
      try{
        normal=face.normalAt(p);
        // Replicad supplies the derivative cross product; its magnitude depends on the UV chart.
        const pointMm=p.toTuple(),vector=normal.toTuple(),nz=vector[2]/Math.hypot(...vector);
        assert.ok(Number.isFinite(nz));
        const signedDeg=Math.asin(Math.max(-1,Math.min(1,nz)))*180/Math.PI;
        const status=Math.abs(signedDeg)<2?'critical':nz<0?'negative':'positive';
        counts[status]++;
        points.push({faceId,pointMm,signedDeg,status,upperHalf:pointMm[2]>=mid});
      }finally{p.delete();normal?.delete();}
    }
    const suspects=points.filter(p=>p.status==='negative');
    assert.ok(suspects.length&&counts.positive);
    return {method:'signed B-spline normals sampled for one-sided pull',pullDirection:[0,0,1],thresholdDeg:2,
      fullReleaseVerified:false,counts,upperHalfNegative:suspects.filter(p=>p.upperHalf).length,points};
  }finally{faces.forEach(f=>f.delete());}
}

export function inspectDetail(kernel,shape,spec) {
  const body=measureExact(kernel,shape);
  assert.ok(body.valid&&body.closed&&body.solidCount===1&&body.shellCount===1&&body.volume>0);
  const moon=spec.cage.template==='crescentMoon',flower=spec.cage.template==='naturalFlower';
  const dims=moon?[19,25,4.5]:flower?[spec.cage.widthMm,25,5.8]:[35,25];
  for(const [axis,size] of dims.entries())
    assert.ok(Math.abs(body.bounds.max[axis]-body.bounds.min[axis]-size)<=.05,'envelope axis '+axis);
  const result={body};
  if(!spec.drilled){
    assert.ok(body.surfaces.every(t=>t==='BSPLINE_SURFACE'));
    const seams=surfaceEvidence(shape,body.edgeCount);
    assert.equal(seams.missing,0);
    assert.equal(seams.valid,body.edgeCount*11);
    result.seams=seams;
    if(moon){
      assert.ok(seams.angle<=.3);
      result.pull=pullReport(shape,body.bounds);
    }else{
      assert.equal(body.faceCount,64);
      assert.equal(body.edgeCount,128);
      assert.ok(seams.gap<.001&&seams.angle<.1&&seams.curvature<.001);
      result.ring=readRing(shape,spec);
      if(flower) {
        for(const [i,tip] of result.ring.tips.entries()){
          const side=i<2?'max':'min';
          assert.ok(Math.abs(body.bounds[side][i%2]-tip.point[i%2])<.001);
        }
        result.probe=probe(shape,1,0);
      }
    }
  }else{
    assert.equal(body.surfaces.filter(t=>/^CYLIND/.test(t)).length,1);
    result.probe=probe(shape,.6,10.5);
  }
  return result;
}

export function readDetailInNewProcess(input,mode,spec) {
  return new Promise((resolve,reject)=>{
    const child=fork(new URL(import.meta.url),['--read-detail'],{execArgv:[],serialization:'advanced'});
    let evidence;
    child.once('message',data=>{evidence=data;});
    child.once('error',reject);
    child.once('close',code=>code===0&&evidence?resolve(evidence):reject(new Error(mode+' readback failed, code '+code)));
    child.send({input,mode,spec});
  });
}

if(process.argv[2]==='--read-detail'&&process.send)process.once('message',async({input,mode,spec})=>{
  const kernel=await createKernel();
  let imported;
  try{
    let shape,op;
    if(mode==='step')shape=imported=await cad.importSTEP(new Blob([input]));
    else{
      const document=await decodeProject(input);
      validateProject(document);
      op=document.features[0].op;
      assert.equal(op,mode==='final'?'import':'subdBody');
      if(mode==='editable')assert.deepEqual(document.features[0].params.detailLayer,spec.layer);
      const {perFeatureMs}=await kernel.rebuild(document);
      assert.ok(perFeatureMs.every(row=>!row.reused));
      shape=kernel.activeShape(document.features.at(-1).id);
    }
    const result=inspectDetail(kernel,shape,spec);
    process.send({pid:process.pid,op,...result},()=>process.disconnect());
  }finally{imported?.delete();kernel.dispose();}
});
