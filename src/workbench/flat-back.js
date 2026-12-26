import {uniformSurfaceGrid} from '../uniform-surface-grid.js';
import {sewFaces} from '../surface-repair.js';
import {radialGrid,validateRadial} from './radial-grid.js';
import {inspectBridge} from './bridge-inspection.js';
import {bridgeGrids,validateBridge,endRows} from './grid-bridge.js';
import {rimPieces,validateRim} from './rim-bridge.js';
// The same validation must run for scripts and for recipes read from disk.
// This function is serialized into the isolated interpreter, so keep it pure.
export function validateFlatBack(input,maxRows=81) {
  function invalid(message, path = 'points') {
    throw Object.assign(new Error(message), {code:'PARAM_SCHEMA_INVALID', stage:'build', path});
  }
  if (!input || typeof input !== 'object' || Object.keys(input).some(k=>!['points','baseZ'].includes(k)))
    invalid('只接受 points 和可选的 baseZ');
  const {points, baseZ=0} = input;
  if (!Number.isFinite(baseZ) || Math.abs(baseZ)>1e6) invalid('底面高度无效','baseZ');
  const cols = points?.[0]?.length;
  if (!Array.isArray(points) || points.length<4 || points.length>maxRows ||
      !Number.isInteger(cols) || cols<4 || cols>81)
    invalid('平背曲面要求 4–81 行、4–81 列的有序点阵');
  let sign = 0;
  const cross = (a,b,c) => (b[0]-a[0])*(c[1]-a[1])-(b[1]-a[1])*(c[0]-a[0]);
  for (let i=0; i<points.length; ++i) {
    const row = points[i];
    if (!Array.isArray(row) || row.length!==cols) invalid('每行点数必须相同', 'points['+i+']');
    for (let j=0; j<cols; ++j) {
      const p = row[j];
      const path = 'points['+i+']['+j+']';
      if (!Array.isArray(p) || p.length!==3 || p.some(v=>!Number.isFinite(v)||Math.abs(v)>1e6) || p[2]<=baseZ+1e-5)
        invalid('每个点必须为有限的 [x,y,z]，且高于底面',path);
      if (!i || !j) continue;
      const a = points[i-1][j-1], b = row[j-1], d = points[i-1][j];
      for (const area of [cross(a,b,p), cross(b,p,d), cross(p,d,a), cross(d,a,b)]) {
        sign ||= Math.sign(area);
        if (area*sign<=1e-10) invalid('点阵在 XY 投影翻转、重合或折回，请检查相邻行列',path);
      }
    }
  }
  const perimeter=[
    ...points[0].map((point,column)=>({point,row:0,column})),
    ...points.slice(1).map((row,i)=>({point:row[cols-1],row:i+1,column:cols-1})),
    ...points.at(-1).slice(0,-1).map((point,column)=>({point,row:points.length-1,column})).reverse(),
    ...points.slice(1,-1).map((row,i)=>({point:row[0],row:i+1,column:0})).reverse(),
  ];
  const intersects=(a,b,c,d)=>{
    for(const axis of [0,1]){
      if(Math.max(a[axis],b[axis])<Math.min(c[axis],d[axis]) ||
         Math.max(c[axis],d[axis])<Math.min(a[axis],b[axis]))return false;
    }
    return cross(a,b,c)*cross(a,b,d)<=0 && cross(c,d,a)*cross(c,d,b)<=0;
  };
  for(let i=0;i<perimeter.length;i++)for(let j=i+2;j<perimeter.length;j++){
    if(i===0&&j===perimeter.length-1)continue;
    const a=perimeter[i], b=perimeter[(i+1)%perimeter.length];
    const c=perimeter[j], d=perimeter[(j+1)%perimeter.length];
    if(intersects(a.point,b.point,c.point,d.point))
      invalid('点阵外缘相交，请检查行列','points['+c.row+']['+c.column+']');
  }
}

