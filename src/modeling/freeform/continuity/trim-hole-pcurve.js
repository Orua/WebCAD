import {add,cross,curveReader,distance,dot,fail,lerp,norm,scale,sub,tuple} from '../exact-input.js';
import {array} from '../construction.js';

const need=(ok,message)=>{if(!ok)fail('FREEFORM_BRIDGE',message);};

// Invert the monotone trim profile. The old pcurve locates the correct UV
// branch, but a STEP pcurve and its actual spatial edge may not have the
// same parameter law. The spatial edge supplies both position and velocity.
function inverseSeed(region,uv,point){
  const {curve,edgeForward,exchange,fixed}=region;
  const x=exchange?uv.Y():uv.X(),y=exchange?uv.X():uv.Y();
  const first=curve.FirstParameter(),span=curve.LastParameter()-first;
  let lo=0,hi=1;
  for(let i=0;i<43;i++){
    const v=(lo+hi)/2;
    curve.D0(first+span*(edgeForward?v:1-v),point);
    if((exchange?point.X():point.Y())<y)lo=v;else hi=v;
  }
  const width=(exchange?point.Y():point.X())-fixed;
  need(Math.abs(width)>1e-12,'孔圈所在位置的裁剪域宽度退化。');
  return [(x-fixed)/width,(lo+hi)/2];
}

function frame(surface,u,v,p,du,dv){
  surface.D1(u,v,p,du,dv);
  const a=tuple(du),b=tuple(dv),n=cross(a,b),det=dot(n,n);
  need(det>1e-20*dot(a,a)*dot(b,b),'孔圈附近的曲面参数退化。');
  return delta=>[dot(cross(delta,b),n)/det,dot(cross(a,delta),n)/det];
}

// Quintic Hermite interpolation with two extra internal witnesses. The
// Bernstein weights at 1/3 are [32,80,80,40,10,1] / 243, reversed at 2/3.
function segment(a,b,third,twoThirds){
  const h=(b.t-a.t)/5;
  const p0=a.uv,p1=add(p0,scale(a.d,h)),p5=b.uv,p4=sub(p5,scale(b.d,h));
  const residual=(q,l,m,n,r)=>q.map((v,i)=>243*v-32*l[i]-80*m[i]-10*n[i]-r[i]);
  const x=residual(third,p0,p1,p4,p5),y=residual(twoThirds,p5,p4,p1,p0);
  const solve=(x,y)=>scale(sub(scale(x,2),y),1/120);
  return [p0,p1,solve(x,y),solve(y,x),p4,p5];
}
function at(points,t){
  while(points.length>1)points=points.slice(1).map((p,i)=>lerp(points[i],p,t));
  return points[0];
}

export function pullbackHole(edge,chart,protectedU,{oc,hold}){
  const {surface,trim:{region,face}}=chart;
  const path=hold(new oc.BRepAdaptor_Curve2d(edge.wrapped,face.wrapped));
  const reader=curveReader(edge,oc,hold),span=reader.last-reader.first;
  const seed=hold(new oc.gp_Pnt2d()),onRail=hold(new oc.gp_Pnt2d());
  const pos=hold(new oc.gp_Pnt()),vel=hold(new oc.gp_Vec()),p=hold(new oc.gp_Pnt());
  const du=hold(new oc.gp_Vec()),dv=hold(new oc.gp_Vec());
  const inside=([u,v])=>u>protectedU[0]+1e-9&&u<protectedU.at(-1)-1e-9&&v>0&&v<1;
  function station(t){
    reader.curve.D1(reader.first+span*t,pos,vel);
    const xyz=tuple(pos);
    path.D0(path.FirstParameter()+(path.LastParameter()-path.FirstParameter())*t,seed);
    let uv=inverseSeed(region,seed,onRail);
    for(let k=0;k<8;k++){
      need(inside(uv),'孔圈与匹配带或外边界相交，请缩小影响宽度。');
      const solve=frame(surface,...uv,p,du,dv);
      const residual=sub(xyz,tuple(p)),step=solve(residual);
      if(norm(step)<1e-12&&norm(residual)<=1e-7)
        return {t,uv,d:solve(scale(tuple(vel),span))};
      uv=add(uv,step);
    }
    fail('FREEFORM_BRIDGE','原孔圈无法在受保护的裁剪域中可靠定位。');
  }
  const poles=[],knots=[0];
  function append(a,b,depth){
    const h=b.t-a.t;
    const row=segment(a,b,station(a.t+h/3).uv,station(a.t+2*h/3).uv);
    let split=!row.every(inside);
    for(const f of [.1,.2,.4,.5,.6,.8,.9]){
      const uv=at(row,f);
      surface.D0(...uv,p);
      if(distance(tuple(p),reader.at(a.t+h*f))>1e-7)split=true;
    }
    if(split){
      need(depth<10,'孔圈参数回映误差超限。');
      const mid=station(a.t+h/2);
      append(a,mid,depth+1);append(mid,b,depth+1);return;
    }
    // Shared endpoint derivatives permit exact C1 joins with multiplicity
    // four. The common endpoint is recovered by knot insertion.
    poles.push(...row.slice(knots.length===1?0:1,b.t===1?6:5));
    knots.push(b.t);
    need(poles.length<=512,'孔圈参数回映超过 512 个控制点。');
  }
  let start=station(0);
  for(let i=1;i<=4;i++){
    const end=station(i/4);append(start,end,0);start=end;
  }
  const points=array(oc.NCollection_Array1_gp_Pnt2d,poles.map(v=>hold(new oc.gp_Pnt2d(...v))),hold);
  const multiplicities=knots.map((_,i)=>i===0||i===knots.length-1?6:4);
  return hold(new oc.Geom2d_BSplineCurve(points,array(oc.NCollection_Array1_double,knots,hold),
    array(oc.NCollection_Array1_int,multiplicities,hold),5,false));
}
