// Inspect a vertical plane x*cos(angle)+y*sin(angle)=offset in local mm.
// Monotone V control differences certify a unique V for each U. The
// extrema search is sampled, so narrow or tangential roots can be missed.
export function measureBridgeSections(oc,sections,actual,guide){
  const {angleDeg,offsetsMm}=sections;
  const phi=angleDeg*Math.PI/180,cos=Math.cos(phi),sin=Math.sin(phi);
  const project=([x,y])=>x*cos+y*sin;
  const dot=p=>p.X()*cos+p.Y()*sin;
  const rows=[...actual.poles,...guide.poles].map(row=>row.map(project));
  const sign=Math.sign(rows[0].at(-1)-rows[0][0]);
  const increasing=rows.every(row=>row.slice(1).every((x,i)=>sign*(x-row[i])>1e-10));
  const info={angleDeg,intervals:80};
  if(!increasing)return {...info,status:'unavailable',reason:'V_NOT_MONOTONE',offsetsMm};
  const min=Math.max(...rows.map(row=>sign>0?row[0]:row.at(-1)));
  const max=Math.min(...rows.map(row=>sign>0?row.at(-1):row[0]));
  if(min>=max)return {...info,status:'unavailable',reason:'NO_COMMON_RANGE',offsetsMm};
  const point=new oc.gp_Pnt(),du=new oc.gp_Vec(),dv=new oc.gp_Vec();
  try{
    function section(s,offset){
      let residualMm=0;
      function at(u){
        let low=0,high=1,v=(offset-min)/(max-min);
        if(sign<0)v=1-v;
        for(let i=0;i<48;i++){
          s.D1(u,v,point,du,dv);
          const error=dot(point)-offset;
          if(Math.abs(error)<=1e-10||i===47)break;
          if(error*sign>0)high=v;else low=v;
          const next=v-error/dot(dv);
          v=next>low&&next<high?next:(low+high)/2;
        }
        residualMm=Math.max(residualMm,Math.abs(dot(point)-offset));
        const slope=du.Z()-dv.Z()*dot(du)/dot(dv);
        if(!(residualMm<=1e-8)||!Number.isFinite(slope))throw Error('SECTION_SOLVE_FAILED');
        return {u,v,slope,pointMm:[point.X(),point.Y(),point.Z()]};
      }
      let previous=at(0),minimum=previous;
      let valleys=0,peaks=0;
      for(let i=1;i<=info.intervals;i++){
        const current=at(i/info.intervals);
        if(current.pointMm[2]<minimum.pointMm[2])minimum=current;
        if(previous.slope<0 && current.slope>=0){
          valleys++;
          let a=previous,b=current;
          for(let k=0;k<30;k++){
            const mid=at((a.u+b.u)/2);
            if(mid.slope<0)a=mid;else b=mid;
          }
          if(b.pointMm[2]<=minimum.pointMm[2])minimum=b;
        }
        if(previous.slope>0 && current.slope<=0)peaks++;
        previous=current;
      }
      return {valleys,peaks,residualMm,minPointMm:minimum.pointMm,minUV:[minimum.u,minimum.v]};
    }
    const cuts=offsetsMm.map(offsetMm=>{
      if(offsetMm<min||offsetMm>max)return {offsetMm,status:'unavailable',reason:'OUTSIDE_COMMON_RANGE'};
      try{
        const current=section(actual.s,offsetMm),reference=section(guide.s,offsetMm);
        return {offsetMm,status:'sampled',current,reference,deltaZMm:current.minPointMm[2]-reference.minPointMm[2]};
      }catch(error){
        if(error.message!=='SECTION_SOLVE_FAILED')throw error;
        return {offsetMm,status:'unavailable',reason:error.message};
      }
    });
    return {...info,rangeMm:[min,max],cuts,status:cuts.every(c=>c.status==='sampled')?'sampled':
      cuts.some(c=>c.status==='sampled')?'partial':'unavailable'};
  }finally{dv.delete();du.delete();point.delete();}
}
