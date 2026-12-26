import {vectorPoints,vectorBounds} from './vector-import.js';
import {humanError} from './error-recovery.js';

export function createVectorImportUI({api,createFace,onDone}){
 const root=document.createElement('div');root.style.cssText='display:grid;gap:10px;min-width:0';
 const el=(tag,text,attrs={})=>{const n=document.createElement(tag);n.textContent=text;Object.assign(n,attrs);return n;};
 const file=el('input','',{type:'file',accept:'.dwg,.dxf,.svg,.json'}),format=el('select','');for(const f of ['dxf','svg','json'])format.add(el('option',f.toUpperCase(),{value:f}));
 const paste=el('textarea','',{placeholder:'在这里 Ctrl+V 粘贴 DXF、SVG 或 entities JSON',rows:4});
 const scale=el('input','',{type:'number',value:'1',min:'0.000001',step:'any'}),width=el('input','',{type:'number',placeholder:'SVG 无毫米尺寸时填写',min:'0.000001',step:'any'});
 const tolerance=el('input','',{type:'number',value:'0.000001',min:'0',max:'1',step:'any'}),flip=el('input','',{type:'checkbox'}),center=el('input','',{type:'checkbox'});
 const field=(label,input)=>{const n=el('label',label);n.style.cssText='display:grid;gap:4px';n.append(input);return n;};
 const message=el('pre','');message.style.cssText='white-space:pre-wrap;max-height:180px;overflow:auto;font-size:12px';message.setAttribute('aria-live','polite');
 const canvas=el('canvas','',{width:640,height:420});canvas.style.cssText='width:100%;height:280px;background:#111820;touch-action:none;border:1px solid #53616f';canvas.setAttribute('aria-label','矢量预览：拖动框选，滚轮缩放，点击增减单条线');
 const buttons=el('div','');buttons.style.cssText='display:flex;gap:6px;flex-wrap:wrap';
 let dataset=null,selection=new Set(),candidate=null,resource=null,generation=0,busy=false,view=[0,0,1,1],drag=null;
 const context=()=>api.createRequestContext();
 const checked=r=>{if(r.status==='failed')throw Object.assign(new Error(r.error.message),r.error);return r;};
 const invalidate=()=>{candidate=null;create.disabled=true;};
 function button(label,fn){const b=el('button',label,{type:'button'});buttons.append(b);b.onclick=async()=>{if(busy)return;busy=true;b.disabled=true;try{await fn();}catch(e){message.textContent=humanError(e);}finally{busy=false;b.disabled=b===create&&!candidate;}};return b;}
 function project(p){return [(p[0]-view[0])/(view[2]-view[0])*canvas.width,canvas.height-(p[1]-view[1])/(view[3]-view[1])*canvas.height];}
 function draw(){const ctx=canvas.getContext('2d');ctx.clearRect(0,0,canvas.width,canvas.height);if(!dataset)return;for(const e of dataset.entities){ctx.strokeStyle=selection.has(e.id)?'#facc15':'#91a4ba';ctx.lineWidth=selection.has(e.id)?2:1;ctx.beginPath();vectorPoints(e).map(project).forEach((p,i)=>i?ctx.lineTo(...p):ctx.moveTo(...p));ctx.stroke();}if(drag){const a=project(drag.start),b=project(drag.end);ctx.strokeStyle='#4de1ff';ctx.strokeRect(a[0],a[1],b[0]-a[0],b[1]-a[1]);}}
 function fit(){if(!dataset?.bounds)return;const b=dataset.bounds,w=Math.max(b[2]-b[0],1e-3),h=Math.max(b[3]-b[1],1e-3),s=Math.max(w/canvas.width,h/canvas.height)*1.1,c=[(b[0]+b[2])/2,(b[1]+b[3])/2];view=[c[0]-s*canvas.width/2,c[1]-s*canvas.height/2,c[0]+s*canvas.width/2,c[1]+s*canvas.height/2];draw();}
 async function load(input){const token=++generation;invalidate();dataset=null;selection.clear();draw();message.textContent='正在直接读取矢量…';const r=checked(await api.readVector({context:context(),...input,scaleMm:Number(scale.value),...(width.value?{targetWidthMm:Number(width.value)}:{}),limit:10000}));if(token!==generation||!root.isConnected)return;dataset=r;message.textContent=`读取 ${r.total} 条线；未支持/略过 ${r.unsupportedCount} 项。\n${r.truncated?'预览只显示前10000条，请使用API bounds/layers筛选。':'拖动框选需要的截面；滚轮在指针处缩放，单击增减边。'}\n源坐标保留；DWG/DXF 每单位 ${scale.value} mm。${r.approximationToleranceMm?'SVG曲线为离散近似，约 '+r.approximationToleranceMm+' mm。':''}`;fit();}
 file.onchange=async()=>{try{if(resource){await api.files.release({resourceId:resource});resource=null;}const f=file.files[0];if(!f)return;const r=await api.files.register({name:f.name,data:f});resource=r.resourceId;await load({resourceId:resource,name:f.name});}catch(e){message.textContent=humanError(e);}};
 button('读取粘贴',()=>load({text:paste.value,name:`pasted.${format.value}`}));
 button('全选',()=>{selection=new Set(dataset?.entities.map(e=>e.id));invalidate();draw();});button('清空选择',()=>{selection.clear();invalidate();draw();});button('显示全图',fit);
 button('复制选中矢量',async()=>{const entities=dataset?.entities.filter(e=>selection.has(e.id))||[];if(!entities.length)throw new Error('请先选线');const value=JSON.stringify({version:1,units:'mm',source:dataset.source,entities},null,2);try{await navigator.clipboard.writeText(value);message.textContent=`已复制 ${entities.length} 条原始矢量。`;}catch{paste.value=value;format.value='json';paste.focus();paste.select();message.textContent='已放入文本框，请按 Ctrl+C 复制。';}});
 button('自动连接与检查',async()=>{invalidate();const entities=dataset?.entities.filter(e=>selection.has(e.id))||[];if(!entities.length)throw new Error('请先框选轮廓');const b=vectorBounds(entities),sourceContext=context(),r=checked(await api.connectVector({context:sourceContext,entities,toleranceMm:Number(tolerance.value),origin:center.checked?[(b[0]+b[2])/2,(b[1]+b[3])/2]:[0,0],flipY:flip.checked}));if(!r.canCreateFace){message.textContent=r.issues.slice(0,20).map(i=>`${i.kind} ${i.entityId||i.entityIds?.join(',')||''} ${i.point?JSON.stringify(i.point):i.message||''}`).join('\n');return;}candidate={profile:r.profile,context:sourceContext};create.disabled=false;message.textContent=`已连接 ${r.receipt.entityCount} 条边 → ${r.receipt.loopCount} 个闭环、${r.receipt.regionCount} 个面区域。\n尺寸 ${(r.receipt.bounds[2]-r.receipt.bounds[0]).toFixed(6)} × ${(r.receipt.bounds[3]-r.receipt.bounds[1]).toFixed(6)} mm\n端点最大移动 ${Math.max(0,...r.receipt.moves.map(m=>m.endpointMoveMm))} mm。点击生成面后由内核精确校验。`;});
 const create=button('生成面',async()=>{
  if(!candidate)throw new Error('请先连接检查');
  const result=await createFace(candidate.profile,candidate.context);
  if(result.status!=='committed')throw Object.assign(new Error(result.error?.message||'成面未提交'),result.error,{result});
  candidate=null;
  if(resource){
   const id=resource;
   resource=null;
   await api.files.release({resourceId:id}).catch(()=>{});
  }
  const view=await api.setView({context:result.requestContext,selectedIds:result.createdBodyIds,direction:'top',temporaryDisplay:'normal',fit:true});
  if(view.status==='failed')message.textContent='已生成面；'+humanError(view.error,view);
  else onDone();
 });create.disabled=true;
 for(const n of [tolerance,flip,center])n.oninput=invalidate;
 for(const n of [scale,width])n.oninput=()=>{generation++;dataset=null;selection.clear();invalidate();draw();message.textContent='单位/尺寸已改变，请重新选择文件或读取粘贴。';};
 const local=e=>{const r=canvas.getBoundingClientRect();return [view[0]+(e.clientX-r.left)/r.width*(view[2]-view[0]),view[3]-(e.clientY-r.top)/r.height*(view[3]-view[1])];};
 canvas.onwheel=e=>{if(!dataset)return;e.preventDefault();const p=local(e),s=e.deltaY>0?1.25:0.8;view=[p[0]+(view[0]-p[0])*s,p[1]+(view[1]-p[1])*s,p[0]+(view[2]-p[0])*s,p[1]+(view[3]-p[1])*s];draw();};
 canvas.onpointerdown=e=>{if(!dataset)return;drag={start:local(e),end:local(e)};canvas.setPointerCapture(e.pointerId);};canvas.onpointermove=e=>{if(drag){drag.end=local(e);draw();}};
 canvas.onpointerup=e=>{if(!drag)return;drag.end=local(e);const a=drag.start,b=drag.end;drag=null;invalidate();if(Math.hypot(...project(a).map((v,i)=>v-project(b)[i]))<6){let closest=null,best=10;const p=project(b);for(const entity of dataset.entities){const ps=vectorPoints(entity).map(project);for(let i=1;i<ps.length;i++){const u=ps[i-1],v=ps[i],dx=v[0]-u[0],dy=v[1]-u[1],t=Math.max(0,Math.min(1,((p[0]-u[0])*dx+(p[1]-u[1])*dy)/(dx*dx+dy*dy))),d=Math.hypot(p[0]-u[0]-t*dx,p[1]-u[1]-t*dy);if(d<best){best=d;closest=entity.id;}}}if(closest)selection.has(closest)?selection.delete(closest):selection.add(closest);}else{selection.clear();const box=[Math.min(a[0],b[0]),Math.min(a[1],b[1]),Math.max(a[0],b[0]),Math.max(a[1],b[1])];for(const entity of dataset.entities){const q=vectorBounds([entity]);if(q[0]>=box[0]&&q[1]>=box[1]&&q[2]<=box[2]&&q[3]<=box[3])selection.add(entity.id);}}message.textContent=`选中 ${selection.size} 条边；可以单击增减，再自动连接。`;draw();};
 root.append(file,field('DWG / DXF：每源单位的毫米数',scale),field('SVG 目标宽度 mm（可选）',width),format,paste,canvas,field('最大端点间隙 mm',tolerance),field('截面居中到原点',center),field('上下翻转（Y）',flip),buttons,message);
 return root;
}
