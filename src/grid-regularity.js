import {biquinticPoles} from './uniform-surface-grid.js';
import {cross, dot, norm, tuple} from './modeling/freeform/exact-input.js';

const six=fn=>Array.from({length:6},(_,i)=>fn(i));
const transpose=net=>six(j=>six(i=>net[i][j]));
const diff=(a,b)=>Math.hypot(a[0]-b[0],a[1]-b[1],a[2]-b[2]);
function spread(net){
  let largest=0;
  for(const row of net)for(let j=1;j<6;j++)largest=Math.max(largest,diff(row[j-1],row[j]));
  return largest;
}

function bisect(row){
  const left=[row[0]],right=[row[5]];
  while(row.length>1){
    row=row.slice(1).map((point,i)=>point.map((x,k)=>(x+row[i][k])/2));
    left.push(row[0]);right.push(row.at(-1));
  }
  return [left,right.reverse()];
}

// On each knot rectangle of a non-rational bicubic, Su × Sv has degree
// at most (5,5). A common strictly positive projection of its Bernstein
// poles separates the whole patch from zero. Subdivide ambiguous hulls:
// regular curved faces may rotate their normal through more than 90°.
// This tests local regularity, not global injectivity.
export function checkGridRegularity(surface,grid,{p,du,dv}){
  let patches=0;
  const fail=(u,v)=>{throw Object.assign(new Error(
    '点阵曲面可能折返或局部退化，无法确认参数方向连续。请按实际行程设置 U、V 参数或调整点阵。'),
    {code:'FREEFORM_TOLERANCE',report:{uRange:u,vRange:v,patches}});};
  function check(net,depth,floor,u,v){
    if(++patches>16384)fail(u,v);
    const all=net.flat();
    const axis=all.reduce((a,x)=>a.map((n,i)=>n+x[i]),[0,0,0]);
    const length=norm(axis);
    if(length>0&&all.every(q=>dot(axis,q)>floor*length))return;
    if(depth>=44)fail(u,v);
    const transposed=transpose(net);
    const splitU=spread(transposed)>spread(net);
    const halves=(splitU?transposed:net).map(bisect);
    const [a,b]=splitU?u:v,mid=(a+b)/2;
    for(const side of [0,1]){
      const part=halves.map(row=>row[side]),range=side?[mid,b]:[a,mid];
      if(splitU)check(transpose(part),depth+1,floor,range,v);
      else check(part,depth+1,floor,u,range);
    }
  }
  const U=grid.u.knots,V=grid.v.knots;
  for(let i=1;i<U.length;i++)for(let j=1;j<V.length;j++){
    const u=[U[i-1],U[i]],v=[V[j-1],V[j]];
    const at=([a,b],k)=>k===5?b:a+(b-a)*k/5;
    let scale=0;
    const samples=six(m=>six(n=>{
      surface.D1(at(u,m),at(v,n),p,du,dv);
      const a=tuple(du),b=tuple(dv),q=cross(a,b);
      scale=Math.max(scale,norm(a)*norm(b));
      if(!Number.isFinite(scale)||!q.every(Number.isFinite)||norm(q)===0)fail(u,v);
      return q;
    }));
    // Leave a relative margin for the two small collocation solves.
    check(biquinticPoles(samples),0,scale*1e-12,u,v);
  }
  return {method:'tensor-jacobian-v1',patches};
}
