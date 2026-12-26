import {connectorJet} from './surface-bridge.js';
import {bridgeSeamQuality} from './continuity/bridge-seams.js';
import {interpolateStations} from '../../uniform-surface-grid.js';
import {makeSurface} from '../../workbench/bspline-solid.js';
import {faceOf,need,samples} from './construction.js';
import {add,cross,curveReader,distance,dot,lerp,norm,scale,sub,tuple,unit} from './exact-input.js';

export function quintic(a,b,A,B,k=1){
  function end(p,j,sign){
    const v=scale(j.d,sign*k);
    return [p,add(p,scale(v,.2)),add(add(p,scale(v,.4)),scale(j.dd,k*k*.05))];
  }
  return [...end(a,A,1),...end(b,B,-1).reverse()];
}
function bezier(row,t){
  while(row.length>1)row=row.slice(1).map((v,i)=>lerp(row[i],v,t));
  return row[0];
}
function score(row,method){
  const steps=row.slice(1).map((p,i)=>sub(p,row[i]));
  if(method==='regular'){
    const lengths=steps.map(norm);
    return Math.max(...lengths)-Math.min(...lengths);
  }
  const degree=steps.length;
  const d=steps.map(v=>scale(v,degree)),dd=d.slice(1).map((v,i)=>scale(sub(v,d[i]),degree-1));
  const curvature=samples(17,i=>{
    const v=bezier(d,i/16),a=bezier(dd,i/16);
    return norm(cross(v,a))/Math.max(1e-12,norm(v)**3);
  });
  return curvature.slice(1).reduce((sum,k,i)=>sum+Math.abs(k-curvature[i]),0);
}
function law(values,t){
  need(values.every(v=>v>=.1&&v<=2),'各站张力须在 0.1–2 之间。');
  if(values.length===1)return values[0];
  const x=t*(values.length-1),i=Math.min(values.length-2,Math.floor(x)),a=x-i;
  return values[i]+(values[i+1]-values[i])*a*a*(3-2*a);
}
function controls(p) {
  const {localWeights=[],startGuideMm=[],endGuideMm=[]}=p;
  need(Array.isArray(localWeights)&&localWeights.length<=8&&localWeights.every(row=>
    Array.isArray(row)&&row.length===4&&row.every(Number.isFinite)&&row[1]>=1/16&&
    row[0]>=row[1]&&row[0]+row[1]<=1&&row.slice(2).every(x=>x>=.1&&x<=2)),
    '局部倍率每行填中心参数、半宽、两侧倍率。半宽至少 1/16，区间须在 0–1 内，倍率为 0.1–2。');
  const guides=[startGuideMm,endGuideMm];
  need(guides.every(g=>Array.isArray(g)&&(!g.length||g.length===3&&g.every(Number.isFinite))),
    '端部定位点须为三个世界坐标。');
  function tension(values,t,side) {
    let value=law(values,t);
    for(const row of localWeights){
      const r=(t-row[0])/row[1];
      if(Math.abs(r)<1)value*=1+(row[2+side]-1)*(1-r*r)**3;
    }
    need(value>=.1-1e-12&&value<=2+1e-12,'局部加权后的张力超出 0.1–2。');
    return value;
  }
  return {guides,localWeights,tension,enabled:localWeights.length>0||guides.some(v=>v.length)};
}

// Elevate the exact quintic before changing only the central Bernstein
// coefficient. 64*v^3*(1-v)^3 is one at v=.5 and has zero value, first
// and second derivatives on both support edges. The two cubic U tapers
// leave the opposite end section (including its first two U jets) intact.
function guideEnds(rows,guides) {
  if(!guides.some(g=>g.length))return rows;
  const [a,b]=guides.map((g,i)=>g.length?sub(g,bezier(rows[i?rows.length-1:0],.5)):[0,0,0]);
  return rows.map((row,i)=>{
    const t=i/(rows.length-1),delta=add(scale(a,(1-t)**3),scale(b,t**3));
    const raised=[row[0],...samples(5,j=>lerp(row[j+1],row[j],(j+1)/6)),row[5]];
    raised[3]=add(raised[3],scale(delta,64/20));
    return raised;
  });
}

function checkControls(face,data,config,seamQuality,ctx){
  const {oc,hold}=ctx;
  const surface=hold(new oc.BRepAdaptor_Surface(face.wrapped,true));
  const point=hold(new oc.gp_Pnt()),du=hold(new oc.gp_Vec()),dv=hold(new oc.gp_Vec());
  const guides=config.guides.map((targetMm,t)=>{
    surface.D0(t,.5,point);
    const pointMm=tuple(point);
    return {t,pointMm,targetMm:targetMm.length?targetMm:null,errorMm:targetMm.length?distance(pointMm,targetMm):null};
  });
  let minProgress=Infinity,minRelativeJacobian=Infinity;
  for(const [i,{a,b}] of data.entries()){
    const t=i/(data.length-1),chord=sub(b,a);
    surface.D1(t,0,point,du,dv);
    const startSpeed=norm(tuple(du));
    surface.D1(t,1,point,du,dv);
    const railSpeed=Math.max(startSpeed,norm(tuple(du)));
    for(let j=0;j<=16;j++){
      surface.D1(t,j/16,point,du,dv);
      const u=tuple(du),v=tuple(dv);
      minProgress=Math.min(minProgress,dot(v,chord)/dot(chord,chord));
      // Keep the rail scale so a vanishing U derivative cannot look regular.
      minRelativeJacobian=Math.min(minRelativeJacobian,norm(cross(u,v))/(Math.max(railSpeed,norm(u))*norm(v)));
    }
  }
  const report={guides,localWeights:config.localWeights,minProgress,minRelativeJacobian,
    foldSamples:data.length*17,basis:'sampled'};
  if(!(minProgress>0&&minRelativeJacobian>1e-10&&(!config.enabled||seamQuality.reached)&&
      guides.every(g=>g.errorMm===null||g.errorMm<=1e-6)))
    throw Object.assign(new Error('过渡截面折返、退化或约束超差，请检查端部位置与局部倍率。'),
      {code:'FREEFORM_TOLERANCE',report:{controls:report,seamQuality}});
  return report;
}

