import {validateRadial} from './radial-grid.js';
import {uniformSurfaceGrid} from '../uniform-surface-grid.js';

// Shared by QuickJS and replay. Grids run in U order with identical V
// parameters. The last row of each grid meets the first of the next one.
export function validateBridge(input, validateGrid, checkRing=validateRadial) {
  const fail=(message,path)=>{throw Object.assign(new Error(message),{code:'PARAM_SCHEMA_INVALID',stage:'build',path});};
  if(!input||Object.keys(input).some(k=>!['grids','joins','baseZ','capCenter','capReliefs'].includes(k)))
    fail('只接受 grids、joins、baseZ 和可选的 capCenter、capReliefs','grids');
  const {grids,joins,baseZ=0,capCenter}=input;
  const closed=capCenter!==undefined;
  if(!Array.isArray(grids)||grids.length<2||grids.length>6||
     !Array.isArray(joins)||joins.length!==grids.length-(closed?0:1))
    fail(closed?'闭环需要 2–6 片主面，最后一道过渡从末片接回首片':'需要 2–6 片主面，相邻主面之间各设一个过渡','joins');
  let total=0;
  for(let i=0;i<grids.length;i++){
    const points=grids[i];
    validateGrid({points,baseZ});
    total+=points.length*points[0].length;
    if(total>10000) fail('主面总点数不得超过 10000','grids');
  }
  for(let i=0;i<joins.length;i++){
    const nextIndex=(i+1)%grids.length;
    const previous=grids[i].at(-1),next=grids[nextIndex][0];
    if(previous.length!==next.length||previous.some((p,j)=>p.some((x,k)=>Math.abs(x-next[j][k])>1e-6)))
      fail('接界处两行坐标须逐点重合且同序','grids['+nextIndex+'][0]');
    const join=joins[i];
    if(join?.continuity!==undefined&&!['G1','G2'].includes(join.continuity))
      fail('接续方式须为 G1 或 G2','joins['+i+'].continuity');
    if(join?.preserveCenter!==undefined &&
       (typeof join.preserveCenter!=='boolean'||(join.preserveCenter&&join.continuity!=='G2')))
      fail('保留中段仅用于 G2 接续','joins['+i+'].preserveCenter');
    if(join?.sections!==undefined){
      const spec=join.sections;
      if(!spec||Object.keys(spec).some(k=>!['angleDeg','offsetsMm'].includes(k))||
         !Number.isFinite(spec.angleDeg)||Math.abs(spec.angleDeg)>3600||
         !Array.isArray(spec.offsetsMm)||spec.offsetsMm.length<1||spec.offsetsMm.length>5||
         spec.offsetsMm.some((x,j)=>!Number.isFinite(x)||Math.abs(x)>1e6||(j&&x<=spec.offsetsMm[j-1])))
        fail('剖面需要角度和 1–5 个递增的毫米偏距','joins['+i+'].sections');
    }
    if(!join||Object.keys(join).some(k=>!['before','after','tension','continuity','preserveCenter','sections'].includes(k))||
       [join.before,join.after].some(t=>!Number.isFinite(t)||t<.001||t>.45)||
       (join.tension!==undefined&&(!Number.isFinite(join.tension)||join.tension<.1||join.tension>1)))
      fail('退让比例须在 0.001–0.45，切向系数须在 0.1–1','joins['+i+']');
  }
  // Joining rows through a reversed or overlapping piece can look valid
  // when each grid is considered independently.
  const layout=grids.flatMap((grid,i)=>i===0?grid:grid.slice(1));
  if(input.capReliefs!==undefined&&(!closed||!Array.isArray(input.capReliefs)||input.capReliefs.length>16))
    fail('平台浮面须指定闭环中心，最多 16 处','capReliefs');
  if(closed){
    const spokes=layout.slice(0,-1);
    const rings=spokes[0].map((_,j)=>spokes.map(row=>row[j]));
    checkRing({center:capCenter,rings,baseZ});
    for(const [i,relief] of (input.capReliefs??[]).entries()){
      const path='capReliefs['+i+']';
      if(!relief||Object.keys(relief).some(k=>!['center','rings'].includes(k)))
        fail('每处浮面需要 center 和 rings',path);
      try{checkRing({...relief,baseZ});}
      catch(error){fail(error.message,path+'.'+error.path);}
      total+=relief.rings.length*relief.rings[0].length;
      if(total>10000)fail('主面和浮面总点数不得超过 10000',path);
      if(relief.center[2]<=capCenter[2]||relief.rings.some((row,j)=>row.some(point=>
        j>=relief.rings.length-2?Math.abs(point[2]-capCenter[2])>1e-8:point[2]<capCenter[2])))
        fail('浮面须高于平台，最外两圈与平台等高',path+'.rings');
    }
  }else validateGrid({points:layout,baseZ},layout.length);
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

// Keep the cubic guide exactly on [0.35,0.65]. Raise its degree twice,
// insert C2 breaks and change only the end acceleration basis functions.
// Their supports end at the first and last interior knot respectively.
function guidedBridge(left,right,strength){
  const h=.35;
  const blend=(a,b,t)=>a.map((p,j)=>p.map((x,k)=>x+t*(b[j][k]-x)));
  let poles=[...endRows(left,false,strength),...endRows(right,true,strength).reverse()];
  for(const degree of [4,5]){
    poles=[poles[0],...poles.slice(1).map((row,i)=>blend(row,poles[i],(i+1)/degree)),poles.at(-1)];
  }
  const knots=[...Array(6).fill(0),...Array(6).fill(1)];
  for(const t of [h,1-h]){
    for(let s=0;s<3;s++){
      const k=knots.findLastIndex(x=>x<=t);
      const next=poles.slice(0,k-4);
      for(let i=k-4;i<=k-s;i++){
        next.push(blend(poles[i-1],poles[i],(t-knots[i])/(knots[i+5]-knots[i])));
      }
      poles=next.concat(poles.slice(k-s));
      knots.splice(k+1,0,t);
    }
  }
  // Relative to the source derivative, guide speed is tension*trim. curvatureRows
  // uses 2*tension*trim in the local parameter of a single span.
  poles[2]=curvatureRows(left,false,.5*h*strength)[2];
  poles[poles.length-3]=curvatureRows(right,true,.5*h*strength)[2];
  return {poles,u:{degree:5,knots:[0,h,1-h,1],multiplicities:[6,3,3,6]},v:left.v};
}

export function bridgeGrids({grids,joins,baseZ=0,capCenter},validateGrid){
  const mains=grids.map((points,i)=>{
    let main=uniformSurfaceGrid(points);
    if(i||capCenter)main=cut(main,joins.at(i-1).after,false);
    if(i<joins.length)main=cut(main,1-joins[i].before,true);
    return main;
  });
  const pieces=[];
  for(const [i,left] of mains.entries()){
    pieces.push(left);
    const join=joins[i];
    if(!join)continue;
    const right=mains[(i+1)%mains.length],strength=join.tension??.72;
    if(join.preserveCenter){
      const piece=guidedBridge(left,right,strength);
      validateGrid({points:piece.poles,baseZ});
      pieces.push(piece);
      continue;
    }
    const rows=join.continuity==='G2'?curvatureRows:endRows;
    const poles=[...rows(left,false,strength),...rows(right,true,strength).reverse()];
    validateGrid({points:poles,baseZ});
    pieces.push({poles,u:{degree:poles.length-1,knots:[0,1],multiplicities:[poles.length,poles.length]},v:left.v});
  }
  return pieces;
}
