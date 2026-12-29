import {cross,norm,tuple} from './exact-input.js';
import {edgeOf,need,samples} from './construction.js';

// Include the crossings and the interiors of short guide intervals.
function regularity(surface,uStations,vStations,{oc,hold}){
  const p=hold(new oc.gp_Pnt()),du=hold(new oc.gp_Vec()),dv=hold(new oc.gp_Vec());
  const locations=axis=>[...new Set([...samples(33,i=>axis.at(-1)*i/32),...axis,
    ...axis.slice(1).map((t,i)=>(axis[i]+t)/2)])];
  const u=locations(uStations),v=locations(vStations);
  let minNormalizedJacobian=Infinity;
  for(const s of u)for(const t of v){
    surface.D1(s,t,p,du,dv);
    const a=tuple(du),b=tuple(dv),su=norm(a),sv=norm(b);
    const ratio=su>1e-12&&sv>1e-12?norm(cross(a,b))/(su*sv):0;
    need(Number.isFinite(ratio)&&ratio>1e-10,'Gordon 曲面在采样位置退化，请检查两组导线。','FREEFORM_NETWORK');
    minNormalizedJacobian=Math.min(minNormalizedJacobian,ratio);
  }
  return {minNormalizedJacobian,jacobianSamples:u.length*v.length};
}

export function checkNetwork(face,us,vs,uStations,vStations,homogeneous,ctx){
  const {oc,hold,cad}=ctx,surface=hold(oc.BRep_Tool.Surface(face.wrapped)),p=hold(new oc.gp_Pnt());
  const samplesPerCurve=homogeneous?129:65;
  function check(rows,stations,isU){
    let worst=null;
    const limit=(isU?uStations:vStations).at(-1);
    for(const [curveIndex,r] of rows.entries()){
      const station=stations[curveIndex];
      const measure=(target,at,direction)=>{
        const query=hold(new cad.DistanceQuery(target));
        for(let i=0;i<samplesPerCurve;i++){
          const t=i/(samplesPerCurve-1),vertex=cad.makeVertex(at(t));
          try{
            const deviationMm=query.distanceTo(vertex);
            need(Number.isFinite(deviationMm),'无法复核导线偏差。','FREEFORM_TOLERANCE');
            if(!worst||deviationMm>worst.deviationMm)worst={curveIndex,station,t,direction,deviationMm};
          }finally{vertex.delete();}
        }
      };
      measure(r.edge,t=>{
        surface.D0(isU?t*limit:station,isU?station:t*limit,p);
        return tuple(p);
      },'isoToGuide');
      if(homogeneous){
        // The matching isocurve is a subset of the finished rectangular
        // face. This direction also catches a truncated source interval.
        const iso=hold(isU?surface.VIso(station):surface.UIso(station));
        measure(edgeOf(iso,ctx,0,limit),r.at,'guideToIso');
      }
    }
    return worst;
  }
  // A U guide varies along U at a fixed V, and conversely for V guides.
  const uWorst=check(us,vStations,true),vWorst=check(vs,uStations,false);
  const uDeviationMm=uWorst.deviationMm,vDeviationMm=vWorst.deviationMm;
  return {basis:'sampled',samplesPerCurve,uStations,vStations,uWorst,vWorst,uDeviationMm,vDeviationMm,
    maxDeviationMm:Math.max(uDeviationMm,vDeviationMm),
    ...(homogeneous?regularity(surface,uStations,vStations,ctx):{})};
}
