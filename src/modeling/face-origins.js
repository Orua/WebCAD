import {releaseNativeBoolean} from './io/native-boolean-lifetime.js';
import {refineHoleRims} from '../workbench/hole-rim.js';
import * as cad from 'replicad';
const dispose=v=>{try{v?.delete?.();}catch{}};
const pendingOrigins=new WeakMap();
const quantize=x=>typeof x==='number'?Math.round(x*1e7)/1e7:x;

function areaOf(face){
  // Same integration as cad.measureArea. Release the native properties now.
  const properties=cad.measureShapeSurfaceProperties(face);
  try{return properties.area;}finally{dispose(properties);}
}
function key(face,area){
  let center,box;
  try{
    center=face.center;box=face.boundingBox;
    return JSON.stringify([face.geomType,...center.toTuple(),area??areaOf(face),...box.bounds.flat()].map(quantize));
  }finally{dispose(center);dispose(box);}
}
function surfaceKinds(shape){
  const faces=shape.faces;
  try{return new Set(faces.map(f=>f.geomType));}
  finally{faces.forEach(dispose);}
}
function faceKeys(shape){
  const faces=shape.faces;
  try{return faces.map(face=>key(face));}finally{faces.forEach(dispose);}
}
function ensureOrigins(shape){
  const saved=pendingOrigins.get(shape);
  if(saved){
    const keys=faceKeys(shape);
    shape.faceOrigins=matchOrigins(keys,saved);
    pendingOrigins.delete(shape);
    return keys;
  }
}
function signaturesFor(shape,keys){
  return keys.map((key,i)=>({key,origin:shape.faceOrigins?.[i]??null}));
}
export function originSignatures(shape){
  return signaturesFor(shape,ensureOrigins(shape)??faceKeys(shape));
}
export function restoreFaceOrigins(shape,signatures,{defer=false}={}){
  if(defer){pendingOrigins.set(shape,signatures);return;}
  shape.faceOrigins=matchOrigins(faceKeys(shape),signatures);
  pendingOrigins.delete(shape);
}
function matchOrigins(keys,signatures){
  const map=new Map(),duplicates=new Set();for(const row of signatures||[]){if(map.has(row.key))duplicates.add(row.key);else map.set(row.key,row.origin);}
  const parsed=(signatures||[]).map(row=>({...row,values:JSON.parse(row.key)}));
  return keys.map(k=>{
    if(duplicates.has(k))return null;if(map.has(k))return map.get(k);
    // BRep serialization can round a surface centroid across the quantization
    // boundary. Surface-area integration also drifts after serialization (it
    // has squared length units). Require a unique match with 1 um coordinate
    // tolerance and 1 ppm area tolerance, never saved face ordering.
    const values=JSON.parse(k),matches=parsed.filter(row=>row.values.length===values.length&&row.values.every((v,i)=>typeof v==='number'?Math.abs(v-values[i])<=Math.max(1e-6,Math.abs(v)*(i===4?1e-6:1e-9)):v===values[i]));
    return matches.length===1?matches[0].origin:null;
  });
}

