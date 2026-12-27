import {cross,curveReader,distance,dot,fail,joinMm,norm,readShape,scale,sub,tuple,unit} from './exact-input.js';

const need=(condition,message)=>{if(!condition)fail('FREEFORM_BRIDGE',message);};
const clamp=t=>Math.min(1,Math.max(0,t));

// Integrate speed rather than chord lengths. A straight rational spline
// can have arbitrarily uneven parameter speed with zero chord error.
function arcMap(edge,reader,{oc,hold}) {
  const p=hold(new oc.gp_Pnt()),d=hold(new oc.gp_Vec());
  const span=reader.last-reader.first;
  function speed(t){
    reader.curve.D1(reader.first+span*t,p,d);
    return norm(tuple(d))*span;
  }
  function tangent(t){
    const v=speed(t);
    need(v>1e-10&&Number.isFinite(v),'边链切向退化，请检查重合点和零长边。');
    return scale(tuple(d),span/v);
  }
  if(edge.geomType==='LINE'||edge.geomType==='CIRCLE')return {length:edge.length,fraction:clamp,tangent};
  function length(a,b){
    const h=(b-a)/2,m=(a+b)/2;
    const pair=x=>speed(m-h*x)+speed(m+h*x);
    return h*(.5688888888888889*speed(m)+.4786286704993665*pair(.5384693101056831)+.2369268850561891*pair(.906179845938664));
  }
  const table=[{t:0,s:0}];
  function interval(a,b,estimate,depth){
    const mid=(a+b)/2,left=length(a,mid),right=length(mid,b);
    need(table.length<2048&&depth<=16,'边链弧长求积超出容量，请先分段。');
    if(Math.abs(left+right-estimate)>1e-11*(1+left+right)){
      interval(a,mid,left,depth+1);interval(mid,b,right,depth+1);
    }else table.push({t:b,s:table.at(-1).s+left+right});
  }
  for(let i=0;i<32;i++)interval(i/32,(i+1)/32,length(i/32,(i+1)/32),0);
  const total=table.at(-1).s;
  function fraction(f){
    if(f<=0||f>=1)return clamp(f);
    const target=total*f;
    let i=0,j=table.length-1;
    while(j-i>1){
      const k=(i+j)>>1;
      if(table[k].s<target)i=k;else j=k;
    }
    const a=table[i],b=table[j];
    let lo=a.t,hi=b.t,t=lo+(hi-lo)*(target-a.s)/(b.s-a.s);
    for(let k=0;k<32;k++){
      const error=a.s+length(a.t,t)-target;
      if(Math.abs(error)<1e-11*(1+total))return t;
      if(error>0)hi=t;else lo=t;
      const next=t-error/speed(t);
      t=next>lo&&next<hi?next:(lo+hi)/2;
    }
    fail('FREEFORM_BRIDGE','无法唯一确定边链弧长位置。');
  }
  return {length:total,fraction,tangent};
}

