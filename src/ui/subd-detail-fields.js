import {resolveCage} from '../subd-templates.js';
import {detailParent} from '../subd-detail.js';

const mm=value=>Number.isFinite(value)?Number(value.toPrecision(6))+' mm':'未测';
function sampleSummary(region) {
  if (!region) return '未测';
  const {samples,expectedSamples,missingSamples,maxOffsetMm}=region;
  const coverage=Number.isInteger(expectedSamples)?samples+'/'+expectedSamples:samples;
  const missing=Number.isInteger(missingSamples)?missingSamples+' 点':'未知';
  const incomplete=region.complete===false?'，覆盖不足':'';
  return `有效 ${coverage} 点，缺样 ${missing}，最大偏移 ${mm(maxOffsetMm)}${incomplete}`;
}

export function formatSubdDetailReport(detail) {
  if (!detail.enabled) return '局部细节已关闭，保留编辑记录。';
  const title='局部细节已启用，移动 '+detail.movedCount+' 个控制点。';
  const p=detail.protection;
  if (!p) return title;
  const labels={centerHole:'孔沿',bottom:'底面接触带',outline:'外轮廓 XY'};
  const names=Object.keys(p.regions).map(key=>labels[key]??key);
  const lines=[title,names.join('、')+' 共采样 '+p.samples+' 点，保护区最大偏移 '+mm(p.maxOffsetMm)+'。'];
  if (p.regions.bottom) {
    lines.push('底面接触带（截面参数 1.75–2.25）同参数 XYZ 抽检，'+sampleSummary(p.regions.bottom)+
      '，最低 Z 变化 '+mm(p.regions.bottom.envelopeOffsetMm)+'。');
    lines.push('其余下侧（截面参数 1–3，扣除接触带）同参数 XYZ 抽检，'+sampleSummary(p.remainingUnderside)+
      '。带外数据仅供参考，未验证整底。');
  }
  return lines.join('');
}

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
    let cage,template;
    try {
      const spec=JSON.parse(source.value);
      template=spec.template;
      cage=resolveCage(spec);
    } catch {}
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
    if (template==='naturalFlower' || layer.petals?.length) {
      const labels=['第 1 瓣 · +X','第 2 瓣 · +Y','第 3 瓣 · −X','第 4 瓣 · −Y'];
      if (template && template!=='naturalFlower') controls.append(element('small',{class:'wide form-error'},
        '花瓣引用已失效，请恢复四瓣花模板或移除分瓣记录。'));
      for (const [i,petal] of (layer.petals??[]).entries()) {
        const select=element('select',{name:'petalIndex'+i});
        labels.forEach((text,index)=>{
          const item=element('option',{value:String(index)},text);
          item.disabled=layer.petals.some(other=>other!==petal&&other.index===index);
          select.append(item);
        });
        select.value=String(petal.index);
        select.addEventListener('change',()=>{petal.index=Number(select.value);sync();draw();});
        field('选瓣',select);
        for(const [key,label] of [['liftMm','高低 mm'],['curlMm','外翻 mm'],['deflectMm','偏转 mm'],['falloff','衰减']]) {
          const weight=key==='falloff';
          const control=element('input',{name:key+i,type:'number',step:'any',required:'',
            min:weight?.25:-5,max:weight?4:5,value:petal[key]??(weight?1:0)});
          control.addEventListener('input',()=>{petal[key]=control.valueAsNumber;sync();});
          field(label,control);
        }
        const remove=element('button',{type:'button',class:'secondary'},'移除此瓣');
        remove.addEventListener('click',()=>{layer.petals.splice(i,1);sync();draw();});
        controls.append(remove);
      }
      const addPetal=element('button',{type:'button',class:'secondary wide'},'添加花瓣调整');
      addPetal.disabled=layer.petals?.length>=4;
      addPetal.addEventListener('click',()=>{
        layer.petals??=[];
        const index=[0,1,2,3].find(key=>!layer.petals.some(p=>p.index===key));
        layer.petals.push({index,liftMm:0,curlMm:0,deflectMm:0,falloff:1});
        sync();draw();
      });
      controls.append(addPetal);
    }
    if (['naturalFlower','irregularFrame'].includes(template) || layer.protect || layer.petals?.length) {
      controls.append(element('small',{class:'wide'},'曲面保护 · 相对笔刷后的基形，抽检偏移上限为 0.02 mm。外轮廓保护保留 XY，允许升降。'));
      controls.append(element('small',{class:'wide'},
        '底面保护仅检查接触带（截面参数 1.75–2.25）和最低 Z。其余下侧单独量测，可能超过 0.02 mm，不能据此判定整底合格。'));
      for(const [key,label] of [['centerHole','中心孔'],['bottom','底面接触带'],['outline','外轮廓 XY']]) {
        const wrap=element('label',{class:'wide'});
        const control=element('input',{name:'protect_'+key,type:'checkbox'});
        control.checked=!!layer.protect?.[key];
        control.addEventListener('change',()=>{
          layer.protect??={};
          layer.protect[key]=control.checked;
          if (key==='outline'&&!control.checked) delete layer.protect.outlineSectors;
          sync();
          if (key==='outline') draw();
        });
        wrap.append(control,element('span',{},' '+label));
        controls.append(wrap);
      }
      if (layer.protect?.outline) {
        const sectors=element('input',{name:'outlineSectors',type:'text',placeholder:'全部扇区',
          value:layer.protect.outlineSectors?.join(',')??''});
        sectors.addEventListener('input',()=>{
          const values=sectors.value.trim().split(/[,，\s]+/).filter(Boolean);
          if (values.length) layer.protect.outlineSectors=values.map(Number);
          else delete layer.protect.outlineSectors;
          sync();
        });
        field('保护扇区 0–15（逗号分隔）',sectors);
      }
    }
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
