import {contractHash} from '../../contracts/operation-schema.js';
import {rotateVector,worldPoint} from '../../work-frame.js';
import {rigidCopyMatrix,rigidAlignmentMatrix,transformPoint} from '../../rigid-instance.js';
import {placedPathPattern} from '../organization/path-pattern-output.js';

const xyz=p=>p.map(x=>Math.round(x*1e5));
const tuple=p=>{try{return p.toTuple();}finally{p.delete();}};
const plus=(p,d,t)=>p.map((x,i)=>x+t*d[i]);
const times=(a,b)=>a.reduce((s,x,i)=>s+x*b[i],0);
const cross=(a,b)=>a.map((_,i)=>a[(i+1)%3]*b[(i+2)%3]-a[(i+2)%3]*b[(i+1)%3]);
const zero=[0,0,0];
const identity={point:v=>v,direction:v=>v};
const patterns=new Set(['linearPattern','circularPattern','pathPattern']);
const carriers=new Set(['transform','copy','mirror','union']);

// Only follow operations whose unchanged primitives can be checked against the
// actual intermediate BReps. A union can carry a pattern on *either* side.
export function patternLineage(source,history,seen=new Set()){
  if(!source||seen.has(source))return false;
  if(patterns.has(source.op))return true;
  seen.add(source);
  return carriers.has(source.op)&&source.refs.some(id=>patternLineage(history?.get(id),history,seen));
}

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

