import {advancedFields} from '../../advanced-tool-fields.js';

export const isPathTool=op=>['curveSweep','pathPattern','profileExtrude'].includes(op);
const axes=['X','Y','Z'];
const vectorFields=(prefix,label,z)=>axes.map(axis=>[prefix+axis,label+' '+axis,axis==='Z'?z:0]);
const normalFields=vectorFields('planeNormal','路径平面法向',1);
const [pathType,points,section,radius]=advancedFields.curveSweep;
const stations=[0,12].map(z=>({centerMm:[0,0,z],normal:[0,0,1],widthDirection:[1,0,0],widthMm:4,depthMm:2}));
const sweepFields=[
  pathType,points,
  ['segments','连续线弧段（2–64 段，JSON）',advancedFields.pathPattern.find(([key])=>key==='segments')[2],'json'],
  ['closed','分段路径闭合',false,'boolean'],
  ['transitionMode','折角过渡','auto',['auto','right','round','transformed']],
  ['spineKind','脊线类型','polyline',['polyline','bspline']],
  ['spinePoints','脊线点 X,Y,Z（2–128 点，mm）','0,0,0\n3,0,0\n30,0,0','points3'],
  ['stationCount','站数（2–64）',5,'count'],
  ['distribution','站位分布','uniform',['uniform','arcLength','curvature']],
  ['lawSampling','规律采样','preserveKnots',['stations','preserveKnots']],
  ['widthLaw','宽度规律 mm','0, 2\n0.5, 4\n1, 2','law'],
  ['depthLaw','厚度规律 mm','1','law'],
  ['rollMode','滚转模式','absolute',['absolute','incremental']],
  ['rollLawDeg','滚转规律 °','','law'],
  ['stations','有序截面（2–64 个，JSON）',JSON.stringify(stations),'json'],
  ['loftDegree','放样最高次数（2–8）',2,'integer'],
  ['tolerance','样条公差 mm',0.01,'positive'],
  section,radius,
  ['sectionSize','倒角方线边长 mm',2,'positive'],
  ['sectionChamfer','倒角切入量 mm',0.5,'positive'],
  ['sectionWidth','截面宽 mm',4,'positive'],
  ['sectionDepth','截面厚 mm',2,'positive'],
  ['sectionCornerRadius','圆角半径 mm',0.5,'positive'],
  ['usePlaneNormal','指定路径平面法向（造型坐标）',false,'boolean'],
  ...normalFields,
];
export const profileFields=[
  ['operation','结果方式','newBody',['newBody','join','cut','intersect']],
  ['extent','深度方式','distance',['distance','throughSelected','toPlane']],
  ['distanceMm','拉伸距离 mm',3,'positive'],['direction','沿轮廓法向','1',['1','-1']],
  ...vectorFields('planePoint','世界平面点（mm）',5),...vectorFields('planeNormal','世界平面法向',1),
  ['allowanceMm','沿拉伸方向余量 mm',0],
];
const choices={
  pathType:{arc:'三点圆弧',spline:'样条曲线',segments:'连续线弧段',spine:'脊线（变截面）',sections:'有序截面'},
  section:{round:'圆形',ellipse:'椭圆',roundedRectangle:'圆角扁带',chamferedSquare:'倒角方线'},
  transitionMode:{auto:'自动（开放随形，闭合直角）',right:'直角相交 · right',round:'圆滑过渡 · round',transformed:'随形 · transformed'},
  spineKind:{polyline:'折线',bspline:'B 样条'},
  distribution:{uniform:'按参数均分',arcLength:'按弧长',curvature:'按曲率加密'},
  rollMode:{absolute:'绝对角（相对未滚转标架）',incremental:'逐站累加'},
  lawSampling:{stations:'仅在布好的站取值',preserveKnots:'优先保留关键点'},
  orientation:{fixed:'保持原件方向',tangent:'沿切线转动'},
  direction:{1:'沿正法向','-1':'沿负法向'},
};

