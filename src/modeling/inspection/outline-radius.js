// Inspect circular B-Rep edges in one design plane, without fitting
// sampled points to circles or inferring a constant 3-D fillet radius.
const xyz=p=>[p.X(),p.Y(),p.Z()];
const distance=(a,b)=>Math.hypot(...a.map((x,i)=>x-b[i]));
const tolerance=1e-6;
function tangentAngle(a,b){
  const [x,y,z]=a,[i,j,k]=b;
  return Math.atan2(Math.hypot(y*k-z*j,z*i-x*k,x*j-y*i),Math.abs(x*i+y*j+z*k))*180/Math.PI;
}

function readEdge(edge,edgeId,axis,offset,oc){
  const curve=new oc.BRepAdaptor_Curve(edge.wrapped),point=new oc.gp_Pnt(),d=new oc.gp_Vec();
  try{
    const lo=curve.FirstParameter(),hi=curve.LastParameter();
    const ends=[lo,hi].map(t=>{
      curve.D1(t,point,d);
      return {point:xyz(point),tangent:xyz(d)};
    });
    if(ends.some(e=>Math.abs(e.point[axis]-offset)>tolerance||Math.hypot(...e.tangent)<1e-12))return null;
    const record={edgeId,ends};
    if(curve.GetType()!==oc.GeomAbs_CurveType.GeomAbs_Circle){
      for(const portion of [.25,.5,.75]){
        curve.D0(lo+(hi-lo)*portion,point);
        if(Math.abs(xyz(point)[axis]-offset)>tolerance)return null;
      }
      return record;
    }
    const circle=curve.Circle(),center=circle.Location(),ax=circle.Axis(),normal=ax.Direction();
    try{
      const n=xyz(normal),radiusMm=circle.Radius();
      const tilt=Math.hypot(...n.filter((_,i)=>i!==axis));
      if(Math.abs(xyz(center)[axis]-offset)+radiusMm*tilt>tolerance)return null;
      return {...record,center:xyz(center),radiusMm,sweepDeg:(hi-lo)*180/Math.PI};
    }finally{normal.delete();ax.delete();center.delete();circle.delete();}
  }finally{point.delete();d.delete();curve.delete();}
}

function supportDeviation(edge,adjacent,oc){
  let max=0;
  if(!adjacent.length||!oc.BRep_Tool.SameParameter(edge.wrapped))return null;
  const curve=new oc.BRepAdaptor_Curve(edge.wrapped);
  const uv=new oc.gp_Pnt2d(),p=new oc.gp_Pnt(),q=new oc.gp_Pnt();
  try{
    for(const face of adjacent){
      const surface=new oc.BRepAdaptor_Surface(face.wrapped,true);
      const trim=new oc.BRepAdaptor_Curve2d(edge.wrapped,face.wrapped);
      try{
        const a=curve.FirstParameter(),b=curve.LastParameter();
        if(Math.abs(a-trim.FirstParameter())>1e-8||Math.abs(b-trim.LastParameter())>1e-8)return null;
        for(let j=0;j<=300;j++){
          const t=a+(b-a)*j/300;
          trim.D0(t,uv);surface.D0(uv.X(),uv.Y(),p);curve.D0(t,q);
          max=Math.max(max,p.Distance(q));
        }
      }finally{surface.delete();trim.delete();}
    }
    return max;
  }finally{curve.delete();uv.delete();p.delete();q.delete();}
}

export function outlineRadii(shape,plane,offset,oc){
  const axis=['YZ','XZ','XY'].indexOf(plane);
  if(axis<0||!Number.isFinite(offset))throw Object.assign(Error('请指定 XY、XZ 或 YZ 和有限截面位置'),{code:'PARAM_SCHEMA_INVALID'});
  const edges=shape.edges,faces=shape.faces;
  try{
    const flat=edges.map((edge,i)=>readEdge(edge,i,axis,offset,oc)).filter(Boolean);
    const arcs=flat.filter(e=>e.center);
    const attached=new Map(arcs.map(arc=>[arc.edgeId,[]]));
    for(const face of faces){
      const list=face.edges;
      try{
        for(const arc of arcs)if(list.some(e=>e.wrapped.IsSame(edges[arc.edgeId].wrapped)))attached.get(arc.edgeId).push(face);
      }finally{list.forEach(e=>e.delete());}
    }
    const groups=[];
    for(const arc of arcs){
      const {edgeId,radiusMm,center,sweepDeg,ends}=arc;
      let group=groups.find(g=>distance(g.center,center)<=tolerance&&Math.abs(g.radiusMm-radiusMm)<=tolerance);
      if(!group){group={center,radiusMm,sweepDeg:0,edges:[]};groups.push(group);}
      const joins=ends.map(({point,tangent},index)=>{
        const matches=[];
        for(const other of flat)other.ends.forEach((end,j)=>{
          if(other===arc&&index===j)return;
          const gapMm=distance(point,end.point);
          if(gapMm<=tolerance)matches.push({edgeId:other.edgeId,gapMm,angleDeg:tangentAngle(tangent,end.tangent)});
        });
        return {point,adjacent:matches.length,match:matches.length===1?matches[0]:null};
      });
      group.sweepDeg+=sweepDeg;
      group.edges.push({edgeId,radiusMm,sweepDeg,joins,supportDeviationMm:supportDeviation(edges[edgeId],attached.get(edgeId),oc)});
    }
    for(const g of groups){
      const joins=g.edges.flatMap(e=>e.joins);
      const members=new Map(g.edges.map(e=>[e.edgeId,e]));
      const reached=new Set([g.edges[0].edgeId]);
      for(const id of reached)for(const {match} of members.get(id).joins){
        if(match&&members.has(match.edgeId))reached.add(match.edgeId);
      }
      g.connected=reached.size===members.size;
      g.complete=g.connected&&joins.every(j=>j.match);
      g.maxTangentAngleDeg=g.complete?Math.max(...joins.map(j=>j.match.angleDeg)):null;
      g.maxSupportDeviationMm=g.edges.some(e=>e.supportDeviationMm===null)?null:Math.max(...g.edges.map(e=>e.supportDeviationMm));
    }
    return {mode:'outlineRadius',scope:'analytic-circle-edges',plane,offset,toleranceMm:tolerance,
      edgeCount:arcs.length,groups,note:'仅测指定平面内的解析圆边。端点切向夹角按无向计算。支撑面偏差为每条边 301 个采样点的最大值。'};
  }finally{edges.forEach(e=>e.delete());faces.forEach(f=>f.delete());}
}
