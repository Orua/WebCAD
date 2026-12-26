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
  return {rows,paired,initial:Math.max(0,initial)};
}

export function attachSectionProbe(result,plot,report){
  const {rows,paired,initial}=sectionReadings(report);
  if(!rows.length)return;
  const relief=report.mode==='reliefProfile',left=relief?10:6,width=300-2*left;
  const bar=document.createElementNS(plot.namespaceURI,'line');
  for(const [key,value] of Object.entries({y1:relief?15:6,y2:relief?101:86,stroke:'currentColor',
    'stroke-width':1,'stroke-dasharray':'2 1.5',opacity:.8,'pointer-events':'none'})){
    bar.setAttribute(key,value);
  }
  plot.append(bar);
  const slider=document.createElement('input'),readout=document.createElement('output');
  slider.type='range';slider.min='1';slider.max=String(rows.length);slider.step='1';
  slider.setAttribute('aria-label','剖面采样位置');
  slider.style.cssText='width:100%;display:block;margin:0;height:20px;padding:0;accent-color:#276bc4;cursor:ew-resize';
  readout.style.cssText='display:block;white-space:pre-wrap;font-variant-numeric:tabular-nums;line-height:1.5';
  readout.setAttribute('aria-label','剖面同位读数');
  const fmt=v=>v===null?'缺样':v!==0&&Math.abs(v)<1e-6?v.toExponential(3):Number(v.toFixed(6));
  function select(index){
    const {station,first,second,delta}=rows[index];
    const x=left+width*index/(rows.length-1);
    bar.setAttribute('x1',x);bar.setAttribute('x2',x);
    slider.value=String(index+1);
    const [a,b]=report.plane;
    const at=(index+1)+' / '+rows.length+'  ·  '+a+' '+fmt(station)+' mm';
    const difference=delta===null?'缺样':(delta>0?'+':'')+fmt(delta)+' mm';
    const label=paired?at+'  ·  同位差 '+difference+'\n'+b+' 第一 '+fmt(first)+'  /  第二 '+fmt(second)+'  (mm)':at+'  ·  '+b+' '+(first===null?'缺样':fmt(first)+' mm');
    slider.setAttribute('aria-valuetext',label);
    readout.textContent=label;
  }
  const locate=event=>{
    const bounds=plot.getBoundingClientRect();
    const fraction=((event.clientX-bounds.left)*300/bounds.width-left)/width;
    select(Math.round(Math.min(1,Math.max(0,fraction))*(rows.length-1)));
  };
  plot.style.cursor='crosshair';
  plot.style.touchAction='pan-y';
  plot.addEventListener('pointerdown',event=>{
    if(!event.isPrimary||event.button!==0)return;
    plot.setPointerCapture(event.pointerId);locate(event);
  });
  plot.addEventListener('pointermove',event=>{
    if(plot.hasPointerCapture(event.pointerId))locate(event);
  });
  slider.addEventListener('input',()=>select(slider.valueAsNumber-1));
  result.append(slider,readout);
  select(initial);
}
