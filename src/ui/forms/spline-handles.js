import {Plane,Raycaster,Vector2,Vector3} from 'three';

// The overlay edits a local XYZ draft. Only preview/apply sends geometry to the worker.
export function mountSplineHandles(viewport,{read,write,mode,placing,onChange}){
  const {host,camera,controls}=viewport, svg=document.createElementNS('http://www.w3.org/2000/svg','svg');
  svg.setAttribute('aria-label','空间样条编辑');
  svg.style.cssText='position:absolute;inset:0;width:100%;height:100%;pointer-events:none;touch-action:none;overflow:hidden';
  host.append(svg);
  const ray=new Raycaster(),forward=new Vector3(),axis=new Vector3();
  let drag=null,selected=-1;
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
    const screen=points.map(project);
    for(let i=1;i<screen.length;i++){
      const [x1,y1,z1]=screen[i-1],[x2,y2,z2]=screen[i];
      if(Math.max(Math.abs(z1),Math.abs(z2))<=1)mark('line',{x1,y1,x2,y2,stroke:'#0369a1','stroke-width':1.5,'stroke-dasharray':'5 4','pointer-events':'none'});
    }
    screen.forEach(([cx,cy,z],i)=>{
      if(Math.abs(z)>1)return;
      const dot=mark('circle',{cx,cy,r:i===selected?7:5.5,fill:i===selected?'#c2410c':'#0369a1',stroke:'white','stroke-width':2,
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
    next[selected]=rounded(p.sub(drag.start).add(drag.origin));
    write(next);
  });
  svg.addEventListener('lostpointercapture',()=>{drag=null;});
  svg.addEventListener('pointercancel',()=>{if(drag)write(drag.points);drag=null;});
  controls.addEventListener('change',draw);
  const observer=new ResizeObserver(draw);observer.observe(host);draw();
  return {draw,insert(){
    const points=read();
    if(!points||points.length<2||points.length>=64){onChange('插点需要 2–63 个坐标点。');return;}
    const i=selected>=0&&selected<points.length-1?selected:points.length-2;
    points.splice(i+1,0,points[i].map((v,k)=>(v+points[i+1][k])/2));selected=i+1;write(points);
  },remove(){
    const points=read();
    if(!points||!points.length)return;
    points.splice(selected<0?points.length-1:selected,1);selected=-1;write(points);
  },close(){
    controls.removeEventListener('change',draw);observer.disconnect();svg.remove();
  }};
}
