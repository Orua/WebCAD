export function cubicAxis(n){
  return {degree:3,knots:Array.from({length:n+1},(_,i)=>i/n),
    multiplicities:[4,...Array(n-1).fill(1),4]};
}

// Restrict a periodic cubic control ring to [first,last] knot spans,
// clamping both ends. Its two jets are identical to the parent's.
export function ringArc(row,first=0,last=row.length){
  const n=row.length,at=i=>row[(i+n)%n];
  const seam=i=>at(i).map((x,d)=>(4*x+at(i-1)[d]+at(i+1)[d])/6);
  const near=(i,j)=>at(i).map((x,d)=>(2*x+at(j)[d])/3);
  return [seam(first),near(first,first+1),...row.slice(first+1,last),near(last,last-1),seam(last)];
}

// Serialized into QuickJS, like validateFlatBack. Consecutive spokes
// must describe one turn, in the same order for every ring.
export function validateRadial(input) {
  const bad=(message,path='rings')=>{
    throw Object.assign(new Error(message),{code:'PARAM_SCHEMA_INVALID',stage:'build',path});
  };
  if (!input || Object.keys(input).some(k=>!['center','rings','baseZ'].includes(k)))
    bad('只接受 center、rings 和 baseZ');
  const {center,rings,baseZ=0}=input;
  const point=p=>Array.isArray(p)&&p.length===3&&p.every(v=>Number.isFinite(v)&&Math.abs(v)<=1e6)&&p[2]>baseZ+1e-5;
  if (!Number.isFinite(baseZ)||Math.abs(baseZ)>1e6||!point(center)) bad('请检查中心点和底面高度','center');
  const n=rings?.[0]?.length;
  if (!Array.isArray(rings)||rings.length<3||rings.length>48||!Number.isInteger(n)||n<8||n>160)
    bad('需要 3–48 圈控制点，每圈 8–160 点');
  const cross=(a,b,c)=>(b[0]-a[0])*(c[1]-a[1])-(b[1]-a[1])*(c[0]-a[0]);
  let sign=0;
  for (let i=0;i<rings.length;i++) {
    const row=rings[i];
    if (!Array.isArray(row)||row.length!==n||!row.every(point))
      bad('每圈点数必须相等且所有控制点高于底面','rings['+i+']');
    let turn=0;
    for(let j=0;j<n;j++){
      const next=(j+1)%n,p=row[j],q=row[next],a=cross(center,p,q),path='rings['+i+']['+j+']';
      sign ||= Math.sign(a);
      if(sign*a<=1e-10) bad('各圈须同向围绕中心，不能重复首点',path);
      turn+=Math.atan2(a,(p[0]-center[0])*(q[0]-center[0])+(p[1]-center[1])*(q[1]-center[1]));
      if(!i){
        if(Math.abs(p[2]-center[2])>1e-8)bad('第一圈与中心等高，保证中心水平切平面',path);
      }else{
        const b=rings[i-1][j],c=rings[i-1][next];
        if([cross(b,p,q),cross(p,q,c),cross(q,c,b),cross(c,b,p)].some(x=>sign*x<=1e-10))
          bad('径向控制圈折回，请检查局部扭转和间距',path);
      }
    }
    if(Math.abs(Math.abs(turn)-2*Math.PI)>1e-6)bad('每圈只能绕中心一次');
  }
}

// Clamp a uniform periodic cubic at its seam without changing the curve.
// Both derivatives match because the first two and last two control
// intervals are extracted from the very same periodic span.
export function radialGrid({center,rings}) {
  const n=rings[0].length;
  return {poles:[Array(n+3).fill(center),...rings.map(row=>ringArc(row))],u:cubicAxis(rings.length-2),v:cubicAxis(n)};
}
