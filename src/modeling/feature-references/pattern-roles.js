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
const localMachining=new Set(['hole','faceHole','multiPocket','multiHole','slot','holeWizard']);
const subtractive=new Set(['cut',...localMachining]);
const carriers=new Set(['transform','copy','mirror','union',...subtractive]);
export const isPatternSource=op=>patterns.has(op)||carriers.has(op)||op==='box'||op==='sketchProfile'||op==='profileExtrude';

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
  if(op==='union'||subtractive.has(op))return [identity];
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

const lineSupport=(a,b)=>['line',[xyz(a),xyz(b)].sort()];

function descriptor(item,cad){
  if(item.geomType==='PLANE'){
    const center=tuple(item.center),normal=tuple(item.normalAt()),area=Math.round(cad.measureArea(item)*1e5);
    return t=>['plane',xyz(t.point(center)),xyz(t.direction(normal)),area];
  }
  if(item.geomType==='LINE'){
    const a=tuple(item.startPoint),b=tuple(item.endPoint);
    return t=>lineSupport(t.point(a),t.point(b));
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

// An extruded sketch line can move or change length without changing its ID.
// Check the named segment against the actual sketch first. The caller also
// checks the resulting rim against the extrude and each intervening BRep.
function profileLineNames(feature,history,inputs,hold){
  const names=new Map(),p=feature.params,id=feature.refs[0],sketch=history.get(id),shape=inputs.get(id);
  if(feature.refs.length!==1||feature.placement||p.operation!=='newBody'||p.extent!=='distance'||
     sketch?.op!=='sketchProfile'||sketch.placement||!shape?.wrapped||sketch.params.regions?.length!==1)return names;
  const {entities,loops,regions:[region]}=sketch.params;
  const lines=new Map(entities.filter(e=>e.type==='line'&&e.id).map(e=>[e.id,e]));
  if(!lines.size)return names;
  const supports=new Map();
  for(const edge of shape.edges.map(hold)){
    if(edge.geomType!=='LINE')continue;
    const key=JSON.stringify(lineSupport(tuple(edge.startPoint),tuple(edge.endPoint)));
    supports.set(key,(supports.get(key)??0)+1);
  }
  for(const loop of loops){
    if(loop.id!==region.outerLoopId&&!region.holeLoopIds?.includes(loop.id))continue;
    for(const {entityId} of loop.edges){
      const line=lines.get(entityId);
      if(!line)continue;
      const key=z=>JSON.stringify(lineSupport([...line.startMm,z],[...line.endMm,z]));
      if(supports.get(key(0))!==1)continue;
      for(const [side,z] of [['start',0],['end',p.direction*p.distanceMm]]){
        const k=key(z);
        names.set(k,names.has(k)?null:contractHash(['profile-line',id,region.id,loop.id,entityId,side]));
      }
    }
  }
  return names;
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

// Fusing a lug into a hub shortens its original straight edge. The hub
// endpoint and outgoing direction identify the trim, but do not identify
// the station. Prove that only one placed seed contains the whole trim.
function trimmedHubOwner(source,history,inputs,hold){
  if(source.op!=='union'||source.refs.length!==2)return;
  const parts=source.refs.map(id=>history.get(id));
  const array=parts.find(p=>p?.op==='circularPattern');
  const hub=parts.find(p=>p?.op==='cylinder');
  if(!array||!hub||array.params.outputMode!=='compound')return;
  const seed=inputs.get(array.refs[0]);
  if(!seed?.wrapped)return;
  const lines=seed.edges.map(hold).filter(e=>e.geomType==='LINE').map(e=>[tuple(e.startPoint),tuple(e.endPoint)]);
  const placed=transfers(array).flatMap((t,index)=>lines.map(([a,b])=>{
    const start=t.point(a),delta=plus(t.point(b),start,-1),length=Math.hypot(...delta);
    return {index,start,delta,length};
  }));
  return (row,edge)=>{
    const ends=[tuple(edge.startPoint),tuple(edge.endPoint)];
    const matches=placed.filter(({start,delta,length})=>length>1e-7&&ends.every(p=>{
      const d=plus(p,start,-1),s=times(d,delta)/length;
      return s>=-1e-7&&s<=length+1e-7&&Math.hypot(...cross(d,delta))<=length*1e-7;
    }));
    if(matches.length===1)return 'pattern:'+contractHash([hub.id,array.id,array.refs[0],matches[0].index,row.role]);
  };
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
    function derive(feature,result,seed=false){
      if(memo.has(feature))return memo.get(feature);
      const items=result[kind].map(hold),actual=items.map(item=>descriptor(item,cad));
      const keys=actual.map(describe=>describe&&JSON.stringify(describe(identity)));
      const present=new Map(),index=new Map();
      keys.forEach((key,i)=>present.set(key,present.has(key)?null:items[i]));
      if(seed&&feature.op==='box'){
        // The unplaced box has one material face for each signed normal.
        // A height edit moves its cap; a radial transform moves the seed.
        // At every transfer below still match the *actual* placed faces.
        const normals=actual.map(describe=>describe?.(identity)?.[2]);
        const ok=!feature.placement&&items.length===6&&items.every(e=>e.geomType==='PLANE')&&
          new Set(normals.map(n=>JSON.stringify(n))).size===6;
        const data={items,actual,roles:normals.map(n=>ok?contractHash(['box-plane',n]):undefined)};
        memo.set(feature,data);
        return data;
      }
      if(seed&&feature.op==='profileExtrude'){
        const names=profileLineNames(feature,history,inputs,hold);
        const data={items,actual,roles:keys.map(key=>names.has(key)&&!present.get(key)?null:names.get(key))};
        memo.set(feature,data);
        return data;
      }
      const transforms=transfers(feature);
      // An intervening cut can carry unchanged rims of the original stock.
      // Its tools remove material; they cannot confer a stock member ID on
      // newly generated edges just because their coordinates coincide.
      const refs=subtractive.has(feature.op)?feature.refs.slice(0,1):feature.refs;
      for(const id of refs){
        const base=inputs?.get(id),parent=history?.get(id);
        if(!base?.wrapped)return {items,actual,roles:keys.map(()=>null)};
        const patterned=patternLineage(parent,history);
        const rigid=carriers.has(parent?.op)&&!subtractive.has(parent.op);
        const traceSeed=kind==='edges'?(seed||feature.op==='pathPattern')&&(parent?.op==='profileExtrude'||rigid):
          !patterned&&(parent?.op==='box'||rigid);
        const prior=patterned||traceSeed?derive(parent,base,!patterned):null;
        const raw=prior?.items??base[kind].map(hold);
        const prototypes=prior?.actual??raw.map(item=>descriptor(item,cad));
        const allowMerge=!patterned&&kind==='edges'&&feature.op==='pathPattern'&&feature.params.outputMode==='fuse';
        prototypes.forEach((describe,j)=>{
          if(!describe||(seed&&kind==='edges'&&raw[j].geomType!=='LINE'))return;
          // Undefined means an ordinary, unnamed seed primitive. Null marks a
          // conflict and must never be promoted back into a coordinate key.
          let primitive=prior?.roles[j];
          if(!seed&&!patterned&&primitive===undefined)primitive=contractHash(describe(identity));
          transforms.forEach((t,i)=>{
            const key=JSON.stringify(describe(t));
            if(!present.has(key))return;
            const role=primitive?'pattern:'+contractHash([feature.op,id,i,primitive]):primitive;
            const previous=index.get(key);
            if(!previous)index.set(key,{role,station:t,arc:allowMerge?raw[j]:null});
            else if(seed||previous.role!==role)previous.role=null;
            else if(feature.op==='pathPattern'){
              if(!allowMerge||previous.station!==t||!mergedRim(previous.arc,raw[j],present.get(key),cad))previous.role=null;
              previous.arc=null; // A third contributor is always ambiguous.
            }
          });
        });
      }
      // A new pocket or bore on the array is owned by the machining
      // operation, never by a nearby station. Only assign a fresh identity
      // to a unique edge absent from the incoming stock. Do not promote
      // ambiguous input edges or match across a change of machining recipe.
      if(kind==='edges'&&localMachining.has(feature.op)&&refs.length===1){
        const recipe=contractHash([feature.op,refs[0],feature.params,feature.placement??null]);
        for(const [key,item] of present){
          if(key&&item&&!index.has(key))
            index.set(key,{role:'pattern:'+contractHash(['machined',recipe,key])});
        }
      }
      const roles=keys.map(key=>index.get(key)?.role),seen=new Set(),duplicates=new Set();
      for(const role of roles){
        if(!role)continue;
        if(seen.has(role))duplicates.add(role);
        seen.add(role);
      }
      const data={items,actual,roles:roles.map(r=>duplicates.has(r)?null:r)};
      memo.set(feature,data);
      return data;
    }
    const {roles,items}=derive(source,shape);
    const hubOwner=kind==='edges'&&rows.some(r=>r.role?.startsWith('["hub-line",'))?
      trimmedHubOwner(source,history,inputs,hold):null;
    return rows.map(row=>{
      const role=hubOwner&&row.role?.startsWith('["hub-line",')?hubOwner(row,items[row.id]):roles[row.id];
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
