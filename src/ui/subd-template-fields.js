import {cageTemplates} from '../subd-templates.js';

const labels={sectionWidthMm:'截面宽 mm',irregularity:'异形程度',heightVariationMm:'高度起伏 mm',widthMm:'宽度 mm',lengthMm:'长度 mm',thicknessMm:'厚度 mm',holeRatio:'中心孔比例',
  petalSpread:'花瓣张开',heightVariation:'高度起伏',grooveDepth:'沟槽深度'};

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
    const sync=()=>{saved.set(key,values);input.value=JSON.stringify(values);};
    for(const name of Object.keys(cageTemplates[key].defaults)){
      const field=element('label',{class:'form-field'});
      const control=element('input',{name:'template_'+name,type:'number',step:'any',value:values[name],required:''});
      control.addEventListener('input',()=>{values[name]=control.valueAsNumber;sync();});
      field.append(element('span',{},labels[name]??name),control);
      params.append(field);
    }
    params.append(element('small',{class:'wide'},'编辑控制点后，模板将转换为自定义控制笼。撤销可恢复模板参数。'));
    sync();
  }
  select.addEventListener('change',()=>{
    if(!row.hidden)custom=input.value;
    draw();
    if(select.value){
      form.elements.namedItem('conversionMode').value='exactRegular';
      form.elements.namedItem('sampleDepth').value='4';
    }
    input.dispatchEvent(new Event('input',{bubbles:true}));
  });
  draw();
}
