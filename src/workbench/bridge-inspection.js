import {measureBridgeSections} from './bridge-sections.js';

const xyz=p=>[p.X(),p.Y(),p.Z()];
const dot=(a,b)=>a[0]*b[0]+a[1]*b[1]+a[2]*b[2];
const cross=([a,b,c],[d,e,f])=>[b*f-c*e,c*d-a*f,a*e-b*d];
const distance=(a,b)=>Math.hypot(...a.map((x,i)=>x-b[i]));
const fail=(path,message,details)=>{throw Object.assign(new Error(message),{path,details,code:'GEOMETRY_INVALID'});};

// Evaluate the sewn solid in construction UV, before placement. Do not rely on
// face order, which sewing and solid orientation can both change.
export function inspectBridge(oc,solid,patches,{grids,joins},original,guide){
  const owned=solid.faces;
  const faces=[...owned], keep=value=>{owned.push(value);return value;};
  try{
    const point=keep(new oc.gp_Pnt());
    const [du,dv,duu,dvv,duv]=Array.from({length:5},()=>keep(new oc.gp_Vec()));
    const at=(s,u,v)=>{s.D0(u,v,point);return xyz(point);};
    function surface(face){
      const s=keep(new oc.BRepAdaptor_Surface(face.wrapped,true));
      const lo=s.FirstUParameter(),hi=s.LastUParameter();
      return {s,lo,hi,mid:at(s,(lo+hi)/2,(s.FirstVParameter()+s.LastVParameter())/2),
        sign:face.orientation==='forward'?1:-1};
    }
    const candidates=faces.map(surface);
    const actual=patches.map((face,i)=>{
      const ref=surface(face);
      const matches=candidates.filter(f=>distance(f.mid,ref.mid)<1e-7 &&
        Math.abs(f.lo-ref.lo)<1e-9 && Math.abs(f.hi-ref.hi)<1e-9);
      if(matches.length!==1)fail('patches['+i+']','无法唯一定位缝合后的主面或过渡面');
      candidates.splice(candidates.indexOf(matches[0]),1);
      return matches[0];
    });
    function sample({s,sign},u,v){
      s.D2(u,v,point,du,dv,duu,dvv,duv);
      const a=xyz(du),b=xyz(dv),n=cross(a,b),length=Math.hypot(...n);
      const normal=n.map(x=>sign*x/length);
      // Project U perpendicular to the seam tangent V in the tangent plane.
      const w=-dot(a,b)/dot(b,b),d=a.map((x,i)=>x+w*b[i]);
      const curvature=(dot(normal,xyz(duu))+2*w*dot(normal,xyz(duv))+w*w*dot(normal,xyz(dvv)))/dot(d,d);
      return {p:xyz(point),normal,curvature};
    }
    const seams=[],stations=501;
    for(const [joinIndex,join] of joins.entries()){
      for(const side of ['before','after']){
        const index=2*joinIndex+(side==='after'?1:0);
        const a=actual[index],b=actual[(index+1)%actual.length];
        const seam={joinIndex,side,continuity:join.continuity??'G1',
          maxGapMm:-1,maxNormalAngleDeg:-1,maxCurvatureJumpPerMm:-1};
        for(let j=0;j<stations;j++){
          const v=j/(stations-1),l=sample(a,a.hi,v),r=sample(b,b.lo,v);
          const angle=Math.atan2(Math.hypot(...cross(l.normal,r.normal)),dot(l.normal,r.normal))*180/Math.PI;
          const gap=distance(l.p,r.p),jump=Math.abs(l.curvature-r.curvature);
          if(!Number.isFinite(gap+angle+jump))fail('joins['+joinIndex+']','接界导数退化',{side,v});
          if(gap>seam.maxGapMm){seam.maxGapMm=gap;seam.gapV=v;}
          if(angle>seam.maxNormalAngleDeg){seam.maxNormalAngleDeg=angle;seam.angleV=v;}
          if(jump>seam.maxCurvatureJumpPerMm){seam.maxCurvatureJumpPerMm=jump;seam.curvatureV=v;}
        }
        seams.push(seam);
      }
    }
    const protectedRegions=grids.map((points,gridIndex)=>{
      const {s,lo,hi}=actual[2*gridIndex],ref=original(points);
      const row={gridIndex,uRange:[lo,hi],samples:0,maxDriftMm:-1};
      for(const t of [.04,.08,.15,.25,.36,.5,.65,.75,.88,.96]){
        const u=lo+((t-.04)/.92)*(hi-lo);
        for(let j=0;j<=20;j++){
          const v=j/20,delta=distance(at(s,u,v),at(ref,u,v));
          if(!Number.isFinite(delta))fail('grids['+gridIndex+']','保形采样失败',{u,v});
          if(delta>row.maxDriftMm){row.maxDriftMm=delta;row.worstUV=[u,v];}
          row.samples++;
        }
      }
      return row;
    });
    // Compare at identical patch parameters. This is not nearest-point
    // distance or a section taken at constant world radius.
    const profiles=joins.map((join,joinIndex)=>{
      const face=actual[2*joinIndex+1],reference=guide(joinIndex),ref=reference.s;
      const row={joinIndex,preserveCenter:join.preserveCenter===true,
        uRange:[.35,.65],centerSamples:0,maxCenterDriftMm:-1,minCenterDeltaZMm:Infinity,
        curvatureSamples:0,maxAbsCurvaturePerMm:-1};
      for(let j=0;j<=60;j++){
        const v=j/60;
        for(let i=0;i<=40;i++){
          const u=i/40,{p,curvature}=sample(face,u,v);
          if(!Number.isFinite(curvature))fail('joins['+joinIndex+']','过渡面法曲率退化',{u,v});
          row.curvatureSamples++;
          if(Math.abs(curvature)>row.maxAbsCurvaturePerMm){
            row.maxAbsCurvaturePerMm=Math.abs(curvature);
            row.peakUV=[u,v];
          }
          if(u<.35||u>.65)continue;
          const q=at(ref,u,v),drift=distance(p,q);
          if(!Number.isFinite(drift))fail('joins['+joinIndex+']','中段对照采样失败',{u,v});
          row.centerSamples++;
          if(drift>row.maxCenterDriftMm){row.maxCenterDriftMm=drift;row.worstUV=[u,v];}
          if(p[2]-q[2]<row.minCenterDeltaZMm){row.minCenterDeltaZMm=p[2]-q[2];row.lowestDeltaUV=[u,v];}
        }
      }
      if(join.sections){
        row.sections=measureBridgeSections(oc,join.sections,{s:face.s,poles:reference.bridgePoles},reference);
      }
      return row;
    });
    return {op:'makeBridgedSolid',stations,seams,protectedRegions,profiles};
  }finally{for(const item of owned.reverse())item.delete();}
}
