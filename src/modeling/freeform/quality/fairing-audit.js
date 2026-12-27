import {cross,distance,dot,fail,norm,scale,sub,tuple,unit} from '../exact-input.js';
import {signedVolume} from '../../precise-volume.js';

export function readFairingOptions(params) {
  if(params.fairing===undefined)return null;
  const config=params.fairing;
  if(!config||typeof config!=='object'||Array.isArray(config)||params.strategy!=='fair')
    fail('PARAM_SCHEMA_INVALID','光顺设置仅适用于修顺操作。');
  const {strength=.65,iterations=12,wholeFace=false,lockRings=0}=config;
  if(!Number.isFinite(strength)||strength<.01||strength>1||!Number.isInteger(iterations)||iterations<1||iterations>32||
      typeof wholeFace!=='boolean'||!Number.isInteger(lockRings)||lockRings<0||lockRings>8)
    fail('PARAM_RANGE_INVALID','修顺强度应为 0.01–1，次数为 1–32，保护圈数为 0–8。');
  if(wholeFace&&params.scope.kind!=='point')fail('PARAM_SCHEMA_INVALID','整面修顺时请点选一个位置来确定修顺方向。');
  if(lockRings&&!params.lockPointsMm?.length)fail('PARAM_SCHEMA_INVALID','请先选取保护点再指定额外保护圈。');
  return {strength,iterations,wholeFace,lockRings};
}

export function fairingVolume(shape,oc) {
  const solids=shape.solids;
  try {
    if(!solids.length)return null;
    const volume=signedVolume(shape,oc);
    if(!(volume>0))fail('SCULPT_FOLD','修顺实体的有向体积无效。');
    return volume;
  }finally{solids.forEach(s=>s.delete());}
}

const angle=(a,b)=>Math.atan2(norm(cross(a,b)),dot(a,b))*180/Math.PI;

// Re-evaluate the actual trimming curves on both surfaces, including the
// vertices. The stored 3D edges alone cannot detect a drifting support.
export function protectedBoundaryAudit(face,source,result,oc,hold){
  const outer=hold(oc.BRepTools.OuterWire(face.wrapped)),uv=hold(new oc.gp_Pnt2d());
  const loops=face.wires.map(hold).map((wire,index)=>{
    const edges=wire.edges.map(hold);
    let samples=0,normalSamples=0,maxDriftMm=0,maxNormalChangeDeg=0;
    for(const edge of edges){
      if(oc.BRep_Tool.Degenerated(edge.wrapped))continue;
      const curve=hold(new oc.BRepAdaptor_Curve2d(edge.wrapped,face.wrapped));
      const a=curve.FirstParameter(),b=curve.LastParameter();
      for(let i=0;i<=50;i++){
        curve.D0(a+(b-a)*i/50,uv);
        const point=[uv.X(),uv.Y()];
        const drift=distance(source.point(point),result.point(point));
        const n=source.frame(point).normal,m=result.frame(point).normal;
        const change=unit(n)&&unit(m)?angle(n,m):null;
        if(!(drift<=1e-5&&(change===null||change<=.001)))
          fail('SCULPT_BOUNDARY_CHANGED','修顺后第 '+(index+1)+' 个边界环的位置或法向超差。');
        maxDriftMm=Math.max(maxDriftMm,drift);
        if(change!==null){normalSamples++;maxNormalChangeDeg=Math.max(maxNormalChangeDeg,change);}
        samples++;
      }
    }
    const closed=oc.BRep_Tool.IsClosed(wire.wrapped);
    if(!samples||!closed)fail('SCULPT_BOUNDARY_CHANGED','无法核验完整的修顺边界环。');
    return {index,outer:outer.IsSame(wire.wrapped),closed,edgeCount:edges.length,samples,normalSamples,maxDriftMm,
      maxNormalChangeDeg:normalSamples?maxNormalChangeDeg:null};
  });
  if(loops.filter(loop=>loop.outer).length!==1)fail('SCULPT_BOUNDARY_CHANGED','修顺面没有唯一外轮廓。');
  return {basis:'paired-trim-pcurves',holeCount:loops.length-1,loops,maxDriftMm:Math.max(...loops.map(loop=>loop.maxDriftMm))};
}

