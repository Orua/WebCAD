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
