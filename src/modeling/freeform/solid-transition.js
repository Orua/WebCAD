import {sewFaces} from '../../surface-repair.js';
import {makeSurface} from '../../workbench/bspline-solid.js';
import {inspectSeams} from './exact-surface-diagnostics.js';
import {seamContinuity} from './continuity/cross-seam.js';
import {distance,curveReader,dot,sub,cross,norm,scale,unit,maxDistance,tuple,joinMm} from './exact-input.js';
import {faceOf,need,samples} from './construction.js';
import {quintic,variableBridge} from './variable-bridge.js';

function capInfo(ref,ctx){
  const {hold,sources,oc}=ctx,body=sources[ref.refIndex],cap=ctx.face(ref);
  need(body.solids.map(hold).length===1&&cap.geomType==='PLANE'&&cap.wires.map(hold).length===1,'请选择两个独立实体的无孔平端面。');
  const center=hold(cap.center).toTuple(),normal=hold(cap.normalAt()).toTuple();
  const faces=body.faces.map(hold).filter(f=>!cap.wrapped.IsSame(f.wrapped));
  const edges=cap.edges.map(hold),circle=edges.length===1&&edges[0].geomType==='CIRCLE';
  need(circle||(edges.length>=3&&edges.length<=12&&edges.every(e=>e.geomType==='LINE')),'端面须为整圆或 3–12 条直边组成的凸多边形。');
  for(const e of edges){
    const support=faces.find(f=>f.edges.map(hold).some(k=>k.wrapped.IsSame(e.wrapped)));
    need(support&&support.geomType===(circle?'CYLINDRE':'PLANE')&&Math.abs(dot(hold(support.normalAt()).toTuple(),normal))<1e-6,
      '每条端边必须连接垂直端面的直壁。');
  }
  const axis=cross(normal,[0,0,1]);
  const probe=body.clone().translate(scale(center,-1));
  if(norm(axis)>1e-10)probe.rotate(Math.acos(normal[2])*180/Math.PI,[0,0,0],axis);
  const bounds=hold(hold(probe).boundingBox).bounds;
  const top=norm(axis)<=1e-10&&normal[2]<0?-bounds[0][2]:bounds[1][2];
  need(top<=1e-5,'端面前方仍有其他结构，请选择最外端。');
  const starts=edges.map(edge=>curveReader(edge,oc,hold));
  return {body,center,normal,faces,circle,edges,starts};
}
function boundary(info,normal){
  const left=info.starts.map(r=>[r.at(0),r.at(1)]);
  const points=[left[0][0],left.shift()[1]];
  while(left.length){
    const i=left.findIndex(pair=>pair.some(p=>distance(p,points.at(-1))<1e-6));
    need(i>=0,'端边没有首尾闭合。');
    const pair=left.splice(i,1)[0];points.push(distance(pair[0],points.at(-1))<1e-6?pair[1]:pair[0]);
  }
  need(distance(points.pop(),points[0])<1e-6,'端面轮廓不闭合。');
  const turns=points.map((p,i)=>dot(cross(sub(p,points[(i+points.length-1)%points.length]),sub(points[(i+1)%points.length],p)),normal));
  need(turns.every(v=>v>1e-9)||turns.every(v=>v< -1e-9),'端面必须是凸多边形。');
  return turns[0]>0?points:points.reverse();
}
function blendSolid(p,ctx){
  const {hold,cad,oc}=ctx;
  need(p.a.refIndex!==p.b.refIndex,'请在两个不同的实体上选择端面。');
  const a=capInfo(p.a,ctx),b=capInfo(p.b,ctx),axis=a.normal,d=sub(b.center,a.center),gap=dot(axis,d);
  need(a.circle===b.circle&&a.edges.length===b.edges.length&&dot(axis,b.normal)<-1+1e-9&&gap>1e-5,'两端须相向平行，间距为正，轮廓类型与边数相同。');
  const jet=k=>({d:scale(axis,gap*k),dd:[0,0,0]});
  const poles=(u,v)=>quintic(u,v,jet(p.tensionA),jet(p.tensionB));
  const walls=[];
  if(a.circle){
    need(norm(cross(axis,d))<1e-6,'圆端面需要同轴。');
    const start=a.starts[0].at(0),dir=unit(sub(start,a.center)),radius=b.edges[0].length/(2*Math.PI);
    const end=b.center.map((x,i)=>x+radius*dir[i]);
    const curve=hold(cad.makeBezierCurve(poles(start,end)));
    const ax=hold(new oc.gp_Ax1(hold(new oc.gp_Pnt(...a.center)),hold(new oc.gp_Dir(...axis))));
    const build=hold(new oc.BRepPrimAPI_MakeRevol(curve.wrapped,ax,2*Math.PI,true));
    need(build.IsDone(),'回转过渡面构造失败。');
    walls.push(...hold(cad.cast(build.Shape())).faces.map(hold));
  }else{
    const A=boundary(a,axis),B=boundary(b,axis),n=A.length;
    const offsets=samples(n,k=>({k,cost:A.reduce((sum,pt,i)=>sum+distance(pt,B[(i+k)%n])**2,0)}));
    const {k}=offsets.sort((x,y)=>x.cost-y.cost)[0];
    const rails=A.map((pt,i)=>poles(pt,B[(i+k)%n]));
    for(let i=0;i<n;i++){
      const surface=hold(makeSurface(cad,{poles:[rails[i],rails[(i+1)%n]],uDegree:1,vDegree:5,
        uKnots:[0,0,1,1],vKnots:[0,0,0,0,0,0,1,1,1,1,1,1]}));
      walls.push(faceOf(surface,ctx));
    }
  }
  const shape=hold(sewFaces({faces:[...a.faces,...walls,...b.faces],makeSolid:true,tolerance:1e-6},cad));
  const edges=shape.edges.map(hold),seams=[],samplesPerSeam=33;
  for(const part of [a,b]){
    const ids=part.starts.map(r=>{
      const probes=[.15,.5,.85].map(t=>r.at(t));
      const id=edges.findIndex(e=>maxDistance(probes,e,cad)<1e-5);
      need(id>=0,'无法在闭合实体中确认接缝。');return id;
    });
    seams.push(...inspectSeams(shape,{edgeIds:ids,samples:samplesPerSeam},cad,oc,hold).edges);
  }
  need(seams.every(e=>e.measurementComplete&&e.worst.angleDeg<=.1&&e.maxGapMm<=.0001),'接缝法向或间隙复核失败。','FREEFORM_TOLERANCE');
  function volume(body){
    const props=hold(new oc.GProp_GProps());
    const error=oc.BRepGProp.VolumePropertiesGK(body.wrapped,props,1e-8,true,true,false,false,false);
    need(error>=0&&props.Mass()>0,'实体体积复核失败。');return props.Mass();
  }
  const volumeMm3=volume(shape),addedMm3=volumeMm3-volume(a.body)-volume(b.body);
  need(addedMm3>1e-8,'过渡段未增加材料。');
  return {shapes:[shape],report:{solidCount:1,volumeMm3,addedMm3,wallCount:walls.length,seamCount:seams.length,
    seamQuality:{...seamContinuity(seams,samplesPerSeam),edgeIds:seams.map(s=>s.edgeId),
      edges:seams.map(({edgeId,faceIds,samples})=>({edgeId,faceIds,closed:a.circle,
        endpoints:[samples[0],samples.at(-1)]}))},
    maxAngleDeg:Math.max(...seams.map(s=>s.worst.angleDeg)),maxGapMm:Math.max(...seams.map(s=>s.maxGapMm))}};
}

