/** Double-curl ridge workbench sample — formulas live in this script, not the platform. */
/** Double-curl ridge math (browser JS port of 03-doublecurl-math.md). */
const UP = 0.30, DEFAULT_RADIUS = 5.0, K = 0.5522847498307936, BODY = 12.0;
const START0 = [14.583827355133497, 32.2449804352646];
const T = [0.936974867073807, 0.3493967636828108];
const N = [T[1], -T[0]];

const RANGES = {
  length_pct:[75,500], area_pct:[65,200], angle_deg:[30,160], height_pct:[90,200],
  crown_width_pct:[80,200], inner_gentle_pct:[80,200], outer_steep_pct:[90,200],
  high_hold_pct:[0,80], hold_drop_pct:[5,30], tail_curl_diameter:[-1,180],
  inner_root_steep_pct:[0,200], outer_foot_mm:[0,2], inner_curl_diameter:[6,30]
};

function defaultParams() {
  return {
    length_pct:100, area_pct:100, angle_deg:150, height_pct:100, crown_width_pct:100,
    inner_gentle_pct:100, outer_steep_pct:100, mirror:true, high_hold_pct:0, hold_drop_pct:10,
    tail_curl_diameter:60, inner_root_steep_pct:60, outer_foot_mm:0.65, inner_curl_diameter:10
  };
}

function require(ok, msg) { if (!ok) throw new Error(msg); }
function clip(x, lo, hi) { return Math.min(hi, Math.max(lo, x)); }
function comb(n, k) { if (k<0||k>n) return 0; let a=1; for (let i=1;i<=k;i++) a = a*(n-k+i)/i; return a; }

function sm(t) {
  const x = clip(+t, 0, 1); return x*x*x*(10 + x*(-15 + 6*x));
}

function bez(p, tArr) {
  const ts = Array.isArray(tArr) ? tArr : [tArr];
  const n = p.length - 1;
  const out = ts.map(t => {
    const dim = Array.isArray(p[0]) ? p[0].length : 0;
    if (!dim) {
      let s = 0; for (let i=0;i<=n;i++) s += comb(n,i)*t**i*(1-t)**(n-i)*p[i];
      return s;
    }
    const r = new Array(dim).fill(0);
    for (let i=0;i<=n;i++) {
      const w = comb(n,i)*t**i*(1-t)**(n-i);
      for (let d=0;d<dim;d++) r[d] += w*p[i][d];
    }
    return r;
  });
  return Array.isArray(tArr) ? out : out[0];
}

function brentq(f, a, b, xtol=1e-12, maxIter=200) {
  let fa = f(a), fb = f(b);
  if (!Number.isFinite(fa) || !Number.isFinite(fb)) throw new Error('brentq: non-finite');
  if (fa*fb > 0) throw new Error('brentq: root not bracketed');
  let c=a, fc=fa, d=b-a, e=d;
  for (let it=0; it<maxIter; it++) {
    if (fb*fc > 0) { c=a; fc=fa; d=e=b-a; }
    if (Math.abs(fc) < Math.abs(fb)) { [a,b,c]=[b,c,b]; [fa,fb,fc]=[fb,fc,fb]; }
    const tol = 2*Number.EPSILON*Math.abs(b) + 0.5*xtol;
    const m = 0.5*(c-b);
    if (Math.abs(m) <= tol || fb === 0) return b;
    if (Math.abs(e) >= tol && Math.abs(fa) > Math.abs(fb)) {
      const s = fb/fa; let p,q;
      if (a===c) { p=2*m*s; q=1-s; }
      else { const r=fb/fc, t=fa/fc; p=s*(2*m*r*(r-t)-(b-a)*(t-1)); q=(r-1)*(t-1)*(s-1); }
      if (p>0) q=-q; else p=-p;
      if (2*p < Math.min(3*m*q-Math.abs(tol*q), Math.abs(e*q))) { e=d; d=p/q; }
      else { d=e=m; }
    } else { d=e=m; }
    a=b; fa=fb;
    b = Math.abs(d)>tol ? b+d : b+(m>0?tol:-tol);
    fb = f(b);
  }
  return b;
}

function trapezoid(y, x) {
  let s=0; for (let i=1;i<y.length;i++) s += 0.5*(y[i]+y[i-1])*(x[i]-x[i-1]); return s;
}
function cumulativeTrapezoid(y, x) {
  const out=[0]; for (let i=1;i<y.length;i++) out.push(out[i-1]+0.5*(y[i]+y[i-1])*(x[i]-x[i-1])); return out;
}

