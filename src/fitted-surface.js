import {checkParameters, parameterSurfaceGrid, uniformParameters, uniformSurfaceGrid} from './uniform-surface-grid.js';
import {solveFairGrid} from './fair-surface-grid.js';
import {parameterSurfaceReport} from './parameter-surface-report.js';
const dispose = value => { try { value?.delete?.(); } catch {} };

function validate(params) {
  const points = params?.points;
  if (!Array.isArray(points) || points.length < 3 || points.length > 12) throw new Error('points must contain 3–12 rows');
  const cols = points[0]?.length;
  if (!Number.isInteger(cols) || cols < 3 || cols > 12 || Array.from(points).some(row => !Array.isArray(row) || row.length !== cols)) throw new Error('points must be a rectangular 3–12 column grid');
  const seen = new Set();
  for (const [i,row] of points.entries()) for (const [j,point] of row.entries()) {
    if (!Array.isArray(point) || point.length !== 3 || ![...point].every(Number.isFinite)) throw new Error(`points[${i}][${j}] must be finite [x,y,z]`);
    const key = point.join(','); if (seen.has(key)) throw new Error('duplicate points are not allowed'); seen.add(key);
  }
  const tolerance = params.tolerance ?? 0.01;
  if (typeof tolerance !== 'number' || !Number.isFinite(tolerance) || tolerance < 1e-5 || tolerance > 0.5) throw new Error('tolerance 必须在 1e-5 到 0.5 mm 之间');
  const interpolation=params.interpolation??'approximate';
  if (!['approximate','uniformCubic','parameterCubic','fairCubic'].includes(interpolation)) throw new Error('interpolation must be approximate, uniformCubic, parameterCubic or fairCubic');
  const config = {points, rows: points.length, cols, tolerance, interpolation};
  for (const [key, count] of [['uParameters', points.length], ['vParameters', cols]]) {
    if (interpolation === 'parameterCubic') {
      checkParameters(params[key], count, key);
      config[key] = params[key];
    } else if (Object.hasOwn(params, key)) throw Error(key + ' requires parameterCubic');
  }
  if (interpolation === 'fairCubic') {
    const {fairness = 0.1, lockedNodes = []} = params;
    // The solver validates its own options. Keep the original points for readback.
    const solution = solveFairGrid(points, {fairness, lockedNodes});
    Object.assign(config, {fairness, lockedNodes, solution,
      uParameters: uniformParameters(points.length), vParameters: uniformParameters(cols)});
  } else {
    for (const key of ['fairness', 'lockedNodes']) if (Object.hasOwn(params, key)) throw Error(key + ' requires fairCubic');
  }
  return config;
}

export function buildFittedSurface(params, cad) {
  const config = validate(params);
  const { points, rows, cols, tolerance, interpolation } = config;
  const oc = cad?.getOC?.();
  if (!oc) throw new Error('OpenCascade runtime is not initialized');
  let array, fitter, surface, maker, face, wrapped, result; const handles = [];
  try {
    array = new oc.NCollection_Array2_gp_Pnt(1, rows, 1, cols);
    let grid;
    if (interpolation === 'parameterCubic') grid = parameterSurfaceGrid(points, config.uParameters, config.vParameters);
    else if (interpolation !== 'approximate') grid = uniformSurfaceGrid(config.solution?.points ?? points);
    for (let i = 0; i < rows; i++) for (let j = 0; j < cols; j++) {
      const [x, y, z] = (grid?.poles??points)[i][j];
      const point = new oc.gp_Pnt(x, y, z); handles.push(point); array.SetValue(i + 1, j + 1, point);
    }
    const degree = Math.min(3, rows - 1, cols - 1);
    if(grid){
      const vector=(type,values)=>{const a=new type(1,values.length);handles.push(a);values.forEach((v,i)=>a.SetValue(i+1,v));return a;};
      surface=new oc.Geom_BSplineSurface(array,vector(oc.NCollection_Array1_double,grid.u.knots),vector(oc.NCollection_Array1_double,grid.v.knots),vector(oc.NCollection_Array1_int,grid.u.multiplicities),vector(oc.NCollection_Array1_int,grid.v.multiplicities),grid.u.degree,grid.v.degree,false,false);
    }else{
      fitter = new oc.GeomAPI_PointsToBSplineSurface(array, 1, degree, oc.GeomAbs_Shape.GeomAbs_C2, tolerance);
      if (!fitter.IsDone()) throw new Error('BSpline surface fitting failed');
      surface = fitter.Surface();
    }
    maker = new oc.BRepBuilderAPI_MakeFace(surface, tolerance);
    if (!maker.IsDone()) throw new Error('fitted surface face construction failed');
    face = maker.Face();
    const checker = new oc.BRepCheck_Analyzer(face, true);
    try { if (!checker.IsValid()) throw new Error('fitted surface face is invalid'); } finally { dispose(checker); }
    wrapped = cad.cast(face);
    face = null; // cad.cast owns the TopoDS handle from this point onward.
    result = cad.makeCompound([wrapped]);
    wrapped = null; // makeCompound consumes its input wrappers.
    const area = cad.measureArea(result);
    if (!Number.isFinite(area) || area <= 1e-9) throw new Error('点阵退化，无法生成有面积的曲面');
    if (grid) {
      if(interpolation==='uniformCubic'){
        config.uParameters=uniformParameters(rows);
        config.vParameters=uniformParameters(cols);
      }
      result.freeformReport = parameterSurfaceReport(result, oc, config, grid);
    }
    if (!grid || interpolation==='uniformCubic') {
      for (const row of points) for (const xyz of row) {
        const vertex = cad.makeVertex(xyz);
        try {
          const residual = cad.measureDistanceBetween(result, vertex);
          if (!Number.isFinite(residual) || residual > tolerance + 1e-6) throw new Error('点阵拟合残差超过 tolerance');
        } finally { dispose(vertex); }
      }
    }
    const complete=result;result=null;return complete;
  } finally { dispose(result);handles.forEach(dispose); dispose(wrapped); dispose(face); dispose(maker); dispose(surface); dispose(fitter); dispose(array); }
}

export { validate as validateFittedSurfaceParams };
