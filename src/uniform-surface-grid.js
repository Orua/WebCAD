// Global tensor B-spline interpolation. Legacy callers use uniform stations.
// Standard clamped averaged knots; only the interpolation linear systems live here.
export const uniformParameters=count=>Array.from({length:count},(_,i)=>i/(count-1));
function axis(count,parameters=uniformParameters(count),degree=Math.min(3,count-1)){
 const knots=[...Array(degree+1).fill(0)];
 for(let j=1;j<count-degree;j++)knots.push(parameters.slice(j,j+degree).reduce((a,b)=>a+b,0)/degree);
 knots.push(...Array(degree+1).fill(1));
 const basis=(i,p,t)=>p===0?(knots[i]<=t&&t<knots[i+1]?1:0):
  (knots[i+p]>knots[i]?(t-knots[i])/(knots[i+p]-knots[i])*basis(i,p-1,t):0)+
  (knots[i+p+1]>knots[i+1]?(knots[i+p+1]-t)/(knots[i+p+1]-knots[i+1])*basis(i+1,p-1,t):0);
 const matrix=parameters.map((t,row)=>Array.from({length:count},(_,i)=>row===count-1?(i===count-1?1:0):basis(i,degree,t)));
 const unique=[...new Set(knots)],multiplicities=unique.map(k=>knots.filter(v=>v===k).length);
 return {degree,knots:unique,multiplicities,matrix};
}
function solve(matrix,values,label='Uniform surface'){
 const a=matrix.map((row,i)=>[...row,...values[i]]),n=matrix.length,channels=values[0].length;
 for(let col=0;col<n;col++){
  let pivot=col;for(let i=col+1;i<n;i++)if(Math.abs(a[i][col])>Math.abs(a[pivot][col]))pivot=i;
  if(!(Math.abs(a[pivot][col])>=1e-12))throw Error(label+' interpolation system is singular');
  [a[pivot],a[col]]=[a[col],a[pivot]];
  const divisor=a[col][col];for(let j=col;j<n+channels;j++)a[col][j]/=divisor;
  for(let i=0;i<n;i++)if(i!==col){const weight=a[i][col];for(let j=col;j<n+channels;j++)a[i][j]-=weight*a[col][j];}
 }
 return a.map(row=>row.slice(n));
}
// Synchronous interpolation of an arbitrary number of scalar channels.
export function interpolateStations(rows){
 const basis=axis(rows.length);
 return {...basis,values:solve(basis.matrix,rows)};
}
export function uniformSurfaceGrid(points){
 return tensorGrid(points,axis(points.length),axis(points[0].length));
}
// A single clamped degree-five span has the Bernstein basis. Interpolating
// the 6x6 values of a biquintic polynomial recovers its control coefficients.
const quintic=axis(6,uniformParameters(6),5);
export function biquinticPoles(values){
 return tensorGrid(values,quintic,quintic).poles;
}
function tensorGrid(points,u,v){
 const rows=points.length,cols=points[0].length;
 const first=Array.from({length:rows},()=>Array(cols));
 for(let j=0;j<cols;j++){const column=solve(u.matrix,points.map(row=>row[j]));for(let i=0;i<rows;i++)first[i][j]=column[i];}
 return {u,v,poles:first.map(row=>solve(v.matrix,row))};
}

export function checkParameters(values,count,label){
 if(!Array.isArray(values)||values.length!==count)throw Error(label+' must contain '+count+' values');
 for(const [i,t] of values.entries()){
  if(!Number.isFinite(t)||(i>0&&t<=values[i-1]))throw Error(label+'['+i+'] must be finite and strictly increasing');
  if(i>0&&t-values[i-1]<1e-12)throw Error(label+'['+i+'] parameter interval is numerically singular');
 }
 if(values[0]!==0||values[count-1]!==1)throw Error(label+' must start at 0 and end at 1');
}

// The tensor system is a Kronecker product. Its infinity condition number
// factors into the two axis condition numbers. Both matrices have at most
// 12 rows, so solve against the identity for the bound, never for the poles.
const infinityNorm=matrix=>Math.max(...matrix.map(row=>row.reduce((sum,x)=>sum+Math.abs(x),0)));
function condition(matrix,label){
 const identity=matrix.map((row,i)=>row.map((_,j)=>Number(i===j)));
 return infinityNorm(matrix)*infinityNorm(solve(matrix,identity,label));
}
export function parameterSurfaceGrid(points,uParameters,vParameters){
 checkParameters(uParameters,points.length,'uParameters');
 checkParameters(vParameters,points[0].length,'vParameters');
 const u=axis(points.length,uParameters),v=axis(points[0].length,vParameters);
 const sensitivity=condition(u.matrix,'uParameters')*condition(v.matrix,'vParameters');
 // Reserve about seven significant digits even under worst-case amplification.
 if(!(sensitivity*Number.EPSILON<1e-7))throw Error('uParameters / vParameters interpolation system is ill-conditioned');
 const grid=tensorGrid(points,u,v);
 if(grid.poles.some(row=>row.some(p=>!p.every(Number.isFinite))))throw Error('parameterCubic produced non-finite poles');
 return grid;
}