/** Natural-ish cubic spline with optional 1st-derivative BCs (clamped). */
function cubicSpline(xs, ys, bc) {
  const n = xs.length;
  const h = Array.from({length:n-1},(_,i)=>xs[i+1]-xs[i]);
  const a = ys.slice();
  const multi = Array.isArray(ys[0]);
  if (multi) {
    const dim = ys[0].length;
    const comps = Array.from({length:dim},(_,d)=>cubicSpline(xs, ys.map(p=>p[d]), bc && {
      left: bc.left && [bc.left[0], Array.isArray(bc.left[1])?bc.left[1][d]:bc.left[1]],
      right: bc.right && [bc.right[0], Array.isArray(bc.right[1])?bc.right[1][d]:bc.right[1]]
    }));
    const fn = (x, nu=0) => comps.map(c => c(x, nu));
    fn.dim = dim; return fn;
  }
  // Solve for second derivatives m[i]
  const alpha = new Array(n).fill(0);
  const l = new Array(n).fill(1), mu = new Array(n).fill(0), z = new Array(n).fill(0);
  if (bc?.left?.[0]===1) { // clamped
    l[0]=2*h[0]; mu[0]=0.5; z[0]=((a[1]-a[0])/h[0]-bc.left[1])*3/h[0]; // wait, standard clamped uses first derivative
  }
  // Use scipy-like clamped: bc_type=((1, deriv),(1,deriv))
  const leftDeriv = bc?.left?.[0]===1 ? bc.left[1] : null;
  const rightDeriv = bc?.right?.[0]===1 ? bc.right[1] : null;
  if (leftDeriv != null) {
    l[0]=2*h[0]; mu[0]=0.5; z[0]=3*((a[1]-a[0])/h[0]-leftDeriv)/h[0];
  } else {
    l[0]=1; mu[0]=0; z[0]=0; // natural
  }
  for (let i=1;i<n-1;i++) {
    l[i]=2*(xs[i+1]-xs[i-1])-h[i-1]*mu[i-1];
    mu[i]=h[i]/l[i];
    z[i]=(3*((a[i+1]-a[i])/h[i]-(a[i]-a[i-1])/h[i-1])-h[i-1]*z[i-1])/l[i];
  }
  const c = new Array(n).fill(0), b = new Array(n-1), d = new Array(n-1);
  if (rightDeriv != null) {
    l[n-1]=h[n-2]*(2-mu[n-2]);
    z[n-1]=(3*(rightDeriv-(a[n-1]-a[n-2])/h[n-2])-h[n-2]*z[n-2])/l[n-1];
    c[n-1]=z[n-1];
  } else {
    l[n-1]=1; z[n-1]=0; c[n-1]=0;
  }
  for (let j=n-2;j>=0;j--) {
    c[j]=z[j]-mu[j]*c[j+1];
    b[j]=(a[j+1]-a[j])/h[j]-h[j]*(c[j+1]+2*c[j])/3;
    d[j]=(c[j+1]-c[j])/(3*h[j]);
  }
  function evalAt(x, nu=0) {
    // find segment
    let i = 0;
    if (x <= xs[0]) i=0;
    else if (x >= xs[n-1]) i=n-2;
    else {
      let lo=0, hi=n-1;
      while (hi-lo>1) { const mid=(lo+hi)>>1; if (xs[mid]<=x) lo=mid; else hi=mid; }
      i=lo;
    }
    const dx = x-xs[i];
    if (nu===0) return a[i]+b[i]*dx+c[i]*dx*dx+d[i]*dx*dx*dx;
    if (nu===1) return b[i]+2*c[i]*dx+3*d[i]*dx*dx;
    if (nu===2) return 2*c[i]+6*d[i]*dx;
    return 6*d[i];
  }
  return evalAt;
}

/** B-spline basis matrix evaluation: BSpline(knots, eye(n), degree)(x) -> row vector */
function bsplineBasisRows(knots, nPoles, degree, xs) {
  // Cox-de Boor for each basis at each x
  const rows = xs.map(x => {
    const N = new Array(nPoles).fill(0);
    // find span
    let span = degree;
    if (x >= knots[nPoles]) span = nPoles-1;
    else {
      let low=degree, high=nPoles;
      while (high-low>1) { const mid=(low+high)>>1; if (x < knots[mid]) high=mid; else low=mid; }
      span = low;
    }
    const left = new Array(degree+1), right = new Array(degree+1);
    const ndu = Array.from({length:degree+1},()=>new Array(degree+1).fill(0));
    ndu[0][0]=1;
    for (let j=1;j<=degree;j++) {
      left[j]=x-knots[span+1-j]; right[j]=knots[span+j]-x; let saved=0;
      for (let r=0;r<j;r++) {
        ndu[j][r]=right[r+1]+left[j-r];
        const temp = ndu[r][j-1]/ndu[j][r];
        ndu[r][j]=saved+right[r+1]*temp; saved=left[j-r]*temp;
      }
      ndu[j][j]=saved;
    }
    for (let j=0;j<=degree;j++) N[span-degree+j]=ndu[j][degree];
    return N;
  });
  return rows;
}

function solveLinear(A, b) {
  // Gaussian elimination with partial pivoting; A is matrix rows, b vector or matrix columns as rows of B
  const n = A.length;
  const B = Array.isArray(b[0]) ? b.map(row => row.slice()) : b.map(v => [v]);
  const M = A.map((row,i)=>row.concat(B[i]));
  const m = B[0].length;
  for (let col=0; col<n; col++) {
    let piv=col; for (let r=col+1;r<n;r++) if (Math.abs(M[r][col])>Math.abs(M[piv][col])) piv=r;
    if (Math.abs(M[piv][col])<1e-15) throw new Error('singular');
    [M[col],M[piv]]=[M[piv],M[col]];
    const div=M[col][col];
    for (let j=col;j<n+m;j++) M[col][j]/=div;
    for (let r=0;r<n;r++) if (r!==col) {
      const f=M[r][col];
      for (let j=col;j<n+m;j++) M[r][j]-=f*M[col][j];
    }
  }
  const X = M.map(row => row.slice(n));
  return Array.isArray(b[0]) ? X : X.map(r=>r[0]);
}

function linspace(a,b,n){return Array.from({length:n},(_,i)=>a+(b-a)*i/(n-1));}
function uniqueSorted(arr){return [...new Set(arr.map(x=>+x))].sort((a,b)=>a-b);}

function bodyPoles(k, radius=DEFAULT_RADIUS) {
  const p5=START0.slice();
  const p4=[p5[0]-BODY*T[0]/5, p5[1]-BODY*T[1]/5];
  const p3=[2*p4[0]-p5[0]+BODY**2/radius*N[0]/20, 2*p4[1]-p5[1]+BODY**2/radius*N[1]/20];
  const p2=[p5[0]-3*p4[0]+3*p3[0]+BODY**3/radius**2*T[0]/60, p5[1]-3*p4[1]+3*p3[1]+BODY**3/radius**2*T[1]/60];
  const p=[[0,0],[0,10],p2,p3,p4,p5];
  p[1]=[p[1][0]*k, p[1][1]*k];
  for (let i=2;i<p.length;i++) p[i]=[p[i][0]+(k-1)*START0[0], p[i][1]+(k-1)*START0[1]];
  return p;
}

