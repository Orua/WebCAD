import assert from 'node:assert/strict';
import test from 'node:test';
import * as cad from 'replicad';
import {scope,validShape,distance,tuple,dot} from '../src/modeling/freeform/exact-input.js';
import {buildFittedSurface} from '../src/fitted-surface.js';
import {attachExactSource} from '../src/exact-source.js';
import {encodeProjectV4,decodeProject} from '../src/project-container.js';
import {validateProject} from '../src/document-validation.js';
import {CadKernel} from '../src/cad-kernel.js';
import {normalizeOperationParams} from '../src/operation-registry.js';
import {createKernel,measureFaceLoops,reopenStepProcess} from './freeform-exchange.mjs';
import {saveEvidence} from './chain-bridge-helpers.mjs';

// UV circles trimmed directly on a non-flat cubic support. The smaller
// hole is close to the active brush, the second lies on the sibling.
function fixture(oc,hold,flat=false){
  const points=Array.from({length:11},(_,i)=>Array.from({length:11},(_,j)=>[2*i,2*j,flat?0:
    .42*Math.exp(-((i-3)**2+(j-5)**2))+.23*Math.exp(-((i-7)**2+(j-4)**2))]));
  const fitted=hold(buildFittedSurface({points,tolerance:.001,interpolation:'uniformCubic'},cad)).faces.map(hold)[0];
  const surface=hold(oc.BRep_Tool.Surface(fitted.wrapped));
  const maker=hold(new oc.BRepBuilderAPI_MakeFace(surface,1e-7));
  for(const [u,v,r] of [[.20,.24,.065],[.77,.75,.08]]){
    const axis=hold(new oc.gp_Ax2d(hold(new oc.gp_Pnt2d(u,v)),hold(new oc.gp_Dir2d(1,0))));
    const circle=hold(new oc.Geom2d_Circle(axis,r,false));
    const raw=hold(cad.cast(hold(new oc.BRepBuilderAPI_MakeEdge(circle,surface,0,2*Math.PI)).Edge()));
    assert.ok(oc.BRepLib.BuildCurve3d(raw.wrapped,1e-9,oc.GeomAbs_Shape.GeomAbs_C1,14,512));
    maker.Add(hold(cad.assembleWire([raw])).wrapped);
  }
  const source=hold(cad.cast(maker.Face()));
  assert.ok(validShape(source,oc));
  return source;
}

function project(source,split){
  const doc={version:4,documentId:'protected-fair',binaryAssets:{},imports:{},
    features:[{id:'base',op:'import',params:{key:'base'},refs:[]}]};
  attachExactSource(doc,{key:'base',name:'double.brep',format:'brep',data:new TextEncoder().encode(source.serialize())});
  if(split)doc.features.push({id:'split',op:'splitSurface',params:{target:{refIndex:0,faceId:0},axis:'U',positions:[.5]},refs:['base']});
  return doc;
}

function fair(faceId,pointMm,split){
  const params=normalizeOperationParams('surfaceSculpt',{strategy:'fair',influenceMm:5,amountMm:.045,
    scope:{kind:'point',pointMm},faceId,direction:{kind:'normal'},fairing:{iterations:8,strength:.7}});
  return {id:'fair',op:'surfaceSculpt',params,refs:[split?'split':'base']};
}

function checkLoops(loops,split){
  assert.equal(loops.length,split?2:1);
  assert.deepEqual(loops.map(items=>items.length),split?[2,2]:[3]);
  assert.ok(loops.flat().every(loop=>loop.closed));
  assert.ok(loops.every(items=>items.filter(loop=>loop.outer).length===1));
  const holes=loops.flat().filter(loop=>!loop.outer).sort((a,b)=>a.lengthMm-b.lengthMm);
  for(const [i,x,y,r] of [[0,4,4.8,1.3],[1,15.4,15,1.6]]){
    const [min,max]=holes[i].bounds;
    for(const [k,coord] of [x,y].entries()){
      assert.ok(Math.abs(min[k]-coord+r)<.001&&Math.abs(max[k]-coord-r)<.001);
    }
  }
}

