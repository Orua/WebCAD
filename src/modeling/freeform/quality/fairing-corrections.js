import {dot,fail,tuple} from '../exact-input.js';

// Knot insertion changes control polygon spacing even if the represented
// geometry is identical. Take equal parameter steps on the unedited surface
// at Greville sites and diffuse the resulting *corrections* within the mask.
// Locked and trimmed basis functions stay at zero displacement throughout.
export function fairingCorrections(surface,us,vs,poles,direction,options,maxAdjustment,oc) {
  const {strength,iterations}=options;
  const du=(us.at(-1).center-us[0].center)/(us.length-surface.UDegree());
  const dv=(vs.at(-1).center-vs[0].center)/(vs.length-surface.VDegree());
  const field=us.map(()=>new Float64Array(vs.length));
  const point=new oc.gp_Pnt();
  const height=(u,v)=>{surface.D0(u,v,point);return dot(tuple(point),direction);};
  const drive=new Float64Array(poles.length), next=new Float64Array(poles.length);
  try {
    poles.forEach((p,i)=>{
      const u=us[p.u-1],v=vs[p.v-1],x=u.center,y=v.center;
      const a=Math.min(du,x-u.min,u.max-x),b=Math.min(dv,y-v.min,v.max-y);
      drive[i]=.25*(height(x-a,y)+height(x+a,y)+height(x,y-b)+height(x,y+b))-height(x,y);
      if(!Number.isFinite(drive[i]))fail('SCULPT_FOLD','控制点位置的曲面高度无效。');
    });
  }finally{point.delete();}
  for(let step=0;step<iterations;step++){
    poles.forEach((p,i)=>{
      const u=p.u-1,v=p.v-1;
      const adjacent=.25*(field[u-1][v]+field[u+1][v]+field[u][v-1]+field[u][v+1]);
      next[i]=(1-strength)*field[u][v]+strength*p.weight*(drive[i]+adjacent);
    });
    poles.forEach((p,i)=>{field[p.u-1][p.v-1]=next[i];});
  }
  // One common scale avoids kinks where individual pole clamps would engage.
  const peak=next.reduce((max,value)=>Math.max(max,Math.abs(value)),0);
  const factor=peak>maxAdjustment?maxAdjustment/peak:1;
  return next.map(value=>value*factor);
}
