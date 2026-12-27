import {measureDenseSeams} from '../../../geometry/freeform-core/dense-seams.js';
import {topologyDetails} from '../../rounding/topology.js';
import {need} from '../construction.js';
import {validShape} from '../exact-input.js';

const requireSeam=(ok,message)=>need(ok,message,'FREEFORM_TOLERANCE');

export function sewBridge(faces,ctx,cut){
  const {oc,cad,hold}=ctx;
  const builder=hold(new oc.BRepBuilderAPI_Sewing(cut?1e-5:1e-7,true,true,cut,false));
  faces.forEach(face=>builder.Add(face.wrapped));
  builder.Perform();
  const shape=hold(cad.cast(builder.SewedShape()));
  requireSeam(shape instanceof cad.Shell&&validShape(shape,oc)&&!builder.NbDeletedFaces()&&
    !builder.NbMultipleEdges()&&shape.faces.map(hold).length===faces.length,
    '边链未能缝成单一有效曲面，请检查缺口、重叠和短边。');
  return {shape,builder};
}

export function checkChainLimits(edges,limits){
  const maximum=key=>{
    const values=edges.map(e=>e[key]).filter(Number.isFinite);
    return values.length?Math.max(...values):null;
  };
  const sum=key=>edges.reduce((n,e)=>n+e[key],0);
  const reached=edges.length>0&&edges.every(e=>e.measurementComplete&&e.requestedSamples===51&&e.validSamples===51&&e.missingSamples===0&&
    Number.isFinite(e.maxGapMm)&&e.maxGapMm<=limits.gapMm&&
    (e.continuity==='G0'||Number.isFinite(e.maxAngleDeg)&&e.maxAngleDeg<=limits.angleDeg)&&
    (e.continuity!=='G2'||Number.isFinite(e.maxCurvatureDeltaPerMm)&&e.maxCurvatureDeltaPerMm<=limits.curvatureDeltaPerMm));
  return {method:'sewn-chain-pcurves',basis:'sampled',samplesPerEdge:51,edges,limits,reached,
    requestedSamples:sum('requestedSamples'),validSamples:sum('validSamples'),missingSamples:sum('missingSamples'),
    maxGapMm:maximum('maxGapMm'),maxAngleDeg:maximum('maxAngleDeg'),maxCurvatureDeltaPerMm:maximum('maxCurvatureDeltaPerMm')};
}

// Sewing may split an input edge many times. Identify its two incident
// faces through OCCT's history, never through the order of explorer results.
export function chainSeamQuality(plan,panels,toleranceMm,ctx){
  const {cad,oc,hold}=ctx;
  const identity=hold(new oc.gp_Trsf());
  const inputs=[plan.a.face,plan.b.face,...panels].map(face=>
    hold(cad.cast(hold(new oc.BRepBuilderAPI_Transform(face.wrapped,identity,true,false)).Shape())));
  const {shape,builder}=sewBridge(inputs,ctx,true);
  const faces=shape.faces.map(hold);
  const ids=inputs.map(f=>{
    const raw=builder.IsModified(f.wrapped)?hold(builder.Modified(f.wrapped)):f.wrapped;
    return faces.findIndex(x=>x.wrapped.IsSame(raw));
  });
  requireSeam(!ids.includes(-1)&&new Set(ids).size===ids.length,'无法唯一定位桥接后的支撑面或分段面。');
  const expected=new Map(),sides=[plan.a,plan.b];
  const key=(i,j)=>Math.min(i,j)+'/'+Math.max(i,j);
  const innerLevel=sides.map(s=>s.continuity).sort().at(-1);
  if(plan.a.closed)expected.set(key(2,panels.length+1),{continuity:innerLevel,segment:0,role:'internal'});
  for(const [i,segment] of plan.segments.entries()){
    for(const [side,{continuity}] of sides.entries()){
      expected.set(key(side,i+2),{continuity,source:segment.sources[side],segment:i,role:side?'sideB':'sideA'});
    }
    if(i)expected.set(key(i+1,i+2),{continuity:segment.feature?'G0':innerLevel,segment:i,role:segment.feature?'crease':'internal'});
  }
  const groups=new Map();
  for(const {edgeId,adjacentFaceIds} of topologyDetails(shape,{connectivityOnly:true})){
    if(adjacentFaceIds.length!==2)continue;
    const pair=key(...adjacentFaceIds.map(id=>ids.indexOf(id)));
    if(pair==='0/1')continue;
    const spec=expected.get(pair);
    requireSeam(spec,'发现未请求的相邻分段或接缝。');
    const group=groups.get(spec.continuity)??new Map();
    group.set(edgeId,spec);groups.set(spec.continuity,group);
    expected.delete(pair);
  }
  requireSeam(!expected.size,'边链各段未全部缝合，无法确认接续等级。');
  const edges=[];
  for(const [continuity,group] of groups){
    const measured=measureDenseSeams(shape,cad,{edgeIds:[...group.keys()],continuity,samples:51});
    for(const row of measured.edges)edges.push({...row,...group.get(row.edgeId)});
  }
  const report=checkChainLimits(edges,{gapMm:Math.min(.001,toleranceMm),angleDeg:.1,curvatureDeltaPerMm:.001});
  if(!report.reached)throw Object.assign(new Error('边链接缝缺样或超出指定接续等级，已保留来源。'),
    {code:'FREEFORM_TOLERANCE',report});
  return report;
}