// Compare the original and revised D2 jets at the same trimmed parameters.
// Evaluate the shape operator in an orthonormal tangent frame along dU.
export function fairingAudit({original,surface,transform,direction,stations,beforeVolume,afterVolume,oc,hold}) {
  const point=hold(new oc.gp_Pnt()), vectors=Array.from({length:5},()=>hold(new oc.gp_Vec()));
  function sample(support,uv) {
    support.D2(...uv,point,...vectors);
    point.Transform(transform);
    const [u,v,uu,vv,uv2]=vectors.map(vec=>{vec.Transform(transform);return tuple(vec);});
    const jac=cross(u,v), jacLength=norm(jac), normal=unit(jac);
    if(!normal||jacLength<=1e-10*norm(u)*norm(v))return null;
    const E=dot(u,u),F=dot(u,v),e=dot(normal,uu),f=dot(normal,uv2),g=dot(normal,vv);
    const a=e/E,b=(f-F*a)/jacLength,c=(g*E-2*F*f+F*F*a)/(jacLength*jacLength);
    const peak=Math.abs((a+c)/2)+Math.hypot((a-c)/2,b);
    const reflected=sub(scale(normal,2*dot(normal,direction)),direction);
    const pointMm=tuple(point);
    const squared=a*a+2*b*b+c*c;
    if(!Number.isFinite(peak)||!Number.isFinite(squared)||!pointMm.every(Number.isFinite))return null;
    return {pointMm,normal,peak,reflected,jacLength,squared};
  }
  const stats=volumeMm3=>({volumeMm3,maxAbsCurvaturePerMm:0,rmsCurvaturePerMm:0,meanSquaredCurvaturePerMm2:0});
  const before=stats(beforeVolume),after=stats(afterVolume);
  let validSamples=0,worst=null,maxNormalChangeDeg=0,maxReflectionChangeDeg=0,rms=0,weight=0;
  for(const uv of stations){
    let a,b;
    try{a=sample(original,uv);b=sample(surface,uv);}
    catch(error){if(error instanceof WebAssembly.RuntimeError)throw error;continue;}
    if(!a||!b)continue;
    const deviationMm=distance(a.pointMm,b.pointMm);
    if(!worst||deviationMm>worst.deviationMm)worst={pointMm:a.pointMm,resultPointMm:b.pointMm,deviationMm};
    validSamples++;
    rms+=deviationMm**2;
    maxNormalChangeDeg=Math.max(maxNormalChangeDeg,angle(a.normal,b.normal));
    maxReflectionChangeDeg=Math.max(maxReflectionChangeDeg,angle(a.reflected,b.reflected));
    // k1² + k2² is the squared Frobenius norm of the shape operator.
    // Compare the same material points with the *original* area weights.
    weight+=a.jacLength;
    before.meanSquaredCurvaturePerMm2+=a.jacLength*a.squared;
    after.meanSquaredCurvaturePerMm2+=a.jacLength*b.squared;
    for(const [record,value] of [[before,a.peak],[after,b.peak]]){
      record.maxAbsCurvaturePerMm=Math.max(record.maxAbsCurvaturePerMm,value);
      record.rmsCurvaturePerMm+=value*value;
    }
  }
  if(!validSamples)fail('SCULPT_DISPLACEMENT_UNMET','修顺范围内未能测得成对的有效曲面导数。');
  for(const record of [before,after]){
    record.rmsCurvaturePerMm=Math.sqrt(record.rmsCurvaturePerMm/validSamples);
    record.meanSquaredCurvaturePerMm2/=weight;
    if(!Number.isFinite(record.meanSquaredCurvaturePerMm2))fail('SCULPT_FOLD','修顺曲面的曲率测量无效。');
  }
  const improved=validSamples===stations.length?after.meanSquaredCurvaturePerMm2<before.meanSquaredCurvaturePerMm2:null;
  return {basis:'sampled',energyBasis:'original-area-weighted-k1²+k2²',improved,validSamples,missingSamples:stations.length-validSamples,coverage:validSamples/stations.length,
    before,after,volumeChangeMm3:beforeVolume===null?null:afterVolume-beforeVolume,
    maxDeviationMm:worst.deviationMm,rmsDeviationMm:Math.sqrt(rms/validSamples),
    worst,maxNormalChangeDeg,maxReflectionChangeDeg,reflectionDirection:direction};
}
