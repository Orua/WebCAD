// Boundary integral for a certified, non-rational affine height chart.
// The U antiderivative is itself a B-spline. Integrate its value times dV
// along the exact planar wires; no triangulation or refit of the relief.
const rules = [
  {
    x:[.1834346424956498,.525532409916329,.7966664774136267,.9602898564975363],
    w:[.362683783378362,.3137066458778873,.2223810344533745,.1012285362903763],
  },
  {
    x:[.0950125098376374,.2816035507792589,.4580167776572274,.6178762444026438,
      .755404408355003,.8656312023878318,.9445750230732326,.9894009349916499],
    w:[.1894506104550685,.1826034150449236,.1691565193950025,.1495959888165767,
      .1246289712555339,.0951585116824928,.0622535239386479,.0271524594117541],
  },
];

function knots(count, value, mult) {
  const result=[];
  for(let i=1;i<=count;i++) for(let j=0;j<mult(i);j++) result.push(value(i));
  return result;
}

function basis(x, knots, degree, count, values, left, right) {
  let lo=degree, hi=count;
  if (x<knots[lo]-1e-7 || x>knots[hi]+1e-7) throw new Error('Heightfield boundary exceeds the certified chart.');
  x=Math.max(knots[lo],Math.min(knots[hi],x));
  while (hi-lo>1) {
    const mid=(hi+lo)>>1;
    if(knots[mid]<=x)lo=mid;
    else hi=mid;
  }
  values[0]=1;
  for(let j=1;j<=degree;j++){
    left[j]=x-knots[lo+1-j];
    right[j]=knots[lo+j]-x;
    let saved=0;
    for(let r=0;r<j;r++){
      const divisor=left[j-r]+right[r+1];
      const part=divisor?values[r]/divisor:0;
      values[r]=saved+right[r+1]*part;
      saved=left[j-r]*part;
    }
    values[j]=saved;
  }
  return lo-degree;
}

export function heightDomainIntegral(chart, baseZ) {
  const surface=chart.surface, nu=surface.NbUPoles(), nv=surface.NbVPoles();
  const p=surface.UDegree(), q=surface.VDegree();
  const u=knots(surface.NbUKnots(),i=>surface.UKnot(i),i=>surface.UMultiplicity(i));
  const v=knots(surface.NbVKnots(),i=>surface.VKnot(i),i=>surface.VMultiplicity(i));
  const integrated=new Float64Array((nu+1)*nv);
  for(let i=0;i<nu;i++)for(let j=0;j<nv;j++){
    const point=surface.Pole(i+1,j+1);
    try{integrated[(i+1)*nv+j]=integrated[i*nv+j]+(point.Z()-baseZ)*(u[i+p+1]-u[i])/(p+1);}
    finally{point.delete();}
  }
  const uu=[u[0],...u,u.at(-1)], ub=new Float64Array(p+2), vb=new Float64Array(q+1);
  const ul=new Float64Array(p+2),ur=new Float64Array(p+2),vl=new Float64Array(q+1),vr=new Float64Array(q+1);
  return function antiderivative(x,y) {
    const [s,t]=chart.uv(x,y), i=basis(s,uu,p+1,nu+1,ub,ul,ur),j=basis(t,v,q,nv,vb,vl,vr);
    let sum=0;
    for(let r=0;r<=p+1;r++)for(let c=0;c<=q;c++)sum+=integrated[(i+r)*nv+j+c]*ub[r]*vb[c];
    return sum;
  };
}

function gaussian(f, a, b, {x,w}) {
  const center=(a+b)/2, d=(b-a)/2;
  let sum=0;
  for(let i=0;i<x.length;i++)sum+=w[i]*(f(center-d*x[i])+f(center+d*x[i]));
  return sum*d;
}

export function measureHeightDomain(wires, integral, chart, oc) {
  const edges=wires.flatMap(wire=>wire.edges);
  const point=new oc.gp_Pnt(), derivative=new oc.gp_Vec();
  let calls=0, signed=0, estimation=0;
  const subdivisions=8, tolMm3=1e-8, stepTol=tolMm3/(Math.max(1,edges.length)*subdivisions*chart.jacobian);
  try {
    for (const edge of edges) {
      const curve=new oc.BRepAdaptor_Curve(edge.wrapped);
      try {
        const first=curve.FirstParameter(),last=curve.LastParameter();
        const sign=edge.wrapped.Orientation()===oc.TopAbs_Orientation.TopAbs_REVERSED?-1:1;
        const f=t=>{
          if(++calls>450000)throw new Error('Heightfield volume integration exhausted its work budget.');
          curve.D1(t,point,derivative);
          return integral(point.X(),point.Y())*derivative.Y()*chart.dvdy;
        };
        const integrate=(a,b,tol,depth)=>{
          const g=gaussian(f,a,b,rules[0]), h=gaussian(f,a,b,rules[1]), error=Math.abs(h-g);
          if(!Number.isFinite(error))throw new Error('Invalid heightfield boundary integral.');
          if(error<=tol){estimation+=error;return h;}
          if(depth>=12)throw new Error('Heightfield boundary integral did not converge.');
          const m=(a+b)/2;
          return integrate(a,m,tol*.5,depth+1)+integrate(m,b,tol*.5,depth+1);
        };
        for(let i=0;i<subdivisions;i++){
          signed+=sign*integrate(first+(last-first)*i/subdivisions,first+(last-first)*(i+1)/subdivisions,stepTol,0);
        }
      } finally {curve.delete();}
    }
    return {volumeMm3:Math.abs(signed*chart.jacobian),estimatedErrorMm3:estimation*chart.jacobian,evaluations:calls,
      method:'bspline-antiderivative-and-planar-boundary-quadrature'};
  } finally {
    edges.forEach(edge=>edge.delete());
    point.delete(); derivative.delete();
  }
}