function lawField(form,[key,label,example],base,element){
  const wrap=element('label',{class:'form-field wide','data-field':key});
  const input=element('textarea',{name:key,rows:3,spellcheck:'false',maxlength:8000,placeholder:'留空沿用缺省值'});
  const law=base?.[key];
  input.value=!base?example:typeof law==='number'?String(law):law?.samples?.map(pair=>pair.join(', ')).join('\n')??'';
  wrap.append(element('span',{},label),input);
  form.append(wrap);
  return input;
}

function readLaw(text,label){
  if(!text.trim())return undefined;
  if(Number.isFinite(Number(text)))return Number(text);
  const samples=text.trim().split(/[;；\n]+/).map(row=>row.trim().split(/\s*[,，]\s*|\s+/).map(v=>v===''?NaN:Number(v)));
  if(samples.length<2||samples.length>64||samples.some(([t],i)=>samples[i].length!==2||!samples[i].every(Number.isFinite)||t<0||t>1||i&&t<=samples[i-1][0]))
    throw Error(label+'请填一个常数，或用 2–64 行填写“位置比例, 数值”。比例须在 0 到 1 之间递增。');
  return {kind:'spline',samples};
}

// An omitted field in an existing feature is not an invitation to apply a new default.
function displayValues(op,base){
  if(!base)return {};
  const values={...base,usePlaneNormal:!!base.planeNormal};
  for(const key of ['planePoint','planeNormal'])axes.forEach((axis,i)=>values[key+axis]=base[key]?.[i]);
  if(op==='curveSweep'){
    values.loftDegree=base.loftDegree??8;
    values.stations=Array.isArray(base.stations)?base.stations:undefined;
    values.spineKind=base.spine?.kind??'polyline';
    values.spinePoints=base.spine?.pointsMm;
    values.stationCount=base.stations?.count??32;
    values.distribution=base.stations?.distribution??'uniform';
    values.lawSampling=base.lawSampling??'stations';
    values.rollMode=base.rollMode??'incremental';
  }
  return values;
}

function visibleFields(op,c){
  const keys=new Set();
  const show=(...names)=>names.forEach(name=>keys.add(name));
  const normal=()=>show(...axes.map(a=>'planeNormal'+a));
  if(op==='profileExtrude'){
    show('operation','extent','direction');
    if(c.extent.value==='distance')show('distanceMm');
    if(c.extent.value==='toPlane'){normal();show('allowanceMm',...axes.map(a=>'planePoint'+a));}
  }else if(op==='pathPattern'){
    show('count','orientation','segments','closed','outputMode');
    if(c.orientation.value==='tangent')normal();
  }else{
    show('pathType');
    const mode=c.pathType.value;
    if(mode==='spine'){
      show('spineKind','spinePoints','stationCount','distribution','lawSampling','widthLaw','depthLaw','rollMode','rollLawDeg','loftDegree');
      if(c.spineKind.value==='bspline')show('tolerance');
    }else if(mode==='sections')show('stations','loftDegree');
    else{
      if(mode==='segments')show('segments','closed','transitionMode');
      else show('points');
      if(mode==='spline')show('tolerance');
      show('section');
      const shape=c.section.value;
      if(shape==='round')show('radius');
      else{
        show('usePlaneNormal');
        if(c.usePlaneNormal.checked)normal();
        if(shape==='chamferedSquare')show('sectionSize','sectionChamfer');
        else show('sectionWidth','sectionDepth');
        if(shape==='roundedRectangle')show('sectionCornerRadius');
      }
    }
  }
  return keys;
}