function lineSpan(edge,hold){
  const start=hold(edge.startPoint).toTuple(),end=hold(edge.endPoint).toTuple(),delta=sub(end,start);
  return {start,end,axis:unit(delta),length:norm(delta)};
}

function lineInterval(support,segment){
  if(!support.axis)return null;
  const offsets=[sub(segment.start,support.start),sub(segment.end,support.start)];
  if(offsets.some(v=>norm(cross(v,support.axis))>joinMm))return null;
  return offsets.map(v=>dot(v,support.axis)).sort((a,b)=>a-b);
}

// HLR can mark an exterior polyhedral edge visible and sharp but omit its
// outline flag. Confirm the two planar incident faces before using that edge.
function restorePlanarOutlines(shapes,outlines,shape,dir,{cad,hold,oc}){
  const raw=hold(outlines.CompoundOfEdges(oc.HLRBRep_TypeOfResultingEdge.HLRBRep_Sharp,true,true));
  if(raw.IsNull())return;
  const visible=hold(cad.cast(raw)).edges.map(hold).filter(edge=>edge.geomType==='LINE');
  if(!visible.length)return;
  const incident=new Map();
  for(const face of shape.faces.map(hold)){
    if(face.geomType!=='PLANE')continue;
    const facing=dot(hold(face.normalAt()).toTuple(),dir),side=Math.abs(facing)<=1e-9?0:Math.sign(facing);
    for(const edge of face.edges.map(hold)){
      if(edge.geomType!=='LINE')continue;
      const found=incident.get(edge.hashCode);
      if(!found)incident.set(edge.hashCode,{edge,sides:[side]});
      else if(found.edge.isSame(edge))found.sides.push(side);
    }
  }
  const boundary=[...incident.values()].filter(({sides})=>sides.length===2&&sides[0]!==sides[1])
    .map(({edge})=>lineSpan(edge,hold));
  const emitted=shapes.filter(edge=>edge.geomType==='LINE').map(edge=>lineSpan(edge,hold));
  for(const edge of visible){
    const segment=lineSpan(edge,hold);
    if(norm(cross(sub(segment.end,segment.start),dir))<=joinMm)continue;
    if(!boundary.some(support=>{
      const range=lineInterval(support,segment);
      return range&&range[0]>=-joinMm&&range[1]<=support.length+joinMm;
    }))continue;
    if(emitted.some(support=>{
      const range=lineInterval(support,segment);
      return range&&Math.min(support.length,range[1])-Math.max(0,range[0])>joinMm;
    }))continue;
    shapes.push(edge);emitted.push(segment);
  }
}

