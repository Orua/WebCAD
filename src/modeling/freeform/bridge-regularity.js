import {dot,sub,tuple} from './exact-input.js';

const rows=(n,fn)=>Array.from({length:n},(_,i)=>fn(i));
const transpose=net=>net[0].map((_,j)=>net.map(row=>row[j]));
const spread=net=>Math.max(...net.map(row=>Math.max(...row)-Math.min(...row)));

function bisect(row){
  const left=[row[0]],right=[row.at(-1)];
  while(row.length>1){
    row=row.slice(1).map((x,i)=>(x+row[i])/2);
    left.push(row[0]);right.push(row.at(-1));
  }
  return [left,right.reverse()];
}

function binomial(n){
  const row=[1];
  for(let i=1;i<=n;i++)row.push(row[i-1]*(n+1-i)/i);
  return row;
}

// Product in the Bernstein basis, with no power-basis conversion even
// when all eight sextic bumps overlap (maximum degree 3 + 8 * 6).
function product(a,b){
  const m=a.length-1,n=b.length-1,x=binomial(m),y=binomial(n),z=binomial(m+n);
  const out=Array(m+n+1).fill(0);
  for(let i=0;i<=m;i++)for(let j=0;j<=n;j++)out[i+j]+=a[i]*b[j]*x[i]*y[j]/z[i+j];
  return out;
}

function tensionPoles(values,weights,side,a,b){
  const n=values.length-1;
  let poles=[values[0]];
  if(n){
    // Restrict the smoothstep law to [a,b] using endpoint values and jets.
    const i=Math.min(n-1,Math.floor(n*(a+b)/2)),delta=values[i+1]-values[i];
    const x=n*a-i,y=n*b-i,at=t=>values[i]+delta*t*t*(3-2*t);
    const step=t=>2*delta*t*(1-t)*(y-x);
    poles=[at(x),at(x)+step(x),at(y)-step(y),at(y)];
  }
  for(const row of weights){
    const [center,width]=row,gain=row[2+side]-1;
    if(!gain||b<=center-width||a>=center+width)continue;
    const l=(a-center)/width,r=(b-center)/width;
    const q=[1-l*l,1-l*r,1-r*r]; // 1 - ((t - center) / width)^2
    const bump=product(product(q,q),q).map(x=>1+gain*x);
    poles=product(poles,bump);
  }
  return poles;
}

export const validBridgeTension=x=>x>=.1-1e-12&&x<=2+1e-12;

export function bridgeTensionGuard(laws,weights){
  const report={method:'bridge-tension-bernstein-v1',intervals:0};
  function check(poles,a,b,depth){
    report.intervals++;
    if(poles.every(validBridgeTension))return;
    for(const [t,value] of [[a,poles[0]],[b,poles.at(-1)]]){
      if(!validBridgeTension(value))return {reason:'out-of-range',t,value};
    }
    if(depth>=44||report.intervals>=16384)return {reason:'uncertified',tRange:[a,b]};
    const [left,right]=bisect(poles),mid=(a+b)/2;
    return check(left,a,mid,depth+1)||check(right,mid,b,depth+1);
  }
  for(const [side,values] of laws.entries()){
    const stops=new Set([0,1]);
    for(let i=1;i<values.length-1;i++)stops.add(i/(values.length-1));
    for(const [c,w] of weights)stops.add(c-w).add(c).add(c+w);
    const knots=[...stops].sort((a,b)=>a-b);
    for(let i=1;i<knots.length;i++){
      const a=knots[i-1],b=knots[i];
      const failure=check(tensionPoles(values,weights,side,a,b),a,b,0);
      if(failure)return {...report,side:side?'B':'A',...failure};
    }
  }
  return report;
}

// Sign of Sv · (S(u,1) - S(u,0)) on one cubic × sextic Bezier patch.
// Multiply the two cubic Bernstein bases in U. V differentiation lowers
// degree six to five. The positive chord-length divisor does not affect sign.
function progressNet(poles){
  const cubic=[1,3,3,1],sextic=[1,6,15,20,15,6,1];
  const chords=poles.map(row=>sub(row[6],row[0]));
  const net=rows(7,()=>Array(6).fill(0));
  for(const [a,row] of poles.entries())for(let j=0;j<6;j++){
    const step=sub(row[j+1],row[j]);
    for(const [b,chord] of chords.entries())
      net[a+b][j]+=6*dot(step,chord)*cubic[a]*cubic[b]/sextic[a+b];
  }
  return net;
}

export function bridgeProgressGuard(surface,{hold}){
  const report={method:'bridge-progress-bernstein-v1',patches:0};
  // Extract the final polynomial pieces on a copy. Knot refinement must
  // never affect the published face, continuity metadata or its pcurves.
  const split=hold(surface.Copy());
  const spans=split.NbUKnots()-1;
  for(let i=2;i<=spans;i++)split.InsertUKnot(split.UKnot(i),3,0,false);
  if(split.UDegree()!==3||split.VDegree()!==6||split.NbVKnots()!==2||
    split.NbUPoles()!==3*spans+1||split.IsURational()||split.IsVRational())
    return {...report,reason:'unsupported-basis'};

  function check(net,u,v,floor,depth){
    report.patches++;
    const lower=Math.min(...net.flat());
    if(lower>floor)return;
    const region={uRange:u,vRange:v};
    for(const i of [0,1])for(const j of [0,1]){
      const projectedMm2=net[i*6][j*5];
      if(projectedMm2<=0)return {...region,reason:'nonpositive',witness:{u:u[i],v:v[j],projectedMm2}};
    }
    if(!Number.isFinite(lower)||depth>=44||report.patches>=16384)
      return {...region,reason:'uncertified'};
    const columns=transpose(net),splitU=spread(columns)>spread(net);
    const halves=(splitU?columns:net).map(bisect);
    const [a,b]=splitU?u:v,mid=(a+b)/2;
    for(const side of [0,1]){
      const part=halves.map(row=>row[side]),range=side?[mid,b]:[a,mid];
      const failure=splitU?check(transpose(part),range,v,floor,depth+1):check(part,u,range,floor,depth+1);
      if(failure)return failure;
    }
  }
  for(let i=0;i<spans;i++){
    const poles=rows(4,a=>rows(7,j=>tuple(hold(split.Pole(i*3+a+1,j+1)))));
    const net=progressNet(poles),floor=Math.max(...net.flat().map(Math.abs))*1e-12;
    const failure=check(net,[split.UKnot(i+1),split.UKnot(i+2)],[0,1],floor,0);
    if(failure)return {...report,...failure};
  }
  return report;
}