function bodyLength(k, radius=DEFAULT_RADIUS) {
  const poles = bodyPoles(k, radius);
  const diffs = [];
  for (let i=0;i<poles.length-1;i++) diffs.push([5*(poles[i+1][0]-poles[i][0]), 5*(poles[i+1][1]-poles[i][1])]);
  // Actually bez of derivative poles: 5*diff
  const dpoles = [];
  for (let i=0;i<poles.length-1;i++) dpoles.push([(poles[i+1][0]-poles[i][0])*5, (poles[i+1][1]-poles[i][1])*5]);
  const t = linspace(0,1,2001);
  const speed = t.map(tt => {
    const d = bez(dpoles, tt); return Math.hypot(d[0], d[1]);
  });
  return trapezoid(speed, t);
}

const BASE_BODY_LENGTH = bodyLength(1);

function diff1(poles) {
  const out=[]; for (let i=0;i<poles.length-1;i++) out.push([poles[i+1][0]-poles[i][0], poles[i+1][1]-poles[i][1]]); return out;
}
function scaleRows(rows, s) { return rows.map(r => [r[0]*s, r[1]*s]); }

function polygonValid(ring) {
  // simple self-intersection check (excluding shared vertices)
  const n=ring.length;
  const cross=(o,a,b)=>(a[0]-o[0])*(b[1]-o[1])-(a[1]-o[1])*(b[0]-o[0]);
  const onSeg=(a,b,c)=>Math.min(a[0],b[0])-1e-12<=c[0]&&c[0]<=Math.max(a[0],b[0])+1e-12&&Math.min(a[1],b[1])-1e-12<=c[1]&&c[1]<=Math.max(a[1],b[1])+1e-12;
  const intersect=(a,b,c,d)=>{
    const d1=cross(a,b,c), d2=cross(a,b,d), d3=cross(c,d,a), d4=cross(c,d,b);
    if (((d1>0&&d2<0)||(d1<0&&d2>0))&&((d3>0&&d4<0)||(d3<0&&d4>0))) return true;
    if (Math.abs(d1)<1e-12&&onSeg(a,b,c)) return true;
    if (Math.abs(d2)<1e-12&&onSeg(a,b,d)) return true;
    if (Math.abs(d3)<1e-12&&onSeg(c,d,a)) return true;
    if (Math.abs(d4)<1e-12&&onSeg(c,d,b)) return true;
    return false;
  };
  for (let i=0;i<n-1;i++) for (let j=i+1;j<n-1;j++) {
    if (Math.abs(i-j)<=1 || (i===0&&j===n-2)) continue;
    if (intersect(ring[i],ring[i+1],ring[j],ring[j+1])) return false;
  }
  return n>=4;
}

class Ridge {
  constructor(p = {}) {
    this.p = {...defaultParams(), ...p};
    for (const [name,[lo,hi]] of Object.entries(RANGES)) {
      const v = this.p[name];
      require(Number.isFinite(v) && (name==='area_pct' ? v>=0 : v>=lo && v<=hi),
        name==='area_pct' ? `${name} must be non-negative` : `${name} must be in [${lo}, ${hi}]`);
    }
    this.radius = this.p.inner_curl_diameter/2;
    this.neck_width = Math.min(4.3, 0.72*this.radius);
    if (this.p.length_pct===100 && this.radius===DEFAULT_RADIUS) this.body_scale=1;
    else this.body_scale = brentq(k => bodyLength(k,this.radius)-BASE_BODY_LENGTH*this.p.length_pct/100, 0.40, 8., 1e-12);
    this.path_poles = bodyPoles(this.body_scale, this.radius);
    const t_len = linspace(0,1,8193);
    const dpoles = scaleRows(diff1(this.path_poles), 5);
    const speed_len = t_len.map(t => { const d=bez(dpoles,t); return Math.hypot(d[0],d[1]); });
    const lengths = cumulativeTrapezoid(speed_len, t_len);
    this.body_length_map = cubicSpline(t_len, lengths);
    this.body_arc_length = lengths.at(-1);
    this.tail_diameter = +this.p.tail_curl_diameter;
    require(this.tail_diameter===-1 || this.tail_diameter===0 || (this.tail_diameter>=30 && this.tail_diameter<=180), '大回旋直径须为原曲线、0（直线）或30–180mm。');
    this.body_transition = 0;
    this.start = this.path_poles.at(-1).slice();
    if (this.tail_diameter >= 0) {
      const L = this.body_arc_length;
      this.body_k = this.tail_diameter===0 ? 0 : 2/this.tail_diameter;
      this.body_transition = this.tail_diameter>0 ? Math.min(4, 0.15*L) : 0;
      const agrid = linspace(0, L, 8193);
      let kgrid;
      if (this.body_transition>0) kgrid = agrid.map(a => this.body_k+(1/this.radius-this.body_k)*sm((a-(L-this.body_transition))/this.body_transition));
      else kgrid = agrid.map(()=>0);
      const phi = cumulativeTrapezoid(kgrid, agrid);
      const ang = agrid.map((_,i)=>Math.atan2(T[1],T[0])+phi.at(-1)-phi[i]);
      const tang = ang.map(a=>[Math.cos(a), Math.sin(a)]);
      const coords = [[0,0]];
      for (let i=1;i<agrid.length;i++) {
        const prev=coords[i-1];
        coords.push([
          prev[0]+0.5*(tang[i][0]+tang[i-1][0])*(agrid[i]-agrid[i-1]),
          prev[1]+0.5*(tang[i][1]+tang[i-1][1])*(agrid[i]-agrid[i-1])
        ]);
      }
      this.body_curve = cubicSpline(agrid, coords, {left:[1,tang[0]], right:[1,T]});
      this.start = coords.at(-1).slice();
    }
    this.center = [this.start[0]+this.radius*N[0], this.start[1]+this.radius*N[1]];
    this.theta0 = Math.atan2(this.start[1]-this.center[1], this.start[0]-this.center[0]);
    this.sweep = this.p.angle_deg*Math.PI/180;
    this.arc = this.radius*this.sweep*0.8;
    this.cap_unit = this.radius*this.sweep*0.2;
    this.cap = this.cap_unit*Math.PI/2;
    this.total = BODY+this.arc+this.cap;
    this.v_arc = BODY/this.total;
    this.v_peak = (BODY+this.arc)/this.total;
    this.target_h = 8*this.p.height_pct/100;
    require(this.p.high_hold_pct===0 || this.p.high_hold_pct>=10, '高位维持比例须为 0（原造型）或 10–80%。');
    this.v_hold_start = null;
    if (this.p.high_hold_pct>0) {
      this.rise_arc_length = this.body_arc_length+this.arc;
      this.hold_start_x = 1-this.p.high_hold_pct/100;
      this.hold_drop = this.p.hold_drop_pct/100+0.00001;
      this.v_hold_start = brentq(v => this.longitudinal_x([v])[0]-this.hold_start_x, 0, this.v_peak, 1e-13);
    }
    this.v_test = uniqueSorted([...linspace(0,1,2501), this.v_arc, this.v_peak]).filter(v=>v>0&&v<1);
    const path = this.path(this.v_test);
    this.area_kap = path.kap;
    this.area_speed = path.speed.map(s=>s*this.total);
    this.area0 = this.inner_area(1);
    this.requested_area_pct = this.p.area_pct;
    this.resolve_area();
    const laws = this.laws(this.v_test);
    require(Math.min(...this.area_kap.map((k,i)=>1-k*laws.w[i]))>0.025, 'Inner slope too wide for local bend: reduce inner area or increase length.');
    require(Math.min(...this.area_kap.map((k,i)=>1+k*laws.a[i]))>0.025, 'Outer shoulder too wide for local bend: reduce crown width.');
    this.inner_area_target = this.inner_area(this.area_scale);
  }