// A Replicad clone wraps the same oriented, located OCCT topology. Prove
// identity face by face, never infer it from ordinals across a BRep read.
// Equal signature keys require equal quantized area, so only ties need the
// full centroid / exact box to preserve the ambiguous-key rejection.
function copyIdenticalOrigins(source,target){
  if(!source.isEqual(target))return false;
  const faces=source.faces;
  let clones;
  try{
    clones=target.faces;
    if(faces.length!==clones.length||!faces.every((face,i)=>face.isEqual(clones[i])))return false;
    const groups=new Map(),areas=faces.map(areaOf);
    const labels=faces.map((_,i)=>{
      const area=JSON.stringify(quantize(areas[i]));
      if(!groups.has(area))groups.set(area,[]);
      groups.get(area).push(i);
      return source.faceOrigins[i]??null;
    });
    for(const indices of groups.values()){
      if(indices.length<2)continue;
      const first=new Map();
      for(const i of indices){
        const k=key(faces[i],areas[i]);
        if(first.has(k))labels[i]=labels[first.get(k)]=null;
        else first.set(k,i);
      }
    }
    target.faceOrigins=labels;
    pendingOrigins.delete(target);
    return true;
  }finally{faces.forEach(dispose);clones?.forEach(dispose);}
}
export function copyFaceOrigins(source,target){
  const keys=ensureOrigins(source);
  if(source.faceOrigins){
    if(!keys&&copyIdenticalOrigins(source,target))return target;
    const signatures=signaturesFor(source,keys??faceKeys(source));
    restoreFaceOrigins(target,signatures);
  }
  return target;
}
export function faceOriginIds(shape){
  ensureOrigins(shape);
  return [...new Set((shape.faceOrigins||[]).flatMap(row=>row?.featureIds||(row?.featureId?[row.featureId]:[])))];
}
export function initializeFaceOrigins(shape,feature){
  if(shape.geometryType==='mesh'||shape.faceOrigins||pendingOrigins.has(shape))return;
  const faces=shape.faces;try{shape.faceOrigins=faces.map(face=>({featureId:feature.id,role:face.geomType==='PLANE'?'cap':'side'}));}finally{faces.forEach(dispose);}
}
// This mapping exists only for the current BRep. Checkpoints store geometry
// signatures and semantic labels, never topology indices or OCCT pointers.
export function booleanFaceOrigins(inputs,result,builder,cutWalls){
  const faces=result.faces,labels=faces.map(()=>new Map()),oc=cad.getOC();
  const match=(raw,origin,fromWall)=>{
    for(let i=0;i<faces.length;i++)if(faces[i].wrapped.IsSame(raw)){
      if(fromWall)cutWalls.add(i);
      if(origin)for(const id of origin.featureIds||[origin.featureId])if(id)labels[i].set(id,origin.role||'side');
    }
  };
  try{
    for(const input of inputs){
      ensureOrigins(input);
      const originals=input.faces;
      try{originals.forEach((face,i)=>{
        const origin=input.faceOrigins?.[i];
        const fromWall=cutWalls&&input===inputs[1]&&face.geomType==='CYLINDRE';
        match(face.wrapped,origin,fromWall);
        for(const method of ['Modified','Generated']){
          const history=builder[method](face.wrapped);let copy;
          try{copy=new oc.NCollection_List_TopoDS_Shape(history);while(!copy.IsEmpty()){const item=copy.First();try{match(item,origin,fromWall);}finally{dispose(item);}copy.RemoveFirst();}}
          finally{dispose(copy);dispose(history);}
        }
      });}finally{originals.forEach(dispose);}
    }
    result.faceOrigins=labels.map(map=>map.size===1?{featureId:[...map.keys()][0],role:[...map.values()][0]}:map.size?{featureIds:[...map.keys()],role:'mixed'}:null);
    return result;
  }finally{faces.forEach(dispose);}
}
export const blendContext=shape=>{ensureOrigins(shape);return {sourceShape:shape,provenance:{faceOrigins:shape.faceOrigins,sourceRevision:'current-rebuild'}};};
// Keep legacy operand order and SimplifyResult settings for saved ordinal IDs.
// The two-shape OCCT constructor builds the fuse. Repeating Build recomputes
// intersections. Keep the original explicit Build for any non-clean result.
export function orderedFuseWithFaceOrigins(target,tool){
  const oc=cad.getOC();let builder;
  try{
    builder=new oc.BRepAlgoAPI_Fuse(target.wrapped,tool.wrapped);
    if(!builder.IsDone()||builder.HasErrors()||builder.HasWarnings())builder.Build();
    builder.SimplifyResult(true,true,.001);
    const result=cad.cast(builder.Shape());
    if(!cad.isShape3D(result)){dispose(result);throw new Error('Could not fuse as a 3d shape');}
    return booleanFaceOrigins([target,tool],result,builder);
  }finally{releaseNativeBoolean(builder);}
}
// A drill is one modeling feature, including all of its temporary cutters.
// Use cutter provenance to verify the aperture, then let the kernel label
// the result with the owning feature just as on an ordinary drilled block.
export function cutDrill(target,tool){
  return cutSolid(target,tool,true);
}
export function cutWithFaceOrigins(target,tool){
  return cutSolid(target,tool,false);
}
function cutSolid(target,tool,drilling){
  const oc=cad.getOC();let builder,args,tools,progress,result;
  try{
    const kinds=surfaceKinds(target);
    const splineSkin=kinds.has('OFFSET_SURFACE')&&kinds.has('BSPLINE_SURFACE');
    if(drilling&&!splineSkin)return target.cut(tool);
    const cutWalls=splineSkin?new Set():null;
    const revolutionOperands=kinds.has('REVOLUTION_SURFACE')||surfaceKinds(tool).has('REVOLUTION_SURFACE');
    builder=new oc.BRepAlgoAPI_Cut();args=new oc.NCollection_List_TopoDS_Shape();tools=new oc.NCollection_List_TopoDS_Shape();args.Append(target.wrapped);tools.Append(tool.wrapped);builder.SetArguments(args);builder.SetTools(tools);builder.SetNonDestructive(true);builder.SetRunParallel(false);
    progress=new oc.Message_ProgressRange();builder.Build(progress);if(!builder.IsDone()||builder.HasErrors())throw Object.assign(new Error('切除运算未完成，原模型保留'),{code:'GEOMETRY_INVALID'});
    // Same-domain unification can reverse the periodic trim of a revolved
    // face, including a face shared with a non-destructive input.
    if(!revolutionOperands)builder.SimplifyResult(true,true,1e-7);
    result=cad.cast(builder.Shape());
    booleanFaceOrigins([target,tool],result,builder,cutWalls);
    // A drill intersects both the spline skin and its offset. The default
    // Boolean check samples too sparsely to certify their two aperture rims.
    // Only refit walls proven to come from this cutter, on a detached copy.
    if(cutWalls&&(drilling||cutWalls.size)){
      const fixed=refineHoleRims(cad,result,{cutWalls});
      if(fixed){
        if(!drilling)fixed.shape.faceOrigins=fixed.sourceFaceIds.map(id=>result.faceOrigins[id]);
        fixed.shape.booleanReport={rimRefinement:fixed.report};
        return fixed.shape;
      }
    }
    if(drilling)delete result.faceOrigins;
    const output=result;result=null;return output;
  }finally{try{releaseNativeBoolean(builder);}finally{[result,progress,tools,args].forEach(dispose);}}
}
