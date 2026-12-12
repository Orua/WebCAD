const SEW_MM = 1e-6;
const LIMITS = Object.freeze({gapMm: 1e-5, angleDeg: 0.05, curvaturePerMm: 0.001});
const MAX_PANELS = 8;
const MAX_POLES = 384;
const EPS = 1e-12;

const xyz = p => [p.X(), p.Y(), p.Z()];
const add = (a,b) => a.map((x,i) => x+b[i]);
const sub = (a,b) => a.map((x,i) => x-b[i]);
const mul = (a,s) => a.map(x => x*s);
const dot = (a,b) => a[0]*b[0]+a[1]*b[1]+a[2]*b[2];
const cross = (a,b) => [a[1]*b[2]-a[2]*b[1],a[2]*b[0]-a[0]*b[2],a[0]*b[1]-a[1]*b[0]];
const norm = a => Math.hypot(...a);
const distance = (a,b) => norm(sub(a,b));
const mix = (a,b,t) => a+(b-a)*t;
const rejectAxis = (a,b) => sub(a,mul(b,dot(a,b)));
const grid = (n, a=0, b=1) => Array.from({length:n+1},(_,i)=>mix(a,b,i/n));

function check(ok, code, message) {
  if (!ok) throw Object.assign(new Error(message), {code});
}
function unit(v, code='E_FOLD') {
  const length = norm(v);
  check(Number.isFinite(length) && length>EPS,code,'无法构造稳定的三维切向标架。');
  return mul(v,1/length);
}
function scoped(run) {
  const values = [];
  let result;
  try {
    result = run(value => { values.push(value); return value; });
    return result;
  } finally {
    for (let i=values.length-1; i>=0; i--) {
      if (values[i]!==result) values[i].delete();
    }
  }
}
function nativeArray(Type, values, own) {
  const array = own(new Type(1,values.length));
  values.forEach((value,i)=>array.SetValue(i+1,value));
  return array;
}
function topology(shape,kind,cad,oc,own) {
  return scoped(local=>{
    const items=[];
    const enums=oc.TopAbs_ShapeEnum;
    const explorer=local(new oc.TopExp_Explorer(shape,enums['TopAbs_'+kind.toUpperCase()],enums.TopAbs_SHAPE));
    while (explorer.More()) {
      const raw=local(explorer.Current());
      if (!items.some(item=>item.wrapped.IsSame(raw))) {
        items.push(own(new cad[kind](oc.TopoDS[kind](raw))));
      }
      explorer.Next();
    }
    return items;
  });
}