  longitudinal_x(v) {
    return v.map(vv => {
      const s = clip(vv*this.total, 0, BODY+this.arc);
      return (this.body_length_map(Math.min(s/BODY,1))+Math.max(s-BODY,0))/this.rise_arc_length;
    });
  }

  path(vArr) {
    const radius=this.radius, sArr=vArr.map(v=>v*this.total);
    const c=sArr.map(()=>[0,0]), d=sArr.map(()=>[0,0]), dd=sArr.map(()=>[0,0]);
    for (let i=0;i<sArr.length;i++) {
      const s=sArr[i];
      if (s<=BODY) {
        const t=s/BODY;
        const poles=this.path_poles;
        const d1=scaleRows(diff1(poles),5);
        const d2=[]; for (let j=0;j<d1.length-1;j++) d2.push([(d1[j+1][0]-d1[j][0])*4,(d1[j+1][1]-d1[j][1])*4]); // 20*np.diff(n=2) = 5*4*diff of dpoles? 
        // Python: bez(5*diff(poles),t)/BODY for d; bez(20*diff(poles,n=2),t)/BODY**2 for dd
        // diff n=2 of poles: for degree 5 Bezier, second derivative poles
        const diff2=[];
        for (let j=0;j<poles.length-2;j++) diff2.push([poles[j+2][0]-2*poles[j+1][0]+poles[j][0], poles[j+2][1]-2*poles[j+1][1]+poles[j][1]]);
        const dpoles2 = diff2.map(p=>[p[0]*20,p[1]*20]);
        c[i]=bez(poles,t);
        const dv=bez(d1,t); d[i]=[dv[0]/BODY,dv[1]/BODY];
        const ddv=bez(dpoles2,t); dd[i]=[ddv[0]/BODY**2, ddv[1]/BODY**2];
        if (this.tail_diameter>=0) {
          const ell=clip(this.body_length_map(t),0,this.body_arc_length);
          const ep=this.body_length_map(t,1)/BODY, epp=this.body_length_map(t,2)/BODY**2;
          c[i]=this.body_curve(ell);
          const d1c=this.body_curve(ell,1), d2c=this.body_curve(ell,2);
          d[i]=[d1c[0]*ep, d1c[1]*ep];
          dd[i]=[d2c[0]*ep*ep+d1c[0]*epp, d2c[1]*ep*ep+d1c[1]*epp];
        }
      } else if (s<=BODY+this.arc) {
        const theta=this.theta0-(s-BODY)/radius;
        const radial=[Math.cos(theta), Math.sin(theta)];
        c[i]=[this.center[0]+radius*radial[0], this.center[1]+radius*radial[1]];
        d[i]=[Math.sin(theta), -Math.cos(theta)];
        dd[i]=[-radial[0]/radius, -radial[1]/radius];
      } else {
        const phi=(s-BODY-this.arc)/this.cap_unit;
        const theta=this.theta0-this.arc/radius-(this.cap_unit/radius)*Math.sin(phi);
        const radial=[Math.cos(theta), Math.sin(theta)];
        const tt=[Math.sin(theta), -Math.cos(theta)];
        c[i]=[this.center[0]+radius*radial[0], this.center[1]+radius*radial[1]];
        d[i]=[tt[0]*Math.cos(phi), tt[1]*Math.cos(phi)];
        dd[i]=[-radial[0]*Math.cos(phi)**2/radius - tt[0]*(Math.sin(phi)/this.cap_unit), -radial[1]*Math.cos(phi)**2/radius - tt[1]*(Math.sin(phi)/this.cap_unit)];
      }
    }
    const speed=d.map(v=>Math.hypot(v[0],v[1]));
    const tangent=d.map((v,i)=>{ const sp=Math.max(speed[i],1e-14); return [v[0]/sp,v[1]/sp]; });
    for (let i=0;i<sArr.length;i++) if (sArr[i]>=this.total-1e-10) {
      const te=this.theta0-this.sweep; tangent[i]=[Math.sin(te), -Math.cos(te)];
    }
    const normal=tangent.map(t=>[t[1], -t[0]]);
    const kap=d.map((v,i)=>{
      const sp=Math.max(speed[i],1e-12);
      return -(v[0]*dd[i][1]-v[1]*dd[i][0])/(sp**3);
    });
    for (let i=0;i<sArr.length;i++) if (sArr[i]>=this.total-1e-10) kap[i]=1/radius;
    return {c, normal, kap, speed};
  }

