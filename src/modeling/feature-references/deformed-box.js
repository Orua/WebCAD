import {contractHash} from '../../contracts/operation-schema.js';

// Only match the twelve edges when every mapped endpoint can be traced to
// exactly one corner of the original axis-aligned box. Never use edge order.
function mapCorner(p, {kind,axis,center,rangeMm,angleDeg,scaleStart,scaleEnd}) {
  const i='xyz'.indexOf(axis), j=(i+1)%3, k=(i+2)%3;
  const [lo,hi]=rangeMm, length=hi-lo, t=Math.max(0,Math.min(1,(p[i]-lo)/length));
  const out=[...p], a=p[j]-center[j], b=p[k]-center[k];
  if(kind==='taper'){
    const s=scaleStart+(scaleEnd-scaleStart)*t;
    out[j]=center[j]+s*a;
    out[k]=center[k]+s*b;
  }else{
    const angle=angleDeg*Math.PI/180, c=Math.cos(t*angle), s=Math.sin(t*angle);
    if(kind==='twist'){
      out[j]=center[j]+a*c-b*s;
      out[k]=center[k]+a*s+b*c;
    }else if(p[i]>=lo&&Math.abs(angle/length)>=1e-12){
      const radius=length/angle, tail=Math.max(0,p[i]-hi);
      out[i]=lo+(radius-a)*s+tail*c;
      out[j]=center[j]+radius*(1-c)+a*c+tail*s;
    }
  }
  return out;
}

function rigidCorners(corners,mapped,params){
  const mean=points=>[0,1,2].map(i=>points.reduce((sum,p)=>sum+p[i],0)/points.length);
  const from=mean(corners),to=mean(mapped);
  return corners.map(p=>{
    const out=p.map((x,i)=>(x-from[i])*(params.scale??1));
    for(const [i,key] of ['rx','ry','rz'].entries()){
      const a=(params[key]??0)*Math.PI/180,c=Math.cos(a),s=Math.sin(a);
      const j=(i+1)%3,k=(i+2)%3;
      [out[j],out[k]]=[out[j]*c-out[k]*s,out[j]*s+out[k]*c];
    }
    return out.map((x,i)=>x+to[i]);
  });
}

export function deformedBoxRoles(geometry,shape,inputs,source) {
  const rigid=source?.op==='transform'&&!source.params.mode&&!source.params.sizeMm&&!source.placement;
  if((!rigid&&(source?.op!=='deform'||!['bend','twist','taper'].includes(source.params.kind)))||
    geometry.faces.length!==6||geometry.edges.length!==12)return geometry;
  const original=inputs.get(source.refs[0]);
  if(!original?.wrapped)return geometry;
  const faces=original.faces, edges=original.edges, mapped=shape.edges;
  const tuple=v=>{try{return v.toTuple();}finally{v.delete();}};
  const ends=edge=>[tuple(edge.startPoint),tuple(edge.endPoint)];
  try{
    if(faces.length!==6||edges.length!==12||faces.some(f=>f.geomType!=='PLANE')||
      edges.some(e=>e.geomType!=='LINE'))return geometry;
    const points=edges.flatMap(ends);
    const bounds=[0,1,2].map(i=>[Math.min(...points.map(p=>p[i])),Math.max(...points.map(p=>p[i]))]);
    const corners=Array.from({length:8},(_,mask)=>bounds.map((pair,i)=>pair[(mask>>i)&1]));
    function labels(list,vertices){
      const keys=list.map(edge=>{
        const pair=ends(edge).map(p=>{
          const match=vertices.flatMap((v,id)=>Math.hypot(...p.map((x,i)=>x-v[i]))<1e-6?[id]:[]);
          return match.length===1?match[0]:-1;
        }).sort((a,b)=>a-b);
        return pair[0]>=0&&[1,2,4].includes(pair[0]^pair[1])?pair.join('-'):null;
      });
      return keys.every(Boolean)&&new Set(keys).size===12?keys:null;
    }
    if(!labels(edges,corners))return geometry;
    if(rigid){
      if(mapped.some(e=>e.geomType!=='LINE'))return geometry;
      const roles=labels(mapped,rigidCorners(corners,mapped.flatMap(ends),source.params));
      if(!roles)return geometry;
      const topologyGuard=contractHash(['rigid-box',source.refs[0],[...roles].sort()]);
      return {...geometry,topologyGuard,edges:geometry.edges.map(e=>({...e,
        role:JSON.stringify(['rigid-box',source.refs[0],roles[e.id]]),materialEdge:true}))};
    }
    const field={...source.params};
    field.center??=bounds.map(([lo,hi])=>(lo+hi)/2);
    field.rangeMm??=bounds['xyz'.indexOf(field.axis)];
    if(!field.rangeMm)return geometry;
    const roles=labels(mapped,corners.map(p=>mapCorner(p,field)));
    if(!roles)return geometry;
    return {...geometry,edges:geometry.edges.map(e=>({...e,role:
      JSON.stringify(['mapped-box',source.refs[0],source.params.kind,source.params.axis,roles[e.id]])}))};
  }finally{for(const item of [...faces,...edges,...mapped])item.delete();}
}