function validate(sources,p,cad,oc) {
  check(oc && typeof cad?.getOC==='function' && cad.getOC()===oc,
    'E_RUNTIME','需要已初始化且一致的几何内核。');
  check(Array.isArray(sources) && sources.length===2 &&
    [...sources].every(s=>s instanceof cad.Face || s instanceof cad.Shell),
    'E_SOURCE','需要两个独立的面或单面壳。');
  check(p?.mode==='spatial' && ['G1','G2'].includes(p.continuity) &&
    ['shell','patch'].includes(p.output) && typeof p.reverseSecond==='boolean',
    'E_PARAMS','空间补口需要 G1 或 G2、输出类型和第二边方向。');
  check(Array.isArray(p.edges) && p.edges.length===2 &&
    [...p.edges].every(i=>Number.isInteger(i) && i>=0),'E_PARAMS','需要两个从零开始的边索引。');
  check(Number.isFinite(p.minGapMm) && Number.isFinite(p.maxGapMm) &&
    p.minGapMm>0 && p.maxGapMm>=p.minGapMm,'E_PARAMS','间距范围必须为有限正数。');
  check(Array.isArray(p.preserveMm) &&
    [...p.preserveMm].every(pt=>Array.isArray(pt) && pt.length===3 && [...pt].every(Number.isFinite)),
    'E_PARAMS','见证点必须为有限的三维坐标。');
  if (p.divisions!==undefined) {
    check(Array.isArray(p.divisions) && p.divisions.length<MAX_PANELS &&
      [...p.divisions].every(Number.isFinite),'E_INTERVAL','分界数量或参数无效。');
    const bounds = [0,...p.divisions,1];
    check(bounds.slice(1).every((v,i)=>v-bounds[i]>=.01-EPS),
      'E_INTERVAL','分界须递增，并与相邻分界相差至少 0.01。');
  }
}
function valid(shape, code, oc, own) {
  const analyzer = own(new oc.BRepCheck_Analyzer(shape,true,false,true));
  check(analyzer.IsValid(),code,'OCCT 检查发现无效的面或壳。');
}
function area(face,oc,own) {
  const properties=own(new oc.GProp_GProps());
  oc.BRepGProp.SurfaceProperties(face.wrapped,properties,false,false);
  return properties.Mass();
}
function asFace(source,cad,oc,own) {
  if (source instanceof cad.Face) return source;
  const faces = topology(source.wrapped,'Face',cad,oc,own);
  check(source.wrapped.NbChildren()===1 && faces.length===1,'E_SOURCE','每个输入壳必须仅有一张面。');
  return faces[0];
}
export function faceAt(surface,oc,own) {
  const point = own(new oc.gp_Pnt());
  const vecs = Array.from({length:5},()=>own(new oc.gp_Vec()));
  return (u,v,second=true,orientation=1) => {
    if (second) surface.D2(u,v,point,...vecs);
    else surface.D1(u,v,point,vecs[0],vecs[1]);
    const a=xyz(vecs[0]), b=xyz(vecs[1]);
    const jac = cross(a,b);
    check(norm(jac)>1e-9*norm(a)*norm(b),'E_FOLD','接面处源面参数退化。');
    const n = mul(unit(jac),orientation);
    const frame = {point:xyz(point), normal:n};
    if (second) {
      const [uu,vv,uv] = vecs.slice(2).map(xyz);
      const det = dot(jac,n);
      const coords = d => [dot(cross(d,b),n)/det,dot(cross(a,d),n)/det];
      frame.form = (d,e) => {
        const [u1,v1]=coords(d),[u2,v2]=coords(e);
        return u1*u2*dot(n,uu)+(u1*v2+u2*v1)*dot(n,uv)+v1*v2*dot(n,vv);
      };
    }
    return frame;
  };
}
function rail(face,edge,reverse,oc,own) {
  check(!oc.BRep_Tool.Degenerated(edge.wrapped) && !oc.BRep_Tool.IsClosed(edge.wrapped,face.wrapped),
    'E_EDGE','所选边须是非退化的真实面边界。');
  const raw = own(new oc.BRepAdaptor_Curve(edge.wrapped));
  const first = raw.FirstParameter(), last = raw.LastParameter();
  check(Number.isFinite(first) && Number.isFinite(last) && last>first,'E_EDGE','三维边缺少有效参数范围。');
  let spline;
  let projection;
  if (raw.GetType()===oc.GeomAbs_CurveType.GeomAbs_BSplineCurve) {
    spline = own(new oc.Geom_BSplineCurve(own(raw.BSpline())));
  } else {
    const data = oc.BRep_Tool.Curve(edge.wrapped);
    try {
      const trim = own(new oc.Geom_TrimmedCurve(data.returnValue,first,last,true,false));
      spline = own(oc.GeomConvert.CurveToBSplineCurve(trim,oc.Convert_ParameterisationType.Convert_QuasiAngular));
      projection = own(new oc.GeomAPI_ProjectPointOnCurve());
      projection.Init(trim,first,last);
    } finally { data[Symbol.dispose](); }
  }
  if (spline.IsPeriodic()) spline.SetNotPeriodic();
  const isSpline = raw.GetType()===oc.GeomAbs_CurveType.GeomAbs_BSplineCurve;
  spline.Segment(isSpline?first:spline.FirstParameter(),isSpline?last:spline.LastParameter(),EPS);
  if (reverse) spline.Reverse();
  const start = spline.FirstParameter(), end = spline.LastParameter();
  spline.SetKnots(nativeArray(oc.NCollection_Array1_double,
    Array.from({length:spline.NbKnots()},(_,i)=>(spline.Knot(i+1)-start)/(end-start)),own));
  check(spline.NbPoles()<=MAX_POLES && spline.Degree()<=12,'E_CAPACITY','边界样条控制网超限。');
  const pcurve = own(new oc.BRepAdaptor_Curve2d(edge.wrapped,face.wrapped));
  const support = faceAt(own(new oc.BRepAdaptor_Surface(face.wrapped,false)),oc,own);
  const point = own(new oc.gp_Pnt()), tangent = own(new oc.gp_Vec()), uv = own(new oc.gp_Pnt2d());
  const orientation = oc.TopAbs_Orientation;
  const isForward = shape => shape.wrapped.Orientation()===orientation.TopAbs_FORWARD;
  check([orientation.TopAbs_FORWARD,orientation.TopAbs_REVERSED].includes(edge.wrapped.Orientation()),
    'E_EDGE','所选边缺少明确的面内外方向。');
  const sign = (isForward(face)===isForward(edge)?1:-1)*(reverse?-1:1);
  function sample(t,second) {
    spline.D1(t,point,tangent);
    const at = xyz(point), velocity=xyz(tangent), along = unit(velocity,'E_EDGE');
    let parameter = mix(first,last,reverse?1-t:t);
    if (projection && t>EPS && t<1-EPS) {
      raw.D0(parameter,point);
      if (distance(at,xyz(point))>SEW_MM/10) {
        point.SetCoord(...at);
        projection.Perform(point);
        check(projection.NbPoints()>0 && projection.LowerDistance()<=SEW_MM,
          'E_EDGE','无法对应转换后的三维边和原面裁剪曲线。');
        parameter = projection.LowerDistanceParameter();
      }
    }
    pcurve.D0(parameter,uv);
    const frame = support(uv.X(),uv.Y(),second);
    check(distance(at,frame.point)<=LIMITS.gapMm,'E_EDGE','三维边和原面裁剪线不一致。');
    return {...frame,point:at,along,velocity,inward:unit(mul(cross(frame.normal,along),sign))};
  }
  return {spline,sample};
}
function paired(rails,t,second=false) {
  const ends = rails.map(r=>r.sample(t,second));
  const [a,b] = ends;
  const along = unit(add(a.along,b.along));
  const across = unit(rejectAxis(sub(b.inward,a.inward),along));
  const normal = unit(cross(across,along));
  const span = sub(b.point,a.point);
  check(dot(span,across)>SEW_MM && dot(a.inward,across)<-1e-6 && dot(b.inward,across)>1e-6,
    'E_FOLD','三维配对会折回原面，或两侧所选边的开口方向不相容。');
  return {ends,along,across,normal,span};
}