  high_profile(xArr) {
    const k=this.hold_start_x, p=1-k, delta=this.hold_drop, y0=1-delta;
    const d=Math.min(2*delta/p, 2*y0/k);
    return xArr.map(x => {
      x=clip(x,0,1);
      if (x<=k) return bez([0,0,0,y0-2*d*k/5,y0-d*k/5,y0], x/k);
      return bez([y0,y0+d*p/5,y0+2*d*p/5,1,1,1], (x-k)/p);
    });
  }

  raw_laws(vArr, area_scale) {
    const sArr=vArr.map(v=>v*this.total);
    const h=new Array(sArr.length), a=new Array(sArr.length), w=new Array(sArr.length);
    for (let i=0;i<sArr.length;i++) {
      const s=sArr[i];
      if (s<=BODY) {
        const t=s/BODY;
        h[i]=50.4*t**3-73.2*t**4+28.8*t**5;
        const tau=clip(t/0.22,0,1); const tail=tau+4*tau**3-7*tau**4+3*tau**5;
        a[i]=1.25*tail;
        const travel=this.body_length_map(t)/this.body_arc_length;
        const ramp=clip(travel/0.40,0,1);
        const inner_tail=2*ramp-2*ramp**3+ramp**4;
        w[i]=(4.3+(this.neck_width-4.3)*sm((travel-0.42)/0.50)+7.7*area_scale*(1-sm((travel-0.24)/0.66)))*inner_tail;
      } else if (s<=BODY+this.arc) {
        const x=(s-BODY)/this.arc, D=0.2*this.arc;
        h[i]=6+D*x+(20-6*D)*x**3+(-30+8*D)*x**4+(12-3*D)*x**5;
        a[i]=1.25;
        const curl=0.8*x;
        const ease=clip((curl-0.40)/0.60,0,1);
        w[i]=this.neck_width*Math.sqrt((1-ease)*(1+ease)*(1+ease**2));
      } else {
        const phi=(s-BODY-this.arc)/this.cap_unit;
        const f=Math.max(Math.cos(phi)*Math.sqrt(1+Math.sin(phi)**2),0);
        h[i]=8*f; a[i]=1.25*f;
        const curl=0.8+0.2*Math.sin(phi);
        const ease=clip((curl-0.40)/0.60,0,1);
        w[i]=this.neck_width*Math.sqrt((1-ease)*(1+ease)*(1+ease**2));
      }
    }
    if (this.v_hold_start != null) {
      for (let i=0;i<sArr.length;i++) if (!(sArr[i]>BODY+this.arc)) {
        h[i]=8*this.high_profile(this.longitudinal_x([vArr[i]]))[0];
      }
    }
    return {h:h.map(v=>Math.max(v,0)), a:a.map(v=>Math.max(v,0)), w};
  }

  inner_area(k) {
    const {w}=this.raw_laws(this.v_test,k);
    const y=w.map((wi,i)=>(wi-0.5*this.area_kap[i]*wi*wi)*this.area_speed[i]);
    return trapezoid(y, this.v_test);
  }

  laws(vArr) {
    let {h,a,w}=this.raw_laws(vArr, this.area_scale);
    h=h.map(v=>v*this.p.height_pct/100);
    a=a.map(v=>v*this.p.crown_width_pct/100);
    const fac=this.p.outer_steep_pct/100;
    a=a.map((ai,i)=>{ const ah=0.60*h[i]/fac; return (ai+ah)>0 ? ai*ah/((ai**4+ah**4)**0.25) : 0; });
    const b=a.map(ai=>ai*fac);
    return {h,a,w,b};
  }

