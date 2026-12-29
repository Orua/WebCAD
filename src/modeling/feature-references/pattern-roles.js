import {contractHash} from '../../contracts/operation-schema.js';
import {rotateVector,worldPoint} from '../../work-frame.js';
import {placedPathPattern} from '../organization/path-pattern-output.js';

const xyz=p=>p.map(x=>Math.round(x*1e5));
const tuple=p=>{try{return p.toTuple();}finally{p.delete();}};
const plus=(p,d,t)=>p.map((x,i)=>x+t*d[i]);
const times=(a,b)=>a.reduce((s,x,i)=>s+x*b[i],0);
const cross=(a,b)=>a.map((_,i)=>a[(i+1)%3]*b[(i+2)%3]-a[(i+2)%3]*b[(i+1)%3]);
const zero=[0,0,0];

function rotation(axis,theta,origin,destination){
  const c=Math.cos(theta),s=Math.sin(theta);
  const direction=v=>plus(plus(plus(zero,v,c),cross(axis,v),s),axis,(1-c)*times(axis,v));
  return {direction,point:q=>plus(direction(plus(q,origin,-1)),destination,1)};
}

function instances(source,count){
  const p=source.params,frame=source.placement?.frameSnapshot;
  const vector=v=>frame?rotateVector(frame.quaternion,v):v;
  if(source.op==='linearPattern'){
    const d=vector([p.dx??0,p.dy??0,p.dz??0]);
    return Array.from({length:count},(_,i)=>({point:q=>plus(q,d,i),direction:v=>v}));
  }
  if(source.op==='pathPattern'){
    const {axis,report:{stations}}=placedPathPattern(p,frame);
    const origin=stations[0].pointMm;
    return stations.map(({pointMm,angleDeg})=>rotation(axis??zero,angleDeg*Math.PI/180,origin,pointMm));
  }
  const axis=vector(({X:[1,0,0],Y:[0,1,0],Z:[0,0,1]})[p.axis??'Z']);
  const center=[p.cx??0,p.cy??0,p.cz??0],origin=frame?worldPoint(frame,center):center;
  const sweep=p.angle??360;
  return Array.from({length:count},(_,i)=>rotation(axis,i*sweep*Math.PI/(180*(sweep===360?count:count-1)),origin,origin));
}

function descriptor(item,cad){
  if(item.geomType==='PLANE'){
    const center=tuple(item.center),normal=tuple(item.normalAt()),area=Math.round(cad.measureArea(item)*1e5);
    return t=>['plane',xyz(t.point(center)),xyz(t.direction(normal)),area];
  }
  if(item.geomType==='LINE'){
    const a=tuple(item.startPoint),b=tuple(item.endPoint);
    return t=>['line',[xyz(t.point(a)),xyz(t.point(b))].sort()];
  }
  if(item.geomType!=='CIRCLE')return null;
  const owned=[],hold=v=>{owned.push(v);return v;};
  try{
    const curve=hold(new (cad.getOC().BRepAdaptor_Curve)(item.wrapped)),circle=hold(curve.Circle());
    const origin=hold(circle.Location()),axis=hold(hold(circle.Axis()).Direction());
    const center=[origin.X(),origin.Y(),origin.Z()],normal=[axis.X(),axis.Y(),axis.Z()];
    const radius=Math.round(circle.Radius()*1e5);
    return t=>{
      const n=xyz(t.direction(normal)),sign=n.find(x=>x!==0)<0?-1:1;
      return ['circle',xyz(t.point(center)),n.map(x=>sign*x),radius];
    };
  }finally{for(const v of owned.reverse())v.delete();}
}

// A fused pattern can merge two semicircles into one edge and can reorder
// faces. Match actual support geometry to copies of the original feature.
// A shared support with multiple possible owners is never an instance key.
export function patternRoles(geometry,shape,cad,source,inputs){
  if(!['linearPattern','circularPattern','pathPattern'].includes(source?.op)||source.refs?.length!==1)return geometry;
  // A new station can occupy the precise coordinates of a removed one.
  // Without a unique source primitive and station, even an exact hit is unsafe.
  const path=source.op==='pathPattern';
  const unproven=row=>path?{...row,role:null,exact:null}:row;
  const base=inputs?.get(source.refs[0]);
  if(!base?.wrapped)return path?{...geometry,edges:geometry.edges.map(unproven),faces:geometry.faces.map(unproven)}:geometry;
  const count=source.params.count??3;
  if(!Number.isInteger(count)||count<2||count>100)return geometry;
  const transforms=instances(source,count);
  const owned=[],hold=v=>{owned.push(v);return v;};
  const identity={point:v=>v,direction:v=>v};
  function classify(prototypes,actual,rows){
    const index=new Map();
    const keys=actual.map(item=>descriptor(item,cad)).map(describe=>describe&&JSON.stringify(describe(identity)));
    const present=new Set(keys);
    for(const item of prototypes){
      const describe=descriptor(item,cad);
      if(!describe)continue;
      const primitive=contractHash(describe(identity));
      transforms.forEach((t,i)=>{
        const key=JSON.stringify(describe(t));
        if(!present.has(key))return;
        const role='pattern:'+contractHash([source.op,source.refs[0],i,primitive]);
        if(!index.has(key))index.set(key,role);
        else if(path||index.get(key)!==role)index.set(key,null);
      });
    }
    const tagged=rows.map(row=>{
      const role=index.get(keys[row.id]);
      if(!role)return unproven(row);
      return {...row,role,selectionGuard:contractHash([role,row.type,row.wireCount??row.supportKinds?.length])};
    });
    const seen=new Set(),duplicates=new Set();
    for(const {role} of tagged){
      if(!role?.startsWith('pattern:'))continue;
      if(seen.has(role))duplicates.add(role);
      seen.add(role);
    }
    return tagged.map((row,i)=>duplicates.has(row.role)?unproven(rows[i]):row);
  }
  try{
    const edges=classify(base.edges.map(hold),shape.edges.map(hold),geometry.edges);
    const mapped=classify(base.faces.map(hold),shape.faces.map(hold),geometry.faces);
    const faces=mapped.map(face=>{
      // One merged plane can support every rim in a through-hole array.
      // It belongs to the array as a whole, not to an individual copy.
      if(source.params.outputMode!=='fuse'||!face.extreme||face.wireCount<2||
         !face.role?.startsWith('plane:')||mapped.filter(f=>f.role===face.role).length!==1)return face;
      const offset=Math.round(times(face.normal,face.center)*1e5);
      return {...face,selectionGuard:contractHash(['pattern-plane',source.refs[0],face.role,offset,face.wireCount])};
    });
    return {...geometry,edges,faces};
  }finally{for(const item of owned.reverse())item.delete();}
}
