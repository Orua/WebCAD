import {buildSectionBlend} from './section-blend.js';
import {buildChainBridge} from './chain-bridge.js';
import {buildSharedEdgeBridge} from './shared-edge-bridge.js';
import {matchSurface} from './continuity/surface-match.js';
import {bridgeSeamQuality} from './continuity/bridge-seams.js';
import {buildSurfaceFill} from '../manufacturing/surface-fill.js';
import {add,cross,curveReader,distance,dot,fail,joinMm,readShape,scale,scope,sub,tuple,unit,validShape} from './exact-input.js';

export function connectorJet(item,fraction,chord,tension,oc,hold) {
  const {face,edge,continuity}=item, width=Math.hypot(...chord);
  if (continuity==='G0') return {d:scale(chord,tension),dd:[0,0,0]};
  const uvCurve=hold(new oc.BRepAdaptor_Curve2d(edge.wrapped,face.wrapped));
  const uv=hold(new oc.gp_Pnt2d()), p=hold(new oc.gp_Pnt());
  const u=hold(new oc.gp_Vec()), v=hold(new oc.gp_Vec());
  const uu=hold(new oc.gp_Vec()), vv=hold(new oc.gp_Vec()), uvDerivative=hold(new oc.gp_Vec());
  const support=hold(new oc.BRepAdaptor_Surface(face.wrapped,false));
  uvCurve.D0(uvCurve.FirstParameter()+(uvCurve.LastParameter()-uvCurve.FirstParameter())*Number(fraction),uv);
  if(continuity==='G2') support.D2(uv.X(),uv.Y(),p,u,v,uu,vv,uvDerivative);
  else support.D1(uv.X(),uv.Y(),p,u,v);
  const a=tuple(u), b=tuple(v), crossAB=cross(a,b), n=unit(crossAB);
  if (!n) fail('FREEFORM_BRIDGE','邻面边端切平面退化，无法设定连续性。');
  const direction=unit(sub(chord,scale(n,dot(chord,n))));
  if (!direction) fail('FREEFORM_BRIDGE','接边方向几乎垂直邻面，请检查两边配对或降低接续条件。');
  const d=scale(direction,width*tension);
  if (continuity!=='G2') return {d,dd:[0,0,0],n};
  const denom=dot(crossAB,crossAB);
  const du=dot(cross(d,b),crossAB)/denom, dv=dot(cross(a,d),crossAB)/denom;
  const second=add(add(scale(tuple(uu),du*du),scale(tuple(vv),dv*dv)),scale(tuple(uvDerivative),2*du*dv));
  return {d,dd:scale(n,dot(second,n)),n};
}

// Matching circular arcs on one cylinder have an analytic continuation.
// A general filling solver can drift off the cylinder on long arcs. Only
// use the prism when the requested pairing is a pure axial translation.
function cylindricalBridge(inputs,reverse,toleranceMm,ctx){
  const {oc,cad,hold}=ctx,[a,b]=inputs;
  if(!inputs.every(x=>x.edge.geomType==='CIRCLE'&&x.face.geomType==='CYLINDRE'&&x.continuity!=='G0'))return;
  const delta=sub(b.curve.at(reverse?1:0),a.curve.at(0)),span=Math.hypot(...delta);
  if(span<=joinMm)return;
  const limit=Math.min(1e-7,toleranceMm);
  for(const side of inputs){
    const surface=hold(new oc.BRepAdaptor_Surface(side.face.wrapped,false));
    const cylinder=hold(surface.Cylinder()),axis=hold(cylinder.Axis()),dir=tuple(hold(axis.Direction()));
    if(Math.hypot(...cross(delta,dir))>limit)return;
  }
  for(let i=0;i<=8;i++){
    const t=i/8;
    if(distance(add(a.curve.at(t),delta),b.curve.at(reverse?1-t:t))>limit)return;
  }
  const prism=hold(new oc.BRepPrimAPI_MakePrism(a.edge.wrapped,hold(new oc.gp_Vec(...delta)),true,true));
  if(!prism.IsDone())return;
  const face=hold(cad.cast(prism.Shape()));
  if(!(face instanceof cad.Face)||!validShape(face,oc)||Math.abs(cad.measureArea(face)-a.edge.length*span)>Math.max(1e-7,a.edge.length*span*1e-8))return;
  const sides=inputs.map(({edge,face,curve,continuity,refIndex,edgeId,faceId})=>
    ({edge,face,reader:curve,continuity,source:{refIndex,faceId,edgeId}}));
  const quality=bridgeSeamQuality(face,sides,41,{gapMm:toleranceMm,angleDeg:.01*180/Math.PI,curvatureDeltaPerMm:.1},ctx);
  if(!quality.reached)return;
  const out=face.clone();
  out.surfaceFillReport={method:'axial-cylinder',boundaryEdgeCount:4,pointCount:0,guideCount:0,
    g1EdgeCount:sides.filter(s=>s.continuity==='G1').length,g2EdgeCount:sides.filter(s=>s.continuity==='G2').length,
    toleranceMm,boundaryDeviationMm:quality.maxGapMm,maxNormalAngleDeg:quality.maxAngleDeg,
    curvatureErrorPerMm:quality.maxCurvatureDeltaPerMm,output:'surface'};
  out.freeformReport={...out.surfaceFillReport,pairing:reverse?'reverse':'direct',tension:1,seamQuality:quality};
  return out;
}