export function variableBridge(p,ctx){
  const {hold,oc,cad}=ctx,config=controls(p);
  function rail(er,fr,order){
    const edge=ctx.edge(er),face=ctx.face(fr);
    need(er.refIndex===fr.refIndex&&face.edges.map(hold).some(e=>e.wrapped.IsSame(edge.wrapped)),'边必须属于同侧支撑面。');
    const reader=curveReader(edge,oc,hold);
    need(distance(reader.at(0),reader.at(1))>1e-6,'变张力过渡需要两条开放边。');
    return {face,edge,continuity:order,reader,source:{...er,faceId:fr.faceId}};
  }
  const first=rail(p.edgeA,p.faceA,p.orderA),second=rail(p.edgeB,p.faceB,p.orderB);
  const pureG0=first.continuity==='G0'&&second.continuity==='G0';
  let autoAligned=false;
  // Opposite sides of two ordered face loops can wind in opposite directions.
  // In the default G0 pairing, orient parallel straight rails consistently.
  if(!p.reverse&&pureG0&&first.edge.geomType==='LINE'&&second.edge.geomType==='LINE'){
    const direction=side=>unit(sub(side.reader.at(1),side.reader.at(0)));
    const a=direction(first),b=direction(second);
    autoAligned=dot(a,b)<0&&norm(cross(a,b))<=1e-8;
  }
  const reverseSecond=p.reverse||autoAligned;
  function station(t){
    const s=reverseSecond?1-t:t,a=first.reader.at(t),b=second.reader.at(s),d=sub(b,a);
    need(norm(d)>1e-6,'两条边在接入处相交或间距过小。');
    const A=connectorJet(first,t,d,config.tension(p.tensionsA,t,0),oc,hold);
    const B=connectorJet(second,s,d,config.tension(p.tensionsB,t,1),oc,hold);
    return {a,b,A,B};
  }
  const data=samples(33,i=>station(i/32));
  const row=({a,b,A,B},k)=>quintic(a,b,A,B,k);
  const sections=k=>guideEnds(data.map(j=>row(j,k)),config.guides);
  const scores=(p.optimize==='manual'?[1]:[1,.8,1.2]).map(k=>({k,score:sections(k).reduce((v,r)=>v+score(r,p.optimize),0)}));
  const factor=scores.sort((a,b)=>a.score-b.score)[0].k;
  const rows=sections(factor),n=rows[0].length;
  const net=interpolateStations(rows.map(r=>r.flat()));
  const poles=net.values.map(r=>samples(n,i=>r.slice(3*i,3*i+3)));
  const surface=hold(makeSurface(cad,{poles,uDegree:net.degree,uKnotUnique:net.knots,uMult:net.multiplicities,
    vDegree:n-1,vKnotUnique:[0,1],vMult:[n,n]}));
  const pos=hold(new oc.gp_Pnt()),[du,dv,duu,dvv,duv]=samples(5,()=>hold(new oc.gp_Vec()));
  let maxGapMm=0,maxAngleDeg=0,curvatureErrorPerMm=0;
  for(let i=0;i<=128;i++){
    const t=i/128,{a,b,A,B}=station(t);
    for(const [end,j,point,side] of [[0,A,a,first],[1,B,b,second]]){
      surface.D2(t,end,pos,du,dv,duu,dvv,duv);
      const normal=unit(cross(tuple(du),tuple(dv)));
      need(normal&&dot(tuple(dv),j.d)>0,'过渡面在接缝处折返或退化。');
      maxGapMm=Math.max(maxGapMm,distance(tuple(pos),point));
      if(j.n)maxAngleDeg=Math.max(maxAngleDeg,Math.acos(Math.min(1,Math.abs(dot(normal,j.n))))*180/Math.PI);
      if(side.continuity==='G2'){
        const k=dot(tuple(dvv),j.n)/dv.SquareMagnitude(),want=dot(j.dd,j.n)/dot(j.d,j.d);
        curvatureErrorPerMm=Math.max(curvatureErrorPerMm,Math.abs(k-want));
      }
    }
  }
  need(maxGapMm<=p.toleranceMm&&maxAngleDeg<=.1&&curvatureErrorPerMm<=.001,'接缝超差，请核对两边方向、张力与支撑面。','FREEFORM_TOLERANCE');
  const face=faceOf(surface,ctx);
  const seamQuality=bridgeSeamQuality(face,[first,second],129,
    {gapMm:p.toleranceMm,angleDeg:.1,curvatureDeltaPerMm:.001},ctx);
  for(const edge of seamQuality.edges)if(edge.continuity==='G0')edge.maxAngleDeg=null;
  const seamAngles=seamQuality.edges.map(edge=>edge.maxAngleDeg).filter(Number.isFinite);
  seamQuality.maxAngleDeg=seamAngles.length?Math.max(...seamAngles):null;
  const controlReport=checkControls(face,data,config,seamQuality,ctx);
  return {shapes:[face],report:{maxGapMm,
    maxAngleDeg:pureG0?null:maxAngleDeg,
    curvatureErrorPerMm:first.continuity==='G2'||second.continuity==='G2'?curvatureErrorPerMm:null,
    factor,scores,seamQuality,pairing:{reverseSecond,autoAligned},
    controls:controlReport,samplesPerSeam:129,areaMm2:cad.measureArea(face)}};
}