function chain(sources,item,label,cache,ctx){
  const {hold,oc}=ctx,{refIndex,faceId,continuity}=item;
  const edgeIds=item.edgeIds??[item.edgeId];
  need(Array.isArray(edgeIds)&&edgeIds.length>0&&edgeIds.length<=16&&edgeIds.every(Number.isSafeInteger)&&
    !(item.edgeIds!==undefined&&item.edgeId!==undefined),label+'侧请选择 1–16 条边，单边号与边号数组不可混用。');
  need(['G0','G1','G2'].includes(continuity),label+'侧请选择 G0、G1 或 G2。');
  const face=readShape(sources,item,'faces',hold,cache),boundary=face.edges.map(hold);
  need(continuity!=='G2'||['PLANE','CYLINDRE','BSPLINE_SURFACE'].includes(face.geomType),
    label+'侧 G2 边链需要平面、圆柱面或 B 样条支撑面。');
  const nodes=[],edges=[];
  function node(p){
    const near=nodes.filter(n=>distance(n.p,p)<=joinMm);
    need(near.length<2,label+'侧存在不唯一的端点。');
    const n=near[0]??{p,degree:0};
    if(!near.length)nodes.push(n);
    need(++n.degree<=2,label+'侧边链分叉。');
    return n;
  }
  for(const edgeId of edgeIds){
    const source={refIndex,faceId,edgeId},edge=readShape(sources,source,'edges',hold,cache);
    need(!edges.some(e=>e.edge.isSame(edge)),label+'侧重复选择边 '+edgeId+'。');
    need(boundary.some(e=>e.isSame(edge)),label+'侧边 '+edgeId+' 不属于指定支撑面 '+faceId+'。');
    need(!oc.BRep_Tool.Degenerated(edge.wrapped)&&!oc.BRep_Tool.IsClosed(edge.wrapped,face.wrapped),
      label+'侧边 '+edgeId+' 是退化边或周期缝。');
    const reader=curveReader(edge,oc,hold),arc=arcMap(edge,reader,ctx);
    need(arc.length>joinMm&&Number.isFinite(arc.length),label+'侧边 '+edgeId+' 长度无效。');
    edges.push({edge,face,source,continuity,reader,arc,start:node(reader.at(0)),end:node(reader.at(1))});
  }
  const closed=nodes.every(n=>n.degree===2);
  const [first,next]=edges;
  let from=first.start;
  if(next&&(first.start===next.start||first.start===next.end)&&first.end!==next.start&&first.end!==next.end)from=first.end;
  const anchor=from;
  let total=0;
  for(const part of edges){
    need(part.start===from||part.end===from,label+'侧边链断开或顺序错误，请沿轮廓逐段选取。');
    part.flip=part.start!==from;
    from=part.flip?part.start:part.end;
    part.offset=total;total+=part.arc.length;
  }
  need((closed&&from===anchor)||(!closed&&anchor.degree===1&&from.degree===1),label+'侧边链未形成一条无分叉路径。');
  function at(s){
    const x=clamp(s)*total;
    const part=edges.find(e=>e.offset+e.arc.length>=x)??edges.at(-1);
    const f=(x-part.offset)/part.arc.length,t=part.arc.fraction(part.flip?1-f:f);
    return {part,t,point:part.reader.at(t)};
  }
  const joints=edges.slice(1).map(e=>e.offset/total);
  const corners=(closed?[...joints,1]:joints).filter((s,i)=>{
    const a=edges[i],b=edges[(i+1)%edges.length];
    const cosine=dot(a.arc.tangent(a.flip?0:1),b.arc.tangent(b.flip?1:0))*(a.flip===b.flip?1:-1);
    need(cosine>-.999,label+'侧边链在接头折返。');
    return cosine<1-1e-9;
  });
  return {face,edges,at,closed,joints,corners,lengthMm:total,continuity};
}

function mapStations(a,b,x){
  const k=Math.max(1,a.findIndex(t=>t>=x));
  return b[k-1]+(x-a[k-1])*(b[k]-b[k-1])/(a[k]-a[k-1]);
}

const wrap=s=>s-Math.floor(s);

// Circular correlation establishes a phase bracket; refine its stationary
// point in continuous arc length. B's origin can lie inside any A segment.
function phases(a,b,reverse){
  if(!a.closed)return [0];
  const n=64,sign=reverse?-1:1;
  const A=Array.from({length:n},(_,i)=>a.at(i/n).point);
  const B=Array.from({length:n},(_,i)=>b.at(i/n).point);
  const costs=B.map((_,k)=>A.reduce((v,p,i)=>v+distance(p,B[(n+k+sign*i)%n])**2,0));
  const low=Math.min(...costs),high=Math.max(...costs);
  if(high-low<=1e-12*(1+high))return [];
  function derivative(start){
    return A.reduce((sum,p,i)=>{
      const {point,part,t}=b.at(wrap(start+sign*i/n));
      return sum+dot(sub(point,p),part.arc.tangent(t))*(part.flip?-1:1);
    },0);
  }
  const minima=costs.flatMap((x,i)=>x<=costs[(n+i-1)%n]&&x<costs[(i+1)%n]?[i]:[]);
  need(minima.length<=8,'闭环起点存在过多可能的对应位置。');
  return minima.map(i=>{
    let lo=(i-1)/n,hi=(i+1)/n;
    for(let k=0;k<40;k++){
      const mid=(lo+hi)/2;
      if(derivative(mid)<0)lo=mid;else hi=mid;
    }
    const phase=wrap((lo+hi)/2);
    return Math.min(phase,1-phase)<1e-11?0:phase;
  });
}

