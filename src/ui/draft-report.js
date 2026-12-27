import {cross,dot,unit} from '../modeling/freeform/exact-input.js';

const colors={positive:'#126887',negative:'#b73218',critical:'#8046a2'};

function drawSection(points,direction){
  const axis=unit(cross(Math.abs(direction[2])<.9?[0,0,1]:[0,1,0],direction));
  const projected=points.map(({pointMm,classification})=>({
    x:dot(pointMm,axis),y:-dot(pointMm,direction),classification
  }));
  const x=projected.map(p=>p.x),y=projected.map(p=>p.y);
  const left=Math.min(...x),top=Math.min(...y);
  const w=Math.max(...x)-left,h=Math.max(...y)-top;
  const factor=Math.min(286/(w||1),126/(h||1));
  const svg=document.createElementNS('http://www.w3.org/2000/svg','svg');
  svg.setAttribute('viewBox','0 0 320 152');
  svg.setAttribute('width','100%');
  svg.setAttribute('role','img');
  svg.setAttribute('aria-label','沿拉出方向向上的曲面倾角采样侧视图');
  for(const [kind,color] of Object.entries(colors)){
    const path=document.createElementNS(svg.namespaceURI,'path');
    path.setAttribute('fill',color);
    path.setAttribute('d',projected.filter(p=>p.classification===kind).map(p=>{
      const px=(p.x-left-w/2)*factor+160,py=(p.y-top-h/2)*factor+76;
      return 'M'+px.toFixed(2)+' '+py.toFixed(2)+'h1.6v1.6h-1.6Z';
    }).join(''));
    svg.append(path);
  }
  return svg;
}

export function renderDraftReport(result,report,element){
  result.dataset.revision=String(report.context.revision);
  const {curved,pullDirection}=report;
  result.replaceChildren();
  const caption=element('p',{},'来源修订 r'+report.context.revision+' · '+report.scope);
  result.append(caption);
  if(curved){
    const {positive,negative,critical}=curved.counts;
    if(curved.points.length)result.append(drawSection(curved.points,pullDirection));
    result.append(element('p',{},'拉出方向 ↑  ·  红色负角 '+negative+'，紫色临界 '+critical+'，蓝色正角 '+positive),
      element('p',{},'有效 '+curved.validSamples+' / '+curved.requestedSamples+' · 裁剪域外 '+curved.outsideTrim+
        ' · 缺测 '+curved.missingSamples+' · 未测面 '+curved.unverifiedFaceIds.length));
  }
  const labels={cap:'封口面',positive:'正角',negative:'负角',belowThreshold:'临界'};
  const rows=report.faces.map(face=>{
    const title='面 '+face.faceId+'　';
    if(face.status==='unsupported')return title+'未支持 · '+face.reason;
    if(face.counts){
      if(!face.validSamples)return title+'未测';
      return title+face.minAngleDeg.toFixed(3)+'° 至 '+face.maxAngleDeg.toFixed(3)+'°，负角 '+
        face.counts.negative+'，缺测 '+face.missingSamples;
    }
    return title+labels[face.classification]+' · '+face.signedAngleDeg.toFixed(4)+'°';
  });
  const detail=element('details',{});
  detail.open=!curved;
  detail.append(element('summary',{},'逐面倾角 · '+rows.length+' 面'),element('pre',{class:'fit-result'},rows.join('\n')));
  result.append(detail);
}
