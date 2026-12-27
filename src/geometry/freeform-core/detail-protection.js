import {makePatchFace,regularPatch} from './regular.js';
import {scope,tuple} from '../../modeling/freeform/exact-input.js';

// Across the periodic cross section, 0 is the crown, 1 the outside rim,
// 2 the underside and 3 the inside rim. These are limit-surface bands,
// not lists of cage indices. Z may change along a protected XY outline.
const bands = {
  centerHole:{start:2.5,end:3.25,axes:3,label:'中心孔'},
  bottom:{start:1.75,end:2.25,axes:3,label:'底面接触带'},
  outline:{start:.75,end:1.25,axes:2,label:'外轮廓 XY'},
};
const toleranceMm=.02;

// Sample matching chart parameters in cage coordinates. The lower half of
// the ring runs from rim to rim. It is not a fixed-XY height measurement.
export function sampleDetailBand({start,end,axes,sectors,exclude}, distanceAt) {
  const region={axes:axes===3?'XYZ':'XY',range:[start,end],sectors,
    samples:0,missingSamples:0,maxOffsetMm:null};
  if (exclude) region.excludedRange=[exclude.start,exclude.end];
  const rows=(end-start)*16+1-(exclude?(exclude.end-exclude.start)*16+1:0);
  region.expectedSamples=sectors.length*rows*17;
  for (const sector of sectors) for (let q=start;q<=end;q+=1/16) {
    if (exclude && q>=exclude.start && q<=exclude.end) continue;
    for (let j=0;j<=16;j++) {
      const v=j/16;
      const {distance,parent}=distanceAt(sector,q,v,axes);
      if (!Number.isFinite(distance)) {
        region.missingSamples++;
        region.firstMissing??={sector,q,v};
        continue;
      }
      if (region.maxOffsetMm===null || distance>region.maxOffsetMm) {
        region.maxOffsetMm=distance;
        region.worst={parent,sector,q,u:q%1,v};
      }
      region.samples++;
    }
  }
  region.complete=region.samples>0 && region.samples===region.expectedSamples && !region.missingSamples;
  return region;
}

export function checkDetailProtection(cage, detail, faces, solid, cad) {
  const {protect,ringFaces} = detail;
  if (!protect || !detail.grid) return;
  const oc=cad.getOC(), {hold,close}=scope();
  const report={toleranceMm,coordinateSystem:'cage-local',method:'matching-uv',
    scope:'selected-bands-and-datums',wholeUndersideVerified:false,
    samples:0,expectedSamples:0,missingSamples:0,maxOffsetMm:0,regions:{}};
  try {
    const sources=faces.map(face=>hold(oc.BRep_Tool.Surface(face.wrapped)));
    const sewn=solid.faces.map(hold).map(face=>hold(oc.BRep_Tool.Surface(face.wrapped)));
    const final=sources.map(source=>sewn.find(surface=>surface.isAliasOf(source)));
    const before=hold(new oc.Bnd_Box()), after=hold(new oc.Bnd_Box());
    const base=cage.faces.map((_,fi)=>{
      if (!final[fi]) throw new Error('细节层未能定位缝合后的保护面。');
      const face=hold(makePatchFace(cad,regularPatch(cage,fi),1e-7));
      oc.BRepBndLib.AddOptimal(face.wrapped,before,false,false);
      return hold(oc.BRep_Tool.Surface(face.wrapped));
    });
    oc.BRepBndLib.AddOptimal(solid.wrapped,after,false,false);
    const bounds=box=>[tuple(hold(box.CornerMin())),tuple(hold(box.CornerMax()))];
    const a=bounds(before),b=bounds(after);
    const p=hold(new oc.gp_Pnt());
    const at=(surface,u,v)=>{surface.D0(u,v,p);return tuple(p);};
    const sectors=Array.from({length:16},(_,i)=>i);
    const distanceAt=(sector,q,v,axes)=>{
      const fi=ringFaces[16*Math.floor(q)+sector],u=q%1;
      let origin,actual;
      try {
        origin=at(base[fi],u,v);
        actual=at(final[fi],u,v);
      } catch {
        return {distance:null};
      }
      const distance=Math.hypot(...origin.slice(0,axes).map((x,k)=>x-actual[k]));
      return {distance,parent:cage.faces[fi].join(':')};
    };
    for (const [key,band] of Object.entries(bands)) {
      if (!protect[key]) continue;
      const selected=key==='outline' && protect.outlineSectors?
        sectors.filter(i=>protect.outlineSectors.includes(i)):sectors;
      const region=sampleDetailBand({...band,sectors:selected},distanceAt);
      report.regions[key]=region;
      if (key==='bottom') {
        region.scope='contact-band';
        // Diagnostic only. Never fold the unprotected underside into the
        // legacy guard totals or change which edits are accepted.
        report.remainingUnderside={scope:'diagnostic-only',
          ...sampleDetailBand({start:1,end:3,axes:3,sectors,exclude:band},distanceAt)};
      }
      // Check the exact B-rep datum as well as corresponding surface points.
      const shifts=key==='bottom'?[Math.abs(a[0][2]-b[0][2])]:
        key==='outline'&&!protect.outlineSectors?a.flatMap((p,i)=>p.slice(0,2).map((x,j)=>Math.abs(x-b[i][j]))):[];
      if (shifts.length) region.envelopeOffsetMm=Math.max(...shifts);
      const maximum=Math.max(region.maxOffsetMm??0,...shifts);
      report.samples+=region.samples;
      report.expectedSamples+=region.expectedSamples;
      report.missingSamples+=region.missingSamples;
      const measured=region.complete && Number.isFinite(maximum);
      report.maxOffsetMm=measured?Math.max(report.maxOffsetMm,maximum):null;
      if (!measured || maximum>toleranceMm) {
        const reason=measured?`实测偏移 ${maximum.toFixed(4)} mm`:
          `有效 ${region.samples}/${region.expectedSamples} 点，缺样 ${region.missingSamples} 点或基准无法量测`;
        throw Object.assign(new Error(`细节层${band.label}保护失败，${reason}，限值 0.02 mm。请减小位移或调整保护区。`),
          {code:'GEOMETRY_INVALID',path:'args.params.detailLayer.protect.'+key,report:{protection:report}});
      }
    }
    return report;
  } finally {close();}
}
