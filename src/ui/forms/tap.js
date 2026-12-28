import {tapDimensions} from '../../modeling/manufacturing/tap-tool.js';

function section({diameterMm,radius,depth}){
 const svg=document.createElementNS('http://www.w3.org/2000/svg','svg');
 svg.setAttribute('viewBox','0 0 240 125');
 svg.setAttribute('width','100%');
 svg.setAttribute('role','img');
 svg.setAttribute('aria-label','攻牙孔纵剖面，轴向与横向分别缩放');
 const bore=80*radius/diameterMm;
 const outline=document.createElementNS(svg.namespaceURI,'path');
 outline.setAttribute('d',`M20 18H80 M160 18H220 M${120-bore} 18V100H${120+bore}V18 M120 22V94l-5 -8m5 8 5 -8`);
 outline.setAttribute('fill','none');
 outline.setAttribute('stroke','currentColor');
 const label=document.createElementNS(svg.namespaceURI,'text');
 label.setAttribute('x','120');
 label.setAttribute('y','119');
 label.setAttribute('text-anchor','middle');
 label.setAttribute('fill','currentColor');
 label.textContent=`孔底 · 深 ${depth} mm`;
 svg.append(outline,label);
 return svg;
}

export function mountTapSchematic({form,element,button,read,faceInfo,target}){
 const panel=element('div',{class:'wide','aria-live':'polite'});
 let source=null,face=null;
 const key=()=>{
  const {revision,document,selected,locked,picking}=target();
  if(picking||locked?.type!=='face'||locked.ids.length!==1||
     locked.bodyId!==selected?.bodyId||selected.type!=='face'||selected.ids.length!==1||selected.ids[0]!==locked.ids[0])return null;
  return JSON.stringify([document,revision,locked.bodyId,locked.ids[0],selected.point]);
 };
 function refresh(){
  if(!source)return;
  if(source.key!==key()){
   source=null;face=null;panel.textContent='目标面已变化，请重新生成快速示意。';return;
  }
  try{
   const dimensions=tapDimensions(read());
   if(!face)return;
   const inward=face.normal.map(v=>Number((-v).toFixed(6)));
   panel.replaceChildren(section(dimensions),element('p',{},
    `公称径 Ø${dimensions.diameterMm} · 底径 Ø${(2*dimensions.radius).toFixed(3)} · 螺距 ${dimensions.pitchMm} mm`),
    element('p',{},`中心 (${dimensions.point.join(', ')}) mm · 向内 (${inward.join(', ')})`),
    element('p',{},'示意，材料尚未校验'));
  }catch(error){panel.textContent=error.message;}
 }
 const show=button('快速示意',async ()=>{
  const identity=key();
  face=null;
  if(!identity){source=null;panel.textContent='请先选择一个有效的平面及孔中心。';return;}
  const current={key:identity};
  source=current;
  const {locked}=target();
  panel.textContent='正在读取选面方向…';
  try{
   const result=await faceInfo(locked.bodyId,locked.ids[0]);
   if(!form.isConnected||source!==current||key()!==identity)return;
   if(!result.normal?.every(Number.isFinite)||result.normal.length!==3)
    throw new Error('请先选择一个有效的平面。');
   face=result;refresh();
  }catch(error){if(form.isConnected&&source===current){source=null;panel.textContent=error.message;}}
 },'secondary');
 show.classList.add('wide');
 form.querySelector('.dialog-footer').before(show,panel);
 form.addEventListener('input',refresh);
 return refresh;
}
