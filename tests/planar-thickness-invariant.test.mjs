import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import init from 'replicad-opencascadejs';
import * as cad from 'replicad';
import {buildFaceThickness,checkPlanarThickness} from '../src/surface-thickness.js';
import {CadKernel} from '../src/cad-kernel.js';
import {buildFittedSurface} from '../src/fitted-surface.js';
import {buildOffsetSurface} from '../src/modeling/manufacturing/direct-modeling-tools.js';
import {surfaceTrim} from '../src/surface-repair.js';
import {encodeProjectV4,decodeProject} from '../src/project-container.js';
const oc=await init({wasmBinary:fs.readFileSync(new URL('../node_modules/replicad-opencascadejs/dist/replicad_single.wasm',import.meta.url))});cad.setOC(oc);

test('planar normal thickness preserves footprint and holes in both directions',()=>{
  const outer=cad.sketchRectangle(10,8).wire,inner=cad.sketchCircle(1).wire;
  const face=cad.addHolesInFace(cad.makeFace(outer),[inner]);
  try{for(const thickness of [1,-1]){
    const solid=buildFaceThickness(face,{faceId:0,thickness},cad);
    try{assert.ok(Math.abs(cad.measureVolume(solid)-(80-Math.PI))<1e-6);const solids=solid.solids;assert.equal(solids.length,1);solids.forEach(x=>x.delete());}
    finally{solid.delete();}
  }}finally{face.delete();outer.delete();inner.delete();}
});
test('curved fitted face thickness remains supported without planar invariant',async()=>{
  const kernel=new CadKernel(oc),points=Array.from({length:4},(_,i)=>Array.from({length:4},(_,j)=>[i*10,j*10,1.5*Math.sin(i)*Math.sin(j)]));
  try{const result=await kernel.rebuild({version:1,features:[{id:'surface',op:'fittedSurface',params:{points,tolerance:0.01},refs:[]},{id:'thick',op:'thickenFace',params:{faceId:0,thickness:1},refs:['surface']}],imports:{},hidden:[]});assert.equal(result.bodies[0].solidCount,1);assert.ok(result.bodies[0].volume>100);}
  finally{kernel.dispose();}
});
test('planar footprint drift is rejected even if the proposed solid is valid',()=>{
  const face=cad.sketchRectangle(10,8).face(),wrong=cad.makeBox([0,0,0],[10,9,1]);
  try{assert.throws(()=>checkPlanarThickness(face,wrong,1,cad),/平面增厚改变了轮廓.*未提交结果/);}
  finally{face.delete();wrong.delete();}
});

const grid=(u,v,fn)=>u.map(x=>v.map(y=>fn(x,y)));
const stations=[0,.25,.5,.75,1];
const bowl=(x0,y0)=>{
  const u=[0,.08,.173,.87,1],v=[0,.195,.801,1];
  return {interpolation:'parameterCubic',uParameters:u,vParameters:v,tolerance:.001,
    points:grid(u,v,(a,b)=>{const x=10*a-x0,y=9*b-y0;return [x,y,(x*x+y*y)/4];})};
};
const thicken=(face,thickness)=>buildFaceThickness(face,{faceId:0,thickness},cad);

test('a complete sphere with an indirect parameter frame thickens along the selected normal',()=>{
  const [hold,release]=cad.localGC();
  try{
    const center=hold(new oc.gp_Pnt(9,-7,3)),axis=hold(new oc.gp_Dir(0,1,1));
    const frame=hold(new oc.gp_Ax3(center,axis));frame.YReverse();
    const radius=4.5,surface=hold(new oc.Geom_SphericalSurface(frame,radius));
    const maker=hold(new oc.BRepBuilderAPI_MakeFace(surface,1e-7));
    const inward=hold(cad.cast(maker.Face())),outward=hold(inward.clone());
    outward.wrapped.Reverse();
    const saved=inward.serialize();
    for(const [face,h,other] of [[inward,.5,4],[inward,-.5,5],[outward,.5,5]]){
      const offset=hold(buildOffsetSurface(face,{faceId:0,distanceMm:h},oc,cad));
      const wall=hold(thicken(face,h));
      assert.ok(Math.abs(cad.measureArea(offset)-4*Math.PI*other**2)<1e-7);
      const faces=wall.faces.map(hold);
      const radii=faces.map(f=>{
        const support=hold(new oc.BRepAdaptor_Surface(f.wrapped,true));
        return hold(support.Sphere()).Radius();
      }).sort((a,b)=>a-b);
      assert.equal(radii.length,2);
      for(const [i,value] of [radius,other].sort((a,b)=>a-b).entries())
        assert.ok(Math.abs(radii[i]-value)<1e-8);
      assert.ok(Math.abs(cad.measureVolume(wall)-4*Math.PI*Math.abs(other**3-radius**3)/3)<1e-7);
    }
    assert.throws(()=>thicken(inward,radius),/球面.*半径/);
    assert.equal(inward.serialize(),saved);
  }finally{release();}
});

