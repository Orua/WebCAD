
import {add,scale,sub} from '../modeling/freeform/exact-input.js';

function bezier(poles,t){
  const s=1-t, weights=[s*s*s,3*s*s*t,3*s*t*t,t*t*t];
  return poles[0].map((_,index)=>poles.reduce((sum,p,i)=>sum+weights[i]*p[index],0));
}

function cubicDerivative(poles,t,width){
  const s=1-t;
  return scale(add(add(scale(sub(poles[1],poles[0]),s*s),scale(sub(poles[2],poles[1]),2*s*t)),
    scale(sub(poles[3],poles[2]),t*t)),3/width);
}

export function fitCubicSpans({from,to,evaluate,derivative,error,tolerance,maxSpans=128,knots=[],checks=[.125,.25,.5,.75,.875]}){
  const split=[from,...knots.filter(t=>t>from&&t<to),to];
  const spans=[];
  function append(a,b,depth){
    const first=evaluate(a),last=evaluate(b),width=b-a;
    const poles=[first,add(first,scale(derivative(a),width/3)),sub(last,scale(derivative(b),width/3)),last];
    const deviations=checks.map(t=>error(a+width*t,bezier(poles,t),cubicDerivative(poles,t,width),width));
    const maxError=Math.max(...deviations);
    if(Number.isFinite(maxError)&&maxError<=tolerance){
      if(spans.length>=maxSpans)return {parameter:(a+b)/2,maxError,reason:'span-limit'};
      spans.push({first:a,last:b,poles,maxError});
      return;
    }
    if(depth>=19||width<1e-11*Math.max(1,Math.abs(a),Math.abs(b)))return {parameter:(a+b)/2,maxError,reason:'resolution-limit'};
    const mid=(a+b)/2;
    return append(a,mid,depth+1)??append(mid,b,depth+1);
  }
  for(let i=1;i<split.length;i++){
    const failure=append(split[i-1],split[i],0);
    if(failure)return {failure};
  }
  return {
    poles:spans.flatMap(({poles},i)=>i?poles.slice(1):poles),
    axis:{degree:3,knots:[from,...spans.map(x=>x.last)],multiplicities:[4,...spans.slice(1).map(()=>3),4]},
    maxError:Math.max(...spans.map(x=>x.maxError)),
  };
}

export function basisAt(knots,p,count,t){
  let low=p,high=count;
  if(t>=knots[count])low=count-1;
  else while(high-low>1){const i=(high+low)>>1;if(t<knots[i])high=i;else low=i;}
  const w=[1],l=[],r=[];
  for(let j=1;j<=p;j++){
    l[j]=t-knots[low+1-j];r[j]=knots[low+j]-t;
    let v=0;
    for(let i=0;i<j;i++){
      const den=r[i+1]+l[j-i], term=den?w[i]/den:0;
      w[i]=v+r[i+1]*term;v=l[j-i]*term;
    }
    w[j]=v;
  }
  return {first:low-p,w};
}

// Greville collocation in the exact original spline basis. Solve only the
// local displacement field, keeping the original curve and its weights.
export function offsetSplineControls(spline,displacement,pointAt){
  const p=spline.Degree(),count=spline.NbPoles(),knots=[];
  if(count>480||p<1||spline.IsPeriodic())return null;
  for(let i=1;i<=spline.NbKnots();i++){
    for(let j=0;j<spline.Multiplicity(i);j++)knots.push(spline.Knot(i));
  }
  if(knots.length!==count+p+1)return null;
  const weights=Array.from({length:count},(_,i)=>spline.Weight(i+1));
  const parameters=Array.from({length:count},(_,i)=>knots.slice(i+1,i+p+1).reduce((sum,x)=>sum+x,0)/p);
  parameters[0]=spline.FirstParameter();parameters[count-1]=spline.LastParameter();
  const rows=parameters.map(t=>{
    const {first,w}=basisAt(knots,p,count,t),w0=w.map((x,i)=>x*weights[first+i]),sum=w0.reduce((a,b)=>a+b,0);
    const row=new Float64Array(count);row.set(w0.map(x=>x/sum),first);return row;
  });
  const rhs=parameters.map(displacement);
  for(let i=0;i<count;i++){
    if(Math.abs(rows[i][i])<1e-13)return null;
    for(let j=i+1;j<=Math.min(i+p,count-1);j++){
      const f=rows[j][i]/rows[i][i];
      if(!f)continue;
      for(let k=i+1;k<=Math.min(i+p,count-1);k++)rows[j][k]-=rows[i][k]*f;
      rhs[j]=sub(rhs[j],scale(rhs[i],f));
    }
  }
  for(let i=count-1;i>=0;i--){
    for(let j=i+1;j<=Math.min(i+p,count-1);j++)rhs[i]=sub(rhs[i],scale(rhs[j],rows[i][j]));
    rhs[i]=scale(rhs[i],1/rows[i][i]);
  }
  return rhs.map((delta,i)=>add(pointAt(i+1),delta));
}
