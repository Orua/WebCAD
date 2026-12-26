import {scope,tuple,distance,sub,fail} from './exact-input.js';

const det=(p,q)=>p[0]*q[1]-p[1]*q[0];
const divisions=16;
const unsupported=message=>fail('FREEFORM_INSPECTION',message);

// For a V-linear non-rational surface whose two end rows have constant
// height, a horizontal cut is an exact iso-V curve. Chords only seed the
// search. Report a crossing only after solving both points on the BRep.
export function inspectRuledSections(face,zLevelsMm,oc){
  if(!Array.isArray(zLevelsMm)||!zLevelsMm.length||zLevelsMm.length>5||
    zLevelsMm.some((v,i)=>!Number.isFinite(v)||Math.abs(v)>1e6||zLevelsMm.indexOf(v)!==i))
    fail('PARAM_SCHEMA_INVALID','zLevelsMm 需要 1–5 个不同的有限高度。');
  const {hold,close}=scope();
  try{
    if(face?.geomType!=='BSPLINE_SURFACE')unsupported('请选择 V 向为一次的直纹样条面。');
    const surface=hold(new oc.BRepAdaptor_Surface(face.wrapped,false));
    const spline=hold(surface.BSpline());
    if(spline.VDegree()!==1||spline.NbVPoles()!==2||spline.IsURational()||spline.IsVRational()||
       spline.IsUPeriodic()||spline.IsVPeriodic()||spline.NbUKnots()>257)
      unsupported('仅支持非周期、非有理、V 向两列一次且 U 向不超过 257 个结点的样条面。');
    const heights=[1,2].map(j=>{
      let z;
      for(let i=1;i<=spline.NbUPoles();i++){
        const pt=spline.Pole(i,j);
        try{
          z??=pt.Z();
          if(!(Math.abs(pt.Z()-z)<=1e-9))unsupported('直纹面的两条 V 端边各自须等高。');
        }finally{pt.delete();}
      }
      return z;
    });
    const [bottom,top]=heights;
    if(Math.abs(top-bottom)<1e-8)unsupported('直纹面上下两边高度不可相同。');
    const knots=Array.from({length:spline.NbUKnots()},(_,i)=>spline.UKnot(i+1));
    const us=knots.slice(1).flatMap((end,i)=>Array.from({length:divisions},(_,j)=>knots[i]+(end-knots[i])*j/divisions));
    us.push(knots.at(-1));
    const context=hold(new oc.IntTools_Context()),uv=hold(new oc.gp_Pnt2d());
    const p=hold(new oc.gp_Pnt()),du=hold(new oc.gp_Vec()),dv=hold(new oc.gp_Vec());
    function section(zMm){
      const fraction=(zMm-bottom)/(top-bottom);
      if(fraction<0||fraction>1)return {zMm,status:'outside',crossings:[]};
      const v=spline.VKnot(1)+fraction*(spline.VKnot(2)-spline.VKnot(1));
      const at=u=>{surface.D1(u,v,p,du,dv);return {point:tuple(p),d:tuple(du)};};
      function inside(u){
        uv.SetCoord(u,v);
        const state=context.StatePointFace(face.wrapped,uv);
        return state===oc.TopAbs_State.TopAbs_IN||state===oc.TopAbs_State.TopAbs_ON;
      }
      const points=us.map(u=>{surface.D0(u,v,p);return tuple(p);});
      const spans=points.slice(1).map((b,i)=>{
        const a=points[i];
        return {i,a,d:sub(b,a),low:Math.min(a[0],b[0]),high:Math.max(a[0],b[0]),
          bottom:Math.min(a[1],b[1]),top:Math.max(a[1],b[1])};
      }).sort((a,b)=>a.low-b.low);
      const crossings=[];
      let comparisons=0,unresolved=0,limited=false,attempts=0;
      function refine(a,b,x,y){
        let u=us[a]+x*(us[a+1]-us[a]),w=us[b]+y*(us[b+1]-us[b]);
        for(let j=0;j<12;j++){
          const left=at(u),right=at(w),delta=sub(right.point,left.point);
          const denom=det(left.d,right.d),length=Math.hypot(...left.d)*Math.hypot(...right.d);
          if(!(Math.abs(denom)>length*1e-9))break;
          const residualMm=distance(left.point,right.point);
          if(residualMm<1e-10){
            const [uA,uB]=u<w?[u,w]:[w,u];
            const epsilon=(us.at(-1)-us[0])*1e-9;
            if(uB-uA<epsilon||uA-us[0]<=epsilon&&us.at(-1)-uB<=epsilon)return;
            if(!inside(uA)||!inside(uB))return;
            if(crossings.some(c=>Math.abs(uA-c.uA)<epsilon&&Math.abs(uB-c.uB)<epsilon))return;
            crossings.push({uA,uB,v,pointMm:left.point,residualMm,
              crossingAngleDeg:Math.asin(Math.min(1,Math.abs(denom)/length))*180/Math.PI});
            return;
          }
          u+=det(delta,right.d)/denom;
          w+=det(delta,left.d)/denom;
          if(u<us[0]||u>us.at(-1)||w<us[0]||w>us.at(-1))break;
        }
        unresolved++;
      }
      outer:for(let i=0;i<spans.length;i++){
        const a=spans[i];
        for(let j=i+1;j<spans.length&&spans[j].low<=a.high;j++){
          const b=spans[j];
          if(++comparisons>250000||crossings.length>=16){limited=true;break outer;}
          if(Math.abs(a.i-b.i)<=1||a.bottom>b.top||b.bottom>a.top)continue;
          const denom=det(a.d,b.d);
          if(!denom)continue;
          const delta=sub(b.a,a.a),x=det(delta,b.d)/denom,y=det(delta,a.d)/denom;
          if(x>=0&&x<=1&&y>=0&&y<=1){
            if(++attempts>256){limited=true;break outer;}
            refine(a.i,b.i,x,y);
          }
        }
      }
      return {zMm,v,segments:spans.length,crossings,unresolved,limited,
        status:crossings.length?'crossing':limited||unresolved?'incomplete':'none-sampled'};
    }
    const sections=zLevelsMm.map(section);
    const samples=sections.flatMap(s=>s.crossings.map(c=>({pointMm:c.pointMm,zMm:s.zMm,heatColor:'#dc361e'})));
    return {heightRangeMm:[Math.min(...heights),Math.max(...heights)],sections,samples,
      crossingCount:samples.length,complete:sections.every(s=>!s.limited&&!s.unresolved&&s.status!=='outside'),
      note:'仅筛查指定高度的横穿自交。未检出不能排除相切、重叠、短小回环或其他高度的自交。'};
  }finally{close();}
}
