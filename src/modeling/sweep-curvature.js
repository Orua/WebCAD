import {cross, dot, lerp, norm, scale, scope, sub, tuple, unit} from './freeform/exact-input.js';

const derivative = poles => poles.slice(1).map((p,i) => scale(sub(p,poles[i]), poles.length-1));
function halves(poles) {
  const left = [], right = [];
  for (let row = poles; row.length; row = row.slice(1).map((p,i) => lerp(row[i],p,.5))) {
    left.push(row[0]);
    right.unshift(row.at(-1));
  }
  return [left,right];
}

function requireRadius(radius, halfWidth) {
  if (!(radius > halfWidth * (1 + 1e-12)))
    throw Error('内弯半径不足，扫掠截面触及或越过曲率中心；请增大弯曲半径或减小径向截面尺寸');
}

// A planar strip folds when its radial extent reaches 1/curvature.
// Work per Bezier span: a projection bounds |v| from below, and the
// largest pairwise cross product bounds |v x a| from above because both
// derivatives are convex combinations of their respective control vectors.
function checkSpline(spline, halfWidth, hold) {
  if (spline.IsRational()) throw Error('无法复核有理样条的扫掠曲率');
  if (spline.Degree() < 2) return;
  let remaining = 4096;
  function check(v, a, depth) {
    for (const i of [0,-1]) {
      const speed = norm(v.at(i)), bend = norm(cross(v.at(i),a.at(i)));
      if (!(speed > 0) || !Number.isFinite(speed+bend)) throw Error('扫掠路径在弯曲处退化');
      if (bend) requireRadius(speed**3/bend,halfWidth);
    }
    const axis = unit(v[0]);
    const lower = axis ? Math.min(...v.map(p => dot(axis,p))) : 0;
    const upper = Math.max(...v.flatMap(p => a.map(q => norm(cross(p,q)))));
    if (lower > 0 && lower**3 > halfWidth * upper * (1 + 1e-12)) return;
    if (depth >= 20 || --remaining < 0) throw Error('无法确认样条内弯半径安全，请调整路径或减小径向截面尺寸');
    const [vl,vr] = halves(v), [al,ar] = halves(a);
    check(vl,al,depth+1);
    check(vr,ar,depth+1);
  }
  for (let i = 1; i < spline.NbKnots(); i++) {
    const span = hold(spline.Copy());
    span.Segment(spline.Knot(i),spline.Knot(i+1),1e-12);
    if (span.NbPoles() !== span.Degree()+1) throw Error('无法分解扫掠样条的弯曲区间');
    const poles = Array.from({length:span.NbPoles()},(_,j) => tuple(hold(span.Pole(j+1))));
    const v = derivative(poles);
    check(v,derivative(v),0);
  }
}

export function checkPlanarBends(edges, halfWidth, oc) {
  const {hold,close} = scope();
  try {
    for (const edge of edges) {
      if (edge.geomType === 'LINE') continue;
      const curve = hold(new oc.BRepAdaptor_Curve(edge.wrapped));
      if (edge.geomType === 'CIRCLE') requireRadius(hold(curve.Circle()).Radius(),halfWidth);
      else if (edge.geomType === 'BSPLINE_CURVE') checkSpline(hold(curve.BSpline()),halfWidth,hold);
      else throw Error('无法复核该扫掠路径的内弯半径');
    }
  } finally { close(); }
}
