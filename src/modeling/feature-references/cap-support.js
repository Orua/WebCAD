import {contractHash} from '../../contracts/operation-schema.js';
import {staleTopology} from './geometry.js';

const prefix='cylinder-top-rim:';
const analytic=prefix+'analytic:';
const fitted=prefix+'fitted:';
const isAnalytic=role=>typeof role==='string'&&role.startsWith(analytic);

// A detached boundary has no adjacent faces. Recover its owner only when
// both the supporting cap and the extracted wire prove the same full circle.
function topRim(shape,cad,source,inputs,stock,feature){
  const boundary=feature.params.boundary;
  if(source?.op!=='faceBoundary'||source.refs.length!==1||source.placement||
     source.params.boundary!=='outer'||source.params.result!=='edges'||
     feature.refs.length!==1||boundary?.kind!=='edges'||boundary.edges.length!==1||
     boundary.edges[0].kind!=='G0'||boundary.edges[0].refIndex!==0||!shape?.wrapped)return;
  const id=source.refs[0],solid=inputs.get(id);
  if(stock?.op!=='cylinder'||stock.placement||!solid?.wrapped)return;
  const {radius,height}=stock.params;
  const oc=cad.getOC(),[hold,release]=cad.localGC();
  try{
    const faces=solid.faces.map(hold);
    if(faces.length!==3||faces.filter(f=>f.geomType==='CYLINDRE').length!==1)return;
    const caps=faces.filter(f=>f.geomType==='PLANE'&&hold(f.normalAt()).toTuple()[2]>1-1e-10);
    if(caps.length!==1||caps[0]!==faces[source.params.faceId]||caps[0].wires.map(hold).length!==1)return;
    const capEdges=caps[0].edges.map(hold),extracted=shape.edges.map(hold);
    if(capEdges.length!==1||extracted.length!==1)return;
    for(const edge of [capEdges[0],extracted[0]]){
      if(edge.geomType!=='CIRCLE'||!oc.BRep_Tool.IsClosed(edge.wrapped))return;
      const curve=hold(new oc.BRepAdaptor_Curve(edge.wrapped)),circle=hold(curve.Circle());
      const center=hold(circle.Location()),normal=hold(hold(circle.Axis()).Direction());
      if(!(Math.hypot(center.X(),center.Y(),center.Z()-height)<=1e-7&&
        Math.abs(circle.Radius()-radius)<=1e-7&&Math.abs(normal.Z())>1-1e-10&&
        Math.abs(curve.LastParameter()-curve.FirstParameter()-2*Math.PI)<=1e-9))return;
    }
    return contractHash([id,'outer','plane:2:max']);
  }finally{release();}
}

// The first creation has no stored selection yet. Repeat the same bounded
// proof in that case, including rebuilds which do not capture references.
// Pre-existing plates keep their fitted support type for downstream faces.
export function useExactCylinderCap(feature,history,inputs,cad){
  if(feature.topologyReferences)
    return isAnalytic(feature.topologyReferences.bindings[0]?.selection.anchors[0]?.role);
  if(feature.params.boundary?.kind!=='edges'||feature.refs.length!==1)return false;
  const source=history.find(f=>f.id===feature.refs[0]);
  if(source?.op!=='faceBoundary')return false;
  const stock=history.find(f=>f.id===source.refs[0]);
  return !!topRim(inputs.get(source.id),cad,source,inputs,stock,feature);
}

export function capBoundaryRoles(geometry,shape,cad,source,inputs,history,feature){
  const key=!geometry.faces.length&&geometry.edges.length===1&&geometry.edges[0].type==='CIRCLE'&&
    topRim(shape,cad,source,inputs,history?.get(source?.refs?.[0]),feature);
  const saved=feature.topologyReferences?.bindings[0]?.selection;
  const prior=saved?.anchors[0]?.role;
  // Upgrade an unmarked record only after the normal exact match succeeds.
  const role=key&&(saved&&!isAnalytic(prior)?fitted:analytic)+key;
  // An exact geometric hit cannot transfer a marked rim to a different
  // cylinder, to the opposite cap, or to an unproven source.
  if(typeof prior==='string'&&prior.startsWith(prefix)&&prior!==role)
    throw staleTopology('missing',{sourceFeatureId:feature.refs[0]});
  if(!role)return geometry;
  return {...geometry,edges:[{...geometry.edges[0],role}]};
}