function hintText(op,c){
  if(op==='profileExtrude')return c.extent.value==='toPlane'?'可到斜面。用世界坐标指定无限平面，整个轮廓都须沿所选方向到达。余量沿拉伸方向增减，保留通孔。':'';
  const segments='直线 line 填首尾两点，圆弧 arc 填首、中、尾三点。相邻段共用端点，坐标单位 mm。';
  if(op==='pathPattern')return segments+(c.orientation.value==='tangent'?'各段须相切并共面，法向与路径点使用同一坐标系。':'保持方向可用空间路径。');
  if(c.pathType.value==='spine')return '规律可填常数，或每行填“位置比例, 数值”。'+
    (c.distribution.value==='arcLength'?'比例按从起点走过的弧长计算。':'比例按脊线参数计算。')+
    (c.lawSampling.value==='preserveKnots'?'关键点占用站数，间距可能不等。':'')+'不扭转请填 0°。';
  if(c.pathType.value==='sections')return '按顺序给出截面中心、法向、宽度方向、宽和厚。';
  const shape=c.section.value;
  return (c.pathType.value==='segments'?segments+'有尖角时请选择直角相交或圆滑过渡。':c.pathType.value==='arc'?'依次输入起点、弧上点和终点。':'依次输入 3–30 个样条点。')+
    (shape==='round'?'':'斜面路径请指定放置前的法向，所有点须共面。')+
    (shape==='roundedRectangle'?'宽沿平面法向，厚沿径向。':shape==='ellipse'?'宽沿径向，厚沿平面法向。':'');
}

export function mountPathForm(form,op,{addField,readParams,element},base){
  const specs=op==='curveSweep'?sweepFields:op==='pathPattern'?[...advancedFields.pathPattern,...normalFields]:profileFields;
  const values=displayValues(op,base),controls={},initial={};
  const value=input=>input.type==='checkbox'?input.checked:input.value;
  const hint=element('p',{class:'property-footnote wide'});
  for(const spec of specs){
    const [key,,,kind]=spec;
    // A patch cannot remove an explicit choice from the stored recipe.
    const displaySpec=key==='transitionMode'&&base?.transitionMode?[key,spec[1],base.transitionMode,kind.slice(1)]:spec;
    const input=kind==='law'?lawField(form,spec,base,element):addField(form,displaySpec,values[key]);
    if(choices[key])for(const option of input.options)option.textContent=choices[key][option.value];
    if(key==='stationCount')input.max='64';
    if(key==='loftDegree'){input.min='2';input.max='8';}
    if(key==='segments')input.value='['+JSON.parse(input.value).map(s=>JSON.stringify(s)).join(',\n')+']';
    if(key==='pathType'||key==='orientation'||key==='extent')form.append(hint);
    controls[key]=input;
    initial[key]=value(input);
  }
  const refresh=()=>{
    const visible=visibleFields(op,controls);
    for(const [key,input] of Object.entries(controls)){
      input.disabled=!visible.has(key);
      input.closest('[data-field]').hidden=input.disabled;
    }
    hint.textContent=hintText(op,controls);
    hint.hidden=!hint.textContent;
  };
  form.addEventListener('change',refresh);
  refresh();
  return ()=>{
    refresh();
    const changed=key=>!base||value(controls[key])!==initial[key];
    const active=key=>!controls[key].disabled;
    if(base){
      if(op==='curveSweep'&&(changed('pathType')||active('section')&&changed('section')))
        throw Error('更换路径类型或截面类型会遗留原参数，请新建曲线扫掠。');
      if(op==='curveSweep'&&base.planeNormal&&!active('planeNormalX'))throw Error('无法在原扫掠中移除已保存的平面法向，请新建特征。');
      if(op==='profileExtrude'&&(changed('extent')||(base.operation==='newBody')!==(controls.operation.value==='newBody')))
        throw Error('更换深度方式或增减加工目标会改变原参数或引用，请新建轮廓拉伸。');
      if(op==='curveSweep'&&active('spineKind')&&changed('spineKind')&&base.tolerance!==undefined&&!active('tolerance'))
        throw Error('折线无法沿用已保存的样条公差，请新建曲线扫掠。');
    }
    // Read only visible changes. The command service merges the patch with the saved feature.
    const selected=specs.filter(([key,,,kind])=>active(key)&&kind!=='law'&&changed(key));
    const patch=readParams(form,selected);
    if(patch.transitionMode==='auto')delete patch.transitionMode;
    if(op==='curveSweep'&&controls.pathType.value==='spine'){
      const {spinePoints,spineKind,stationCount,distribution}=patch;
      if(stationCount>64)throw Error('脊线站数须为 2–64 的整数。');
      if(spinePoints||spineKind)patch.spine={...base?.spine,...(spinePoints?{pointsMm:spinePoints}:{}),...(spineKind?{kind:spineKind}:{})};
      if(stationCount||distribution){
        if(Array.isArray(base?.stations))throw Error('旧站位为截面数组，不能直接改为脊线站位，请新建扫掠。');
        patch.stations={...base?.stations,count:stationCount??base?.stations?.count??32,...(distribution?{distribution}:{})};
      }
      for(const key of ['spinePoints','spineKind','stationCount','distribution'])delete patch[key];
      for(const [key,label,,kind] of specs)if(kind==='law'&&changed(key)){
        const law=readLaw(controls[key].value,label);
        if(law!==undefined)patch[key]=law;
        else if(base?.[key]!==undefined)throw Error(label+'已保存，不能留空移除。请填写常数或关键点。');
      }
    }
    if(op==='profileExtrude'&&controls.extent.value==='throughSelected'&&controls.operation.value==='newBody')
      throw Error('贯穿需要指定加工目标，请选择加料、切除或保留交集。');
    for(const key of ['planeNormal','planePoint']){
      const keys=axes.map(a=>key+a);
      if(!controls[keys[0]]||!active(keys[0]))continue;
      if(!base?.[key]||keys.some(changed)){
        patch[key]=keys.map(k=>Number(controls[k].value));
        if(key==='planeNormal'&&!Math.hypot(...patch[key]))throw Error('平面法向不能为零向量。');
      }
      for(const k of keys)delete patch[k];
    }
    delete patch.usePlaneNormal;
    return patch;
  };
}

