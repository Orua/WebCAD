import {combAt,cubicSpans} from '../../modeling/freeform/controlled-spline.js';
import {Plane,Raycaster,Vector2,Vector3} from 'three';

// The overlay edits a local XYZ draft. Only preview/apply sends geometry to the worker.
export function mountSplineHandles(viewport,{read,write,mode,placing,onChange,settings}){
  const {host,camera,controls}=viewport, svg=document.createElementNS('http://www.w3.org/2000/svg','svg');
  svg.setAttribute('aria-label','空间样条编辑');
  svg.style.cssText='position:absolute;inset:0;width:100%;height:100%;pointer-events:none;touch-action:none;overflow:hidden';
  host.append(svg);
  const ray=new Raycaster(),forward=new Vector3(),axis=new Vector3();
  let drag=null,selected=-1;
  const group=new Set();
  function project(p){
    const v=new Vector3(...p).project(camera);
    return [(v.x+1)*host.clientWidth/2,(1-v.y)*host.clientHeight/2,v.z];
  }
  function mark(type,attrs){
    const el=document.createElementNS(svg.namespaceURI,type);
    for(const [key,value] of Object.entries(attrs))el.setAttribute(key,String(value));
    svg.append(el);return el;
  }
  function draw(){
    svg.replaceChildren();
    svg.style.pointerEvents=placing()?'auto':'none';
    svg.style.cursor=placing()?'crosshair':'';
    const points=read();
    if(!points)return;
    if(selected>=points.length)selected=-1;
    for(const i of group)if(i>=points.length)group.delete(i);
    const screen=points.map(project);
    try{
      const p=settings?.();
      if(p&&points.length>=2){
        const curve=[];
        for(const span of cubicSpans(points,p))for(let i=0;i<=20;i++){
          const {pos,curvature}=combAt(span,i/20);
          const [x,y]=project(pos);curve.push([x,y]);
          if(p.combScale>0&&i%2===0){
            const [x2,y2]=project(pos.map((v,k)=>v+curvature[k]*p.combScale));
            mark('line',{x1:x,y1:y,x2,y2,stroke:'#ad5218','stroke-width':1,'pointer-events':'none'});
          }
        }
        mark('polyline',{points:curve.join(' '),fill:'none',stroke:'#007a78','stroke-width':2,'pointer-events':'none'});
      }
    }catch{ /* Incomplete draft. Full validation runs before preview or apply. */ }
    for(let i=1;i<screen.length;i++){
      const [x1,y1,z1]=screen[i-1],[x2,y2,z2]=screen[i];
      if(Math.max(Math.abs(z1),Math.abs(z2))<=1)mark('line',{x1,y1,x2,y2,stroke:'#0369a1','stroke-width':1.5,'stroke-dasharray':'5 4','pointer-events':'none'});
    }
    screen.forEach(([cx,cy,z],i)=>{
      if(Math.abs(z)>1)return;
      const dot=mark('circle',{cx,cy,r:i===selected?7:5.5,fill:i===selected||group.has(i)?'#c2410c':'#0369a1',stroke:'white','stroke-width':2,
        cursor:'grab','pointer-events':'all','data-spline-point':i});
      const title=document.createElementNS(svg.namespaceURI,'title');
      title.textContent='点 '+(i+1)+' · '+points[i].join(', ');dot.append(title);
    });
  }
  function at(e,origin,lock){
    const rect=svg.getBoundingClientRect();
    ray.setFromCamera(new Vector2(2*(e.clientX-rect.left)/rect.width-1,1-2*(e.clientY-rect.top)/rect.height),camera);
    camera.getWorldDirection(forward);
    const k='XYZ'.indexOf(lock);
    if(k>=0){
      axis.set(0,0,0).setComponent(k,1);
      forward.addScaledVector(axis,-forward.dot(axis));
      if(forward.lengthSq()<1e-6)return null;
      forward.normalize();
    }else if(lock.length===2){
      forward.set(0,0,0).setComponent('XYZ'.indexOf('XYZ'.split('').find(a=>!lock.includes(a))),1);
    }
    if(Math.abs(ray.ray.direction.dot(forward))<1e-5)return null;
    const hit=ray.ray.intersectPlane(new Plane().setFromNormalAndCoplanarPoint(forward,origin),new Vector3());
    if(!hit)return null;
    if(k>=0)return origin.clone().setComponent(k,hit.getComponent(k));
    return hit;
  }
  const rounded=p=>p.toArray().map(v=>Number(v.toFixed(6)));
  svg.addEventListener('pointerdown',e=>{
    if(e.button!==0||drag)return;
    const points=read();if(!points)return;
    e.preventDefault();e.stopPropagation();
    const key=e.target.getAttribute('data-spline-point');
    if(key===null){
      if(!placing()||points.length>=64)return;
      const anchor=new Vector3(...(points.at(-1)??[0,0,0]));
      const point=at(e,anchor,mode());
      if(!point){onChange('投影方向与编辑平面平行，请调整视图。');return;}
      selected=points.length;write([...points,rounded(point)]);return;
    }
    selected=Number(key);
    if(e.shiftKey){
      if(group.has(selected)){group.delete(selected);selected=-1;}else group.add(selected);
      draw();return;
    }
    if(!group.has(selected)){group.clear();group.add(selected);}
    const origin=new Vector3(...points[selected]),lock=mode(),start=at(e,origin,lock);
    if(!start){onChange('请旋转视图，或改用屏幕平面拖动。');draw();return;}
    drag={origin,start,lock,points,id:e.pointerId};
    svg.setPointerCapture(e.pointerId);draw();
  });
  svg.addEventListener('pointermove',e=>{
    if(!drag||drag.id!==e.pointerId)return;
    const p=at(e,drag.origin,drag.lock);
    if(!p)return;
    const next=drag.points.slice();
    const delta=p.sub(drag.start);
    for(const i of group)next[i]=rounded(new Vector3(...drag.points[i]).add(delta));
    write(next);
  });
  svg.addEventListener('lostpointercapture',()=>{drag=null;});
  svg.addEventListener('pointercancel',()=>{if(drag)write(drag.points);drag=null;});
  controls.addEventListener('change',draw);
  const observer=new ResizeObserver(draw);observer.observe(host);draw();
  return {draw,align(){
    const points=read(),k='XYZ'.indexOf(mode());
    if(!points||k<0||group.size<2){onChange('按 Shift 选择多个点，指定 X、Y 或 Z 轴后对齐。');return;}
    const level=[...group].reduce((s,i)=>s+points[i][k],0)/group.size;
    for(const i of group)points[i][k]=level;
    write(points);
  },insert(){
    const points=read();
    if(!points||points.length<2||points.length>=64){onChange('插点需要 2–63 个坐标点。');return;}
    const i=selected>=0&&selected<points.length-1?selected:points.length-2;
    points.splice(i+1,0,points[i].map((v,k)=>(v+points[i+1][k])/2));group.clear();selected=i+1;write(points);
  },remove(){
    const points=read();
    if(!points||!points.length)return;
    points.splice(selected<0?points.length-1:selected,1);group.clear();selected=-1;write(points);
  },close(){
    controls.removeEventListener('change',draw);observer.disconnect();svg.remove();
  }};
}