function transfers(source){
  const {op,params:p}=source,frame=source.placement?.frameSnapshot;
  const vector=v=>frame?rotateVector(frame.quaternion,v):v;
  const point=v=>frame?worldPoint(frame,v):v;
  if(patterns.has(op)){
    const count=p.count??3;
    return source.refs.length===1&&Number.isInteger(count)&&count>=2&&count<=100?instances(source,count):[];
  }
  if(op==='union')return [identity];
  if(op==='mirror'){
    if(p.variation||p.linkedOverrides)return [];
    const n=({XY:[0,0,1],XZ:[0,1,0],YZ:[1,0,0]})[p.plane??'XY'];
    if(!n)return [];
    const axis=vector(n),offset=times(axis,point(n.map(v=>v*(p.offsetMm??0))));
    return [{point:q=>plus(q,axis,2*(offset-times(axis,q))),direction:v=>plus(v,axis,-2*times(axis,v))}];
  }
  if(p.mode==='translate'){
    const delta=vector(p.delta);
    return [{point:q=>plus(q,delta,1),direction:identity.direction}];
  }
  if(p.mode==='rotate'){
    const axis=vector(p.axisVector),origin=point(p.pivot);
    return [rotation(axis.map(v=>v/Math.hypot(...axis)),p.angleDeg*Math.PI/180,origin,origin)];
  }
  // Non-rigid or unresolved placements cannot inherit a member by proximity.
  if(p.positionMode==='absolute')return [];
  const matrix=p.mode==='align'&&frame?rigidAlignmentMatrix(p,frame):rigidCopyMatrix(p);
  return matrix?[{point:q=>transformPoint(matrix,q),direction:v=>transformPoint(matrix,v,true)}]:[];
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

// Equal supporting circles alone do not prove that two trims form one rim.
// Require a shared pair of real vertices, opposite halves and a closed result.
function mergedRim(a,b,result,cad){
  if(!a||!b||!result||a.geomType!=='CIRCLE'||b.geomType!=='CIRCLE'||result.geomType!=='CIRCLE')return false;
  const owned=[],vertices=edge=>Array.from(cad.iterTopo(edge.wrapped,'vertex'),v=>{owned.push(v);return v;});
  try{
    const left=vertices(a),right=vertices(b);
    if(left.length!==2||right.length!==2||!left.every(v=>right.some(w=>v.IsSame(w)))||vertices(result).length!==1)return false;
    const distance=(p,q)=>Math.hypot(...plus(tuple(p),tuple(q),-1));
    const diameter=distance(a.startPoint,a.endPoint),half=Math.PI*diameter/2;
    return diameter>1e-6&&Math.abs(distance(a.pointAt(.5),b.pointAt(.5))-diameter)<1e-7&&
      Math.abs(cad.measureLength(a)-half)<1e-7&&Math.abs(cad.measureLength(b)-half)<1e-7&&
      Math.abs(cad.measureLength(result)-2*half)<1e-7;
  }finally{for(const v of owned)v.delete();}
}

// A fused pattern can merge two semicircles into one edge and can reorder
// faces. Match actual support geometry to copies of the original feature.
// A shared support with multiple possible owners is never an instance key.
export function patternRoles(geometry,shape,cad,source,inputs,history){
  if(!patternLineage(source,history))return geometry;
  const inherited=source.refs.some(id=>patternLineage(history?.get(id),history));
  // A new station can occupy the precise coordinates of a removed one.
  // Without a unique source primitive and station, even an exact hit is unsafe.
  const unproven=row=>inherited||source.op==='pathPattern'?{...row,role:null,exact:null}:row;
  const owned=[],hold=v=>{owned.push(v);return v;};
  function classify(kind,rows){
    const memo=new Map();
    // Match once per level, including fused results. A parent role contains the
    // inner member ID; the outer pattern appends its own index, never the
    // intermediate world coordinates. Unsupported or non-unique matches stay null.
    function derive(feature,result){
      if(memo.has(feature))return memo.get(feature);
      const items=result[kind].map(hold),actual=items.map(item=>descriptor(item,cad));
      const keys=actual.map(describe=>describe&&JSON.stringify(describe(identity)));
      const present=new Map(),index=new Map(),transforms=transfers(feature);
      keys.forEach((key,i)=>present.set(key,present.has(key)?null:items[i]));
      for(const id of feature.refs){
        const base=inputs?.get(id),parent=history?.get(id);
        if(!base?.wrapped)return {actual,roles:[]};
        const prior=patternLineage(parent,history)?derive(parent,base):null;
        const raw=prior?null:base[kind].map(hold);
        const prototypes=prior?.actual??raw.map(item=>descriptor(item,cad));
        const allowMerge=!prior&&kind==='edges'&&feature.op==='pathPattern'&&feature.params.outputMode==='fuse';
        prototypes.forEach((describe,j)=>{
          if(!describe)return;
          const primitive=prior?prior.roles[j]:contractHash(describe(identity));
          transforms.forEach((t,i)=>{
            const key=JSON.stringify(describe(t));
            if(!present.has(key))return;
            const role=primitive?'pattern:'+contractHash([feature.op,id,i,primitive]):null;
            const previous=index.get(key);
            if(!previous)index.set(key,{role,station:t,arc:allowMerge?raw[j]:null});
            else if(previous.role!==role)previous.role=null;
            else if(feature.op==='pathPattern'){
              if(!allowMerge||previous.station!==t||!mergedRim(previous.arc,raw[j],present.get(key),cad))previous.role=null;
              previous.arc=null; // A third contributor is always ambiguous.
            }
          });
        });
      }
      const roles=keys.map(key=>index.get(key)?.role),seen=new Set(),duplicates=new Set();
      for(const role of roles){
        if(seen.has(role))duplicates.add(role);
        seen.add(role);
      }
      const data={actual,roles:roles.map(r=>duplicates.has(r)?null:r)};
      memo.set(feature,data);
      return data;
    }
    const {roles}=derive(source,shape);
    return rows.map(row=>{
      const role=roles[row.id];
      if(!role)return unproven(row);
      // Legacy exact-only anchors do not prove which upstream member occupied
      // these coordinates. Do not silently promote one to a new inherited role.
      const exact=inherited&&row.exact?contractHash([row.exact,role]):row.exact;
      return {...row,exact,role,selectionGuard:contractHash([role,row.type,row.wireCount??row.supportKinds?.length])};
    });
  }
  try{
    const edges=classify('edges',geometry.edges);
    const mapped=classify('faces',geometry.faces);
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