function byX(shape,hold){
  return shape.faces.map(hold).sort((a,b)=>hold(a.center).x-hold(b.center).x);
}

// A separate finite-difference test on physical XY stations, without the
// product's derivative or control-net routines. Probe only material points.
function audit(original,current,oc,hold,split){
  const before=byX(original,hold),after=byX(current,hold);
  const reader=face=>{
    const s=hold(new oc.BRepAdaptor_Surface(face.wrapped,true)),p=hold(new oc.gp_Pnt());
    const u0=s.FirstUParameter(),u1=s.LastUParameter(),v0=s.FirstVParameter(),v1=s.LastVParameter();
    const x0=split&&hold(face.center).x>10?10:0;
    return (x,y)=>{
      s.D0(u0+(u1-u0)*(x-x0)/(split?10:20),v0+(v1-v0)*y/20,p);
      return tuple(p);
    };
  };
  const reports=[];
  for(const [i,face] of before.entries()){
    const a=reader(face),b=reader(after[i]);
    const normal=f=>hold(f.normalAt()).toTuple();
    assert.ok(dot(normal(face),normal(after[i]))>.99);
    let samples=0,maxShiftMm=0,oldEnergy=0,newEnergy=0;
    const h=.08;
    const bending=(read,x,y)=>{
      const z=read(x,y)[2];
      const xx=read(x+h,y)[2]+read(x-h,y)[2]-2*z;
      const yy=read(x,y+h)[2]+read(x,y-h)[2]-2*z;
      const xy=(read(x+h,y+h)[2]+read(x-h,y-h)[2]-read(x-h,y+h)[2]-read(x+h,y-h)[2])/4;
      return (xx**2+yy**2+2*xy**2)/h**4;
    };
    for(let x=i*10+.25;x<(split?10*(i+1):20);x+=.25)for(let y=.25;y<20;y+=.25){
      if(Math.hypot(x-4,y-4.8)<1.5||Math.hypot(x-15.4,y-15)<1.8)continue;
      const shift=distance(a(x,y),b(x,y));
      maxShiftMm=Math.max(maxShiftMm,shift);
      samples++;oldEnergy+=bending(a,x,y);newEnergy+=bending(b,x,y);
    }
    reports.push({samples,maxShiftMm,oldEnergy:oldEnergy/samples,newEnergy:newEnergy/samples});
    if(i===0){
      assert.ok(oldEnergy>0&&newEnergy<oldEnergy*.95);
      assert.ok(maxShiftMm>.02&&maxShiftMm<=.045001);
    }else{
      assert.ok(maxShiftMm<1e-7);
      assert.ok(Math.abs(newEnergy-oldEnergy)<1e-6);
    }
  }
  function drift(source,result){
    const destination=result.wires.map(hold).map(w=>hold(new cad.DistanceQuery(w)));
    let max=0;
    for(const wire of source.wires.map(hold)){
      let candidates=destination.map(()=>0);
      for(const edge of wire.edges.map(hold))for(let i=0;i<=50;i++){
        const p=edge.pointAt(i/50),vertex=cad.makeVertex(p);
        try{candidates=candidates.map((v,j)=>Math.max(v,destination[j].distanceTo(vertex)));}
        finally{p.delete();vertex.delete();}
      }
      max=Math.max(max,Math.min(...candidates));
    }
    return max;
  }
  const maxBoundaryDriftMm=Math.max(...before.flatMap((f,i)=>[drift(f,after[i]),drift(after[i],f)]));
  assert.ok(maxBoundaryDriftMm<1e-5);
  return {reports,maxBoundaryDriftMm};
}

