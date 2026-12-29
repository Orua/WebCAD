import {inspectJoin,overlapLength} from './curve-diagnostics.js';
import {fail,readShape,scope,validShape,distance,tuple} from './exact-input.js';

export const need=(ok,message,code='FREEFORM_CURVE')=>{if(!ok)fail(code,message);};
export const samples=(n,f)=>Array.from({length:n},(_,i)=>f(i));
export function array(Type,values,hold){
  const a=hold(new Type(1,values.length));
  values.forEach((v,i)=>a.SetValue(i+1,v));
  return a;
}
export function edgeOf(curve,ctx,first,last){
  const {oc,hold,cad}=ctx;
  const builder=hold(first===undefined?new oc.BRepBuilderAPI_MakeEdge(curve):new oc.BRepBuilderAPI_MakeEdge(curve,first,last));
  need(builder.IsDone(),'无法生成曲线，请检查参数区间。');
  return hold(cad.cast(builder.Edge()));
}
export function faceOf(surface,{oc,hold,cad}){
  const builder=hold(new oc.BRepBuilderAPI_MakeFace(surface,1e-7));
  need(builder.IsDone(),'无法生成有效的样条面。','FREEFORM_NETWORK');
  const face=hold(cad.cast(builder.Face()));
  need(validShape(face,oc)&&cad.measureArea(face)>1e-8,'曲面无效或退化。','FREEFORM_NETWORK');
  return face;
}
export function boundedSpline(edge,{oc,hold}){
  const d=oc.BRep_Tool.Curve(edge.wrapped);
  try{
    const trimmed=hold(new oc.Geom_TrimmedCurve(d.returnValue,d.First,d.Last,true,false));
    const curve=hold(oc.GeomConvert.CurveToBSplineCurve(trimmed,oc.Convert_ParameterisationType.Convert_QuasiAngular));
    if(curve.IsPeriodic())curve.SetNotPeriodic();
    curve.Segment(curve.FirstParameter(),curve.LastParameter(),1e-11);
    need(curve.NbPoles()<=2048,'曲线控制点过多，请分段。');
    return curve;
  }finally{d[Symbol.dispose]();}
}
export const pointAt=(curve,t,hold)=>tuple(hold(curve.Value(t)));
export function uniqueEdges(edges){
  need(!edges.some((e,i)=>edges.slice(0,i).some(p=>e.wrapped.IsSame(p.wrapped))),'不能重复选取同一条边。');
}
export function construct(kind,build,sources,params,cad){
  const {hold,close}=scope(),oc=cad.getOC(),cache=new Map();
  const ctx={oc,hold,cad,sources,edge:ref=>readShape(sources,ref,'edges',hold,cache),
    face:ref=>readShape(sources,ref,'faces',hold,cache)};
  try{
    const {shapes,report}=build(params,ctx);
    need(shapes.length&&shapes.length<=256&&shapes.every(shape=>validShape(shape,oc)),'结果无效、为空或分段过多。');
    const out=shapes.length===1?shapes[0].clone():cad.makeCompound(shapes.map(s=>s.clone()));
    out.freeformReport={kind,...report};return out;
  }catch(e){
    if(e?.code)throw e;
    fail('FREEFORM_CURVE','几何内核无法完成所选约束，请检查来源、方向和尺寸。');
  }finally{close();}
}
export function joinSplines(edges,ctx,check){
  const junctions=[];
  const {oc,hold}=ctx;
  uniqueEdges(edges);
  const curves=edges.map(edge=>boundedSpline(edge,ctx));
  const degree=Math.max(...curves.map(c=>c.Degree()));
  const ends=c=>[pointAt(c,c.FirstParameter(),hold),pointAt(c,c.LastParameter(),hold)];
  const [a,b]=ends(curves[0]),[c,d]=ends(curves[1]);
  if(Math.min(distance(a,c),distance(a,d))<Math.min(distance(b,c),distance(b,d)))curves[0].Reverse();
  const poles=[],weights=[],knots=[],mult=[];
  let gap=0,offset=0;
  for(const [index,curve] of curves.entries()){
    curve.IncreaseDegree(degree);
    if(index){
      const [start,end]=ends(curve),last=tuple(poles.at(-1));
      if(distance(last,end)<distance(last,start))curve.Reverse();
      const gapMm=Math.min(distance(last,start),distance(last,end));
      gap=Math.max(gap,gapMm);
      need(gap<=1e-6,'选边没有依次相接，请先生成过渡曲线。');
      if(check){
        const joint=inspectJoin(curves[index-1],curve,edges[index-1],edges[index],gapMm,ctx);
        junctions.push(joint);
        if(check==='strict'){
          need(joint.overlapMm<=1e-6,`第 ${index} 个接点两侧重叠 ${joint.overlapMm.toPrecision(6)} mm，请先修剪。`);
          need(!joint.foldback,`第 ${index} 个接点切向折返，请先调整方向或接顺。`);
        }
      }
      mult[mult.length-1]=degree;
    }
    const factor=(weights.at(-1)??1)/curve.Weight(1);
    for(let i=index?2:1;i<=curve.NbPoles();i++){
      poles.push(hold(curve.Pole(i)));weights.push(curve.Weight(i)*factor);
    }
    const f=curve.FirstParameter(),span=curve.LastParameter()-f,length=edges[index].length;
    need(length>1e-6&&span>1e-12&&poles.length<=4096,'拼接边退化或控制点过多。');
    for(let i=index?2:1;i<=curve.NbKnots();i++){
      knots.push(offset+length*(curve.Knot(i)-f)/span);mult.push(curve.Multiplicity(i));
    }
    offset+=length;
  }
  if(check==='strict'&&edges.length>2){
    const boxes=edges.map(edge=>hold(edge.boundingBox));
    for(let right=2;right<edges.length;right++){
      for(let left=0;left<right-1;left++){
        if(boxes[left].isOut(boxes[right]))continue;
        const overlap=overlapLength(edges[left],edges[right],ctx);
        need(overlap<=1e-6,`第 ${left+1} 条与第 ${right+1} 条曲线重叠 ${overlap.toPrecision(6)} mm，请先修剪。`);
      }
    }
  }
  const spline=hold(new oc.Geom_BSplineCurve(array(oc.NCollection_Array1_gp_Pnt,poles,hold),
    array(oc.NCollection_Array1_double,weights,hold),array(oc.NCollection_Array1_double,knots,hold),
    array(oc.NCollection_Array1_int,mult,hold),degree,false,true));
  const edge=edgeOf(spline,ctx),error=Math.abs(edge.length-offset);
  need(error<=Math.max(1e-5,offset*1e-5),'拼接后的长度变化超出公差。','FREEFORM_TOLERANCE');
  return {shapes:[edge],report:{lengthMm:edge.length,maxGapMm:gap,lengthErrorMm:error,sourceCount:edges.length,degree,...(check?{junctions}:{})}};
}
