const fail=(code,message)=>{throw Object.assign(new Error(message),{code,path:'params.sizeMm'});};
export function assertBodyResizeParams(params){
 if(params.sizeMm===undefined){if(params.resizeAnchor!==undefined)fail('PARAM_SCHEMA_INVALID','resizeAnchor 需要同时提供 sizeMm。');return;}
 if(!Array.isArray(params.sizeMm)||params.sizeMm.length!==3||!params.sizeMm.every(v=>Number.isFinite(v)&&v>0&&v<=1000000))fail('PARAM_SCHEMA_INVALID','sizeMm 必须明确给出 X/Y/Z 三个正毫米尺寸。');
 if(!['min','center','max'].includes(params.resizeAnchor??'center'))fail('PARAM_SCHEMA_INVALID','resizeAnchor 须为 min、center 或 max。');
 if(params.mode!==undefined||params.align!==undefined||params.positionMode==='absolute'||['x','y','z','rx','ry','rz'].some(k=>(params[k]??0)!==0)||(params.scale??1)!==1)fail('PARAM_SCHEMA_INVALID','实体尺寸须作为独立变形步骤，不能同时指定平移、旋转或其他缩放。');
}
export function bodyResizePlan(bounds,params){
 assertBodyResizeParams(params);const [min,max]=bounds,size=max.map((v,i)=>v-min[i]);
 if(size.some(v=>!Number.isFinite(v)||v<=1e-8))fail('GEOMETRY_INVALID','来源需要沿三个轴均有非零尺寸；平面不能变成实体厚度。');
 const factors=params.sizeMm.map((v,i)=>v/size[i]);if(factors.some(v=>v<.001||v>1000))fail('PARAM_RANGE_INVALID','各轴变形比例须在 0.001–1000 内。');
 const anchor=params.resizeAnchor??'center',pivot=anchor==='min'?[...min]:anchor==='max'?[...max]:min.map((v,i)=>(v+max[i])/2);
 return {sourceSizeMm:size,requestedSizeMm:[...params.sizeMm],factors,pivotMm:pivot,anchor,coordinateSystem:'world'};
}
// A general GTransform replaces even planar supports with splines. Only
// reconstruct complete, axis-aligned primitives with no additional topology.
function analyticResize(source,plan,cad,hold){
 if(!cad||!(source instanceof cad.Solid))return null;
 const faces=source.faces.map(hold);
 if(![3,6].includes(faces.length)||faces.some(f=>f.wires.map(hold).length!==1))return null;
 const {pivotMm,anchor,requestedSizeMm:size,sourceSizeMm:original}=plan;
 const lo=pivotMm.map((v,i)=>v-size[i]*({min:0,center:.5,max:1})[anchor]);
 const hi=lo.map((v,i)=>v+size[i]);
 const planes=faces.filter(f=>f.geomType==='PLANE');
 const directions=planes.map(f=>{
  const n=hold(f.normalAt()).toTuple(),i=n.findIndex(x=>Math.abs(x)>.999999);
  return i<0||n.some((v,j)=>i!==j&&Math.abs(v)>1e-10)?0:Math.sign(n[i])*(i+1);
 });
 if(directions.includes(0)||new Set(directions).size!==planes.length)return null;
 const fullVolume=original.reduce((v,x)=>v*x,1);
 const matches=volume=>Math.abs(cad.measureVolume(source)-volume)<=1e-8*volume;
 if(planes.length===6&&source.edges.map(hold).length===12&&matches(fullVolume))return cad.makeBox(lo,hi);
 if(faces.length!==3||planes.length!==2||directions[0]!==-directions[1]||
    !faces.some(f=>f.geomType==='CYLINDRE')||!matches(fullVolume*Math.PI/4))return null;
 for(const face of planes){
  const edges=face.edges.map(hold);
  if(edges.length!==1||edges[0].geomType!=='CIRCLE')return null;
 }
 const axis=Math.abs(directions[0])-1,unit=i=>[0,1,2].map(j=>Number(i===j));
 const [a,b]=[0,1,2].filter(i=>i!==axis).sort((i,j)=>size[j]-size[i]);
 const base=lo.map((v,i)=>i===axis?v:v+size[i]/2);
 if(size[a]===size[b])return cad.makeCylinder(size[a]/2,size[axis],base,unit(axis));
 const rim=hold(cad.makeEllipse(size[a]/2,size[b]/2,base,unit(axis),unit(a)));
 const section=hold(cad.makeFace(hold(cad.assembleWire([rim]))));
 return cad.basicFaceExtrusion(section,hold(new cad.Vector(unit(axis).map(x=>x*size[axis]))));
}

