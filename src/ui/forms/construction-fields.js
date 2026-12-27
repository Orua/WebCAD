export function constructionFields(spec,{picks,controls,field,element,input,select,packed,numbers,xyz,rows}){
  const reads=[];
  for(const [key,f] of Object.entries(spec.fields)){
    const {kind,label,value,schema}=f;
    let get;
    if(kind==='edge'||kind==='face'){
      controls(picks(key,label,kind,f.min,f.max));
      get=()=>f.max===1?packed(key)[0]:packed(key);
    }else if(kind==='choice'){
      const control=field(label,select(key,Object.entries(f.options)));get=()=>schema.type==='boolean'?control.value==='true':control.value;
    }else if(kind==='number'){
      const control=field(label,input(key,'number',value,{step:schema.type==='integer'?1:'any',min:schema.minimum,max:schema.maximum,required:''}));
      get=()=>Number(control.value);
    }else if(kind==='points'){
      const control=field(label,element('textarea',{name:key,rows:4}),true);
      control.value=value.map(p=>p.join(', ')).join('\n');
      get=()=>rows(control.value).map(row=>schema.items.minItems===3?xyz(row):numbers(row));
    }else{
      const control=field(label,input(key,'text',value.join(', ')),true);
      get=()=>kind==='xyz'?xyz(control.value):control.value.trim()?numbers(control.value):[];
    }
    reads.push(()=>[key,get()]);
  }
  return ()=>Object.fromEntries(reads.map(f=>f()));
}
export function constructionSummary(r){
  const values=[];
  const fields={edgeCount:['段数',''],faceCount:['面数',''],lengthMm:['长度','mm'],areaMm2:['面积','mm²'],
    volumeMm3:['体积','mm³'],maxGapMm:['最大间隙','mm'],maxDeviationMm:['最大偏差','mm'],
    maxAngleDeg:['最大角差','°'],curvatureErrorPerMm:['曲率差','/mm']};
  for(const [k,[label,unit]] of Object.entries(fields)){
    if(Number.isFinite(r[k]))values.push(label+' '+Number(r[k].toFixed(6))+unit);
  }
  if(r.kind==='variableBridge'&&r.seamQuality){
    const q=r.seamQuality;
    values.push('实面采样 '+q.validSamples+'/'+q.requestedSamples);
    if(Number.isFinite(q.maxCurvatureDeltaPerMm))values.push('横向曲率差 '+q.maxCurvatureDeltaPerMm.toPrecision(4)+' mm⁻¹');
    if(!q.reached)values.push('实面接续需复核');
    for(const guide of r.controls?.guides??[])if(guide.targetMm)
      values.push((guide.t?'终点':'起点')+'截面定位误差 '+guide.errorMm.toPrecision(3)+' mm');
  }
  for(const [i,j] of (r.junctions??[]).entries()){
    values.push(`接点 ${i+1} ${j.continuity}，间隙 ${j.gapMm.toPrecision(3)} mm，夹角 ${j.angleDeg.toFixed(4)}°，曲率差 ${j.curvatureDeltaPerMm.toPrecision(4)} mm⁻¹`+
      (j.foldback?'，折返':'')+(j.overlapMm>1e-6?`，重叠 ${j.overlapMm.toPrecision(5)} mm`:''));
  }
  for(const hit of r.intersections??[])values.push(`分割边 ${hit.cutterIndex+1} ${hit.kind==='tangent'?'相切':'横交'} ${hit.angleDeg.toFixed(4)}°`);
  if(r.lengthsMm)values.push('各段长度 '+r.lengthsMm.map(x=>x.toFixed(3)).join('、')+' mm');
  if(r.anglesDeg)values.push('两端角差 '+r.anglesDeg.map(x=>x.toFixed(4)+'°').join('、'));
  return values.join('，')||'已生成，应用前请核对形状。';
}
