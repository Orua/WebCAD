import {makePatchFace,regularPatch} from './regular.js';
import {scope,tuple} from '../../modeling/freeform/exact-input.js';

// Across the periodic cross section, 0 is the crown, 1 the outside rim,
// 2 the underside and 3 the inside rim. These are limit-surface bands,
// not lists of cage indices. Z may change along a protected XY outline.
const bands = {
  centerHole:{start:2.5,end:3.25,axes:3,label:'中心孔'},
  bottom:{start:1.75,end:2.25,axes:3,label:'底面'},
  outline:{start:.75,end:1.25,axes:2,label:'外轮廓 XY'},
};
const toleranceMm=.02;

export function checkDetailProtection(cage, detail, faces, solid, cad) {
  const {protect,ringFaces} = detail;
  if (!protect || !detail.grid) return;
  const oc=cad.getOC(), {hold,close}=scope();
  const report={toleranceMm,coordinateSystem:'cage-local',samples:0,maxOffsetMm:0,regions:{}};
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
    for (const [key,{start,end,axes,label}] of Object.entries(bands)) {
      if (!protect[key]) continue;
      const region={axes:axes===3?'XYZ':'XY',samples:0,maxOffsetMm:0};
      report.regions[key]=region;
      for (let sector=0;sector<16;sector++) {
        if (key==='outline' && protect.outlineSectors && !protect.outlineSectors.includes(sector)) continue;
        for (let q=start;q<=end;q+=1/16) for (let j=0;j<=16;j++) {
          const fi=ringFaces[16*Math.floor(q)+sector];
          const u=q%1,v=j/16;
          const origin=at(base[fi],u,v), actual=at(final[fi],u,v);
          const d=Math.hypot(...origin.slice(0,axes).map((x,k)=>x-actual[k]));
          if (!Number.isFinite(d)) throw new Error('细节层保护区存在无法量测的采样点。');
          if (d>region.maxOffsetMm) {
            region.maxOffsetMm=d;
            region.worst={parent:cage.faces[fi].join(':'),u,v};
          }
          region.samples++;
        }
      }
      // Check the exact B-rep datum as well as corresponding surface points.
      const shifts=key==='bottom'?[Math.abs(a[0][2]-b[0][2])]:
        key==='outline'&&!protect.outlineSectors?a.flatMap((p,i)=>p.slice(0,2).map((x,j)=>Math.abs(x-b[i][j]))):[];
      if (shifts.length) region.envelopeOffsetMm=Math.max(...shifts);
      const maximum=Math.max(region.maxOffsetMm,...shifts);
      report.maxOffsetMm=Math.max(report.maxOffsetMm,maximum);
      report.samples+=region.samples;
      if (!region.samples || !(maximum<=toleranceMm))
        throw Object.assign(new Error(`细节层${label}保护失败，实测偏移 ${maximum.toFixed(4)} mm，限值 0.02 mm。请减小位移或调整保护区。`),
          {code:'GEOMETRY_INVALID',path:'args.params.detailLayer.protect.'+key,report:{protection:report}});
    }
    return report;
  } finally {close();}
}