// A local orientation test on input points cannot detect folds between
// them. Sample the actual derivatives on each spline knot span.
function verifyProjection(oc,surface,grid,[a,b,c],pathPrefix,skipPole=false){
  const orientation=Math.sign((b[0]-a[0])*(c[1]-a[1])-(b[1]-a[1])*(c[0]-a[0]));
  const samples=knots=>knots.flatMap((start,i)=>i===knots.length-1?[start]:
    [0,.25,.5,.75].map(t=>start+(knots[i+1]-start)*t));
  const point=new oc.gp_Pnt(), du=new oc.gp_Vec(), dv=new oc.gp_Vec();
  try{
    const us=samples(grid.u.knots), vs=samples(grid.v.knots);
    for(const u of us)for(const v of vs){
      if(skipPole&&u===us[0])continue;
      surface.D1(u,v,point,du,dv);
      if(!(orientation*(du.X()*dv.Y()-du.Y()*dv.X())>1e-10)){
        const row=Math.floor((u-us[0])/(us.at(-1)-us[0])*(grid.poles.length-1)),column=Math.floor((v-vs[0])/(vs.at(-1)-vs[0])*(grid.poles[0].length-1));
        throw Object.assign(new Error('插值曲面在相邻行列间发生折回'),{
          code:'PARAM_SCHEMA_INVALID',path:pathPrefix+'['+row+']['+column+']'
        });
      }
    }
  }finally{dv.delete();du.delete();point.delete();}
}