function plan(rails,p) {
  const limits = {minGapMm:Infinity,maxGapMm:0};
  const stations = grid(192);
  for (const {spline} of rails) {
    for (let i=1;i<spline.NbKnots();i++) stations.push(...grid(8,spline.Knot(i),spline.Knot(i+1)));
  }
  const closed = rails.map(r=>r.spline.IsClosed());
  check(closed[0]===closed[1],'E_ENDS','两条边必须同为开边或同为闭边。');
  let previous, turn=0;
  const turns = [];
  function includeGap(section) {
    const gap=norm(section.span);
    limits.minGapMm=Math.min(limits.minGapMm,gap);
    limits.maxGapMm=Math.max(limits.maxGapMm,gap);
  }
  const gapSlope=({span,ends:[a,b]})=>dot(span,sub(b.velocity,a.velocity));
  for (const t of [...new Set(stations)].sort((a,b)=>a-b)) {
    const section = paired(rails,t);
    includeGap(section);
    const slope=gapSlope(section);
    if (previous) {
      turn += Math.atan2(norm(cross(previous.normal,section.normal)),dot(previous.normal,section.normal));
      if (previous.slope*slope<0) {
        // Refine a bracketed extremum of squared Euclidean separation.
        let lo=previous.t, hi=t;
        while (hi-lo>EPS) {
          const mid=(lo+hi)/2;
          if (gapSlope(paired(rails,mid))*previous.slope>0) lo=mid;
          else hi=mid;
        }
        includeGap(paired(rails,(lo+hi)/2));
      }
    }
    turns.push([t,turn]);
    previous = {t,slope,normal:section.normal};
  }
  check(limits.minGapMm>=p.minGapMm && limits.maxGapMm<=p.maxGapMm,
    'E_GAP','所配对的三维边间距为 '+limits.minGapMm+' 至 '+limits.maxGapMm+' mm，超出所给范围。');
  const required = [];
  const order = p.continuity==='G2'?2:1;
  for (const {spline} of rails) for (let i=2;i<spline.NbKnots();i++) {
    if (spline.Degree()-spline.Multiplicity(i)<order) required.push(spline.Knot(i));
  }
  const bounds = [0,...(p.divisions??[]),1];
  if (!p.divisions) {
    const count = Math.min(MAX_PANELS,Math.max(closed[0]?4:1,Math.ceil(turn/(Math.PI/3))));
    for (let i=1;i<count;i++) {
      const t = turns.find(([,value])=>value>=i*turn/count)?.[0];
      const cut = turn>EPS && t>0 && t<1 ? t : i/count;
      if (bounds.every(x=>Math.abs(x-cut)>=.01-EPS)) bounds.push(cut);
    }
  }
  for (const t of required) {
    if (bounds.some(x=>Math.abs(x-t)<1e-10)) continue;
    check(p.divisions===undefined && bounds.length<=MAX_PANELS &&
      bounds.every(x=>Math.abs(x-t)>=.01-EPS),'E_INTERVAL',
      '边界低连续性结点需要在参数 '+t+' 处分界。');
    bounds.push(t);
  }
  bounds.sort((a,b)=>a-b);
  check(!closed[0] || bounds.length>=3,'E_INTERVAL','闭边补口至少需要一个内部分界。');
  return {bounds,closed:closed[0],...limits,totalFrameTurnDeg:turn*180/Math.PI};
}

