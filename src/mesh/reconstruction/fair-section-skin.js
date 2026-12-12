import {add, cross, distance, dot, lerp, scale, scope, sub, tuple, unit} from '../../modeling/freeform/exact-input.js';
import {loopCorners} from './curves.js';
import {makeSurface} from '../../workbench/bspline-solid.js';
import {sewFaces} from '../../surface-repair.js';

const average = row => scale(row.reduce((a,b) => add(a,b), [0,0,0]), 1/row.length);
const wrap = (i, n) => (i % n + n) % n;
const shifted = (row, offset) => [...row.slice(offset), ...row.slice(0,offset)];
const clampKnots = breaks => [...Array(3).fill(breaks[0]), ...breaks, ...Array(3).fill(breaks.at(-1))];
const greville = knots => knots.slice(1,-3).map((k,i) => (k+knots[i+2]+knots[i+3])/3);

function normal(row) {
  const c = row[0];
  return unit(row.reduce((n,p,i) => add(n,cross(sub(row.at(i-1),c),sub(p,c))), [0,0,0]));
}

function parallelRows({index, sections, frame = ''}) {
  if (!sections || sections.length < 2 || sections.length > 256 ||
      sections[0].length < 4 || sections[0].length > 160 ||
      sections.some(row => row.length !== sections[0].length)) return null;
  let axis = normal(sections[0]);
  if (!axis) return null;
  const dominant = axis.reduce((k,x,i) => Math.abs(x) > Math.abs(axis[k]) ? i : k, 0);
  if (axis[dominant] < 0) axis = scale(axis,-1);
  let rows = sections.map(row => {
    const n = normal(row);
    if (!n || Math.abs(dot(n,axis)) < .999999 ||
        row.some(p => Math.abs(dot(sub(p,row[0]),axis)) > .0002)) return null;
    return dot(n,axis) < 0 ? row.toReversed() : row;
  });
  if (rows.some(row => !row)) return null;
  if (dot(sub(rows.at(-1)[0],rows[0][0]),axis) < 0) rows = rows.reverse();
  if (rows.some((row,i) => i && dot(sub(row[0],rows[i-1][0]),axis) <= .0002)) return null;
  return {index,frame,rows,axis};
}

function joinOffset(a,b,allowance) {
  if (a.frame !== b.frame || dot(a.axis,b.axis) < .999999) return null;
  const left = a.rows.at(-1), right = b.rows[0];
  if (left.length !== right.length || distance(average(left),average(right)) > allowance) return null;
  for (let k=0; k<right.length; k++)
    if (left.every((p,i) => distance(p,right[(i+k)%right.length]) <= allowance)) return k;
  return null;
}

// Join only an unambiguous continuation of the entire oriented cap loop.
// A point contact, nearby rail or branching junction cannot join a chain.
export function planFairSections(entries, allowance = .02) {
  const parts = entries.map(parallelRows).filter(Boolean), next = new Map(), prev = new Map();
  const matches = parts.flatMap(a => parts.flatMap(b => {
    const offset = a !== b ? joinOffset(a,b,allowance) : null;
    return offset === null ? [] : [{a,b,offset}];
  }));
  for (const m of matches) if (matches.filter(x=>x.a===m.a).length===1 && matches.filter(x=>x.b===m.b).length===1) {
    next.set(m.a,m); prev.set(m.b,m.a);
  }
  const chains = [];
  for (const first of parts.filter(p => !prev.has(p))) {
    const sections = [], ranges = [];
    let p = first, offset = 0;
    while (p) {
      const segment = p.rows.map(row => shifted(row,offset));
      const from = sections.length ? sections.length - 1 : 0;
      if (sections.length) {
        sections[from] = sections[from].map((v,i) => lerp(v,segment[0][i],.5));
        sections.push(...segment.slice(1));
      } else sections.push(...segment);
      ranges.push({index:p.index,from,to:sections.length-1});
      const m = next.get(p);
      if (!m) break;
      offset = (offset + m.offset) % segment[0].length;
      p = m.b;
    }
    if (sections.length <= 256) chains.push({axis:first.axis,sections,ranges});
  }
  return chains;
}

// The Greville polygon alone flattens tapering sections, particularly near
// short axial intervals. Evaluate the three nonzero cubic basis functions
// at each interior knot. Feed the transverse residual back into its middle
// pole, while keeping both cap tangents and the axial parameter unchanged.
function preserveStations(poles, samples, z) {
  for (let pass=0; pass<3; pass++) {
    const previous = poles.slice();
    for (let i=1; i<z.length-1; i++) {
      const width = z[i+1]-z[i-1];
      const left = (z[i+1]-z[i])**2 / (width*(z[i+1]-z[Math.max(0,i-2)]));
      const right = (z[i]-z[i-1])**2 / (width*(z[Math.min(z.length-1,i+2)]-z[i-1]));
      const mid = previous[i+1];
      const value = add(mid,add(scale(sub(previous[i],mid),left),scale(sub(previous[i+2],mid),right)));
      poles[i+1] = add(mid,sub(samples[i],value));
    }
  }
  return poles;
}

