import {cageTemplates} from '../subd-templates.js';

// Legacy features can predate the form defaults. Show the values that the
// kernel actually replayed, including when only the feature name is edited.
export function subdEditValue(params,key){
  return params[key]??({
    conversionMode:'fitted',sampleDepth:5,fitGrid:9,fittingTolerance:.02,sewingTolerance:.02
  })[key];
}

// Keep a single authoritative cage field for creation, preview and feature edits.
export function mountCageTemplates(form,input,element){
  const row=input.closest('label');
  const select=element('select',{name:'cageTemplate'});
  select.append(element('option',{value:''},'自定义控制笼'));
  for(const [key,template] of Object.entries(cageTemplates))select.append(element('option',{value:key},template.label));
  const picker=element('label',{class:'form-field wide'});
  picker.append(element('span',{},'初始造型'),select);
  row.before(picker);
  const params=element('div',{class:'parameter-form wide'});
  row.before(params);
  const initial=JSON.parse(input.value);
  let custom=initial.template?null:input.value;
  const saved=new Map();
  if(initial.template){
    select.value=initial.template;
    saved.set(initial.template,initial);
    select.options[0].disabled=true;
  }
  function draw(){
    params.replaceChildren();
    const key=select.value;
    params.hidden=!key;
    row.hidden=!!key;
    if(!key){input.value=custom;return;}
    const values={...cageTemplates[key].defaults,...saved.get(key),template:key};
    if(key==='naturalFlower'){
      const version=element('select',{name:'flowerVersion'});
      version.append(element('option',{value:'2'},'深瓣谷 · 孔心定位'),element('option',{value:'1'},'浅瓣谷 · 外廓居中'));
      values.shapeVersion??=2;
      version.value=String(values.shapeVersion);
      version.addEventListener('change',()=>{values.shapeVersion=Number(version.value);sync();});
      const field=element('label',{class:'form-field'});
      field.append(element('span',{},'花瓣样式'),version);
      params.append(field);
    }
    const sync=()=>{saved.set(key,values);input.value=JSON.stringify(values);};
    for(const [name,label] of cageTemplates[key].fields){
      const field=element('label',{class:'form-field'});
      const control=element('input',{name:'template_'+name,type:'number',step:'any',value:values[name],required:''});
      const {minimum,maximum}=cageTemplates[key].ranges[name];
      if(minimum!==undefined)control.min=minimum;
      if(maximum!==undefined)control.max=maximum;
      control.addEventListener('input',()=>{values[name]=control.valueAsNumber;sync();});
      field.append(element('span',{},label),control);
      params.append(field);
    }
    params.append(element('small',{class:'wide'},'编辑控制点后，模板将转换为自定义控制笼。撤销可恢复模板参数。'));
    sync();
  }
  select.addEventListener('change',()=>{
    if(!row.hidden)custom=input.value;
    draw();
    // Switching the source must not overwrite an explicit fitting choice.
    input.dispatchEvent(new Event('input',{bubbles:true}));
  });
  draw();
}