function basis(knots,count,degree,t) {
  let span=degree;
  while (span<count-1 && knots[span+1]<=t) span++;
  const result = new Float64Array(count);
  result[span]=1;
  for (let d=1;d<=degree;d++) for (let i=span-d;i<=span;i++) {
    const left=knots[i+d]-knots[i], right=knots[i+d+1]-knots[i+1];
    result[i]=(left>0?(t-knots[i])*result[i]/left:0)+
      (right>0&&i<span?(knots[i+d+1]-t)*result[i+1]/right:0);
  }
  return result;
}
export function interpolate(matrix,rows) {
  const n=matrix.length;
  for (let k=0;k<n;k++) {
    const pivot=matrix[k][k];
    check(pivot>1e-11,'E_CURVE','接面插值结点导致奇异控制网。');
    for (let i=k+1;i<n;i++) {
      const scale=matrix[i][k]/pivot;
      if (!scale) continue;
      for (let j=k;j<n;j++) matrix[i][j]-=scale*matrix[k][j];
      for (let j=0;j<rows[i].length;j++) rows[i][j]-=scale*rows[k][j];
    }
  }
  for (let i=n-1;i>=0;i--) for (let j=0;j<rows[i].length;j++) {
    for (let k=i+1;k<n;k++) if (matrix[i][k]) rows[i][j]-=matrix[i][k]*rows[k][j];
    rows[i][j]/=matrix[i][i];
  }
}

function makePatch(rails,bounds,order,oc,own) {
  const [a,b] = rails.map(r=>own(new oc.Geom_BSplineCurve(r.spline)));
  const vDegree = Math.max(7,a.Degree(),b.Degree());
  a.IncreaseDegree(vDegree);
  b.IncreaseDegree(vDegree);
  for (const [target,model] of [[a,b],[b,a]]) for (let i=2;i<model.NbKnots();i++) {
    target.InsertKnot(model.Knot(i),model.Multiplicity(i),EPS,false);
  }
  bounds.slice(1).forEach((end,i)=>{
    const start=bounds[i];
    const ts=grid(Math.max(2,Math.ceil((end-start)*24)),start,end);
    for (const v of ts.slice(1)) if (v<1) for (const c of [a,b]) c.InsertKnot(v,1,EPS,false);
  });
  const n=a.NbPoles(), uDegree=order==='G2'?5:3;
  check(n===b.NbPoles() && n<=MAX_POLES && a.NbKnots()===b.NbKnots(),
    'E_CAPACITY','无法在容量内匹配两边的样条控制网。');
  const knots=[], multiplicities=[], expanded=[];
  for (let i=1;i<=a.NbKnots();i++) {
    const k=a.Knot(i),m=a.Multiplicity(i);
    check(Math.abs(k-b.Knot(i))<=EPS && m===b.Multiplicity(i),'E_CURVE','两条边的样条结点不同步。');
    knots.push(k); multiplicities.push(m);
    for (let j=0;j<m;j++) expanded.push(k);
  }
  check(expanded.length===n+vDegree+1,'E_CURVE','接面需要开放的样条结点列。');
  const ws=[a,b].map(c=>Array.from({length:n},(_,i)=>c.Weight(i+1)));
  const origin=rails[0].sample(0,false).point;
  const matrix=[], rows=[];
  for (let i=0;i<n;i++) {
    const t=expanded.slice(i+1,i+vDegree+1).reduce((sum,k)=>sum+k/vDegree,0);
    const coefficients=basis(expanded,n,vDegree,t);
    const weights=ws.map(list=>list.reduce((sum,w,j)=>sum+w*coefficients[j],0));
    check(weights.every(w=>w>1e-10),'E_CURVE','接面边界有过小的有理权重。');
    const {ends,span,normal}=paired(rails,t,order==='G2');
    const controls=[];
    for (const [side,{point,normal:surfaceNormal,form}] of ends.entries()) {
      const delta=mul(span,side?-1:1), w=weights[side], other=weights[1-side];
      const cosine=dot(surfaceNormal,normal);
      check(Math.abs(cosine)>1e-6,'E_FOLD','源面的切平面与局部投影方向相切。');
      // Lift the same projected chord into each source tangent plane.
      const d=sub(delta,mul(normal,dot(surfaceNormal,delta)/cosine));
      check(dot(d,ends[side].inward)<-SEW_MM,'E_FOLD','接面横向导数落在源面内部。');
      const dd=form ? mul(normal,form(d,d)/cosine) : [0,0,0];
      // A linear homogeneous weight keeps rational boundary geometry exact.
      // For this denominator H'' has no mixed weight/first derivative term.
      for (let k=1;k<=uDegree/2;k++) {
        const wk=mix(w,other,k/uDegree);
        controls[side?uDegree-1-k:k-1]=add(add(mul(sub(point,origin),wk),
          mul(d,k*other/uDegree)),mul(dd,k*(k-1)*other*other/(2*w*uDegree*(uDegree-1))));
      }
    }
    matrix.push(coefficients);
    rows.push(controls.flat());
  }
  interpolate(matrix,rows);
  const poles=own(new oc.NCollection_Array2_gp_Pnt(1,uDegree+1,1,n));
  const weights=own(new oc.NCollection_Array2_double(1,uDegree+1,1,n));
  const point=own(new oc.gp_Pnt());
  for (let j=0;j<n;j++) for (let i=0;i<=uDegree;i++) {
    const w=mix(ws[0][j],ws[1][j],i/uDegree);
    weights.SetValue(i+1,j+1,w);
    if (i===0 || i===uDegree) {
      const pole=(i===0?a:b).Pole(j+1);
      try { poles.SetValue(i+1,j+1,pole); } finally { pole.delete(); }
    } else {
      const coords=rows[j].slice((i-1)*3,i*3).map((x,k)=>x/w+origin[k]);
      check(coords.every(Number.isFinite),'E_CURVE','无法得到有限的接面控制点。');
      point.SetCoord(...coords);
      poles.SetValue(i+1,j+1,point);
    }
  }
  return own(new oc.Geom_BSplineSurface(poles,weights,
    nativeArray(oc.NCollection_Array1_double,[0,1],own),nativeArray(oc.NCollection_Array1_double,knots,own),
    nativeArray(oc.NCollection_Array1_int,[uDegree+1,uDegree+1],own),
    nativeArray(oc.NCollection_Array1_int,multiplicities,own),uDegree,vDegree,false,false));
}