function pair(a,b,reverse,phase){
  const A=[0,...a.corners,1],B=[0,...b.corners,1];
  if(reverse)B.reverse();
  const sign=reverse?-1:1;
  const toB=a.closed?x=>wrap(phase+sign*x):x=>mapStations(A,B,x);
  const toA=a.closed?y=>wrap((y-phase)*sign):y=>reverse?mapStations([...B].reverse(),[...A].reverse(),y):mapStations(B,A,y);
  const joints=[0,...a.joints,...b.joints.map(toA),...(a.closed?[toA(0)]:[]),1]
    .sort((x,y)=>x-y).filter((x,i,r)=>!i||x-r[i-1]>1e-10);
  joints[joints.length-1]=1;
  const stations=[0];
  for(const [i,end] of joints.slice(1).entries()){
    const width=end-joints[i],count=a.closed?Math.max(1,Math.ceil(4*width-1e-9)):1;
    for(let j=1;j<=count;j++)stations.push(j===count?end:joints[i]+width*j/count);
  }
  const at=s=>[a.at(s),b.at(toB(s))];
  let cost=0,previous;
  for(let i=0;i<=32;i++){
    const [p,q]=at(i/32).map(value=>value.point),delta=sub(q,p);
    cost+=dot(delta,delta);
    if(previous){
      const [u,v]=previous;
      const n=unit(cross(sub(p,u),delta)),m=unit(cross(sub(q,v),delta));
      if(!n||!m||dot(n,m)<=0)return null;
    }
    previous=[p,q];
  }
  const segments=stations.slice(1).map((end,i)=>{
    const start=stations[i],mid=(start+end)/2;
    const feature=a.corners.includes(start);
    return {start,end,feature,at:t=>at(start+t*(end-start)),sources:at(mid).map(({part})=>part.source)};
  });
  return {cost,segments,pairing:reverse?'reverse':'direct',phase};
}

export function prepareBridgeChains(sources,params,ctx){
  const cache=new Map(),a=chain(sources,params.a,'A',cache,ctx),b=chain(sources,params.b,'B',cache,ctx);
  need(a.closed===b.closed,'不能把闭环与开放边链配对。');
  need(!a.closed||!a.corners.length&&!b.corners.length,'闭环接头须光顺，检测到折角。');
  need(a.corners.length===b.corners.length,'两侧折角特征数不匹配。');
  need(!a.corners.length||[a,b].every(side=>side.continuity==='G0'),'折角处不能保证光顺，请分段处理或明确指定 G0。');
  for(const e of a.edges){
    const query=ctx.hold(new ctx.cad.DistanceQuery(e.edge));
    for(const f of b.edges){
      need(!e.edge.isSame(f.edge),'两侧不能重复使用同一条边。');
      need(query.distanceTo(f.edge)>joinMm,'两侧边链相交、接触或跨度过小。');
    }
  }
  const candidates=[false,true].filter(r=>params.pairing==='auto'||params.pairing===(r?'reverse':'direct'))
    .flatMap(r=>phases(a,b,r).map(phase=>pair(a,b,r,phase))).filter(Boolean).sort((x,y)=>x.cost-y.cost);
  const [best,other]=candidates;
  if(!best&&params.pairing==='auto'&&!a.closed){
    const left=sub(a.at(1).point,a.at(0).point),right=sub(b.at(1).point,b.at(0).point);
    need(Math.abs(dot(left,right))>1e-10*norm(left)*norm(right),'两侧端点对应有歧义或扭转。');
  }
  need(best,'边链配对扭转或跨度退化，请检查接入方向。');
  need(!other||other.cost-best.cost>1e-9*(1+best.cost),'边链对应有歧义，请明确同向或反向。');
  return {a,b,...best};
}
