import {cut,endRows} from './grid-bridge.js';

import {cubicAxis,ringArc} from './radial-grid.js';

// Shared by the isolated script API and file replay.
export function validateRim(input,checkRing,checkGrid){
  const fail=message=>{throw Object.assign(new Error(message),{code:'PARAM_SCHEMA_INVALID',stage:'build',path:'attachments'});};
  if(!input||Object.keys(input).some(k=>!['center','rings','attachments','part','baseZ'].includes(k)))
    fail('只接受 center、rings、attachments、part 和 baseZ');
  const {center,rings,attachments,part,baseZ=0}=input;
  checkRing({center,rings,baseZ});
  if(!Array.isArray(attachments)||!attachments.length||attachments.length>8)
    fail('请提供 1–8 个周缘接合区');
  if(part!==undefined&&(!Number.isInteger(part)||part<0||part>attachments.length))
    fail('part 为 0 时单独输出主体，1 起单独输出接件；省略时输出整件');
  let last=-1,total=0;
  for(const a of attachments){
    if(!a||Object.keys(a).some(k=>!['start','rows','trim','handle'].includes(k)))fail('周缘接件参数无效');
    const {start,rows,trim=.2,handle=.35}=a;
    checkGrid({points:rows,baseZ});
    if(rows.length>80||rows[0].length>79)fail('每个接件最多 80 行 79 列');
    total+=rows.length*rows[0].length;
    if(total>10000)fail('接件总点数超过 10000');
    if(!Number.isInteger(start)||start<=last||start<0)fail('起始列按顺序递增，各区之间至少留一个跨度');
    last=start+rows[0].length-1;
    if(last>rings[0].length)fail('周缘区不得越过闭合缝');
    if(!Number.isFinite(trim)||(trim!==0&&(trim<.01||trim>.45))||
       !Number.isFinite(handle)||handle<.01||handle>1)fail('trim 为 0 或 0.01–0.45，handle 为 0.01–1');
  }
  if(last===rings[0].length&&attachments[0].start===0)fail('闭合缝处两个接件之间须留空');
}

// A core and any number of disjoint rim arcs, each with its own local
// bridge and retained end. Exposed arcs alone get vertical side walls.
export function rimPieces({rings,attachments,part,baseZ=0},core,checkGrid){
  if(part===0)return {pieces:[core],boundaries:[[core.poles.at(-1),core.v]]};
  // Split the cap only along spoke boundaries. A single unsplit rim edge
  // leaves free edges when sewn to several independently trimmed strips.
  const pieces=[],boundaries=[],rim=rings.at(-1);
  const sector=(first,end)=>{
    pieces.push({u:core.u,v:cubicAxis(end-first),
      poles:[Array(end-first+3).fill(core.poles[0][0]),...rings.map(r=>ringArc(r,first,end))]});
  };
  let prev=0;
  const gap=end=>{
    if(end>prev){
      sector(prev,end);
      boundaries.push([ringArc(rim,prev,end),cubicAxis(end-prev)]);
    }
  };
  for(const [i,a] of attachments.entries()){
    const {start,rows,trim=.2,handle=.35}=a;
    const count=rows[0].length-1,end=start+count;
    const root=ringArc(rim,start,end);
    // Unclamped inner columns are carried through, with endpoint
    // handles one third of the first/last control interval away.
    const near=(p,q)=>p.map((x,k)=>(2*x+q[k])/3);
    const poles=[root,...rows.map(row=>[row[0],near(row[0],row[1]),...row.slice(1,-1),
      near(row.at(-1),row.at(-2)),row.at(-1)])];
    const v=cubicAxis(count),u=cubicAxis(poles.length-3);
    checkGrid({points:poles,baseZ});
    const full={poles,u,v};
    if(part===i+1)return {pieces:[full]};
    gap(start);
    sector(start,end);
    const strip=[];
    if(trim){
      const main=cut(full,trim,false);
      const inner=ringArc(rings.at(-2),start,end);
      const tangent=root.map((p,j)=>p.map((x,k)=>x+handle*(x-inner[j][k])));
      const bridge=[root,tangent,...endRows(main,true,.65).reverse()];
      checkGrid({points:bridge,baseZ});
      strip.push({poles:bridge,u:cubicAxis(1),v},main);
    }else strip.push(full);
    pieces.push(...strip);
    for(const piece of strip)boundaries.push([piece.poles.map(row=>row[0]),piece.u]);
    boundaries.push([poles.at(-1),v]);
    for(const piece of strip.reverse())boundaries.push([piece.poles.map(row=>row.at(-1)),piece.u]);
    prev=end;
  }
  gap(rim.length);
  return {pieces,boundaries};
}