function checkProjection(patch,rails,oc,own) {
  const point=own(new oc.gp_Pnt()),du=own(new oc.gp_Vec()),dv=own(new oc.gp_Vec());
  let minProjectionCosine=Infinity, samples=0;
  const stations=new Set(grid(192));
  for (let i=1;i<patch.NbVKnots();i++) {
    for (const v of grid(4,patch.VKnot(i),patch.VKnot(i+1))) stations.add(v);
  }
  for (const v of stations) {
    const {across,normal}=paired(rails,v);
    for (const u of grid(16)) {
      patch.D1(u,v,point,du,dv);
      const a=xyz(du),b=xyz(dv);
      const projection=dot(cross(a,b),normal)/(norm(a)*norm(b));
      check(projection>1e-6 && dot(a,across)>SEW_MM,'E_FOLD','补片在随动投影中翻折或退化。');
      minProjectionCosine=Math.min(minProjectionCosine,projection);
      samples++;
    }
  }
  return {minProjectionCosine,projectionSamples:samples};
}

function makePanels(patch,bounds,oc,own) {
  return bounds.slice(1).map((end,i)=>{
    const surface=own(new oc.Geom_BSplineSurface(patch));
    surface.Segment(0,1,bounds[i],end,EPS,EPS);
    const maker=own(new oc.BRepBuilderAPI_MakeFace(surface,SEW_MM/10));
    check(maker.IsDone(),'E_FACE','补片无法形成有界曲面。');
    return own(maker.Face());
  });
}
function edgeCheck(edge,faces,order,oc,own) {
  check(oc.BRep_Tool.SameParameter(edge.wrapped),'E_SEW','缝合边的 3D 曲线与 p-curve 参数未同步。');
  const curve=own(new oc.BRepAdaptor_Curve(edge.wrapped));
  const lo=curve.FirstParameter(), hi=curve.LastParameter();
  const params=new Set(grid(48,lo,hi));
  if (curve.GetType()===oc.GeomAbs_CurveType.GeomAbs_BSplineCurve) {
    const spline=own(curve.BSpline());
    for (let i=1;i<spline.NbKnots();i++) {
      const a=Math.max(lo,spline.Knot(i)), b=Math.min(hi,spline.Knot(i+1));
      if (b>a) for (const t of grid(6,a,b)) params.add(t);
    }
  }
  const point=own(new oc.gp_Pnt()), tangent=own(new oc.gp_Vec()), uv=own(new oc.gp_Pnt2d());
  const sides=faces.map(face=>{
    const sign=face.wrapped.Orientation()===oc.TopAbs_Orientation.TopAbs_REVERSED?-1:1;
    const evaluate=faceAt(own(new oc.BRepAdaptor_Surface(face.wrapped,false)),oc,own);
    const pc=own(new oc.BRepAdaptor_Curve2d(edge.wrapped,face.wrapped));
    return t=>{pc.D0(t,uv);return evaluate(uv.X(),uv.Y(),true,sign);};
  });
  const stats={samples:params.size,gapMm:0,angleDeg:0,curvaturePerMm:0};
  for (const t of params) {
    curve.D1(t,point,tangent);
    const [a,b]=sides.map(at=>at(t)), p=xyz(point);
    const angle=Math.atan2(norm(cross(a.normal,b.normal)),dot(a.normal,b.normal))*180/Math.PI;
    const ex=unit(rejectAxis(xyz(tangent),a.normal),'E_EDGE'), ey=cross(a.normal,ex);
    const delta=(u,v)=>a.form(u,v)-b.form(u,v);
    const xx=delta(ex,ex), yy=delta(ey,ey), xy=delta(ex,ey);
    stats.gapMm=Math.max(stats.gapMm,distance(a.point,b.point),distance(a.point,p),distance(b.point,p));
    stats.angleDeg=Math.max(stats.angleDeg,angle);
    stats.curvaturePerMm=Math.max(stats.curvaturePerMm,Math.abs((xx+yy)/2)+Math.hypot((xx-yy)/2,xy));
  }
  check(stats.gapMm<=LIMITS.gapMm && stats.angleDeg<=LIMITS.angleDeg &&
    (order!=='G2'||stats.curvaturePerMm<=LIMITS.curvaturePerMm),'E_SEW',
    order+' 实面接缝超限：位置 '+stats.gapMm+' mm，法向 '+stats.angleDeg+'°，曲率 '+stats.curvaturePerMm+' /mm。');
  return stats;
}
function copyFace(face,oc,own) {
  const copy=own(new oc.BRepBuilderAPI_Transform(face.wrapped,own(new oc.gp_Trsf()),true,false));
  check(copy.IsDone(),'E_SOURCE','无法获得源面的独立几何副本。');
  return own(oc.TopoDS.Face(own(copy.Shape())));
}
function sew(inputs,expectedFree,oc,own) {
  const sewing=own(new oc.BRepBuilderAPI_Sewing(SEW_MM,true,false,true,false));
  for (const face of inputs) sewing.Add(face);
  sewing.Perform();
  const shape=own(sewing.SewedShape());
  check(!shape.IsNull() && shape.ShapeType()===oc.TopAbs_ShapeEnum.TopAbs_SHELL &&
    sewing.NbDeletedFaces()===0 && sewing.NbMultipleEdges()===0 &&
    sewing.NbFreeEdges()===expectedFree,'E_SEW',
    '缝合未形成预期的单一流形壳。自由边期望 '+expectedFree+'，实际 '+sewing.NbFreeEdges()+'。');
  valid(shape,'E_INVALID',oc,own);
  return {sewing,shape};
}
function pairKey(a,b) {
  return a<b ? a+':'+b : b+':'+a;
}
function verifySewing(sewing,shape,inputs,plan,order,cad,oc,own) {
  const shell=own(new cad.Shell(oc.TopoDS.Shell(shape)));
  const faces=topology(shape,'Face',cad,oc,own), edges=topology(shape,'Edge',cad,oc,own);
  const ids=inputs.map(input=>{
    const actual=sewing.IsModified(input)?own(sewing.Modified(input)):input;
    return faces.findIndex(f=>f.wrapped.IsSame(actual));
  });
  check(faces.length===inputs.length && ids.every(i=>i>=0) && new Set(ids).size===ids.length,
    'E_SEW','无法一对一追溯缝合后的源面与补片。');
  const membership=faces.map(f=>topology(f.wrapped,'Edge',cad,oc,own));
  const passes=plan.bounds.slice(1).map((to,i)=>({
    from:plan.bounds[i],to,faceId:ids[i+2],sourceEdgeIds:[],divisionEdgeIds:[],
  }));
  const expected=new Map();
  const expect=(a,b,type)=>{
    const key=pairKey(ids[a],ids[b]), entry=expected.get(key);
    if (entry) entry.count++;
    else expected.set(key,{type,count:1});
  };
  for (let i=2;i<ids.length;i++) {
    expect(0,i,'source');
    expect(1,i,'source');
    if (i>2) expect(i-1,i,'division');
  }
  if (plan.closed) expect(2,ids.length-1,'division');
  const joins=[], byPair=new Map();
  for (const [edgeId,edge] of edges.entries()) {
    const neighbors=membership.flatMap((items,index)=>{
      const occurrence=items.find(e=>e.wrapped.IsSame(edge.wrapped));
      return occurrence?[{index,occurrence}]:[];
    });
    if (neighbors.length===1) continue;
    check(neighbors.length===2,'E_SEW','接边没有恰好两个相邻面。');
    check(neighbors[0].occurrence.wrapped.Orientation()!==neighbors[1].occurrence.wrapped.Orientation(),
      'E_SEW','接缝两侧的拓扑方向不相容。');
    const faceIds=neighbors.map(n=>n.index), key=pairKey(...faceIds), rule=expected.get(key);
    check(rule?.count>0,'E_SEW','出现了额外的接缝。');
    rule.count--;
    const stats=scoped(hold=>edgeCheck(edge,faceIds.map(i=>faces[i]),order,oc,hold));
    joins.push({type:rule.type,edgeId,faceIds,...stats});
    if (!byPair.has(key)) byPair.set(key,[]);
    byPair.get(key).push(edge);
    for (const pass of passes) if (faceIds.includes(pass.faceId)) {
      (rule.type==='source'?pass.sourceEdgeIds:pass.divisionEdgeIds).push(edgeId);
    }
  }
  check([...expected.values()].every(rule=>rule.count===0),'E_SEW','缺少源面接缝或补片分界接缝。');
  const continuityCheck={
    checkedOn:'sewn-brep-pcurves',limits:LIMITS,joins,
    maxGapMm:Math.max(...joins.map(j=>j.gapMm)),
    maxNormalAngleDeg:Math.max(...joins.map(j=>j.angleDeg)),
    maxCurvatureDifferencePerMm:Math.max(...joins.map(j=>j.curvaturePerMm)),
  };
  return {shell,faces,ids,byPair,passes,continuityCheck};
}

