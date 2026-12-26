// The range is specified in world coordinates, independent of edge numbering.
export function sectionControls(element,form){
  const entries=[];
  const field=(name,input,compareOnly=false)=>{
    const label=element('label',{class:'form-field'}),caption=element('span',{},name);
    label.append(caption,input);
    entries.push({label,compareOnly});form.append(label);
    return {input,caption};
  };
  const select=(label,items,compareOnly)=>{
    const input=element('select',{'aria-label':label});
    for(const [value,name] of items)input.append(new Option(name,value));
    return field(label,input,compareOnly);
  };
  const number=(label,value,extra={},compareOnly=true)=>
    field(label,element('input',{type:'number',step:'any',value,'aria-label':label,...extra}),compareOnly);
  const plane=select('剖面',[['XZ','XZ'],['YZ','YZ'],['XY','XY']]);
  const offset=number('剖面位置',0,{},false);
  const start=number('起点坐标',''),end=number('终点坐标','');
  const side=select('外廓方向',[['max','最大值'],['min','最小值']],true);
  const samples=number('采样点数',41,{min:4,max:512,step:1});
  const labels=()=>{
    const [x,y]=plane.input.value;
    const z=['X','Y','Z'].find(a=>a!==x&&a!==y);
    offset.caption.textContent=z+' 位置 (mm)';
    start.caption.textContent=x+' 起点 (mm)';
    end.caption.textContent=x+' 终点 (mm)';
    side.caption.textContent=y+' 外廓方向';
    for(const [i,label] of ['最大值','最小值'].entries())side.input.options[i].textContent=y+' '+label;
  };
  plane.input.addEventListener('change',labels);
  const read=({input,caption})=>{
    if(!Number.isFinite(input.valueAsNumber))throw Error('请填写'+caption.textContent);
    return input.valueAsNumber;
  };
  return {
    refresh(mode){
      const compare=mode==='sectionCompare',radius=mode==='outlineRadius';
      for(const {label,compareOnly} of entries){
        label.hidden=!(compare||radius&&!compareOnly);
        label.lastElementChild.disabled=label.hidden;
      }
      if(radius||compare){plane.input.value=radius?'XY':'XZ';labels();}
    },
    input(mode){
      if(mode!=='sectionCompare'&&mode!=='outlineRadius')return {};
      const common={plane:plane.input.value,offset:read(offset)};
      return mode==='outlineRadius'?common:{...common,startMm:read(start),endMm:read(end),
        side:side.input.value,samples:read(samples),includePoints:true};
    },
  };
}

function chart(report){
  const svg=(tag,attrs)=>{
    const node=document.createElementNS('http://www.w3.org/2000/svg',tag);
    for(const [key,value] of Object.entries(attrs))node.setAttribute(key,String(value));
    return node;
  };
  const root=svg('svg',{viewBox:'0 0 300 100',role:'img','aria-label':'同位外廓差值，第二对象减第一对象'});
  root.style.cssText='display:block;width:100%;margin:8px 0';
  const scale=36/Math.max(report.maxAbsDeltaMm,1e-9);
  root.append(svg('path',{d:'M6 46H294',stroke:'currentColor',opacity:.35,'stroke-dasharray':'3 3'}));
  let path='',pen=false;
  for(const [i,s] of report.stations.entries()){
    const x=6+288*i/(report.samples-1);
    if(s.deltaMm===null){
      root.append(svg('path',{d:'M'+x+' 42v8',stroke:'#cb7917','stroke-width':1.5}));
      pen=false;continue;
    }
    const y=46-scale*s.deltaMm;
    path+=(pen?'L':'M')+x+' '+y;
    pen=true;
    const dot=svg('circle',{cx:x,cy:y,r:s.stationMm===report.worst?.stationMm?3:1.3,fill:'#2875d5'});
    const title=svg('title',{});title.textContent=s.stationMm.toFixed(4)+' mm · Δ '+formatDelta(s.deltaMm)+' mm';
    dot.append(title);root.append(dot);
  }
  root.append(svg('path',{d:path,stroke:'#2875d5',fill:'none','stroke-width':1.5,'stroke-linejoin':'round'}));
  for(const [x,anchor,value] of [[6,'start',report.startMm],[294,'end',report.endMm]]){
    const text=svg('text',{x,y:97,'text-anchor':anchor,'font-size':11,fill:'currentColor'});
    text.textContent=value+' mm';root.append(text);
  }
  return root;
}

const formatDelta=x=>x===null?'未确认':x===0?'0':Math.abs(x)<1e-5?x.toExponential(3):x.toFixed(6);
export function showSectionResult(result,report){
  const {plane,offset,context}=report;
  if(!['sectionCompare','outlineRadius'].includes(report.mode))return false;
  const rows=[plane+' 剖面 · 位置 '+offset+' mm · r'+context.revision];
  if(report.mode==='outlineRadius'){
    rows.push(report.edgeCount+' 条解析圆边，按圆心和半径分为 '+report.groups.length+' 组');
    for(const [i,g] of report.groups.entries()){
      rows.push('',(i+1)+'  R'+Number(g.radiusMm.toFixed(6))+' mm · 边 '+g.edges.map(e=>e.edgeId).join('、'),
        '圆心 '+g.center.map(n=>n.toFixed(3)).join(' / '),
        g.complete?'端点最大切向差 '+formatDelta(g.maxTangentAngleDeg)+'°':'端点缺配或有歧义',
        '边面采样偏差 '+formatDelta(g.maxSupportDeviationMm)+(g.maxSupportDeviationMm===null?'':' mm'));
    }
    rows.push('',report.note);
  }else{
    rows.push('第二对象 − 第一对象 · '+plane[1]+(report.side==='max'?' 最大值':' 最小值'),
      '有效 '+report.compared+' / '+report.samples+(report.missing?' · 缺样 '+report.missing:''));
    if(report.worst)rows.push('最大绝对差 '+formatDelta(report.maxAbsDeltaMm)+' mm',
      plane[0]+' = '+report.worst.stationMm.toFixed(4)+' mm · Δ '+formatDelta(report.worst.deltaMm)+' mm');
    else rows.push('没有可比较的同位交点');
    rows.push(report.missing?'橙色竖线表示缺样，不能判为整段通过。':'仅反映所选站位，采样间可能存在更大偏差。');
  }
  result.textContent=rows.join('\n');
  if(report.stations){
    const limit=Math.max(report.maxAbsDeltaMm??0,1e-9);
    if(report.compared)result.append(document.createTextNode('\n差值纵轴 ±'+formatDelta(limit)+' mm'));
    result.append(chart(report));
  }
  return true;
}