function surfacePanels(chain, cad, hold) {
  const {sections,axis} = chain, count = sections[0].length;
  const z = sections.map(row => dot(average(row),axis));
  const vKnots = clampKnots(z);
  let j = 0;
  const vControls = greville(vKnots).map(t => {
    while (j+2<z.length && t>z[j+1]) j++;
    return {j,t:(t-z[j])/(z[j+1]-z[j])};
  });
  // A single cubic control polygon around each measured section leaves the
  // long skins smooth. Partial curvature correction keeps their fullness.
  const cornerSets = sections.map(row => new Set(loopCorners(row,30)));
  const creases = new Set([...cornerSets[0]].filter(i => cornerSets.every(s => s.has(i))));
  const preserve = creases.size <= 2 && chain.ranges.length === 1 && sections.length >= 5;
  const controls = sections.map(row => row.map((p,i) => creases.has(i) ? p :
    add(p,scale(sub(p,lerp(row.at(i-1),row[(i+1)%count],.5)),preserve ? 1/3 : 1/6))));
  const bounds = creases.size ? [...creases] : [0];
  if (bounds.length === 1) bounds.push((bounds[0] + Math.floor(count/2))%count);
  bounds.sort((a,b)=>a-b);
  bounds.push(bounds[0]+count);
  const panels = bounds.slice(0,-1).map((start,i) => {
    const stop = bounds[i+1];
    // Identical periodic support on both sides of the two parameter cuts.
    const left = creases.has(start) ? start : start-3;
    const right = creases.has(stop%count) ? stop : stop+3;
    const breaks = Array.from({length:right-left+1},(_,k)=>left+k);
    const uKnots = clampKnots(breaks);
    const poles = greville(uKnots).map(u => {
      const k=Math.floor(u), a=wrap(k,count), b=wrap(k+1,count), fraction=u-k;
      const samples = controls.map(row => lerp(row[a],row[b],fraction));
      const column = vControls.map(({j,t}) => lerp(samples[j],samples[j+1],t));
      return preserve ? preserveStations(column,samples,z) : column;
    });
    const surface = hold(makeSurface(cad,{poles,uDegree:3,vDegree:3,uKnots,vKnots}));
    return {surface,start,stop,crease:creases.has(start)};
  });
  return {z,panels};
}

function measureJoin(previous, current, panels, v, oc, hold) {
  const point = hold(new oc.gp_Pnt());
  const vectors = Array.from({length:5},() => hold(new oc.gp_Vec()));
  const evaluate = (surface,u) => {
    surface.D2(u,v,point,...vectors);
    const [du,dv,uu,vv,uv] = vectors.map(tuple);
    const normal = unit(cross(du,dv));
    if (!normal) throw new Error('共用曲面接缝存在退化切平面');
    const a = -dot(du,dv) / dot(du,du);
    const transverse = add(dv,scale(du,a));
    const k = dot(normal,add(vv,add(scale(uv,2*a),scale(uu,a*a)))) / dot(transverse,transverse);
    if (!Number.isFinite(k)) throw new Error('共用曲面接缝曲率未定义');
    return {p:tuple(point),normal,k};
  };
  let g0MaxMm=0, g1MaxDeg=0, g2MaxDeltaPerMm=0, samples=0;
  for (const [i,{start,stop}] of panels.entries()) for (const f of [.07,.27,.5,.73,.93]) {
    const u=start+(stop-start)*f, a=evaluate(previous[i],u), b=evaluate(current[i],u);
    g0MaxMm=Math.max(g0MaxMm,distance(a.p,b.p));
    g1MaxDeg=Math.max(g1MaxDeg,Math.acos(Math.max(-1,Math.min(1,dot(a.normal,b.normal))))*180/Math.PI);
    g2MaxDeltaPerMm=Math.max(g2MaxDeltaPerMm,Math.abs(a.k-b.k));
    samples++;
  }
  return {g0MaxMm,g1MaxDeg,g2MaxDeltaPerMm,samples};
}

export function buildFairSections(chain, cad, selected) {
  const {hold,close} = scope(), oc = cad.getOC(), built = new Map();
  try {
    const {z,panels} = surfacePanels(chain,cad,hold);
    let previous;
    for (const {index,from,to} of chain.ranges) {
      if (selected && !selected.has(index)) continue;
      const caps=[[],[]], faces=[], patches=[];
      let maxStationMoveMm=0;
      for (const {surface,start,stop} of panels) {
        const patch=hold(surface.Copy());
        patch.Segment(start,stop,z[from],z[to],1e-12,1e-12);
        patches.push(patch);
        const maker=hold(new oc.BRepBuilderAPI_MakeFace(patch,1e-7));
        if (!maker.IsDone()) throw new Error('光顺截面无法建面');
        faces.push(hold(cad.cast(maker.Face())));
        for (const [end,k] of [from,to].entries()) {
          const edge=hold(new oc.BRepBuilderAPI_MakeEdge(hold(patch.VIso(z[k]))));
          caps[end].push(hold(cad.cast(edge.Edge())));
        }
        for (let k=from; k<=to; k++) for (let u=start; u<stop; u++) {
          const p=patch.Value(u,z[k]);
          try { maxStationMoveMm=Math.max(maxStationMoveMm,distance(tuple(p),chain.sections[k][u % chain.sections[k].length])); }
          finally { p.delete(); }
        }
      }
      for (const edges of caps) faces.push(hold(cad.makeFace(hold(cad.assembleWire(edges)))));
      const shape=sewFaces({faces,tolerance:1e-6,makeSolid:true},cad);
      built.set(index,{shape,construction:{method:'fair-section-skin',sections:chain.sections.slice(from,to+1),
        joinedComponents:chain.ranges.map(r=>r.index),sourceStationCount:to-from+1,
        preservedCreaseRails:panels.filter(p=>p.crease).map(p=>p.start),
        commonSurfaceContinuity:'C2 side skin',joins:[],stationRangeMm:[z[from],z[to]],axis:chain.axis,maxStationMoveMm}});
      if (previous?.to === from) {
        const seam={from:previous.index,to:index,...measureJoin(previous.patches,patches,panels,z[from],oc,hold)};
        built.get(index).construction.joins.push(seam);
        built.get(previous.index).construction.joins.push(seam);
      }
      previous={patches,to,index};
    }
    return built;
  } catch(error) {
    for (const {shape} of built.values()) shape.delete();
    throw error;
  } finally { close(); }
}
