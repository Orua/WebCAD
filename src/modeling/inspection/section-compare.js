import {extractPlaneSection} from '../../reference-curves.js';

const axes={XY:[0,1],XZ:[0,2],YZ:[1,2]};
function invalid(path,message){
  throw Object.assign(Error(message),{code:'PARAM_SCHEMA_INVALID',path});
}

// Only direct imports have an unambiguous pair of insertion frames.
// Report their relative placement, never silently reposition either body.
export function compareImportFrames(features,first,second){
  const frame=id=>features?.find(f=>f.id===id&&f.op==='import')?.placement?.frameSnapshot;
  const a=frame(first),b=frame(second);
  if(!a?.origin||!b?.origin||!a.quaternion||!b.quaternion)return null;
  const deltaMm=b.origin.map((x,i)=>x-a.origin[i]);
  const rotationDiffers=Math.min(...[1,-1].map(sign=>Math.hypot(...b.quaternion.map((x,i)=>x-sign*a.quaternion[i]))))>1e-10;
  return {deltaMm,rotationDiffers,different:rotationDiffers||Math.hypot(...deltaMm)>1e-7};
}

export function sectionOptions(input){
  const {plane,offset=0,startMm,endMm,side='max',samples=41,includePoints=false}=input;
  if(!Object.hasOwn(axes,plane))invalid('plane','请选择 XY、XZ 或 YZ 剖面');
  if(!Number.isFinite(offset))invalid('offset','截面位置须为有限数值');
  if(!Number.isFinite(startMm)||!Number.isFinite(endMm)||!(endMm>startMm)||!Number.isFinite(endMm-startMm))
    invalid('endMm','请填写两个有效坐标，终点须大于起点');
  if(!['min','max'].includes(side))invalid('side','外廓方向须为 min 或 max');
  if(!Number.isInteger(samples)||samples<4||samples>512)invalid('samples','采样数须为 4–512 的整数');
  if(typeof includePoints!=='boolean')invalid('includePoints','includePoints 须为布尔值');
  for(const key of ['first','second']){
    if(!['body','face'].includes(input[key]?.kind))invalid(key,'剖面对比只支持实体或有限面');
  }
  if(input.first.bodyId&&input.first.bodyId===input.second.bodyId&&
     input.first.kind===input.second.kind&&input.first.topologyId===input.second.topologyId)
    invalid('second','两个对象相同，请选择另一实体或不同的面');
  return {plane,offset,startMm,endMm,side,samples,includePoints};
}

// Bracket intersections independently on each finite section edge. Do not
// bridge holes, compare tessellated meshes or assume equal curve parameters.
function profile(shape,options,oc,cad) {
  const {plane,offset,startMm,endMm,samples,side}=options;
  const [x,y]=axes[plane],step=(endMm-startMm)/(samples-1);
  const values=Array(samples).fill(null);
  const take=(i,p)=>{
    const prev=values[i];
    if(!prev||(side==='max'?p[y]>prev[y]:p[y]<prev[y]))values[i]=p;
  };
  let section,edges=[];
  try{
    try{section=extractPlaneSection(shape,{plane,offset},cad);}
    catch(error){
      if(/截面没有交线|截面未穿过实体/.test(error.message))return values;
      throw error;
    }
    edges=section.edges;
    for(const edge of edges){
      const c=new oc.BRepAdaptor_Curve(edge.wrapped);
      const point=new oc.gp_Pnt();
      let knots;
      try{
        const at=t=>{c.D0(t,point);return [point.X(),point.Y(),point.Z()];};
        const cn=oc.GeomAbs_Shape.GeomAbs_CN,count=c.NbIntervals(cn);
        knots=new oc.NCollection_Array1_double(1,count+1);
        c.Intervals(knots,cn);
        const subdivisions=c.GetType()===oc.GeomAbs_CurveType.GeomAbs_Line?1:Math.max(8,Math.ceil(64/count));
        for(let j=1;j<=count;j++){
          let a=knots.Value(j),p=at(a);
          const last=knots.Value(j+1),dt=(last-a)/subdivisions;
          for(let k=1;k<=subdivisions;k++){
            const b=k===subdivisions?last:knots.Value(j)+k*dt,q=at(b);
            const left=Math.max(0,Math.ceil((Math.min(p[x],q[x])-startMm-1e-9)/step));
            const right=Math.min(samples-1,Math.floor((Math.max(p[x],q[x])-startMm+1e-9)/step));
            for(let i=left;i<=right;i++){
              const station=startMm+step*i;
              if(Math.abs(p[x]-station)<1e-9)take(i,p);
              if(Math.abs(q[x]-station)<1e-9)take(i,q);
              if((p[x]-station)*(q[x]-station)>=0)continue;
              let lo=a,hi=b;
              for(let n=0;n<46;n++){
                const mid=(lo+hi)/2;
                if((at(mid)[x]<station)===(p[x]<q[x]))lo=mid;else hi=mid;
              }
              const hit=at((lo+hi)/2);
              if(Math.abs(hit[x]-station)<=1e-7)take(i,hit);
            }
            a=b;p=q;
          }
        }
      }finally{knots?.delete();point.delete();c.delete();}
    }
  }finally{edges.forEach(e=>e.delete());section?.delete();}
  return values;
}

export function compareSections(input,first,second,oc,cad){
  const options=sectionOptions(input);
  const {samples,plane,offset,side,startMm,endMm,includePoints}=options;
  const a=profile(first,options,oc,cad),b=profile(second,options,oc,cad);
  const y=axes[plane][1];
  let worst=null,compared=0;
  const stations=a.map((p,i)=>{
    const q=b[i],stationMm=startMm+(endMm-startMm)*i/(samples-1);
    const deltaMm=p&&q?q[y]-p[y]:null;
    const entry={stationMm,firstPoint:p,secondPoint:q,deltaMm};
    if(deltaMm!==null){
      compared++;
      if(!worst||Math.abs(deltaMm)>Math.abs(worst.deltaMm))worst=entry;
    }
    return entry;
  });
  return {mode:'sectionCompare',scope:'sampled-section-envelope',first:input.first,second:input.second,
    plane,offset,side,startMm,endMm,samples,compared,missing:samples-compared,complete:compared===samples,
    maxAbsDeltaMm:worst?Math.abs(worst.deltaMm):null,worst,
    ...(includePoints?{stations}:{}),
    note:'同一世界坐标站位的外廓采样，差值为第二对象减第一对象。缺样不计入最大值，采样最大值不代表全域上界。'};
}
