// One form for the six deformation contracts. Inactive fields are discarded.
export function deformDialog({openDialog,element,bindParameterForm,state,queryEnvelope}){
 const id=state.selectedIds[0],body=state.bodies.find(b=>b.id===id);
 if(body?.solidCount!==1||state.selectedIds.length!==1)throw new Error('请先选择一个精确实体。');
 const dialog=openDialog('实体变形','采用当前模型坐标，长度单位为毫米。应用前请预览并核对保护区域。');
 const form=element('form',{class:'parameter-form'});
 const inputs=element('div',{class:'wide'});
 const field=(parent,label,input)=>{
   const row=element('label',{class:'form-field'},label);
   row.append(input);parent.append(row);return input;
 };
 const select=(parent,label,items)=>{
   const picker=element('select',{'aria-label':label});
   for(const [value,text] of Object.entries(items))picker.append(element('option',{value},text));
   return field(parent,label,picker);
 };
 const kind=select(form,'方式',{bend:'弯曲',twist:'扭转',taper:'锥度',scaleXYZ:'分轴缩放',ellipsoid:'球体变椭球',ffd:'控制笼位移'});
 form.append(inputs);
 const {min,max}=body.bounds;
 const center=min.map((v,i)=>(v+max[i])/2);
 const number=(label,value)=>{
   const input=element('input',{type:'number',step:'any','aria-label':label});
   input.value=value;input.required=true;
   return field(inputs,label,input);
 };
 let read;
 function render(){
   inputs.replaceChildren();
   const mode=kind.value;
   if(mode==='ffd'){
     const data=field(inputs,'控制点（从 0 开始）',element('textarea',{rows:7,'aria-label':'控制点位移'}));
     data.value=JSON.stringify({lattice:{dims:[2,2,2],boundsMm:[min,max]},displacements:[{i:1,j:1,k:1,dMm:[0,0,1]}]},null,2);
     const status=element('p',{class:'property-footnote',role:'status'});
     const automatic=element('button',{type:'button',class:'secondary'},'自动包络');
     let inputVersion=0;
     data.addEventListener('input',()=>{inputVersion++;status.textContent='';});
     automatic.addEventListener('click',async ()=>{
       const version=inputVersion,original=data.value;
       automatic.disabled=true;
       status.textContent='读取 NURBS 控制点…';
       try{
         const draft=readFfdDraft(original,{allowInvalidBounds:true});
         const report=await queryEnvelope(id);
         if(!data.isConnected||inputVersion!==version||data.value!==original)return;
         draft.lattice.boundsMm=report.boundsMm;
         data.value=JSON.stringify(draft,null,2);
         data.dispatchEvent(new Event('input',{bubbles:true}));
         status.textContent=`已覆盖 ${report.pointCount} 个世界坐标控制点和顶点。`;
       }catch(error){
         if(data.isConnected&&inputVersion===version)status.textContent=error.message;
       }finally{automatic.disabled=false;}
     });
     inputs.append(automatic,status);
     read=()=>({...readFfdDraft(data.value),kind:mode});return;
   }
   if(mode==='ellipsoid'||mode==='scaleXYZ'){
     const radius=mode==='ellipsoid';
     if(radius)inputs.append(element('p',{class:'property-footnote'},'请选择以世界原点为球心、半径为 1 mm 的原始球体。'));
     else inputs.append(element('p',{class:'property-footnote'},'缩放中心为世界原点。'));
     const fields=['X','Y','Z'].map((axis,i)=>number(axis+(radius?' 半径':' 倍率'),radius?(max[i]-min[i])/2:1));
     read=()=>({kind:mode,[radius?'radiiMm':'scaleXYZ']:fields.map(f=>f.valueAsNumber)});return;
   }
   const axis=select(inputs,'方向',{x:'X',y:'Y',z:'Z'});
   const start=number('起点',min[0]),end=number('终点',max[0]);
   axis.onchange=()=>{const i='xyz'.indexOf(axis.value);start.value=min[i];end.value=max[i];};
   const taper=mode==='taper';
   const a=number(taper?'起始倍率':'角度（°）',taper?1:15),b=taper?number('结束倍率',.9):null;
   read=()=>({kind:mode,axis:axis.value,rangeMm:[start.valueAsNumber,end.valueAsNumber],center,
     ...(taper?{scaleStart:a.valueAsNumber,scaleEnd:b.valueAsNumber}:{angleDeg:a.valueAsNumber})});
 }
 kind.onchange=render;render();
 bindParameterForm(form,'deform',()=>({...read(),_targetRefs:[id]}));
 dialog.append(form);
}

export function readFfdDraft(text,{allowInvalidBounds=false}={}){
 let draft;
 try{draft=JSON.parse(text);}catch{throw new Error('控制笼 JSON 无效，请检查括号、逗号和数字。');}
 const {dims,boundsMm}=draft?.lattice||{};
 if(!Array.isArray(dims)||dims.length!==3||dims.some(n=>!Number.isInteger(n)||n<2||n>8))
   throw new Error('控制笼 dims 须为三个 2–8 的整数。');
 const vector=v=>Array.isArray(v)&&v.length===3&&v.every(n=>Number.isFinite(n)&&Math.abs(n)<=100000);
 if(!allowInvalidBounds&&(!Array.isArray(boundsMm)||boundsMm.length!==2||!boundsMm.every(vector)||
    boundsMm[0].some((n,i)=>boundsMm[1][i]-n<=0)))
   throw new Error('控制笼 boundsMm 须为两组三维有限坐标，各轴上界须大于下界。');
 if(!Array.isArray(draft.displacements)||!draft.displacements.length||draft.displacements.length>512)
   throw new Error('请填写 1–512 个控制点位移。');
 const seen=new Set();
 for(const [index,entry] of draft.displacements.entries()){
   const {i,j,k,dMm}=entry||{},indices=[i,j,k],key=indices.join(',');
   if(indices.some((n,axis)=>!Number.isInteger(n)||n<0||n>=dims[axis]))
     throw new Error(`第 ${index+1} 个控制点索引越界，各轴从 0 开始。`);
   if(seen.has(key))throw new Error(`控制点索引 (${key}) 重复。`);
   if(!vector(dMm))throw new Error(`控制点 (${key}) 的 dMm 须为三个有限数值。`);
   seen.add(key);
 }
 return draft;
}