for(const split of [false,true]){
  const name=split?'split-fair':'double-fair';
  test(name+' reduces bending, locks rims and survives rollback, editable reopen and STEP',async t=>{
    const kernel=await createKernel(),oc=kernel.oc,cold=new CadKernel(oc),{hold,close}=scope();
    try{
      const source=fixture(oc,hold),doc=project(source,split),ref=doc.features.at(-1).id;
      await kernel.rebuild(doc);
      const base=kernel.activeShape(ref);
      const faceId=base.faces.map(hold).findIndex(face=>hold(face.center).x<10.1);
      const pointMm=hold(source.pointOnSurface(.3,.5)).toTuple();
      const edit=fair(faceId,pointMm,split);
      const edited={...doc,features:[...doc.features,edit]};
      const rebuilt=await kernel.rebuild(edited);
      const report=rebuilt.bodies.find(b=>b.id==='fair').surfaceSculptReport,q=report.quality;
      // splitSurface intentionally produces a compound. Join the two
      // finished faces as an open shell so STEP carries a shared edge.
      if(split)edited.features.push({id:'joined',op:'sewFaces',refs:['fair'],params:{makeSolid:false,tolerance:1e-6}});
      const finished=edited.features.at(-1).id;
      assert.equal(q.protectedBoundary.holeCount,split?1:2);
      assert.ok(q.improved&&q.validSamples>500&&!q.missingSamples&&q.maxDeviationMm>0&&q.maxDeviationMm<=.045);
      assert.ok(q.before.meanSquaredCurvaturePerMm2>q.after.meanSquaredCurvaturePerMm2);
      assert.ok(report.maxControlShiftMm<=.045&&report.minSampledOrientationJacobian>0);
      assert.ok(q.protectedBoundary.loops.every(l=>l.closed&&l.maxDriftMm<1e-8&&l.maxNormalChangeDeg<1e-6));
      const saved=encodeProjectV4(edited),reopened=await decodeProject(saved);
      validateProject(reopened);
      await cold.rebuild(reopened);
      const result=cold.activeShape(finished),savedResult=result.serialize();
      const original=hold(cad.deserializeShape(cold.shapes.get(ref).serialize()));
      const savedInput=cold.shapes.get(ref).serialize(),revision=cold.renderVersion;
      const invalid=structuredClone(reopened);
      invalid.features.find(f=>f.id==='fair').params.scope.pointMm=hold(source.pointOnSurface(.20,.24)).toTuple();
      await assert.rejects(cold.rebuild(invalid),{code:'SCULPT_OUTSIDE_FACE'});
      assert.equal(cold.renderVersion,revision);
      assert.equal(cold.shapes.get(ref).serialize(),savedInput);
      assert.equal(cold.activeShape(finished).serialize(),savedResult);
      checkLoops(measureFaceLoops(result,oc),split);
      const local=audit(original,result,oc,hold,split);
      const bytes=(await cold.export('step',[finished])).data;
      const after=await reopenStepProcess(bytes,{inspectLoops:true,denseSeams:split?{continuity:'G2',samples:51}:undefined});
      assert.ok(after.valid&&after.solidCount===0&&!after.closed&&after.readerPid!==process.pid);
      checkLoops(after.faceLoops,split);
      if(split){
        const seams=after.denseSeams.edges.filter(e=>e.classification!=='openBoundary');
        assert.equal(seams.length,1);
        const [seam]=seams;
        assert.ok(seam.validSamples===51&&seam.maxGapMm<=.001&&seam.maxAngleDeg<=.1&&seam.maxCurvatureDeltaPerMm<=.001);
      }
      const fromStep=hold(await cad.importSTEP(new Blob([bytes])));
      const step=audit(original,fromStep,oc,hold,split);
      const evidence={report,local,after,step};
      saveEvidence(name+'.json',evidence);saveEvidence(name+'.webcad',new Uint8Array(saved));
      saveEvidence(name+'.step',new Uint8Array(bytes));
      if(!split)saveEvidence('double-source.webcad',new Uint8Array(encodeProjectV4(doc)));
      t.diagnostic(JSON.stringify({name,local,step,improved:q.improved}));
    }finally{close();cold.dispose();kernel.dispose();}
  });
}

