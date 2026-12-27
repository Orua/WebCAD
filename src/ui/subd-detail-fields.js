import {resolveCage} from '../subd-templates.js';
import {detailParent} from '../subd-detail.js';

// This optional textarea is the only persisted source, for both the creation
// dialog and feature properties. Existing records without a layer remain so.
export function mountSubdDetail(form,input,element) {
  const source = form.elements.namedItem('cage');
  const row = input.closest('label');
  const panel = element('section',{class:'parameter-form wide'});
  row.before(panel);
  const layer = input.value.trim() ? JSON.parse(input.value) : {enabled:false};
  const toggle = element('input',{name:'detailEnabled',type:'checkbox'});
  toggle.checked = layer.enabled;
  const title = element('label',{class:'wide'});
  title.append(toggle,element('span',{},' 启用局部细节层'));
  const controls = element('div',{class:'parameter-form wide'});
  const raw = element('details',{class:'wide'});
  raw.append(element('summary',{},'细节层参数 JSON'),row);
  panel.append(title,controls,raw);
  function sync() {
    input.value = JSON.stringify(layer);
    input.dispatchEvent(new Event('input',{bubbles:true}));
  }
  function draw() {
    controls.replaceChildren();
    controls.hidden = !layer.enabled;
    if (!layer.enabled) return;
    let cage;
    try { cage = resolveCage(JSON.parse(source.value)); } catch {}
    const field = (label,control) => {
      const wrap = element('label',{class:'form-field'});
      wrap.append(element('span',{},label),control);
      controls.append(wrap);
    };
    const option = (values,value,update) => {
      const control = element('select');
      for (const key of values) control.append(element('option',{value:String(key)},String(key)));
      control.value = String(value);
      control.addEventListener('change',()=>{update(control.value);sync();});
      return control;
    };
    const parents = cage?.faces?.map(detailParent) ?? [];
    for (const [i,offset] of (layer.offsets ?? []).entries()) {
      const missing = !parents.includes(offset.parent);
      field(missing?'父面引用失效':'父面（有序顶点）',option(missing?[offset.parent,...parents]:parents,
        offset.parent,value=>{offset.parent=value;draw();}));
      for (const key of ['u','v']) field(key.toUpperCase(),option([0,.5,1],offset[key],value=>{offset[key]=Number(value);}));
      for (const [k,axis] of ['X','Y','Z'].entries()) {
        const control = element('input',{type:'number',step:'any',required:'',value:offset.deltaMm[k]});
        control.addEventListener('input',()=>{offset.deltaMm[k]=control.valueAsNumber;sync();});
        field(axis+' 位移 mm',control);
      }
      const remove = element('button',{type:'button',class:'secondary'},'移除此点');
      remove.addEventListener('click',()=>{layer.offsets.splice(i,1);sync();draw();});
      controls.append(remove);
    }
    const add = element('button',{type:'button',class:'secondary wide'},'添加细分控制点');
    add.disabled = !parents.length || layer.offsets?.length>=256;
    add.addEventListener('click',()=>{
      layer.offsets ??= [];
      const parent=parents.find(key=>!layer.offsets.some(o=>o.parent===key&&o.u===.5&&o.v===.5))??parents[0];
      layer.offsets.push({parent,u:.5,v:.5,deltaMm:[0,0,0]});
      sync();draw();
    });
    controls.append(add);
  }
  toggle.addEventListener('change',()=>{layer.enabled=toggle.checked;sync();draw();});
  form.elements.namedItem('cageTemplate')?.addEventListener('change',draw);
  source.addEventListener('change',draw);
  input.addEventListener('change',()=>{
    try {
      const parsed=input.value.trim()?JSON.parse(input.value):{enabled:false};
      if (!parsed || typeof parsed.enabled!=='boolean') return;
      for (const key of Object.keys(layer)) delete layer[key];
      Object.assign(layer,parsed);
      toggle.checked=layer.enabled;
      draw();
    } catch { /* readAdvancedJson reports invalid JSON at submit time. */ }
  });
  draw();
}