function interference(left,right,allowed,cad,oc,own) {
  const progress=own(new oc.Message_ProgressRange());
  const track=builder=>{
    own({delete:()=>{try {builder.Clear();} finally {builder.delete();}}});
    return builder;
  };
  const query=builder=>{
    builder.SetNonDestructive(true);
    builder.SetToFillHistory(false);
    builder.Build(progress);
    check(builder.IsDone() && !builder.HasErrors(),'E_INVALID','OCCT 面面干涉检查失败。');
    return own(builder.Shape());
  };
  const commonBuilder=track(new oc.BRepAlgoAPI_Common());
  const args=own(new oc.NCollection_List_TopoDS_Shape()), tools=own(new oc.NCollection_List_TopoDS_Shape());
  args.Append(left.wrapped);
  tools.Append(right.wrapped);
  commonBuilder.SetArguments(args);
  commonBuilder.SetTools(tools);
  const common=query(commonBuilder);
  if (!common.IsNull()) for (const face of topology(common,'Face',cad,oc,own)) {
    check(area(face,oc,own)<=1e-10,'E_FOLD','两张相关面有重叠面积。');
  }
  const section=query(track(new oc.BRepAlgoAPI_Section(left.wrapped,right.wrapped,false)));
  if (section.IsNull()) return;
  const queries=allowed.map(edge=>own(new cad.DistanceQuery(edge)));
  const isOnSeam=vertex=>queries.some(q=>q.distanceTo(vertex)<=LIMITS.gapMm);
  for (const vertex of topology(section,'Vertex',cad,oc,own)) {
    check(isOnSeam(vertex),'E_FOLD','面面干涉产生了预期接缝以外的交点。');
  }
  for (const edge of topology(section,'Edge',cad,oc,own)) {
    const curve=own(new oc.BRepAdaptor_Curve(edge.wrapped));
    const point=own(new oc.gp_Pnt());
    for (const t of grid(16,curve.FirstParameter(),curve.LastParameter())) {
      curve.D0(t,point);
      check(scoped(hold=>isOnSeam(hold(cad.makeVertex(xyz(point))))),
        'E_FOLD','面面干涉产生了预期接缝以外的交线。');
    }
  }
}
function checkInterference(inputFaces,verified,patch,bounds,cad,oc) {
  let facePairs=0;
  for (let i=0;i<inputFaces.length;i++) for (let j=i+1;j<inputFaces.length;j++) {
    const allowed=verified.byPair.get(pairKey(verified.ids[i],verified.ids[j]))??[];
    scoped(own=>interference(inputFaces[i],inputFaces[j],allowed,cad,oc,own));
    facePairs++;
  }
  for (let i=1;i<bounds.length;i++) scoped(own=>{
    const start=bounds[i-1], end=bounds[i], middle=(start+end)/2;
    const halves=makePanels(patch,[start,middle,end],oc,own)
      .map(face=>own(new cad.Face(oc.TopoDS.Face(face))));
    const seamMaker=own(new oc.BRepBuilderAPI_MakeEdge(own(patch.VIso(middle))));
    check(seamMaker.IsDone(),'E_EDGE','无法构造补片干涉检查用截线。');
    const seam=own(new cad.Edge(seamMaker.Edge()));
    interference(halves[0],halves[1],[seam],cad,oc,own);
  });
  return {checkedOn:'occt-common-and-section',facePairs,panelHalfPairs:bounds.length-1};
}

