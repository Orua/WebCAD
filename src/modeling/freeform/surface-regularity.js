import {cross,dot,norm,scale,sub,tuple} from './exact-input.js';

const rows=(n,fn)=>Array.from({length:n},(_,i)=>fn(i));
const transpose=net=>net[0].map((_,j)=>net.map(row=>row[j]));
const xyz=h=>[h[0]/h[3],h[1]/h[3],h[2]/h[3]];

function halve(row){
  const left=[row[0]],right=[row.at(-1)];
  while(row.length>1){
    row=row.slice(1).map((p,i)=>p.map((x,k)=>(x+row[i][k])/2));
    left.push(row[0]);right.push(row.at(-1));
  }
  return [left,right.reverse()];
}

// For homogeneous H=(X,w), S=X/w with positive weights. Project
// w*S' = X' - S*w' onto one fixed direction. S is in the Cartesian
// pole hull, and the derivative of H is in the hull of its adjacent
// differences times the degree. Omit this positive degree multiplier:
// it cancels from both terms of the determinant sign test.
function bounds(net,axis){
  const component=net.map(row=>row.map(p=>dot(axis,p)));
  let low=Infinity,high=-Infinity;
  for(const [i,row] of net.entries())for(const [j,p] of row.entries()){
    const v=component[i][j]/p[3];
    low=Math.min(low,v);high=Math.max(high,v);
  }
  const du=[Infinity,-Infinity],dv=[Infinity,-Infinity];
  function include(range,value,dw){
    const a=value-dw*low,b=value-dw*high;
    range[0]=Math.min(range[0],a,b);
    range[1]=Math.max(range[1],a,b);
  }
  for(const [i,row] of net.entries())for(const [j,p] of row.entries()){
    const x=component[i][j];
    if(i)include(du,x-component[i-1][j],p[3]-net[i-1][j][3]);
    if(j)include(dv,x-component[i][j-1],p[3]-row[j-1][3]);
  }
  return {du,dv};
}

// A positive projected determinant separates the entire normal field from
// zero. The two projection axes are dual to the tangents at this patch's
// first corner. Rebuild that frame after each split so regular bent surfaces
// can turn through 90 degrees. This does not assert global injectivity.
function separated(net,margin){
  const p=xyz(net[0][0]),u=sub(xyz(net[1][0]),p),v=sub(xyz(net[0][1]),p);
  const n=cross(u,v),a=cross(v,n),b=cross(n,u);
  if(!(norm(a)>0&&norm(b)>0))return false;
  const x=bounds(net,scale(a,1/norm(a))),y=bounds(net,scale(b,1/norm(b)));
  if(!(x.du[0]>margin&&y.dv[0]>margin))return false;
  const maxAbs=range=>Math.max(Math.abs(range[0]),Math.abs(range[1]));
  return (x.du[0]-margin)*(y.dv[0]-margin)>(maxAbs(x.dv)+margin)*(maxAbs(y.du)+margin);
}

export function surfaceRegularity(surface,{hold},code){
  const report={method:'surface-jacobian-hull-v1',patches:0};
  function fail(uRange,vRange){
    throw Object.assign(new Error('无法排除节点区间内的曲面折返或退化，请调整导线或内点。'),
      {code,report:{regularity:{...report,uRange,vRange}}});
  }
  let work=0;
  function certify(net,margin,u,v,depth){
    report.patches++;
    work+=net.length*net[0].length;
    if(work>2000000)fail(u,v);
    if(separated(net,margin))return;
    if(depth>=42)fail(u,v);
    const splitU=depth%2===0;
    const halves=(splitU?transpose(net):net).map(halve);
    const [a,b]=splitU?u:v,mid=(a+b)/2;
    for(const side of [0,1]){
      const part=halves.map(row=>row[side]),range=side?[mid,b]:[a,mid];
      if(splitU)certify(transpose(part),margin,range,v,depth+1);
      else certify(part,margin,u,range,depth+1);
    }
  }
  // Refine only a copy. Clamped ends and full internal multiplicities
  // expose each exact Bézier rectangle, including arbitrarily short spans.
  const s=hold(surface.Copy()),p=s.UDegree(),q=s.VDegree();
  const nu=s.NbUKnots()-1,nv=s.NbVKnots()-1;
  if(nu*nv*(p+1)*(q+1)>2000000)fail();
  for(let i=2;i<=nu;i++)if(s.UMultiplicity(i)<p)s.InsertUKnot(s.UKnot(i),p,0,false);
  for(let j=2;j<=nv;j++)if(s.VMultiplicity(j)<q)s.InsertVKnot(s.VKnot(j),q,0,false);
  if(s.NbUPoles()!==nu*p+1||s.NbVPoles()!==nv*q+1)fail();
  for(let i=0;i<nu;i++)for(let j=0;j<nv;j++){
    const u=[s.UKnot(i+1),s.UKnot(i+2)],v=[s.VKnot(j+1),s.VKnot(j+2)];
    let origin,magnitude=0;
    const net=rows(p+1,a=>rows(q+1,b=>{
      const x=i*p+a+1,y=j*q+b+1,w=s.Weight(x,y);
      if(!(w>0&&Number.isFinite(w)))fail(u,v);
      const pole=s.Pole(x,y);
      try{
        const point=tuple(pole);
        origin??=point;
        const translated=scale(sub(point,origin),w);
        magnitude=Math.max(magnitude,norm(translated));
        return [...translated,w];
      }finally{pole.delete();}
    }));
    certify(net,magnitude*1e-12,u,v,0);
  }
  return report;
}