function reflectLines(p,ctx){
  const {cad,hold,oc}=ctx,dir=unit(p.direction),shape=ctx.sources[p.target.refIndex];
  const target=ctx.face(p.target);
  need(dir,'视向不能为零。');
  const algo=hold(new oc.HLRBRep_Algo());
  algo.Add(p.scope==='face'?target.wrapped:shape.wrapped,0);
  const axis=hold(new oc.gp_Ax2(hold(new oc.gp_Pnt(0,0,0)),hold(new oc.gp_Dir(...dir))));
  algo.Projector(hold(new oc.HLRAlgo_Projector(axis)));algo.Update();algo.Hide();
  const outlines=hold(new oc.HLRBRep_HLRToShape(algo)),raw=hold(outlines.OutLineVCompound3d());
  const shapes=raw.IsNull()?[]:hold(cad.cast(raw)).edges.map(hold);
  if(p.scope!=='face')restorePlanarOutlines(shapes,outlines,shape,dir,ctx);
  need(shapes.length>0||!raw.IsNull(),'当前视向没有可见的曲面轮廓线。');
  need(shapes.length>0&&shapes.length<=128,'可见曲面轮廓为空或过于复杂。');
  const probes=shapes.flatMap(e=>{const r=curveReader(e,oc,hold);return samples(9,i=>r.at(i/8));});
  const maxDeviationMm=maxDistance(probes,p.scope==='face'?target:shape,cad);
  need(maxDeviationMm<=.001,'轮廓线未落在目标表面。','FREEFORM_TOLERANCE');
  return {shapes,report:{direction:dir,maxDeviationMm,edgeCount:shapes.length,lengthMm:shapes.reduce((sum,e)=>sum+e.length,0)}};
}
export const transitionOps={blendSolid,variableBridge,reflectLines};