function checkPreservation(sourceFaces,retained,witnesses,cad,oc,own) {
  const xyzPoint=own(new oc.gp_Pnt());
  let maxSourceSurfaceDriftMm=0;
  for (const [i,face] of sourceFaces.entries()) {
    const oldArea=area(face,oc,own), newArea=area(retained[i],oc,own);
    check(oldArea>0 && Math.abs(oldArea-newArea)<=Math.max(1e-7,oldArea*1e-8),
      'E_PROTECT','缝合改变了源面的裁剪面积。');
    const a=own(new oc.BRepAdaptor_Surface(face.wrapped,true));
    const b=own(new oc.BRepAdaptor_Surface(retained[i].wrapped,true));
    for (const u of grid(4,a.FirstUParameter(),a.LastUParameter())) {
      for (const v of grid(4,a.FirstVParameter(),a.LastVParameter())) {
        a.D0(u,v,xyzPoint);
        const point=xyz(xyzPoint);
        b.D0(u,v,xyzPoint);
        maxSourceSurfaceDriftMm=Math.max(maxSourceSurfaceDriftMm,distance(point,xyz(xyzPoint)));
      }
    }
  }
  check(maxSourceSurfaceDriftMm<=SEW_MM,'E_PROTECT','缝合移动或改变了源支撑曲面。');
  const originalQueries=sourceFaces.map(face=>own(new cad.DistanceQuery(face)));
  const finalQueries=retained.map(face=>own(new cad.DistanceQuery(face)));
  let maxWitnessDriftMm=0;
  for (const point of witnesses) {
    const vertex=own(cad.makeVertex(point));
    const onOriginal=originalQueries.map(q=>q.distanceTo(vertex)<=LIMITS.gapMm);
    check(onOriginal.some(Boolean),'E_PROTECT','见证点不在输入面上。');
    const drift=Math.min(...finalQueries.map((q,i)=>onOriginal[i]?q.distanceTo(vertex):Infinity));
    check(drift<=LIMITS.gapMm,'E_PROTECT','缝合后的原面未保留见证点。');
    maxWitnessDriftMm=Math.max(maxWitnessDriftMm,drift);
  }
  return {maxWitnessDriftMm,maxSourceSurfaceDriftMm};
}
function patchResult(faces,oc,cad,own) {
  if (faces.length===1) return own(new cad.Face(oc.TopoDS.Face(faces[0].wrapped)));
  const shell=own(new oc.TopoDS_Shell()), builder=own(new oc.BRep_Builder());
  builder.MakeShell(shell);
  for (const face of faces) builder.Add(shell,face.wrapped);
  valid(shell,'E_INVALID',oc,own);
  return own(new cad.Shell(oc.TopoDS.Shell(shell)));
}