export function buildSurfaceBridge(sources,params,cad) {
  if(params.a?.edgeIds!==undefined||params.b?.edgeIds!==undefined)
    return buildChainBridge(sources,params,cad,connectorJet);
  if(params.pairing==='auto')fail('FREEFORM_BRIDGE','自动配对仅用于边链，请将边号放入 edgeIds。');
  if(params.sectionBlend&&(params.match!==undefined||params.sharedTrim!==undefined))
    fail('FREEFORM_BRIDGE','单向圆收不能同时匹配或退让。');
  if(params.match!==undefined)return matchSurface(sources,params,cad);
  if(params.sharedTrim)return buildSharedEdgeBridge(sources,params,cad);
  const {hold,close}=scope(), oc=cad.getOC(), cache=new Map();
  try {
    const inputs=[params.a,params.b].map(item=>{
      const edge=readShape(sources,item,'edges',hold,cache), face=readShape(sources,item,'faces',hold,cache);
      if (!face.edges.map(hold).some(other=>other.wrapped.IsSame(edge.wrapped))) {
        fail('FREEFORM_BRIDGE','过渡边必须属于所选邻面。');
      }
      const curve=curveReader(edge,oc,hold);
      if(distance(curve.at(0),curve.at(1))<=joinMm)fail('FREEFORM_BRIDGE','双边过渡须选择两条开放边。');
      return {...item,edge,face,curve};
    });
    if(params.sectionBlend)return buildSectionBlend(inputs,params,cad,oc,hold);
    const [a,b]=inputs, reverse=params.pairing==='reverse', tension=params.tension??.6;
    if(tension===1){
      const exact=cylindricalBridge(inputs,reverse,params.toleranceMm??.01,{oc,cad,hold});
      if(exact)return exact;
    }
    const connectors=[false,true].map(end=>{
      const other=reverse?!end:end, p=a.curve.at(Number(end)), q=b.curve.at(Number(other)), chord=sub(q,p);
      if(distance(p,q)<=joinMm)fail('FREEFORM_BRIDGE','两边端点重合，请给过渡面留出跨度。');
      const A=connectorJet(a,end,chord,tension,oc,hold), B=connectorJet(b,other,chord,tension,oc,hold);
      const p1=add(p,scale(A.d,.2)), p2=add(add(p,scale(A.d,.4)),scale(A.dd,.05));
      const q1=sub(q,scale(B.d,.2)), q2=add(sub(q,scale(B.d,.4)),scale(B.dd,.05));
      return hold(cad.makeBezierCurve([p,p1,p2,q2,q1,q]));
    });
    const refs=[...new Set([a.refIndex,b.refIndex])], localRefs=refs.map(index=>sources[index]);
    const bounds=inputs.map(item=>({kind:item.continuity,refIndex:refs.indexOf(item.refIndex),edgeId:item.edgeId,
      ...(item.continuity==='G0'?{}:{supportFaceId:item.faceId})}));
    localRefs.push(...connectors);
    const face=buildSurfaceFill(localRefs,{boundary:{kind:'edges',edges:[...bounds,
      ...connectors.map((_,i)=>({kind:'G0',refIndex:refs.length+i,edgeId:0}))]},
      toleranceMm:params.toleranceMm,output:{kind:'surface'}},cad);
    try{
      const sides=inputs.map(({edge,face,curve,continuity,refIndex,edgeId,faceId})=>
        ({edge,face,reader:curve,continuity,source:{refIndex,faceId,edgeId}}));
      const seamQuality=bridgeSeamQuality(face,sides,41,{gapMm:face.surfaceFillReport.toleranceMm,
        angleDeg:.01*180/Math.PI,curvatureDeltaPerMm:.1},{oc,cad,hold});
      face.freeformReport={...face.surfaceFillReport,pairing:params.pairing,tension,seamQuality};
      return face;
    }catch(error){face.delete();throw error;}
  } finally {close();}
}