// Use the actual boundary poles and knots, not another fit of sampled
// edges. The bottom isocurves bound one analytic plane.
export function flatBackSolid(cad, input, makeSurface, faceFromSurface) {
  const {points,grids,center,rings,baseZ=0}=input;
  const isRadial=Object.hasOwn(input,'rings');
  const isBridged=Object.hasOwn(input,'grids');
  const isRim=Object.hasOwn(input,'attachments');
  if(isRim)validateRim(input,validateRadial,validateFlatBack);
  else if(isRadial)validateRadial(input);
  else if(isBridged)validateBridge(input,validateFlatBack);
  else validateFlatBack(input);
  const radial=isRadial?radialGrid(input):null;
  const rim=isRim?rimPieces(input,radial,validateFlatBack):null;
  const pieces=rim?.pieces??(isBridged?bridgeGrids(input,validateFlatBack):[radial??uniformSurfaceGrid(points)]);
  const pathPrefix=isRim?'attachments':isRadial?'rings':isBridged?'grids':'points';
  for(const {poles} of pieces)for(let row=0;row<poles.length;row++)for(let col=0;col<poles[row].length;col++){
    if(poles[row][col][2]<=baseZ+1e-6)
      throw Object.assign(new Error('插值控制网触及底面，请加厚或放缓高度变化'),{
        code:'PARAM_SCHEMA_INVALID',path:pathPrefix+'['+row+']['+col+']'
      });
  }
  const net=(poles,u,v)=>({poles,uDegree:u.degree,vDegree:v.degree,
    uKnotUnique:u.knots,uMult:u.multiplicities,vKnotUnique:v.knots,vMult:v.multiplicities});
  const linear={degree:1, knots:[0,1], multiplicities:[2,2]};
  const oc=cad.getOC(), owned=[];
  const keep=value=>{owned.push(value);return value;};
  try {
    const baseGrid=isBridged?grids[0]:points;
    const basis=isRadial?[center,rings[0][0],rings[0][1]]:[baseGrid[0][0],baseGrid[1][0],baseGrid[0][1]];
    const capEdges=[];
    const faces=pieces.map(grid=>{
      const top=keep(makeSurface(cad,net(grid.poles,grid.u,grid.v)));
      const pole=isRadial&&grid.poles[0].every(p=>p===grid.poles[0][0]);
      verifyProjection(oc,top,grid,basis,pathPrefix,pole);
      if(isBridged&&input.capCenter){
        // Exact V=0 boundary, including the final bridge. Its end heights
        // and all U poles lie in the plane required by the ring validator.
        const root=keep(top.VIso(grid.v.knots[0]));
        const maker=keep(new oc.BRepBuilderAPI_MakeEdge(root));
        if(!maker.IsDone())throw Error('无法构造闭环内缘');
        capEdges.push(keep(cad.cast(maker.Edge())));
      }
      return keep(faceFromSurface(cad,top));
    }),edges=[];
    const first=pieces[0],last=pieces.at(-1);
    if(capEdges.length){
      const winding=([x,y],a,b)=>Math.sign((a[0]-x)*(b[1]-y)-(a[1]-y)*(b[0]-x));
      const outerSign=winding(input.capCenter,grids[0][0][0],grids[0][1][0]);
      const holes=(input.capReliefs??[]).map(({center,rings},i)=>{
        const grid=radialGrid({center,rings});
        const top=keep(makeSurface(cad,net(grid.poles,grid.u,grid.v)));
        const basis=[center,rings[0][0],rings[0][1]];
        verifyProjection(oc,top,grid,basis,'capReliefs['+i+'].rings',true);
        const rim=keep(top.UIso(grid.u.knots.at(-1)));
        const maker=keep(new oc.BRepBuilderAPI_MakeEdge(rim));
        if(!maker.IsDone())throw Error('无法构造浮面根部');
        const edge=keep(cad.cast(maker.Edge()));
        faces.push(keep(faceFromSurface(cad,top)));
        return keep(cad.assembleWire([winding(...basis)===outerSign?keep(edge.flipOrientation()):edge]));
      });
      const cap=keep(cad.makeFace(keep(cad.assembleWire(capEdges)),holes));
      if(holes.length){
        const check=keep(new oc.BRepCheck_Analyzer(cap.wrapped,true,false,false));
        if(!check.IsValid())throw Object.assign(new Error('浮面边界须在平台内且互不相交'),{
          code:'PARAM_SCHEMA_INVALID',path:'capReliefs'
        });
      }
      faces.push(cap);
    }
    const boundaries=capEdges.length?pieces.map(({poles,u})=>[poles.map(row=>row.at(-1)),u]):rim?.boundaries??(isRadial&&!isRim?[[last.poles.at(-1),last.v]]:[
      [first.poles[0],first.v],
      ...pieces.map(({poles,u})=>[poles.map(row=>row.at(-1)),u]),
      [last.poles.at(-1),last.v],
      ...[...pieces].reverse().map(({poles,u})=>[poles.map(row=>row[0]),u])
    ]);
    for (const [rim,axis] of boundaries) {
      const foot=rim.map(([x,y])=>[x,y,baseZ]);
      const wall=keep(makeSurface(cad,net([foot,rim],linear,axis)));
      faces.push(keep(faceFromSurface(cad,wall)));
      const baseline=keep(wall.UIso(0));
      const maker=keep(new oc.BRepBuilderAPI_MakeEdge(baseline));
      if (!maker.IsDone()) throw Error('无法创建平背边界');
      edges.push(keep(cad.cast(maker.Edge())));
    }
    const wire=keep(cad.assembleWire(edges));
    faces.push(keep(cad.makeFace(wire)));
    const solid=sewFaces({faces,tolerance:1e-6,makeSolid:true},cad);
    if(isBridged){
      try{
        const original=points=>{
          const {poles,u,v}=uniformSurfaceGrid(points);
          return keep(makeSurface(cad,net(poles,u,v)));
        };
        const guide=index=>{
          const left=pieces[2*index],right=pieces[(2*index+2)%pieces.length];
          const tension=input.joins[index].tension??.72;
          const poles=[...endRows(left,false,tension),...endRows(right,true,tension).reverse()];
          const u={degree:3,knots:[0,1],multiplicities:[4,4]};
          return {s:keep(makeSurface(cad,net(poles,u,left.v))),poles,bridgePoles:pieces[2*index+1].poles};
        };
        const check=inspectBridge(oc,solid,faces.slice(0,pieces.length),input,original,guide);
        solid.workbenchReport={version:1,stepCount:1,inputIds:[],checks:[check]};
      }catch(error){solid.delete();throw error;}
    }
    return solid;
  } finally {
    for (const item of owned.reverse()) item.delete?.();
  }
}
