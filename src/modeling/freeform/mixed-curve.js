import {ownNativeBoolean} from '../io/native-boolean-lifetime.js';
import {cross,curveReader,distance,fail,maxDistance,norm,readShape,scale,scope,unit,validShape} from './exact-input.js';

function project(edge,direction,span,cad,oc,hold){
  const start=hold(edge.clone().translate(scale(direction,-span)));
  const prism=hold(new oc.BRepPrimAPI_MakePrism(start.wrapped,hold(new oc.gp_Vec(...scale(direction,2*span))),false,true));
  if(!prism.IsDone())fail('FREEFORM_PROJECTION','投影曲面退化，请检查曲线与投影方向。');
  const face=hold(cad.cast(prism.Shape()));
  if(!validShape(face,oc)||!(cad.measureArea(face)>1e-8))fail('FREEFORM_PROJECTION','来源曲线不能沿自身方向拉伸。');
  return face;
}

// Use geometry, not the splitter enumeration order, to number the intersection edges.
function compare(a,b){
  for(let i=0;i<a.key.length;i++){
    const delta=a.key[i]-b.key[i];
    if(Math.abs(delta)>1e-8)return delta;
  }
  return 0;
}

export function buildMixedCurve(sources,params,cad){
  const {hold,close}=scope(),oc=cad.getOC(),cache=new Map();
  try{
    const [a,b]=[params.a,params.b].map(item=>readShape(sources,item,'edges',hold,cache));
    const da=unit(params.directionA),db=unit(params.directionB);
    if(!da||!db||norm(cross(da,db))<1e-6||a.wrapped.IsSame(b.wrapped)){
      fail('FREEFORM_PROJECTION','请选不同的两条边，并指定两个不平行的投影方向。');
    }
    const boxes=[a,b].map(edge=>hold(edge.boundingBox).bounds);
    // For oblique views the intersection may lie farther away than the
    // original bounding boxes by a factor of 1 / sin(angle).
    const span=1+Math.max(...boxes[0].flatMap(p=>boxes[1].map(q=>distance(p,q))))/norm(cross(da,db));
    const first=project(a,da,span,cad,oc,hold), second=project(b,db,span,cad,oc,hold);
    // Section also returns edges surrounding coplanar overlap. Their
    // distance from both faces is zero, yet neither view defines a unique path.
    const common=ownNativeBoolean(new oc.BRepAlgoAPI_Common(first.wrapped,second.wrapped),hold);
    if(!common.IsDone())fail('FREEFORM_PROJECTION','无法确认两张投影面的相交范围。');
    const shared=hold(cad.cast(common.Shape()));
    if(shared.faces.map(hold).length)fail('FREEFORM_PROJECTION','两个投影面局部或全部重合，无法确定空间交线。');
    const cut=ownNativeBoolean(new oc.BRepAlgoAPI_Section(first.wrapped,second.wrapped,false),hold);
    cut.Approximation(true);cut.Build();
    if(!cut.IsDone())fail('FREEFORM_PROJECTION','两个投影面无法求交。');
    const section=hold(cad.cast(cut.Shape())), edges=section.edges.map(hold);
    if(!edges.length||edges.length>32)fail('FREEFORM_PROJECTION','没有公共曲线或交线过多，请检查视图范围或分段。');
    const branches=edges.map(edge=>{
      const reader=curveReader(edge,oc,hold),points=Array.from({length:65},(_,i)=>reader.at(i/64));
      const lengthMm=edge.length;
      if(!(lengthMm>1e-6)||!validShape(edge,oc))fail('FREEFORM_PROJECTION','交线上存在无效或退化的边。');
      const mid=points[32],key=[...mid,lengthMm,...hold(edge.boundingBox).bounds.flat()];
      return {edge,key,points,mid,lengthMm};
    }).sort(compare);
    const index=params.branch??0;
    if(index>branches.length||index<0||!Number.isInteger(index))fail('FREEFORM_PROJECTION','指定交线不存在，可先预览全部交线。');
    if(index&&branches.some((item,i)=>i&&compare(item,branches[i-1])===0))fail('FREEFORM_PROJECTION','交线顺序不唯一，请缩小来源范围。');
    const selected=index?[branches[index-1]]:branches;
    const samples=selected.flatMap(item=>item.points);
    const deviations=[first,second].map(face=>maxDistance(samples,face,cad));
    if(!deviations.every(v=>v<=(params.toleranceMm??.01)))fail('FREEFORM_TOLERANCE','交线未通过双向投影距离复核。');
    const result=selected.length===1?selected[0].edge.clone():cad.makeCompound(selected.map(item=>item.edge.clone()));
    result.freeformReport={kind:'mixedCurve',edgeCount:selected.length,branch:index,
      branches:branches.map(({mid,lengthMm},i)=>({branch:i+1,midMm:mid,lengthMm})),
      projectionDeviationMm:deviations,samplesPerEdge:65};
    return result;
  }finally{close();}
}
