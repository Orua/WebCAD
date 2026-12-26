// Volume with reference plane Z=0 is additive. Replace only fluxes on
// out-of-domain U-periodic B-spline trims. Never edit a pcurve or wrap its UVs.
const unsupported = reason => { throw Object.assign(Error(reason), {volumeIssue:reason}); };
const demand = (condition,reason) => { if(!condition)unsupported(reason); };

function quadrature(order){
  const rule=[];
  for(let i=1;i<=order;i++){
    let x=Math.cos(Math.PI*(i-.25)/(order+.5)),d;
    for(let iteration=0;iteration<16;iteration++){
      let a=1,b=x;
      for(let j=2;j<=order;j++)[a,b]=[b,((2*j-1)*x*b-(j-1)*a)/j];
      d=order*(x*b-a)/(x*x-1);
      const delta=b/d;
      x-=delta;
      if(Math.abs(delta)<1e-15)break;
    }
    rule.push([x,2/((1-x*x)*d*d)]);
  }
  return rule;
}

const rules=[quadrature(10),quadrature(16)];

// STEP readers can place a periodic pcurve endpoint a few hundred
// rounding units outside the knot domain. Only classify the chart here.
// No knot, UV, integration bound or physical tolerance is changed.
export function outsidePeriodicDomain(lo,hi,start,end){
  const roundoff=256*Number.EPSILON*Math.max(Math.abs(start),Math.abs(end),end-start);
  return lo<start-roundoff||hi>end+roundoff;
}

function knotsInTrim(surface,basis) {
  const lo=surface.FirstUParameter(),hi=surface.LastUParameter(),period=surface.UPeriod();
  const start=surface.FirstVParameter(),end=surface.LastVParameter();
  demand(!surface.IsVPeriodic()&&Number.isFinite(period)&&period>0&&hi>lo&&
    hi-lo<=period*(1+1e-10)&&end>start,'unsupported-domain');
  const u=[],v=[start];
  for(let j=1;j<basis.NbUKnots();j++){
    const knot=basis.UKnot(j);
    const turn=Math.ceil((lo-knot)/period);
    demand(Number.isSafeInteger(turn),'unsupported-domain');
    for(const k of [turn,turn+1]){
      const t=knot+k*period;
      if(t>lo&&t<hi)u.push(t);
    }
  }
  for(let j=1;j<=basis.NbVKnots();j++){
    const knot=basis.VKnot(j);
    if(knot>start&&knot<end)v.push(knot);
  }
  v.push(end);
  return {u:u.sort((a,b)=>a-b),v};
}

function upperBound(list,value){
  let lo=0,hi=list.length;
  while(lo<hi){
    const mid=(lo+hi)>>>1;
    if(list[mid]<=value)lo=mid+1;else hi=mid;
  }
  return lo;
}

// Split each smooth trim span at crossings of extended surface knots.
// Subdivision also separates repeated crossings on non-monotone pcurves.
// Refine the partition independently on the second pass.
function partition(curve,point,knots,a,b,steps) {
  const cuts=[a,b];
  for(const axis of ['u','v']){
    const coord=t=>{curve.D0(t,point);return axis==='u'?point.X():point.Y();};
    const list=knots[axis];
    let l=a,p=coord(l);
    for(let j=1;j<=steps;j++){
      const r=j===steps?b:a+(b-a)*j/steps,q=coord(r);
      for(let i=upperBound(list,Math.min(p,q));i<list.length&&list[i]<Math.max(p,q);i++){
        const knot=list[i];
        let low=l,high=r;
        for(let k=0;k<46;k++){
          const mid=(low+high)/2;
          if((coord(mid)<knot)===(p<q))low=mid;else high=mid;
        }
        cuts.push((low+high)/2);
      }
      if(j<steps&&list[upperBound(list,q)-1]===q&&p!==q)cuts.push(r);
      l=r;p=q;
    }
  }
  return cuts.sort((x,y)=>x-y);
}

