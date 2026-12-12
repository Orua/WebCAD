import * as cad from 'replicad';

const release = item => item?.delete();
// A horizontal face of the common *solid* at both parts' lower plane
// describes their actual shared footprint, including any holes.
function floorArea(shape,z) {
  const faces=shape.faces;
  let area=0;
  try {
    for(const face of faces) {
      if(face.geomType!=='PLANE') continue;
      const box=face.boundingBox;
      try {
        if(box.bounds.every(p=>Math.abs(p[2]-z)<1e-5)) area+=cad.measureArea(face);
      } finally { release(box); }
    }
    return area;
  } finally { faces.forEach(release); }
}

function intervals(shape,line) {
  const common=shape.intersect(line);
  try {
    const edges=common.edges,spans=[];
    try {
      for(const edge of edges) {
        const a=edge.startPoint,b=edge.endPoint;
        try {
          const pair=[a.toTuple()[2],b.toTuple()[2]].sort((a,b)=>a-b);
          if(pair[1]-pair[0]>1e-7) spans.push(pair);
        } finally { release(a); release(b); }
      }
    } finally { edges.forEach(release); }
    return spans.sort((a,b)=>b[1]-a[1]);
  } finally { release(common); }
}

export function assessFit(a,b,common,fit,{expectation,minGapMm=0,probeXY}={}) {
  if(!expectation)return fit;
  const aa=a.boundingBox,bb=b.boundingBox;
  try {
    const [lo,hi]=aa.bounds,[otherLow,otherHigh]=bb.bounds;
    const result={...fit,expectation,minGapMm,passes:null};
    if(Math.abs(lo[2]-otherLow[2])<1e-5 && floorArea(a,lo[2])>0 && floorArea(b,lo[2])>0)
      result.baseOverlapMm2=fit.commonVolumeMm3>0?floorArea(common,lo[2]):0;
    if(expectation==='clearance')
      result.passes=fit.classification==='separated' && fit.distanceMm>=minGapMm;
    if(expectation==='contact')result.passes=fit.classification==='contactWithinTolerance';
    if(expectation==='allowOverlap')result.passes=true;
    if(expectation==='inFront') {
      // A is in front when viewed from +Z. A single ray proves this point only.
      const line=cad.makeLine([...probeXY,Math.min(lo[2],otherLow[2])-1],
        [...probeXY,Math.max(hi[2],otherHigh[2])+1]);
      try {
        const first=intervals(a,line),second=intervals(b,line);
        result.probe={xy:probeXY,first,second,view:'+Z',scope:'single-point'};
        if(first.length && second.length) {
          result.probe.gapMm=first[0][0]-second[0][1];
          result.passes=first[0][1]>second[0][1] && result.probe.gapMm>=minGapMm-fit.toleranceMm;
          result.locationMm=[...probeXY,first[0][1]];
        } else result.reason='PROBE_MISSED';
      } finally {release(line);}
    }
    return result;
  } finally {release(aa);release(bb);}
}
