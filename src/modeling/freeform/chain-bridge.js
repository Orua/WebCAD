import {makeSurface} from '../../workbench/bspline-solid.js';
import {interpolateStations} from '../../uniform-surface-grid.js';
import {cross,distance,dot,fail,norm,scope,sub,tuple,unit,validShape} from './exact-input.js';
import {faceOf,samples} from './construction.js';
import {quintic} from './variable-bridge.js';
import {prepareBridgeChains} from './chain-prepare.js';
import {chainSeamQuality,sewBridge} from './continuity/chain-seams.js';

// Keep the analytic support for a pure axial continuation. The arc may
// start midway along a source edge when the two rings have different cuts.
function axialPatch(segment,{oc,cad,hold}){
  const middle=segment.at(.5);
  if(!middle.every(({part})=>part.edge.geomType==='CIRCLE'&&part.face.geomType==='CYLINDRE'))return;
  const delta=sub(middle[1].point,middle[0].point);
  for(const {part} of middle){
    const support=hold(new oc.BRepAdaptor_Surface(part.face.wrapped,false));
    const axis=hold(hold(support.Cylinder()).Axis());
    if(norm(cross(delta,tuple(hold(axis.Direction()))))>1e-8)return;
  }
  const points=[];
  for(const t of [0,.25,.5,.75,1]){
    const [a,b]=segment.at(t);
    if(distance(sub(b.point,a.point),delta)>1e-8)return;
    points.push(a.point);
  }
  const edge=hold(cad.makeThreePointArc(points[0],points[2],points[4]));
  const prism=hold(new oc.BRepPrimAPI_MakePrism(edge.wrapped,hold(new oc.gp_Vec(...delta)),true,true));
  if(!prism.IsDone())fail('FREEFORM_BRIDGE','无法延拓柱面分段。');
  const face=hold(cad.cast(prism.Shape()));
  if(!(face instanceof cad.Face)||!validShape(face,oc))fail('FREEFORM_BRIDGE','柱面分段无效。');
  return face;
}

function patch(segment,tension,jet,ctx){
  const {oc,cad,hold}=ctx;
  if(tension===1){
    const cylinder=axialPatch(segment,ctx);
    if(cylinder)return cylinder;
  }
  const rows=samples(33,i=>{
    const [a,b]=segment.at(i/32),chord=sub(b.point,a.point);
    const local=scope();
    try{
      const [A,B]=[a,b].map(({part,t})=>jet(part,t,chord,tension,oc,local.hold));
      return quintic(a.point,b.point,A,B).flat();
    }finally{local.close();}
  });
  const net=interpolateStations(rows);
  const poles=net.values.map(row=>samples(6,i=>row.slice(3*i,3*i+3)));
  const surface=hold(makeSurface(cad,{poles,uDegree:net.degree,uKnotUnique:net.knots,uMult:net.multiplicities,
    vDegree:5,vKnotUnique:[0,1],vMult:[6,6]}));
  const p=hold(new oc.gp_Pnt()),du=hold(new oc.gp_Vec()),dv=hold(new oc.gp_Vec());
  // A nonzero Jacobian at the rails alone cannot rule out an interior fold.
  for(let i=0;i<=50;i++){
    const [a,b]=segment.at(i/50),chord=sub(b.point,a.point);
    let previous;
    for(let j=0;j<=20;j++){
      surface.D1(i/50,j/20,p,du,dv);
      const u=tuple(du),v=tuple(dv),axis=cross(u,v),normal=unit(axis);
      if(!normal||!(norm(axis)>1e-8*norm(u)*norm(v)&&dot(v,chord)>1e-9*dot(chord,chord))||
        previous&&dot(normal,previous)<=0)fail('FREEFORM_BRIDGE','过渡截面退化或扭转，请核对选边与接入方向。');
      previous=normal;
    }
  }
  return faceOf(surface,ctx);
}

export function buildChainBridge(sources,params,cad,jet){
  if(params.match!==undefined||params.sectionBlend!==undefined||params.sharedTrim!==undefined)
    fail('FREEFORM_BRIDGE','边链过渡不能同时指定匹配、单向圆收或共边退让。');
  const {hold,close}=scope(),ctx={cad,hold,oc:cad.getOC()};
  try{
    const plan=prepareBridgeChains(sources,params,ctx);
    const tension=params.tension??.6;
    const panels=plan.segments.map(segment=>patch(segment,tension,jet,ctx));
    const shape=panels.length===1?panels[0]:sewBridge(panels,ctx,false).shape;
    const seamQuality=chainSeamQuality(plan,panels,params.toleranceMm??.01,ctx);
    const result=shape.clone();
    result.freeformReport={kind:'chain-bridge',output:'surface',closed:plan.a.closed,pairing:plan.pairing,phase:plan.phase,
      tension,segmentCount:panels.length,segments:plan.segments.map(({start,end,feature,sources})=>({start,end,feature,sources})),
      sides:[plan.a,plan.b].map(({lengthMm,edges,continuity})=>({lengthMm,edgeIds:edges.map(e=>e.source.edgeId),continuity})),
      seamQuality,areaMm2:cad.measureArea(shape)};
    return result;
  }finally{close();}
}