// On a full torus the seam can be moved without moving any material.
// Keep it off the extrema which OCCT can miss on a converted periodic spline.
function affineSupport(source,cad,hold){
 if(!cad||!(source instanceof cad.Solid))return source;
 const faces=source.faces.map(hold),f=faces[0];
 if(faces.length!==1||f.geomType!=='TORUS'||f.wires.map(hold).length!==1)return source;
 const {uMin,uMax,vMin,vMax}=f.UVBounds;
 if([uMax-uMin,vMax-vMin].some(d=>Math.abs(d-2*Math.PI)>1e-7))return source;
 const [a,b,c]=[0,.25,.5].map(u=>hold(f.pointOnSurface(u,0)).toTuple());
 const center=a.map((v,i)=>(v+c[i])/2),delta=p=>p.map((v,i)=>v-center[i]);
 const x=delta(a),y=delta(b);
 const axis=x.map((_,i)=>x[(i+1)%3]*y[(i+2)%3]-x[(i+2)%3]*y[(i+1)%3]);
 return hold(source.clone().rotate(45,center,axis));
}
export function applyBodyResize(source,params,oc,cast,cad){
 const bbox=source.boundingBox;let plan;try{plan=bodyResizePlan(bbox.bounds,params);}finally{bbox.delete();}
 let result,matrix,builder;
 const owned=[],hold=x=>{owned.push(x);return x;};
 try{
  if(source.geometryType==='mesh')result=source.clone().scaleXYZ(plan.factors,plan.pivotMm);
  else if(plan.factors.every((v,i)=>Math.abs(v-plan.factors[0])*plan.sourceSizeMm[i]<1e-6))
   result=source.clone().scale(plan.factors[0],plan.pivotMm);
  else result=analyticResize(source,plan,cad,hold);
  if(!result){
   if(!oc.BRepBuilderAPI_GTransform)fail('CAPABILITY_UNAVAILABLE','当前内核尚未载入精确实体分轴变换能力。');
   matrix=new oc.gp_GTrsf();
   for(let row=1;row<=3;row++)for(let col=1;col<=4;col++)matrix.SetValue(row,col,col===4?(1-plan.factors[row-1])*plan.pivotMm[row-1]:row===col?plan.factors[row-1]:0);
   const support=affineSupport(source,cad,hold);
   matrix.SetForm();builder=new oc.BRepBuilderAPI_GTransform(support.wrapped,matrix,true);
   if(!builder.IsDone())fail('GEOMETRY_INVALID','内核未能完成实体分轴变形，原实体保留。');
   result=cast(builder.Shape());
  }
  const box=result.boundingBox;let actual;try{actual=box.bounds[1].map((v,i)=>v-box.bounds[0][i]);}finally{box.delete();}
  if(actual.some((v,i)=>!Number.isFinite(v)||Math.abs(v-plan.requestedSizeMm[i])>Math.max(.0001,plan.requestedSizeMm[i]*.000001)))fail('GEOMETRY_INVALID','变形后的实体范围不符合目标尺寸，原实体保留。');
  result.resizeReport={...plan,actualSizeMm:actual,method:source.geometryType==='mesh'?'affine-float64-mesh':'occt-affine-brep',holesAndRadii:'scaled-with-the-body',sourcePreserved:true};
  const out=result;result=null;return out;
 }finally{result?.delete();builder?.delete();matrix?.delete();for(const item of owned.reverse())item.delete();}
}