// Green's theorem: integrate -du times the primitive in v of
// Z * (Xu Yv - Yu Xv). The explorer visits every oriented edge use,
// including holes and both copies of a seam.
function flux(face,oc,surface,knots,pass,budget,own) {
  const point=own(new oc.gp_Pnt()),du=own(new oc.gp_Vec()),dv=own(new oc.gp_Vec());
  const uv=own(new oc.gp_Pnt2d()),tangent=own(new oc.gp_Vec2d());
  const edges=own(new oc.TopExp_Explorer(face.wrapped,oc.TopAbs_ShapeEnum.TopAbs_EDGE));
  const rule=rules[pass],continuity=oc.GeomAbs_Shape.GeomAbs_CN;
  let sum=0,compensation=0;
  for(;edges.More();edges.Next()){
    const edge=own(oc.TopoDS.Edge(own(edges.Current())));
    const curve=own(new oc.BRepAdaptor_Curve2d(edge,face.wrapped));
    const orientation=edge.Orientation(),types=oc.TopAbs_Orientation;
    demand(orientation===types.TopAbs_FORWARD||orientation===types.TopAbs_REVERSED,'unsupported-edge');
    const sign=orientation===types.TopAbs_FORWARD?-1:1;
    const count=curve.NbIntervals(continuity);
    demand(count>=1&&(budget.intervals-=count)>=0,'integration-limit');
    const times=own(new oc.NCollection_Array1_double(1,count+1));
    curve.Intervals(times,continuity);
    for(let i=1;i<=count;i++){
      const cuts=partition(curve,uv,knots,times.Value(i),times.Value(i+1),pass?16:8);
      for(let j=1;j<cuts.length;j++){
        const mid=(cuts[j]+cuts[j-1])/2,h=(cuts[j]-cuts[j-1])/2;
        if(!h)continue;
        for(const [t,wt] of rule){
          curve.D1(mid+h*t,uv,tangent);
          const u=uv.X(),v=uv.Y(),outer=sign*h*wt*tangent.X();
          if(outer===0)continue;
          for(let k=1;k<knots.v.length&&knots.v[k-1]<v;k++){
            const m=knots.v[k-1],r=(Math.min(v,knots.v[k])-m)/2;
            demand((budget.samples-=rule.length)>=0,'integration-limit');
            for(const [y,wy] of rule){
              surface.D1(u,m+r*(1+y),point,du,dv);
              const term=outer*r*wy*point.Z()*(du.X()*dv.Y()-du.Y()*dv.X());
              const delta=term-compensation,next=sum+delta;
              compensation=(next-sum)-delta;
              sum=next;
            }
          }
        }
      }
    }
  }
  demand(Number.isFinite(sum),'nonfinite-flux');
  return sum;
}

function planeVolume(shape,oc,plane,closed) {
  const props=new oc.GProp_GProps();
  try{
    const error=oc.BRepGProp.VolumePropertiesGK(shape.wrapped,props,plane,1e-9,closed,true,false,false,false);
    const value=props.Mass();
    demand(Number.isFinite(error)&&error>=0&&Number.isFinite(value),'plane-integral-failed');
    return value;
  }finally{props.delete();}
}

// Exact body measurements only. Keep the kernel's raw reading as evidence
// even when a verified, chart-independent volume can be reported.
export function checkPeriodicVolume(shape,oc,rawVolume) {
  const faces=shape.faces,diagnostics=[];
  const budget={samples:1500000,intervals:8000};
  const held=[],own=value=>{held.push(value);return value;};
  const release=()=>{while(held.length)held.pop().delete();};
  let plane=null,correction=0;
  try{
    for(const [faceId,face] of faces.entries()){
      if(face.geomType!=='BSPLINE_SURFACE')continue;
      try{
        const surface=own(new oc.BRepAdaptor_Surface(face.wrapped,true));
        if(!surface.IsUPeriodic())continue;
        const basis=own(surface.BSpline()),lo=surface.FirstUParameter(),hi=surface.LastUParameter();
        if(!outsidePeriodicDomain(lo,hi,basis.UKnot(1),basis.UKnot(basis.NbUKnots())))continue;
        const entry={faceId,uRange:[lo,hi],period:surface.UPeriod()};
        diagnostics.push(entry);
        if(!plane)plane=new oc.gp_Pln(own(new oc.gp_Pnt(0,0,0)),own(new oc.gp_Dir(0,0,1)));
        const knots=knotsInTrim(surface,basis);
        const coarse=flux(face,oc,surface,knots,0,budget,own);
        const fine=flux(face,oc,surface,knots,1,budget,own);
        entry.refinementDeltaMm3=Math.abs(coarse-fine);
        demand(entry.refinementDeltaMm3<=1e-9*Math.max(1,Math.abs(fine)),'unconverged-flux');
        entry.rawFluxMm3=planeVolume(face,oc,plane,false);
        entry.fluxMm3=fine;
        correction+=fine-entry.rawFluxMm3;
      }finally{release();}
    }
    if(!diagnostics.length)return null;
    const reference=planeVolume(shape,oc,plane,true);
    const value=Math.abs(reference+correction);
    demand(Number.isFinite(value)&&value>0,'invalid-volume');
    return {status:'converged',method:'periodic-u-z-flux',rawVolumeMm3:rawVolume,volumeMm3:value,
      planeReferenceMm3:reference,faces:diagnostics};
  }catch(error){
    if(!error.volumeIssue)throw error;
    return {status:'uncertain',reason:error.volumeIssue,rawVolumeMm3:rawVolume,faces:diagnostics};
  }finally{
    release();plane?.delete();faces.forEach(f=>f.delete());
  }
}
