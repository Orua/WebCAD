// B-Rep edge sampling by travelled length. Curve parameter 0.5 is not generally
// half way along a spline; keep this calculation independent of display mesh.
const dispose=value=>{try{value?.delete?.();}catch{}};
const nodes=[0.1834346424956498,0.525532409916329,0.7966664774136267,0.9602898564975363];
const weights=[0.362683783378362,0.3137066458778873,0.2223810344533745,0.1012285362903763];

export function halfLengthPoint(edge,oc,lengthMm){
  // Revolved surfaces can have an exact degenerate pole edge. Its vertex is
  // the only geometric point; there is no nonzero arc to integrate.
  if(oc.BRep_Tool.Degenerated(edge.wrapped)){const p=edge.startPoint;try{return p.toTuple();}finally{dispose(p);}}
  if(['LINE','CIRCLE'].includes(edge.geomType)){
    const p=edge.pointAt(.5);try{return p.toTuple();}finally{dispose(p);}
  }
  return withArcLengthMap(edge,oc,{lengthMm},({adaptor,parameterAt})=>{
    const p=adaptor.Value(parameterAt(.5));try{return [p.X(),p.Y(),p.Z()];}finally{dispose(p);}
  });
}

// Evaluate positions and derivatives on the same fitted edge. No OCCT
// handles escape the callback, even if a station fails to converge.
export function sampleSplineByLength(edge,oc,fractions){
  return withArcLengthMap(edge,oc,{spline:true},({adaptor,point,derivative,parameterAt,totalLengthMm})=>{
    const frames=fractions.map(s=>{
      adaptor.D1(parameterAt(s),point,derivative);
      const centerMm=[point.X(),point.Y(),point.Z()],tangent=[derivative.X(),derivative.Y(),derivative.Z()];
      const speed=Math.hypot(...tangent);
      if(!centerMm.every(Number.isFinite)||!Number.isFinite(speed)||speed<1e-10)throw new Error('脊线样条站位或切线退化');
      return {centerMm,normal:tangent.map(x=>x/speed)};
    });
    return {totalLengthMm,frames};
  });
}

function withArcLengthMap(edge,oc,{lengthMm,spline=false},evaluate){
  let adaptor,point,derivative,intervalArray;
  try{
    adaptor=new oc.BRepAdaptor_Curve(edge.wrapped);point=new oc.gp_Pnt();derivative=new oc.gp_Vec();
    const first=adaptor.FirstParameter(),last=adaptor.LastParameter();
    if(!Number.isFinite(first)||!Number.isFinite(last)||last<=first||(!spline&&(!Number.isFinite(lengthMm)||lengthMm<=0)))throw new Error('边弧长参数无效');
    const speed=u=>{adaptor.D1(u,point,derivative);return Math.hypot(derivative.X(),derivative.Y(),derivative.Z());};
    const gauss=(a,b)=>{const mid=(a+b)/2,half=(b-a)/2;let sum=0;for(let i=0;i<4;i++)sum+=weights[i]*(speed(mid-half*nodes[i])+speed(mid+half*nodes[i]));return sum*half;};
    const tolerance=spline?1e-9:Math.max(1e-9,1e-10*lengthMm);
    const integrate=(a,b,whole,depth)=>{
      const mid=(a+b)/2,left=gauss(a,mid),right=gauss(mid,b);
      if(!Number.isFinite(left+right))throw new Error('曲线弧长求解无效');
      if(Math.abs(left+right-whole)<=tolerance)return left+right;
      if(depth===0){
        if(spline)throw new Error('脊线样条弧长积分未收敛');
        return left+right;
      }
      return integrate(a,mid,left,depth-1)+integrate(mid,b,right,depth-1);
    };
    // An OCCT B-spline can change continuity at an internal knot. Integrating
    // across that knot in every bisection creates moving quadrature errors,
    // so even a valid threaded edge can fail to converge. Keep C1 spans for
    // snapping. Split fitted spines at every knot and reuse spans across stations.
    const continuity=spline?oc.GeomAbs_Shape.GeomAbs_CN:oc.GeomAbs_Shape.GeomAbs_C1,count=adaptor.NbIntervals(continuity);
    if(!Number.isInteger(count)||count<1||count>4096)throw new Error('曲线连续区间数量无效');
    intervalArray=new oc.NCollection_Array1_double(1,count+1);adaptor.Intervals(intervalArray,continuity);
    const spans=[];let measured=0;
    for(let i=1;i<=count;i++){
      const a=Math.max(first,intervalArray.Value(i)),b=Math.min(last,intervalArray.Value(i+1));
      if(!Number.isFinite(a+b)||b<=a)throw new Error('曲线连续区间无效');
      const length=integrate(a,b,gauss(a,b),14);
      if(spline&&measured+length<=measured)throw new Error('脊线样条弧长区间退化');
      spans.push({a,b,length,startLength:measured});measured+=length;
    }
    // Replicad's length uses its own integration tolerance, which can differ
    // by a few thousandths on a strongly nonuniform spline. The quadrature
    // above is the authority for locating every station.
    if(!Number.isFinite(measured)||measured<=0||(!spline&&Math.abs(measured-lengthMm)>Math.max(.05,.01*lengthMm)))throw new Error('曲线弧长求解无效');
    const residual=spline?1e-8:Math.max(1e-7,1e-9*lengthMm);
    const parameterAt=s=>{
      if(!Number.isFinite(s)||s<0||s>1)throw new Error('弧长比例须在 0..1 内');
      if(s===0)return first;
      if(s===1)return last;
      const distance=s*measured,span=spans.find(item=>item.startLength+item.length>=distance);
      const target=distance-span.startLength;
      let low=span.a,high=span.b;
      for(let i=0;i<45;i++){
        const u=(low+high)/2,delta=integrate(span.a,u,gauss(span.a,u),14)-target;
        if(Math.abs(delta)<=residual)return u;
        if(delta>0)high=u;else low=u;
      }
      throw new Error(spline?'脊线样条弧长站位反解未收敛':'无法收敛到边的半弧长位置');
    };
    return evaluate({adaptor,point,derivative,parameterAt,totalLengthMm:measured});
  }finally{[intervalArray,derivative,point,adaptor].forEach(dispose);}
}