  resolve_area() {
    const w0=this.raw_laws(this.v_test,0).w;
    const gain=this.raw_laws(this.v_test,1).w.map((w,i)=>w-w0[i]);
    const room=[];
    for (let i=0;i<this.v_test.length;i++) if (this.area_kap[i]>0 && gain[i]>1e-10)
      room.push((0.76/this.area_kap[i]-w0[i])/gain[i]);
    const limit = room.length ? Math.min(4, Math.min(...room)) : 4;
    require(limit>0, '当前回旋参数没有可用的内坡宽度，请放宽回旋。');
    const scale_for=(target,upper)=>brentq(scale=>this.inner_area(scale)-target, 0, upper, 1e-11);
    const low_area=this.inner_area(0);
    const requested=Math.min(this.requested_area_pct,200);
    const upper_area=this.inner_area(limit);
    const target=clip(this.area0*requested/100, low_area, upper_area);
    this.area_scale=scale_for(target, limit);
    const v=uniqueSorted([...linspace(0,1,1601), this.v_arc, this.v_peak]);
    const {c,normal}=this.path(v);
    const simple=(scale)=>{
      this.area_scale=scale;
      const {h,a,w}=this.laws(v);
      const foot=h.map(hh=>this.p.outer_foot_mm*(hh/this.target_h)**0.8);
      const outer=c.map((ci,i)=>[ci[0]-(a[i]+foot[i])*normal[i][0], ci[1]-(a[i]+foot[i])*normal[i][1]]);
      const inner=c.map((ci,i)=>[ci[0]+w[i]*normal[i][0], ci[1]+w[i]*normal[i][1]]);
      const ring=[...outer, ...inner.slice(1,-1).reverse()];
      return polygonValid(ring);
    };
    let clipped = this.area0*requested/100 > upper_area;
    if (!simple(this.area_scale)) {
      require(simple(0), '最窄内坡仍发生轮廓自交，请增大主回旋直径或缩短山脊。');
      let lo=0, hi=this.area_scale;
      for (let i=0;i<20;i++) { const mid=(lo+hi)/2; if (simple(mid)) lo=mid; else hi=mid; }
      this.area_scale=lo; clipped=true;
    }
    let resolved=Math.max(requested, low_area/this.area0*100);
    if (clipped) {
      const feasible=this.inner_area(this.area_scale)/this.area0*100;
      resolved=Math.max(low_area/this.area0*100, Math.floor((feasible-0.01)*100+1e-8)/100);
      const upper=this.area_scale;
      this.area_scale=scale_for(this.area0*resolved/100, upper);
    }
    if (Math.abs(resolved-this.requested_area_pct)>1e-8) this.p={...this.p, area_pct:resolved};
  }

  section(uArr, h, a, w, b) {
    const q=uArr.map(()=>new Array(h.length));
    const z=uArr.map(()=>new Array(h.length));
    for (let ui=0;ui<uArr.length;ui++) {
      const u=uArr[ui];
      if (u<=UP) {
        const t=u/UP;
        let f=this.p.inner_root_steep_pct/100;
        if (f>1) f=1-0.18*Math.expm1(-(f-1)/0.18);
        const kx=K+(0.38-K)*f, kz=K+(0.25-K)*f;
        for (let j=0;j<h.length;j++) {
          const qp=[-a[j],-a[j],-kx*a[j],0];
          const zp=[h[j]-b[j], h[j]-(1-kz)*b[j], h[j], h[j]];
          q[ui][j]=bez(qp,t); z[ui][j]=bez(zp,t);
        }
      } else {
        let f=this.p.inner_root_steep_pct/100;
        if (f>1) f=1-0.18*Math.expm1(-(f-1)/0.18);
        const kx=K+(0.38-K)*f, kz=K+(0.25-K)*f;
        const ratio=(1-UP)/UP;
        let g=this.p.inner_gentle_pct/100-1;
        if (g>0.20) g=0.20-0.32*Math.expm1(-(g-0.20)/0.32);
        const t=(u-UP)/(1-UP);
        for (let j=0;j<h.length;j++) {
          const q1=ratio*3*kx*a[j]/5;
          const q2=2*q1+ratio**2*6*(2*kx-1)*a[j]/20;
          const z2=h[j]-ratio**2*6*(1-kz)*b[j]/20;
          let q3=(0.66+0.45*g)*w[j], q4=(0.84+0.27*g)*w[j];
          q3=(1-0.60*f)*q3+0.60*f*Math.min(q3,q2+0.08*w[j]);
          q4=(1-0.45*f)*q4+0.45*f*(q3+0.15*(w[j]-q3));
          const qp=[0,q1,q2,q3,q4,w[j]];
          const zp=[h[j],h[j],z2,0,0,0];
          q[ui][j]=bez(qp,t); z[ui][j]=bez(zp,t);
        }
      }
    }
    return {q,z};
  }

