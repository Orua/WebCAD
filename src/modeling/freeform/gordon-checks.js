import {cross,dot,norm,scale,tuple} from './exact-input.js';
import {edgeOf,need,samples} from './construction.js';

// Include the crossings and the interiors of short guide intervals.
function regularity(surface,uStations,vStations,{oc,hold}){
  const p=hold(new oc.gp_Pnt()),du=hold(new oc.gp_Vec()),dv=hold(new oc.gp_Vec());
  const locations=axis=>[...new Set([...samples(33,i=>axis.at(-1)*i/32),...axis,
    ...axis.slice(1).map((t,i)=>(axis[i]+t)/2)])].sort((a,b)=>a-b);
  const u=locations(uStations),v=locations(vStations);
  let minNormalizedJacobian=Infinity,jacobianSamples=0;
  function sample(s,t){
    need(++jacobianSamples<=50000,'Gordon 法向变化过快，无法排除折返。','FREEFORM_NETWORK');
    surface.D1(s,t,p,du,dv);
    const a=tuple(du),b=tuple(dv),su=norm(a),sv=norm(b);
    const normal=cross(a,b),length=norm(normal);
    const ratio=su>1e-12&&sv>1e-12?length/(su*sv):0;
    need(Number.isFinite(ratio)&&ratio>1e-10,'Gordon 曲面在采样位置退化，请检查两组导线。','FREEFORM_NETWORK');
    minNormalizedJacobian=Math.min(minNormalizedJacobian,ratio);
    return {s,t,n:scale(normal,1/length)};
  }
  // A norm alone hides a sign change across an unsampled zero. Refine
  // opposed neighbours in UV rather than projecting onto a fixed world axis:
  // a regular patch can legitimately turn through more than a right angle.
  function follow(a,b,depth){
    if(!a||dot(a.n,b.n)>0)return;
    need(depth<24,'Gordon 曲面局部法向翻转，无法排除折返。请调整导线参数分布。','FREEFORM_NETWORK');
    const mid=sample((a.s+b.s)/2,(a.t+b.t)/2);
    follow(a,mid,depth+1);follow(mid,b,depth+1);
  }
  const previous=[];
  for(const s of u){
    let left;
    for(const [j,t] of v.entries()){
      const current=sample(s,t);
      follow(left,current,0);follow(previous[j],current,0);
      previous[j]=left=current;
    }
  }
  return {minNormalizedJacobian,jacobianSamples,orientationCheck:'adjacent-uv-v1'};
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
    ...(homogeneous||(!surface.IsUClosed()&&!surface.IsVClosed())?regularity(surface,uStations,vStations,ctx):{})};
}