export function spatialBridge(sources,p,cad,oc) {
  validate(sources,p,cad,oc);
  try {
    return scoped(own=>{
      const sourceFaces=sources.map(s=>asFace(s,cad,oc,own));
      check(!sourceFaces[0].wrapped.IsSame(sourceFaces[1].wrapped),'E_SOURCE','两个输入必须是独立的面。');
      const allEdges=sourceFaces.map(face=>{
        valid(face.wrapped,'E_SOURCE',oc,own);
        return topology(face.wrapped,'Edge',cad,oc,own);
      });
      const rails=sourceFaces.map((face,i)=>{
        const edge=allEdges[i][p.edges[i]];
        check(edge,'E_EDGE','源面上找不到所选边。');
        return rail(face,edge,i===1 && p.reverseSecond,oc,own);
      });
      const geometry=plan(rails,p);
      const patch=makePatch(rails,geometry.bounds,p.continuity,oc,own);
      const projection=checkProjection(patch,rails,oc,own);
      const panels=makePanels(patch,geometry.bounds,oc,own);
      const copies=sourceFaces.map(face=>copyFace(face,oc,own));
      const inputs=[...copies,...panels];
      const freeEdges=allEdges.reduce((count,edges,i)=>count+edges.filter((edge,index)=>
        index!==p.edges[i] && !oc.BRep_Tool.Degenerated(edge.wrapped) &&
        !oc.BRep_Tool.IsClosed(edge.wrapped,sourceFaces[i].wrapped)).length,geometry.closed?0:2);
      const {sewing,shape}=sew(inputs,freeEdges,oc,own);
      const verified=verifySewing(sewing,shape,inputs,geometry,p.continuity,cad,oc,own);
      const preservation=checkPreservation(sourceFaces,verified.ids.slice(0,2).map(i=>verified.faces[i]),
        p.preserveMm,cad,oc,own);
      const interferenceCheck=checkInterference(inputs.map(face=>own(new cad.Face(oc.TopoDS.Face(face)))),
        verified,patch,geometry.bounds,cad,oc);
      const result=p.output==='shell'?verified.shell:
        patchResult(verified.ids.slice(2).map(i=>verified.faces[i]),oc,cad,own);
      const {bounds,closed,minGapMm,maxGapMm,totalFrameTurnDeg}=geometry;
      result.detailReport={
        operation:'patchOpening',mode:'spatial',output:p.output,continuity:p.continuity,
        boundaryMode:closed?'closed':'open',minGapMm,maxGapMm,totalFrameTurnDeg,
        bridgeFaces:panels.length,
        divisions:bounds.map(t=>({parameter:t,endsMm:rails.map(r=>r.sample(t,false).point)})),
        passes:verified.passes,...preservation,
        continuityCheck:{...verified.continuityCheck,edgeIndexSpace:'source-and-patch-shell'},
        ...projection,interferenceCheck,
        retainedSourceFaces:p.output==='shell'?2:0,
        freeEdges:p.output==='shell'?freeEdges:2*panels.length+(closed?0:2),
        sewingToleranceMm:SEW_MM,multipleEdges:0,solidCount:0,
        closed:result instanceof cad.Shell && oc.BRep_Tool.IsClosed(result.wrapped),valid:true,
      };
      return result;
    });
  } catch (error) {
    if (typeof error?.code==='string') throw error;
    throw Object.assign(new Error(error instanceof Error?error.message:'OCCT exception '+String(error)),
      {code:'E_OCCT',cause:error});
  }
}