  controlNet() {
    const ut=[...Array(6).fill(0), ...Array(3).fill(UP), ...Array(6).fill(1)];
    const nu=ut.length-6;
    const uk=Array.from({length:nu},(_,i)=>{ let s=0; for(let k=1;k<=5;k++) s+=ut[i+k]; return s/5; });
    const Au = bsplineBasisRows(ut, nu, 5, uk);
    let extra=[];
    if (this.body_transition!==0) {
      const tStar=brentq(x=>this.body_length_map(x)-(this.body_arc_length-this.body_transition),0,1,1e-12);
      extra=[tStar*this.v_arc];
    }
    const vu=uniqueSorted([...linspace(0,1,241), this.v_arc, this.v_peak, ...extra, ...(this.v_hold_start==null?[]:[this.v_hold_start])]);
    const vt=[0,0,0, ...vu, 1,1,1];
    const nv=vt.length-4;
    const vg=Array.from({length:nv},(_,i)=>{ let s=0; for(let k=1;k<=3;k++) s+=vt[i+k]; return s/3; });
    const Av = bsplineBasisRows(vt, nv, 3, vg);
    const {c,normal}=this.path(vg);
    const {h,a,w,b}=this.laws(vg);
    const {q,z}=this.section(uk,h,a,w,b);
    const pts=Array.from({length:nu},()=>Array.from({length:nv},()=>[0,0,0]));
    for (let i=0;i<nu;i++) for (let j=0;j<nv;j++) {
      pts[i][j][0]=c[j][0]+q[i][j]*normal[j][0];
      pts[i][j][1]=c[j][1]+q[i][j]*normal[j][1];
      pts[i][j][2]=z[i][j];
    }
    const cp=Array.from({length:nu},()=>Array.from({length:nv},()=>[0,0,0]));
    for (let dim=0; dim<3; dim++) {
      const M = pts.map(row => row.map(p=>p[dim]));
      // solve Av X.T = (Au pts)^T  => first Y = solve(Au, pts), then X=solve(Av, Y.T).T
      const Y = solveLinear(Au, M); // nu x nv? Au is nu x nu, M is nu x nv -> Y nu x nv
      const YT = Y[0].map((_,j)=>Y.map(row=>row[j])); // nv x nu
      const XT = solveLinear(Av, YT); // nv x nu
      for (let i=0;i<nu;i++) for (let j=0;j<nv;j++) cp[i][j][dim]=XT[j][i];
    }
    cp.forEach((_,j)=>{});
    for (let i=0;i<nu;i++) { cp[i][0]=[0,0,0]; }
    const end=[this.center[0]+this.radius*Math.cos(this.theta0-this.sweep), this.center[1]+this.radius*Math.sin(this.theta0-this.sweep)];
    for (let i=0;i<nu;i++) cp[i][nv-1]=[end[0], end[1], 0];
    for (let j=0;j<nv;j++) cp[nu-1][j][2]=0;
    // height normalize along crest u=UP
    const bu = bsplineBasisRows(ut, nu, 5, [UP])[0];
    const crestZ = Array.from({length:nv},(_,j)=>{ let s=0; for(let i=0;i<nu;i++) s+=bu[i]*cp[i][j][2]; return s; });
    // maximize BSpline(vt, crestZ, 3) near v_peak
    const hm = (v) => {
      const basis=bsplineBasisRows(vt,nv,3,[v])[0];
      let s=0; for (let j=0;j<nv;j++) s+=basis[j]*crestZ[j]; return s;
    };
    let lo=Math.max(0,this.v_peak-0.05), hi=Math.min(1,this.v_peak+0.05), best=lo, bestVal=hm(lo);
    for (let i=0;i<80;i++) {
      const m1=lo+(hi-lo)/3, m2=hi-(hi-lo)/3;
      if (-hm(m1) < -hm(m2)) { hi=m2; } else { lo=m1; }
    }
    const peak = hm((lo+hi)/2);
    const scale = this.target_h/peak;
    for (let i=0;i<nu;i++) for (let j=0;j<nv;j++) cp[i][j][2]*=scale;

    // wall
    const foot = h.map(hh => this.p.outer_foot_mm*(Math.max(hh,0)/this.target_h)**0.8);
    const footCols = normal.map((n,j)=>[foot[j]*n[0], foot[j]*n[1]]);
    // solve Av for foot_xy: foot_xy = solve(Av, foot[:,None]*n)
    const footX = solveLinear(Av, footCols.map(p=>[p[0]])).map(r=>r[0]);
    const footY = solveLinear(Av, footCols.map(p=>[p[1]])).map(r=>r[0]);
    let wall, wallU, wallDeg;
    if (this.p.outer_foot_mm>0) {
      wall = [cp[0].map(p=>p.slice()), cp[0].map(p=>p.slice()), cp[0].map(p=>p.slice())];
      for (let j=0;j<nv;j++) {
        wall[0][j][0]-=footX[j]; wall[0][j][1]-=footY[j]; wall[0][j][2]=0;
        wall[1][j][2]*=0.5;
      }
      wall[0][0]=cp[0][0].slice(); wall[1][0]=cp[0][0].slice(); wall[2][0]=cp[0][0].slice();
      wall[0][nv-1]=cp[0][nv-1].slice(); wall[1][nv-1]=cp[0][nv-1].slice(); wall[2][nv-1]=cp[0][nv-1].slice();
      // wp[:,0]=cp[0,0]; wp[:,-1]=cp[0,-1] — already set above for all three
      for (let r=0;r<3;r++){ wall[r][0]=cp[0][0].slice(); wall[r][nv-1]=cp[0][nv-1].slice(); }
      wallU=[0,0,0,1,1,1]; wallDeg=2;
    } else {
      wall=[cp[0].map(p=>[p[0],p[1],0]), cp[0].map(p=>p.slice())];
      wallU=[0,0,1,1]; wallDeg=1;
    }
    return {
      top:{poles:cp, uKnots:ut, vKnots:vt, uDegree:5, vDegree:3},
      wall:{poles:wall, uKnots:wallU, vKnots:vt, uDegree:wallDeg, vDegree:3},
      meta:{target_h:this.target_h, area_pct:this.p.area_pct, area_scale:this.area_scale, v_peak:this.v_peak, mirror:this.p.mirror, peak_unscaled:peak}
    };
  }
}


const PETAL_COLORS = ["#148c88","#457bc7","#cb4e63","#ce8b28","#8261bc","#559449","#a14a22","#3888a5","#b95695","#596179","#8b912b","#d66c39"];
const FIELD_DEFS = [
  {key:"length_pct",label:"山脊长度",unit:"%",min:75,max:500,default:100,step:1},
  {key:"area_pct",label:"内侧扫过面积",unit:"%",min:65,max:200,default:100,step:0.01},
  {key:"tail_curl_diameter",label:"主段大回旋直径",unit:"mm",min:30,max:180,default:60,step:1,special:{"-1":"原曲线","0":"直线"}},
  {key:"angle_deg",label:"山脊小回旋角度",unit:"°",min:30,max:160,default:150,step:1},
  {key:"inner_curl_diameter",label:"内旋直径",unit:"mm",min:6,max:30,default:10,step:0.1},
  {key:"height_pct",label:"山脊最高点",unit:"%",min:90,max:200,default:100,step:1},
  {key:"high_hold_pct",label:"高位维持比例",unit:"%",min:0,max:80,default:60,step:1,special:{"0":"原造型"}},
  {key:"hold_drop_pct",label:"高位落差",unit:"%",min:5,max:30,default:10,step:1},
  {key:"crown_width_pct",label:"脊背宽度",unit:"%",min:80,max:200,default:100,step:1},
  {key:"inner_root_steep_pct",label:"内侧起坡陡度",unit:"%",min:0,max:200,default:60,step:1},
  {key:"inner_gentle_pct",label:"内侧缓坡程度",unit:"%",min:80,max:200,default:100,step:1},
  {key:"outer_foot_mm",label:"外侧短斜坡宽度",unit:"mm",min:0,max:2,default:0.65,step:0.05},
  {key:"outer_steep_pct",label:"外侧陡坡程度",unit:"%",min:90,max:200,default:100,step:1},
  {key:"mirror",label:"镜像方向",type:"boolean",default:true}
];