const eligible=body=>body.solidCount===1&&!['mesh','rawMesh','assembly'].includes(body.geometryType);

export function mountPatternSource(form,state,element){
  const wrap=element('label',{class:'form-field wide task-target','data-selection-slot':'source'});
  const select=element('select',{name:'patternSource',required:''});
  select.append(element('option',{value:''},'请选择一个精确单实体'));
  for(const body of state.bodies.filter(eligible)){
    select.append(element('option',{value:body.id},body.name||body.id));
  }
  wrap.append(element('span',{},'原件（选定后锁定）'),select);
  form.append(wrap);
  const selected=()=>state.selectedIds.length===1&&state.bodies.find(b=>b.id===state.selectedIds[0]&&eligible(b));
  const valid=()=>state.bodies.some(b=>b.id===select.value&&eligible(b));
  const refresh=()=>{
    const source=selected();
    if(!select.value&&source){
      select.value=source.id;
      form.dispatchEvent(new Event('input'));
    }
    wrap.dataset.ready=String(valid());
    for(const btn of form.querySelectorAll('button[type="submit"],button[data-preview]'))btn.disabled=state.busy||!valid();
  };
  select.addEventListener('change',refresh);
  refresh();
  return {refresh,read(){
    if(!valid())throw Error('请明确选择一个当前的精确单实体作为原件。');
    return [select.value];
  }};
}

// A preview is a complete new recipe, never a patch on the preceding preview.
export function pathCommandArgs(card,values,frameVersion){
  const {useWorkFrame,_targetRefs:refs=[],...params}=values;
  const op=card.id;
  if(op==='pathPattern'&&refs.length!==1)throw Error('路径阵列须明确选择一个原件。');
  const args={op,opVersion:card.version,schemaHash:card.schemaHash,params,refs};
  if(op!=='profileExtrude'){
    args.placement={version:1,frame:useWorkFrame?{kind:'work',expectedFrameVersion:frameVersion}:{kind:'world'},sourceAnchor:{kind:'model-origin'}};
  }
  return args;
}
