import {curveReader,distance,dot,cross,norm,unit,sub,add,scale,lerp,tuple} from './exact-input.js';
import {samples,need,faceOf} from './construction.js';
import {splineSurface} from './network-surface.js';
import {gordonSurface} from './gordon.js';

function rotationSweep(p,ctx){
  const {oc,hold,cad}=ctx;
  const read=item=>curveReader(ctx.edge(item),oc,hold);
  const path=read(p.path),axis=unit(p.axis),pivot=p.pivot;
  need(axis,'旋转轴不能为零。');
  function frame(t){
    const origin=path.at(t),r=sub(origin,pivot),length=norm(r),x=unit(r),y=x&&unit(cross(axis,x));
    need(y&&length>1e-6,'路径触及旋转中心或轴线，径向标架退化。');
    return {origin,x,y,z:cross(x,y),length};
  }
  const profiles=p.profiles.map((item,i)=>{
    const r=read(item),t=p.profiles.length===1?0:i/(p.profiles.length-1),b=frame(t);
    const reverse=distance(b.origin,r.at(1))<distance(b.origin,r.at(0));
    need(distance(b.origin,r.at(reverse?1:0))<=p.toleranceMm,'各截面的一端须分别落在路径起点和终点。');
    return s=>{
      const v=sub(r.at(reverse?1-s:s),b.origin);
      return [dot(v,b.x)/(p.radialScale?b.length:1),dot(v,b.y),dot(v,b.z)];
    };
  });
  function evaluate(t,s){
    const {origin,x,y,z,length}=frame(t);
    const local=profiles.length===1?profiles[0](s):lerp(profiles[0](s),profiles[1](s),t);
    return add(origin,add(scale(x,local[0]*(p.radialScale?length:1)),add(scale(y,local[1]),scale(z,local[2]))));
  }
  let surface,maxDeviationMm=Infinity,grid;
  for(const n of [16,32,64]){
    grid=n+1;
    surface=splineSurface(samples(grid,i=>samples(grid,j=>evaluate(i/n,j/n))),oc,hold);
    maxDeviationMm=0;
    for(let i=0;i<=n*2;i++)for(let j=0;j<=n*2;j++){
      const t=i/(2*n),s=j/(2*n);
      const pos=surface.Value(t,s);
      try{maxDeviationMm=Math.max(maxDeviationMm,distance(tuple(pos),evaluate(t,s)));}finally{pos.delete();}
    }
    if(maxDeviationMm<=p.toleranceMm)break;
  }
  need(maxDeviationMm<=p.toleranceMm,'扫掠拟合超差，请检查尖角或标架翻转。','FREEFORM_TOLERANCE');
  const face=faceOf(surface,ctx);
  return {shapes:[face],report:{maxDeviationMm,grid,areaMm2:cad.measureArea(face),profileCount:profiles.length}};
}
export const advancedOps={rotationSweep,gordonSurface};