function petalFields(ui) {
  return [
    ui.number("length_pct", {label:"山脊长度", unit:"%", min:75, max:500, step:1}),
    ui.number("area_pct", {label:"内侧扫过面积", unit:"%", min:65, max:200, step:0.01}),
    ui.number("tail_curl_diameter", {label:"主段大回旋直径", unit:"mm", min:-1, max:180, step:1}),
    ui.number("angle_deg", {label:"山脊小回旋角度", unit:"°", min:30, max:160, step:1}),
    ui.number("inner_curl_diameter", {label:"内旋直径", unit:"mm", min:6, max:30, step:0.1}),
    ui.number("height_pct", {label:"山脊最高点", unit:"%", min:90, max:200, step:1}),
    ui.number("high_hold_pct", {label:"高位维持比例", unit:"%", min:0, max:80, step:1}),
    ui.number("hold_drop_pct", {label:"高位落差", unit:"%", min:5, max:30, step:1}),
    ui.number("crown_width_pct", {label:"脊背宽度", unit:"%", min:80, max:200, step:1}),
    ui.number("inner_root_steep_pct", {label:"内侧起坡陡度", unit:"%", min:0, max:200, step:1}),
    ui.number("inner_gentle_pct", {label:"内侧缓坡程度", unit:"%", min:80, max:200, step:1}),
    ui.number("outer_foot_mm", {label:"外侧短斜坡宽度", unit:"mm", min:0, max:2, step:0.05}),
    ui.number("outer_steep_pct", {label:"外侧陡坡程度", unit:"%", min:90, max:200, step:1}),
    ui.boolean("mirror", {label:"镜像方向"}),
    ui.number("rotationDeg", {label:"偏转角", unit:"°", min:-360, max:360, step:1}),
    ui.number("xMm", {label:"X", unit:"mm", min:-1000, max:1000, step:0.001}),
    ui.number("yMm", {label:"Y", unit:"mm", min:-1000, max:1000, step:0.001}),
    ui.readonly("zMm", {label:"Z", unit:"mm", value:0}),
    ui.color("color", {label:"颜色"})
  ];
}

function defaultPetal(id) {
  return {
    id,
    color: PETAL_COLORS[(id-1)%PETAL_COLORS.length],
    parameters: defaultParams(),
    placement: {rotationDeg:0, xMm:0, yMm:0, zMm:0}
  };
}

defineWorkbench({
  apiVersion: 1,
  title: "双回旋山脊排布",
  fields(values, ui) {
    const count = values.petalCount ?? (values.petals?.length || 1);
    return [
      ui.integer("petalCount", {label:"瓣数", min:1, max:12, step:1}),
      ...(Object.prototype.hasOwnProperty.call(values, "oddTwistDeg") || values.__enableOddTwist ? [ui.number("oddTwistDeg", {label:"奇数瓣附加旋角", unit:"°", min:-180, max:180, step:0.1})] : []),
      ui.list("petals", {key:"id", label:"花瓣", fields: petalFields(ui)})
    ];
  },
  build(values, cad) {
    let petals = Array.isArray(values.petals) ? values.petals.slice() : [];
    const count = values.petalCount ?? petals.length ?? 1;
    if (!(count >= 1 && count <= 12)) throw Object.assign(new Error("瓣数须在 1–12"), {path:"petalCount", stage:"fields"});
    // Resize petal list
    while (petals.length < count) {
      const id = petals.length ? Math.max(...petals.map(p=>+p.id))+1 : 1;
      const base = petals[0] ? structuredClone(petals[0]) : defaultPetal(id);
      base.id = id;
      base.color = PETAL_COLORS[(id-1)%PETAL_COLORS.length];
      if (!petals[0]) {
        // pressure layout for pure count changes
      } else {
        const i = petals.length;
        const N = count;
        base.placement = {
          rotationDeg: 360*i/N,
          xMm: 25*Math.cos(2*Math.PI*i/N),
          yMm: 25*Math.sin(2*Math.PI*i/N),
          zMm: 0
        };
        base.parameters = {...(petals[0].parameters||defaultParams())};
      }
      petals.push(base);
    }
    if (petals.length > count) petals = petals.slice(0, count);
    const oddTwist = +(values.oddTwistDeg || 0);
    for (const petal of petals) {
      const params = {...defaultParams(), ...(petal.parameters||{})};
      const ridge = new Ridge(params);
      const net = ridge.controlNet();
      let shape = cad.makeBSplineSolid({top: net.top, wall: net.wall, mirror: params.mirror !== false});
      let rot = +(petal.placement?.rotationDeg || 0);
      if (oddTwist && (+petal.id % 2 === 1)) rot += oddTwist;
      shape = cad.place(shape, {
        rotationDeg: rot,
        xMm: +(petal.placement?.xMm || 0),
        yMm: +(petal.placement?.yMm || 0),
        zMm: 0
      });
      cad.output({key: String(petal.id), shape, color: petal.color || PETAL_COLORS[0], name: `P${String(petal.id).padStart(2,"0")}`});
    }
  }
});
