// The offset has a focal singularity when 1 - d*k reaches zero in either
// principal direction. A positive final Jacobian alone misses two crossings.
// Bound I - d*II over each rational Bezier span in the original knot domain.
const plus=([a,b],[c,d])=>[a+c,b+d];
const minus=([a,b],[c,d])=>[a-d,b-c];
const times=([a,b],[c,d])=>{
  const p=a*c,q=a*d,r=b*c,s=b*d;
  return [Math.min(p,q,r,s),Math.max(p,q,r,s)];
};
const square=([a,b])=>[a<=0&&b>=0?0:Math.min(a*a,b*b),Math.max(a*a,b*b)];
const axes=[0,1,2];
const dot=(a,b)=>axes.map(i=>a===b?square(a[i]):times(a[i],b[i])).reduce(plus);
const component=(a,b,i,j)=>minus(times(a[i],b[j]),times(a[j],b[i]));
function positive([,u,v,uu,uv,vv],distance){
  const n=axes.map(i=>component(u,v,(i+1)%3,(i+2)%3));
  const [lo,hi]=dot(n,n);
  if(!(lo>0))return false;
  const d=times([distance,distance],[1/Math.sqrt(hi),1/Math.sqrt(lo)]);
  const entry=(x,y,dd)=>minus(dot(x,y),times(d,dot(n,dd)));
  const [a]=entry(u,u,uu),[b]=entry(v,v,vv),c=entry(u,v,uv);
  return a>1e-10*dot(u,u)[1]&&b>1e-10*dot(v,v)[1]&&a*b>square(c)[1]*(1+1e-10);
}

const transpose=net=>net[0].map((_,j)=>net.map(row=>row[j]));
function derivative(net){
  return net.map(row=>row.length===1?[[0,0,0,0]]:row.slice(1).map((v,i)=>
    v.map((x,j)=>(row.length-1)*(x-row[i][j]))));
}
function jets(poles){
  const du=g=>transpose(derivative(transpose(g)));
  const u=du(poles),v=derivative(poles);
  return [poles,u,v,du(u),derivative(u),derivative(v)];
}
function bisect(row){
  const a=[row[0]],b=[row.at(-1)];
  while(row.length>1){
    row=row.slice(1).map((v,i)=>v.map((x,j)=>(x+row[i][j])/2));
    a.push(row[0]);b.push(row.at(-1));
  }
  return [a,b.reverse()];
}
function split(net,alongU){
  const halves=(alongU?transpose(net):net).map(bisect);
  return [0,1].map(k=>{
    const half=halves.map(row=>row[k]);
    return alongU?transpose(half):half;
  });
}
function bounds(net){
  const out=Array.from({length:4},()=>[Infinity,-Infinity]);
  for(const row of net)for(const point of row)for(let i=0;i<4;i++){
    const v=point[i],r=out[i];
    if(v<r[0])r[0]=v;
    if(v>r[1])r[1]=v;
  }
  return out;
}
// Convert the homogeneous derivative enclosures via Q = W*S. Subdividing
// the original derivative nets avoids differencing tiny, translated spans.
function cartesian([p,a,b,c,d,e]){
  const [w0,w1]=p[3];
  if(!(w0>0))throw Error('曲面权重异常，无法核实增厚方向。');
  const inv=[1/w1,1/w0],x=axes.map(i=>times(p[i],inv));
  const tangent=t=>axes.map(i=>times(minus(t[i],times(x[i],t[3])),inv));
  const u=tangent(a),v=tangent(b);
  const second=(q,s,t,i,j)=>axes.map(k=>times(minus(minus(q[k],times(x[k],q[3])),
    plus(times(s[k],j[3]),times(t[k],i[3]))),inv));
  return [x,u,v,second(c,u,u,a,a),second(d,u,v,a,b),second(e,v,v,b,b)];
}

export function checkOffsetCurvature(face,thickness,cad){
  if(face.geomType!=='BSPLINE_SURFACE')return;
  const oc=cad.getOC(),[hold,release]=cad.localGC();
  const distance=face.orientation==='forward'?thickness:-thickness;
  const reject=()=>{throw Error('增厚到达或越过局部曲率中心，偏置面会退化或折返。请减小厚度或改变增厚方向。');};
  try{
    const adaptor=hold(new oc.BRepAdaptor_Surface(face.wrapped,true));
    const surface=hold(new oc.Geom_BSplineSurface(hold(adaptor.BSpline())));
    const {uMin,uMax,vMin,vMax}=face.UVBounds;
    surface.Segment(uMin,uMax,vMin,vMax,1e-12,1e-12);
    const nu=surface.NbUKnots()-1,nv=surface.NbVKnots()-1;
    const du=surface.UDegree(),dv=surface.VDegree();
    if(nu*nv*(du+1)*(dv+1)>500000)throw Error('曲面节点过多，无法确认增厚安全。请分面后增厚。');
    for(let i=2;i<=nu;i++)surface.InsertUKnot(surface.UKnot(i),du,0,false);
    for(let j=2;j<=nv;j++)surface.InsertVKnot(surface.VKnot(j),dv,0,false);
    if(surface.NbUPoles()!==nu*du+1||surface.NbVPoles()!==nv*dv+1)
      throw Error('无法分解增厚曲面，请先拆分参数域。');
    const query=hold(new cad.DistanceQuery(face));
    let budget=65536;
    function check(net,origin,depth){
      if(--budget<0)throw Error('无法在检查预算内排除增厚折返，请减小厚度或拆分曲面。');
      const enclosure=cartesian(net.map(bounds));
      if(positive(enclosure,distance))return;
      const xyz=enclosure[0],gap=point=>{
        const vertex=cad.makeVertex(point.map((x,k)=>x+origin[k]));
        try{return query.distanceTo(vertex);}finally{vertex.delete();}
      };
      // The parameter box may include a trimmed-away focal region. A ball
      // enclosing the convex hull and missing the face cannot contain stock.
      const center=xyz.map(([a,b])=>(a+b)/2);
      const radius=Math.hypot(...xyz.map(([a,b])=>(b-a)/2));
      if(depth>=4&&gap(center)>radius+1e-7)return;
      for(const i of [0,-1])for(const j of [0,-1]){
        const sample=cartesian(net.map(g=>g.at(i).at(j).map(x=>[x,x])));
        if(!positive(sample,distance)&&gap(sample[0].map(r=>r[0]))<=1e-7)reject();
      }
      if(depth>=48)reject();
      const parts=net.map(g=>split(g,depth%2===0));
      for(const k of [0,1])check(parts.map(pair=>pair[k]),origin,depth+1);
    }
    for(let i=0;i<nu;i++)for(let j=0;j<nv;j++){
      const poles=Array.from({length:du+1},(_,a)=>Array.from({length:dv+1},(_,b)=>{
        const u=i*du+a+1,v=j*dv+b+1,p=surface.Pole(u,v),w=surface.Weight(u,v);
        try{return [p.X(),p.Y(),p.Z(),w];}finally{p.delete();}
      }));
      const origin=poles[0][0];
      const net=poles.map(row=>row.map(p=>[...axes.map(k=>(p[k]-origin[k])*p[3]),p[3]]));
      // Box centers are in a local frame; restore the translation for trim checks.
      check(jets(net),origin,0);
    }
  } finally {release();}
}
