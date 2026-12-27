import test,{before,after} from 'node:test';
import assert from 'node:assert/strict';
import * as cad from 'replicad';
import {scope,validShape} from '../src/modeling/freeform/exact-input.js';
import {buildSurfaceBridge} from '../src/modeling/freeform/surface-bridge.js';
import {checkChainLimits} from '../src/modeling/freeform/continuity/chain-seams.js';
import {array,faceOf} from '../src/modeling/freeform/construction.js';
import {measureDenseSeams} from '../src/geometry/freeform-core/dense-seams.js';
import {normalizeOperationParams} from '../src/operation-registry.js';
import {createKernel} from './freeform-exchange.mjs';
import {roundTrip,saveEvidence} from './chain-bridge-helpers.mjs';

let kernel,oc;
before(async()=>{kernel=await createKernel();oc=kernel.oc;});
after(()=>kernel.dispose());
const pi=Math.PI;
const params=(a,b,continuity,extra={})=>normalizeOperationParams('surfaceBridge',{
  a:{refIndex:0,faceId:0,edgeIds:a,continuity},b:{refIndex:1,faceId:0,edgeIds:b,continuity},pairing:'auto',...extra,
});

function annularSupports(hold,offset){
  function wire(radius,z,angles){
    const point=s=>[radius*Math.cos(s),radius*Math.sin(s),z];
    const arcs=angles.slice(1).map((end,i)=>hold(cad.makeThreePointArc(
      point(angles[i]),point((angles[i]+end)/2),point(end))));
    return hold(cad.assembleWire(arcs));
  }
  const disk=hold(cad.makeFace(wire(3,0,[0,pi,2*pi])));
  const outside=wire(9,2,[0,pi,2*pi]),inside=wire(6,2,[0,-2,-4.7,-2*pi].map(s=>s+offset));
  return [disk,hold(cad.makeFace(outside,[inside]))];
}

for(const level of ['G0','G1','G2']){
  test('two-to-three circular chains align an interior start and reverse the second loop at '+level,async t=>{
    const {hold,close}=scope();
    try{
      const sources=annularSupports(hold,.37),before=sources.map(s=>s.serialize());
      const p=params([0,1],[2,3,4],level);
      const bridge=hold(buildSurfaceBridge(sources,p,cad)),report=bridge.freeformReport;
      assert.ok(report.closed&&validShape(bridge,oc)&&report.seamQuality.reached);
      assert.equal(report.pairing,'reverse');
      assert.ok(Math.abs(report.phase-.37/(2*pi))<1e-10);
      assert.equal(report.seamQuality.validSamples,report.segmentCount*3*51);
      assert.deepEqual(sources.map(s=>s.serialize()),before);
      await roundTrip(t,'ring-2-3-'+level,kernel,sources,bridge,level,hold);
      if(level==='G2'){
        const shifted=hold(buildSurfaceBridge(sources,params([0,1],[3,4,2],level),cad));
        const reversed=hold(buildSurfaceBridge(sources,params([0,1],[4,3,2],level),cad));
        assert.equal(reversed.freeformReport.pairing,'direct');
        for(const alternative of [shifted,reversed]){
          assert.ok(Math.abs(cad.measureArea(alternative)-cad.measureArea(bridge))<1e-7);
          assert.ok(alternative.freeformReport.seamQuality.reached);
        }
        assert.throws(()=>buildSurfaceBridge(sources,{...p,pairing:'direct'},cad),/扭转/);
        assert.throws(()=>buildSurfaceBridge(sources,params([0],[2,3,4],level),cad),/闭环/);
      }
    }finally{close();}
  });
}

test('G2 continuation of two axial rings stays analytic and rejects the cylinder seam',async t=>{
  const {hold,close}=scope();
  try{
    const wall=z=>hold(cad.makeCylinder(4,5,[0,0,z])).faces.map(hold).find(f=>f.geomType==='CYLINDRE');
    const sources=[wall(-5),wall(8)];
    const p=params([0],[2],'G2',{tension:1});
    const bridge=hold(buildSurfaceBridge(sources,p,cad));
    assert.ok(bridge.faces.map(hold).every(f=>f.geomType==='CYLINDRE'));
    assert.ok(Math.abs(cad.measureArea(bridge)-2*pi*4*8)<1e-8);
    assert.throws(()=>buildSurfaceBridge(sources,params([1],[1],'G2'),cad),/周期缝/);
    await roundTrip(t,'axial-G2',kernel,sources,bridge,'G2',hold);
  }finally{close();}
});

