// Same station on both envelopes. Peak-to-valley loss can involve four
// different stations and is deliberately not substituted for this delta.
export function sectionReadings(report){
  const axis='XYZ'.indexOf(report.plane[1]);
  const relief=report.mode==='reliefProfile';
  const paired=!relief||!!report.candidate;
  const source=relief?report.baseline.stations:report.stations;
  const rows=source.map((s,i)=>{
    const first=(relief?s.point:s.firstPoint)?.[axis]??null;
    const second=(relief?report.candidate?.stations[i].point:s.secondPoint)?.[axis]??null;
    return {station:s.stationMm,first,second,delta:first===null||second===null?null:second-first};
  });
  const peak=relief?report.baseline.peak.stationMm:null;
  let initial=rows.findIndex(s=>s.station===peak),largest=-1;
  if(paired)for(const [i,row] of rows.entries()){
    if(row.delta!==null&&Math.abs(row.delta)>largest){
      initial=i;largest=Math.abs(row.delta);
    }
  }
  return {rows,paired,initial:Math.max(0,initial),stationAxis:report.plane[0],valueAxis:report.plane[1],
    unit:'mm',indexBase:0,valid:rows.filter(row=>paired?row.delta!==null:row.first!==null).length,
    maxAbsDeltaMm:largest<0?null:largest};
}
