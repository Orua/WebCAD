// A ruled loft can represent a disk by two semicircles, and its straight
// seam by a Bezier. Rebuild the equivalent analytic support only for a
// verified full cylinder/frustum and an unambiguous set of caps or sides.
const close=(x,y)=>Math.abs(x-y)<=1e-7*Math.max(1,Math.abs(y));
const delta=(a,b)=>a.map((v,i)=>v-b[i]);
const norm=v=>Math.hypot(...v);
const cross=(a,b)=>a.map((_,i)=>a[(i+1)%3]*b[(i+2)%3]-a[(i+2)%3]*b[(i+1)%3]);

export function circularStock(source,ids,scope,cad) {
  const owned=[],hold=x=>{owned.push(x);return x;};
  const tuple=v=>hold(v).toTuple();
  let result;
  try {
    const faces=source.faces.map(hold);
    if(faces.length<3||faces.length>4||!ids.length||ids.some(i=>!faces[i])||new Set(ids).size!==ids.length)return null;
    const caps=[],sides=[];
    for(const [id,f] of faces.entries()){
      if(f.geomType==='PLANE')caps.push(id);
      else if(['CYLINDRE','CONE'].includes(f.geomType))sides.push(id);
      else return null;
    }
    if(caps.length!==2||!sides.length||sides.some(id=>faces[id].geomType!==faces[sides[0]].geomType))return null;
    if(scope==='side' ? ids.length!==sides.length||!ids.every(id=>sides.includes(id)) : !ids.every(id=>caps.includes(id)))return null;
    if(sides.length===1&&!source.edges.map(hold).some(e=>e.geomType==='BEZIER_CURVE'||e.geomType==='BSPLINE_CURVE'))return null;
    if(source.solids.map(hold).length!==1)return null;
    const end=[];
    for(const id of caps){
      const f=faces[id], edges=f.edges.map(hold);
      if(f.wires.map(hold).length!==1||!edges.length||edges.some(e=>e.geomType!=='CIRCLE'))return null;
      const center=tuple(f.center),normal=tuple(f.normalAt());
      const radius=Math.sqrt(cad.measureArea(f)/Math.PI);
      if(!(radius>1e-6)||!close(edges.reduce((s,e)=>s+cad.measureLength(e),0),2*Math.PI*radius))return null;
      end.push({id,center,normal,radius});
    }
    const [a,b]=end,h=norm(delta(b.center,a.center)),axis=b.normal;
    if(!(h>1e-6)||norm(a.normal.map((v,i)=>v+axis[i]))>1e-8||
       norm(delta(b.center,a.center).map((v,i)=>v-axis[i]*h))>1e-7)return null;
    const r=a.radius,s=b.radius;
    const volume=Math.PI*h*(r*r+r*s+s*s)/3;
    if(!close(cad.measureVolume(source),volume)||
       !close(sides.reduce((sum,id)=>sum+cad.measureArea(faces[id]),0),Math.PI*(r+s)*Math.hypot(h,r-s)))return null;
    if(Math.abs(r-s)<1e-9)result=cad.makeCylinder(r,h,a.center,axis);
    else {
      const d=cross(axis,Math.abs(axis[1])<.9?[0,1,0]:[1,0,0]);
      const rim=p=>p.center.map((v,i)=>v+p.radius*d[i]/norm(d));
      const section=hold(cad.makePolygon([a.center,rim(a),rim(b),b.center]));
      result=cad.revolution(section,a.center,axis,360);
    }
    const mapped=result.faces.map(hold);
    if(mapped.length!==3||!close(cad.measureVolume(result),volume))return null;
    const faceIds=scope==='side'?[mapped.findIndex(f=>f.geomType===faces[sides[0]].geomType)]:
      ids.map(id=>mapped.findIndex(f=>f.geomType==='PLANE'&&norm(delta(tuple(f.center),end.find(e=>e.id===id).center))<1e-6));
    if(faceIds.includes(-1)||new Set(faceIds).size!==faceIds.length)return null;
    const shape=result;
    result=null;
    return {shape,faceIds};
  } finally {
    result?.delete();
    for(const item of owned.reverse())item.delete();
  }
}