test('a flat perforated reference with nothing to smooth refuses a fictitious edit',async()=>{
  const kernel=await createKernel(),{hold,close}=scope();
  try{
    const doc=project(fixture(kernel.oc,hold,true),false);
    await kernel.rebuild(doc);
    const saved=kernel.activeShape('base').serialize(),revision=kernel.renderVersion;
    await assert.rejects(kernel.rebuild({...doc,features:[...doc.features,fair(0,[6,10,0],false)]}),{code:'SCULPT_DISPLACEMENT_UNMET'});
    assert.equal(kernel.renderVersion,revision);
    assert.equal(kernel.activeShape('base').serialize(),saved);
  }finally{close();kernel.dispose();}
});

test('an explicit camera ray corrects a coarse display hit only on the original trimmed face',async t=>{
  const kernel=await createKernel(),{hold,close}=scope();
  try{
    const source=fixture(kernel.oc,hold),doc=project(source,true);
    await kernel.rebuild(doc);
    const faceId=kernel.activeShape('split').faces.map(hold).findIndex(f=>hold(f.center).x<10);
    const display=[6,10,.00515256],expected=hold(source.pointOnSurface(.3,.5)).toTuple();
    function recipe(pointMm,originMm,direction=[0,0,-1]){
      const feature=fair(faceId,pointMm,true);
      if(originMm)feature.params.scope.pickRay={originMm,direction};
      feature.params=normalizeOperationParams('surfaceSculpt',feature.params);
      return {...doc,features:[...doc.features,feature]};
    }
    const candidate=recipe(display,[6,10,70]);
    const initial=await kernel.rebuild(candidate);
    const r=initial.bodies.find(body=>body.id==='fair').surfaceSculptReport;
    assert.equal(r.pick.method,'trimmed-face-ray');
    assert.ok(r.pick.rayResidualMm<1e-7&&r.pick.correctionMm>.4&&r.pick.correctionMm<.5);
    assert.ok(distance(r.sourcePointMm,expected)<1e-7&&r.quality.improved);
    const cold=new CadKernel(kernel.oc);
    try{
      const reopened=await decodeProject(encodeProjectV4(candidate));
      validateProject(reopened);
      const rebuilt=await cold.rebuild(reopened);
      assert.deepEqual(rebuilt.bodies.find(body=>body.id==='fair').surfaceSculptReport.pick,r.pick);
    }finally{cold.dispose();}
    const before=kernel.activeShape('fair').serialize(),revision=kernel.renderVersion;
    // No ray retains the original tolerance. Other invalid picks cannot
    // silently project onto a nearby support, hole, or the other subface.
    for(const args of [[display], [display,[6,10,70],[0,0,1]], [display,[6.1,10,70]],
      [display,[6,10,.25]], [[6,10,-2],[6,10,70]], [[4,4.8,0],[4,4.8,70]],
      [[14,8,0],[14,8,70]], [[6,10,.415],[0,10,.415],[1,0,0]]]){
      await assert.rejects(kernel.rebuild(recipe(...args)),{code:'SCULPT_OUTSIDE_FACE'});
      assert.equal(kernel.renderVersion,revision);
      assert.equal(kernel.activeShape('fair').serialize(),before);
    }
    await assert.rejects(kernel.rebuild(recipe(display,[6,10,70],[0,0,0])),{code:'PARAM_RANGE_INVALID'});
    const oblique=recipe([6.2,10,expected[2]-.2],[1,10,expected[2]+5],[1,0,-1]);
    const angled=await kernel.rebuild(oblique);
    assert.ok(distance(angled.bodies.find(b=>b.id==='fair').surfaceSculptReport.sourcePointMm,expected)<1e-7);
    t.diagnostic(JSON.stringify({pick:r.pick,correctedPoint:r.sourcePointMm}));
  }finally{close();kernel.dispose();}
});