function rational(x0,x1,z,v,hold){
  const points=hold(new oc.NCollection_Array2_gp_Pnt(1,4,1,4)),weights=hold(new oc.NCollection_Array2_double(1,4,1,4));
  for(let i=0;i<4;i++)for(let j=0;j<4;j++){
    const x=x0+(x1-x0)*i/3,y=2*j;
    points.SetValue(i+1,j+1,hold(new oc.gp_Pnt(x,y,z(x,y))));
    weights.SetValue(i+1,j+1,[1,1.08,.95,1][i]*v[j]);
  }
  const knots=array(oc.NCollection_Array1_double,[0,1],hold),mult=array(oc.NCollection_Array1_int,[4,4],hold);
  return faceOf(hold(new oc.Geom_BSplineSurface(points,weights,knots,knots,mult,mult,3,3,false,false)),{hold,cad,oc});
}

test('G2 samples the two rational support jets under different nonuniform parameterizations',async t=>{
  const {hold,close}=scope();
  try{
    const sources=[rational(-8,0,(x,y)=>2.05+.15*x+.02*y,[1,.94,1.02,1],hold),
      rational(6,14,(x,y)=>2+.03*(x-6)**2+.02*y,[1,1.04,.95,1],hold)];
    const before=sources.map(s=>s.serialize());
    const result=hold(buildSurfaceBridge(sources,params([2],[0],'G2'),cad));
    assert.deepEqual(sources.map(s=>s.serialize()),before);
    assert.ok(result.freeformReport.seamQuality.maxCurvatureDeltaPerMm<1e-8);
    await roundTrip(t,'rational-G2',kernel,sources,result,'G2',hold);
  }finally{close();}
});

test('an R4 cylinder against a tangent plane passes G1 but the measured 1/R jump cannot certify G2',async t=>{
  const {hold,close}=scope();
  try{
    const wall=hold(cad.makeCylinder(4,12)).faces.map(hold).find(f=>f.geomType==='CYLINDRE');
    const support=hold(oc.BRep_Tool.Surface(wall.wrapped));
    const a=hold(cad.cast(hold(new oc.BRepBuilderAPI_MakeFace(support,1.5*pi,2*pi,0,12,1e-7)).Face()));
    const b=hold(cad.makePolygon([[4,8,0],[4,8,12],[4,12,12],[4,12,0]]));
    const atY=(face,y)=>face.edges.map(hold).findIndex(e=>[hold(e.startPoint),hold(e.endPoint)].every(v=>Math.abs(v.y-y)<1e-7));
    const p=params([atY(a,0)],[atY(b,8)],'G1',{tension:1});
    const bridge=hold(buildSurfaceBridge([a,b],p,cad));
    const sewing=hold(new oc.BRepBuilderAPI_Sewing(1e-6,true,true,true,false));
    for(const face of [a,bridge,b])sewing.Add(face.wrapped);
    sewing.Perform();
    const joined=hold(cad.cast(sewing.SewedShape()));
    const {edges}=measureDenseSeams(joined,cad,{continuity:'G2',samples:51});
    const seams=edges.filter(e=>e.faceIds.length===2);
    assert.equal(seams.length,2);
    const {limits}=bridge.freeformReport.seamQuality;
    const independent=checkChainLimits(seams,limits);
    assert.equal(independent.reached,false);
    assert.ok(independent.maxAngleDeg<1e-7&&Math.abs(independent.maxCurvatureDeltaPerMm-.25)<1e-8);
    const g2=hold(buildSurfaceBridge([a,b],{...p,a:{...p.a,continuity:'G2'},b:{...p.b,continuity:'G2'}},cad));
    assert.ok(g2.freeformReport.seamQuality.reached);
    saveEvidence('R4-negative.json',independent);
    await roundTrip(t,'R4-G2',kernel,[a,b],g2,'G2',hold);
    const [row]=g2.freeformReport.seamQuality.edges;
    for(const invalid of [{missingSamples:1},{validSamples:50},{maxCurvatureDeltaPerMm:null},
      {maxCurvatureDeltaPerMm:Infinity},{maxAngleDeg:NaN},{maxGapMm:.00101},{maxAngleDeg:.101}]){
      assert.equal(checkChainLimits([{...row,...invalid}],limits).reached,false);
    }
  }finally{close();}
});

test('a paired G0 corner is mapped as a feature and never silently counted smooth',()=>{
  const {hold,close}=scope();
  try{
    const a=hold(cad.makePolygon([[0,0,0],[4,0,0],[12,3,0],[12,-3,0],[0,-3,0]]));
    const b=hold(cad.makePolygon([[0,8,1],[7,8,1],[15,11,1],[15,15,1],[0,15,1]]));
    const p=params([0,1],[0,1],'G0');
    const bridge=hold(buildSurfaceBridge([a,b],p,cad));
    const {seamQuality,segments}=bridge.freeformReport;
    assert.equal(segments.length,2);
    assert.equal(seamQuality.edges.filter(e=>e.role==='crease').length,1);
    assert.equal(seamQuality.maxAngleDeg,null);
    assert.equal(seamQuality.maxCurvatureDeltaPerMm,null);
    assert.throws(()=>buildSurfaceBridge([a,b],params([0,1],[0,1],'G2'),cad),/折角/);
  }finally{close();}
});
