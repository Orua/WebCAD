import {contractHash} from '../../contracts/operation-schema.js';
import {staleTopology} from './geometry.js';

const prefix='gordon-sheet:';

// An interior guide can reshape the support without changing its four
// boundary edges. For a cut sheet, prove the outer wire separately: the
// hole is allowed to change size, but may not become an outer-edge notch.
function boundary(geometry,shape,cad){
  const [hold,release]=cad.localGC(),oc=cad.getOC();
  try{
    const [face]=shape.faces.map(hold);
    const outer=hold(oc.BRepTools.OuterWire(face.wrapped));
    const wires=face.wires.map(hold),edges=shape.edges.map(hold);
    if(!wires.every(w=>oc.BRep_Tool.IsClosed(w.wrapped)))return null;
    const outline=wires.find(w=>w.wrapped.IsSame(outer));
    if(!outline)return null;
    const keys=outline.edges.map(hold).map(edge=>{
      const i=edges.findIndex(e=>e.isSame(edge));
      return geometry.edges[i]?.exact;
    });
    return keys.length===4&&keys.every(Boolean)&&new Set(keys).size===4?keys.sort():null;
  }finally{release();}
}

function sheetRole(geometry,shape,cad,op,source,history){
  const [face]=geometry.faces;
  if(geometry.faces.length!==1||face.type!=='BSPLINE_SURFACE')return null;
  let support=source,cut=null;
  if(op==='surfaceTrim'){
    if(face.wireCount!==1)return null;
  }else{
    if(source?.op!=='surfaceTrim'||source.params.mode!=='cut'||face.wireCount!==2)return null;
    const [baseId,toolId]=source.refs;
    support=history.get(baseId);
    const tool=history.get(toolId);
    const cylinder=tool?.op==='transform'?history.get(tool.refs[0]):tool;
    if(cylinder?.op!=='cylinder')return null;
    cut=[source.id,baseId,toolId,cylinder.id];
  }
  if(support?.op!=='gordonSurface')return null;
  const {closedU,closedV,uEdges,vEdges}=support.params;
  if(closedU||closedV)return null;
  const outline=boundary(geometry,shape,cad);
  if(!outline)return null;
  return prefix+contractHash([support.id,support.refs,uEdges,vEdges,cut,face.orientation,outline,geometry.topologyGuard]);
}

export function sheetSupportRoles(geometry,shape,cad,feature,source,history){
  if(!['surfaceTrim','thickenFace','isoCurve'].includes(feature.op))return geometry;
  const role=sheetRole(geometry,shape,cad,feature.op,source,history);
  const saved=feature.topologyReferences?.bindings[0].selection.anchors[0].role;
  // Equivalent geometry from a replacement network or cutter is not the
  // same selection. Legacy records still have to match their exact face.
  if(typeof saved==='string'&&saved.startsWith(prefix)&&saved!==role)
    throw staleTopology('missing',{sourceFeatureId:source?.id,kind:'face'});
  return role?{...geometry,faces:[{...geometry.faces[0],role}]}:geometry;
}