test('a complete tilted torus thickens as two concentric ring boundaries',()=>{
  const maker=new oc.BRepPrimAPI_MakeTorus(6.2,1.1),source=cad.cast(maker.Shape());
  const placed=source.clone().rotate(28,[0,0,0],[0,1,0]).translate(12,-2,3);
  const selected=placed.faces[0],reversed=selected.clone(),before=placed.serialize();
  reversed.wrapped.Reverse();
  try{
    for(const [face,thickness,expectedMinor] of [[selected,.4,1.5],[selected,-.4,.7],[reversed,.4,.7]]){
      const wall=thicken(face,thickness),parts=wall.solids,faces=wall.faces;
      const analyzer=new oc.BRepCheck_Analyzer(wall.wrapped,true,false,false);
      try{
        assert.equal(parts.length,1);
        assert.equal(analyzer.IsValid(),true);
        assert.equal(faces.length,2);
        assert.ok(faces.every(face=>face.geomType==='TORUS'));
        const outerAndInner=faces.map(face=>{
          const adaptor=new oc.BRepAdaptor_Surface(face.wrapped,true),torus=adaptor.Torus(),location=torus.Location();
          try{
            assert.ok(Math.abs(torus.MajorRadius()-6.2)<1e-8);
            assert.ok(Math.hypot(location.X()-12,location.Y()+2,location.Z()-3)<1e-8);
            return torus.MinorRadius();
          }finally{[location,torus,adaptor].forEach(item=>item.delete());}
        }).sort((a,b)=>a-b);
        for(const [i,radius] of [1.1,expectedMinor].sort((a,b)=>a-b).entries())
          assert.ok(Math.abs(outerAndInner[i]-radius)<1e-8);
        const expected=2*Math.PI**2*6.2*Math.abs(expectedMinor**2-1.1**2);
        assert.ok(Math.abs(cad.measureVolume(wall)-expected)<1e-7);
      }finally{[analyzer,...faces,...parts,wall].forEach(item=>item.delete());}
    }
    for(const thickness of [-1.1,-1.2,5.1,5.2])assert.throws(()=>thicken(selected,thickness),/环面.*半径/);
    assert.equal(placed.serialize(),before);
  }finally{[reversed,selected,placed,source,maker].forEach(item=>item.delete());}
});

test('the revolved torus operation uses its outward face normal for signed thickening',async()=>{
  const kernel=new CadKernel(oc),ring={op:'torus',id:'ring',params:{majorRadius:6.2,minorRadius:1.1},refs:[]};
  const doc=thickness=>({version:2,imports:{},features:[ring,
    {op:'thickenFace',id:'wall',params:{faceId:0,thickness},refs:['ring']}]});
  try{
    for(const thickness of [.4,-.4]){
      await kernel.rebuild(doc(thickness),{headless:true});
      const expected=2*Math.PI**2*6.2*Math.abs((1.1+thickness)**2-1.1**2);
      assert.ok(Math.abs(cad.measureVolume(kernel.activeShape('wall'))-expected)<1e-7);
    }
    for(const thickness of [-1.1,5.1])await assert.rejects(kernel.rebuild(doc(thickness),{headless:true}),
      {code:'GEOMETRY_INVALID',message:/环面.*半径/});
  }finally{kernel.dispose();}
});

test('signed curvature checks the interior, including the opposite saddle corner',()=>{
  const points=grid(stations,stations,(u,v)=>{
    const x=8*u-4;
    return [x,14*v,x*x/4*(1-.72*(2*v-1)**2)];
  });
  const seed=buildFittedSurface({points,interpolation:'uniformCubic',tolerance:.001},cad);
  try{
    for(const h of [-3.5,-1.9,1.98])thicken(seed,h).delete();
    // At the center k+=1/2. The corner has k-=-0.276119, so -4 also
    // passes through a focal distance, though the center remains regular.
    for(const h of [2,2.05,2.5,-4])assert.throws(()=>thicken(seed,h),/曲率中心/);
  }finally{seed.delete();}
});
test('an off-grid double focal crossing is rejected in both face orientations and after V4 reopen',async()=>{
  const params=bowl(4.32222,3.41235),seed=buildFittedSurface(params,cad);
  const reversed=seed.faces[0],kernel=new CadKernel(oc);
  const doc=h=>({version:4,documentId:'bowl',imports:{},binaryAssets:{},features:[
    {op:'fittedSurface',params,id:'face',refs:[]},
    {op:'thickenFace',params:{faceId:0,thickness:h},id:'wall',refs:['face']},
  ]});
  try{
    reversed.wrapped.Reverse();
    thicken(reversed,3).delete();
    assert.throws(()=>thicken(reversed,-2.0001),/曲率中心/);
    await kernel.rebuild(doc(1.98),{headless:true});
    const old=kernel.activeShape('wall');
    for(const h of [2,2.0001,2.2]){
      await assert.rejects(kernel.rebuild(await decodeProject(encodeProjectV4(doc(h))),{headless:true}),
        e=>e.code==='GEOMETRY_INVALID'&&/曲率中心/.test(e.message));
      assert.equal(kernel.activeShape('wall'),old);
    }
    await kernel.rebuild(doc(-3),{headless:true});
  }finally{kernel.dispose();reversed.delete();seed.delete();}
});
test('an interior focal region removed by trimming does not reject the remaining annulus',()=>{
  const source=buildFittedSurface(bowl(5,4.5),cad),face=source.faces[0];
  const tool=cad.makeCylinder(1.2,12,[0,0,-1]);
  const cut=surfaceTrim({face,tool,mode:'cut'},cad);
  try{
    // The remaining minimum circumferential radius is sqrt(2²+1.2²).
    assert.throws(()=>thicken(source,2.16),/曲率中心/);
    thicken(cut,2.16).delete();
    assert.throws(()=>thicken(cut,2.45),/曲率中心/);
  }finally{cut.delete();tool.delete();face.delete();source.delete();}
});
