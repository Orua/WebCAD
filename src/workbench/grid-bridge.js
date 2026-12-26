import {uniformSurfaceGrid} from '../uniform-surface-grid.js';

// Shared by QuickJS and replay. Grids run in U order with identical V
// parameters. The last row of each grid meets the first of the next one.
export function validateBridge(input, validateGrid) {
  const fail=(message,path)=>{throw Object.assign(new Error(message),{code:'PARAM_SCHEMA_INVALID',stage:'build',path});};
  if(!input||Object.keys(input).some(k=>!['grids','joins','baseZ'].includes(k)))
    fail('只接受 grids、joins、baseZ','grids');
  const {grids,joins,baseZ=0}=input;
  if(!Array.isArray(grids)||grids.length<2||grids.length>6||
     !Array.isArray(joins)||joins.length!==grids.length-1)
    fail('需要 2–6 片主面，相邻主面之间各设一个过渡','joins');
  let total=0;
  for(let i=0;i<grids.length;i++){
    const points=grids[i];
    validateGrid({points,baseZ});
    total+=points.length*points[0].length;
    if(total>10000) fail('主面总点数不得超过 10000','grids');
    if(!i)continue;
    const previous=grids[i-1].at(-1),next=points[0];
    if(previous.length!==next.length||previous.some((p,j)=>p.some((x,k)=>Math.abs(x-next[j][k])>1e-6)))
      fail('接界处两行坐标须逐点重合且同序','grids['+i+'][0]');
    const join=joins[i-1];
    if(join?.continuity!==undefined&&!['G1','G2'].includes(join.continuity))
      fail('接续方式须为 G1 或 G2','joins['+(i-1)+'].continuity');
    if(!join||Object.keys(join).some(k=>!['before','after','tension','continuity'].includes(k))||
       [join.before,join.after].some(t=>!Number.isFinite(t)||t<.001||t>.45)||
       (join.tension!==undefined&&(!Number.isFinite(join.tension)||join.tension<.1||join.tension>1)))
      fail('退让比例须在 0.001–0.45，切向系数须在 0.1–1','joins['+(i-1)+']');
  }
  // Joining rows through a reversed or overlapping piece can look valid
  // when each grid is considered independently.
  const layout=grids.flatMap((grid,i)=>i===0?grid:grid.slice(1));
  validateGrid({points:layout,baseZ},layout.length);
}

function compress(flat) {
  const knots=[],multiplicities=[];
  for(const t of flat){
    if(t===knots.at(-1))multiplicities[multiplicities.length-1]++;
    else {knots.push(t);multiplicities.push(1);}
  }
  return {degree:3,knots,multiplicities};
}

// Cubic knot insertion up to multiplicity three splits the surface exactly.
// Keep the original U domain so a second cut uses the same parameters.
export function cut(grid,t,keepStart) {
  const knots=grid.u.knots.flatMap((k,i)=>Array(grid.u.multiplicities[i]).fill(k));
  let poles=grid.poles;
  const coincident=knots.find(k=>Math.abs(t-k)<1e-10);
  if(coincident!==undefined)t=coincident;
  let k=knots.findLastIndex(x=>x<=t);
  for(let s=knots.filter(x=>x===t).length;s<3;s++){
    const rows=poles.slice(0,k-2);
    for(let i=k-2;i<=k-s;i++){
      const w=(t-knots[i])/(knots[i+3]-knots[i]);
      rows.push(poles[i].map((p,j)=>p.map((x,c)=>w*x+(1-w)*poles[i-1][j][c])));
    }
    poles=rows.concat(poles.slice(k-s));
    knots.splice(++k,0,t);
  }
  return keepStart
    ? {poles:poles.slice(0,k-2),u:compress([...knots.slice(0,k+1),t]),v:grid.v}
    : {poles:poles.slice(k-3),u:compress([t,...knots.slice(k-2)]),v:grid.v};
}

export function endRows(grid,atStart,tension){
  const k=grid.u.knots;
  const delta=atStart?k[1]-k[0]:k.at(-1)-k.at(-2);
  const distance=atStart?k[0]:1-k.at(-1);
  const boundary=grid.poles.at(atStart?0:-1),inside=grid.poles.at(atStart?1:-2);
  const tangent=boundary.map((p,j)=>p.map((x,c)=>x+(x-inside[j][c])*tension*distance/delta));
  return [boundary,tangent];
}

// A clamped cubic end and its first two derivatives in the outward
// direction. Use the actual knot distances after trimming, including
// the single-span case. V is unchanged so mixed derivatives match too.
function curvatureRows(grid,atStart,tension){
  const knots=atStart?grid.u.knots:[...grid.u.knots].reverse();
  const [a,b,c]=atStart?grid.poles:[...grid.poles].reverse();
  const h=Math.abs(knots[1]-knots[0]);
  const span=Math.abs((knots[2]??knots[1])-knots[0]);
  const speed=2*(atStart?knots[0]:1-knots[0])*tension;
  const row=order=>a.map((point,j)=>point.map((x,k)=>{
    const delta=(x-b[j][k])/h;
    const d1=3*speed*delta;
    if(order===1)return x+d1/5;
    const d2=6*speed*speed*(delta+(c[j][k]-b[j][k])/span)/h;
    return x+2*d1/5+d2/20;
  }));
  return [a,row(1),row(2)];
}

export function bridgeGrids({grids,joins,baseZ=0},validateGrid){
  const pieces=[];
  grids.forEach((points,i)=>{
    let main=uniformSurfaceGrid(points);
    if(i>0)main=cut(main,joins[i-1].after,false);
    if(i<joins.length)main=cut(main,1-joins[i].before,true);
    if(i){
      const left=pieces.at(-1), strength=joins[i-1].tension??.72;
      const rows=joins[i-1].continuity==='G2'?curvatureRows:endRows;
      const poles=[...rows(left,false,strength),...rows(main,true,strength).reverse()];
      // Construction, not a fit: same V basis, shared boundary and
      // proportional U derivatives at every point along each side.
      validateGrid({points:poles,baseZ});
      pieces.push({poles,u:{degree:poles.length-1,knots:[0,1],multiplicities:[poles.length,poles.length]},v:main.v});
    }
    pieces.push(main);
  });
  return pieces;
}
