import {advancedFields,fittedModeFields} from '../../advanced-tool-fields.js';

export const isSurfaceSolve=op=>['fittedSurface','gordonSurface','variableBridge'].includes(op);

// Point grids use the chosen frame. Picked surfaces already live in world coordinates.
export function surfaceCommandArgs(card,values,frameVersion){
  const {useWorkFrame,_targetRefs:refs=[],...params}=values;
  const args={op:card.id,opVersion:card.version,schemaHash:card.schemaHash,params,refs};
  if(card.id==='fittedSurface'){
    args.placement={version:1,frame:useWorkFrame?{kind:'work',expectedFrameVersion:frameVersion}:{kind:'world'},sourceAnchor:{kind:'model-origin'}};
  }
  return args;
}

const captions={
  approximate:'弦长拟合（默认）',uniformCubic:'等距插值',
  parameterCubic:'指定参数插值',fairCubic:'锁点修顺',
};
const hints={
  approximate:'按弦长拟合，检查点到成品面的距离。',
  uniformCubic:'行、列分别按等距参数插值。',
  parameterCubic:'U 对应行，V 对应列。各轴从 0 到 1 严格递增，含两端。例如三行填 [0,0.4,1]。',
  fairCubic:'等距参数，四边自动锁定。额外锁点从 0 编号，如 [[1,1]]，不重复、不越界。公差限制最大点移。',
};

export function mountFittedForm(form,{addField,readParams,element},base={}){
  const common=advancedFields.fittedSurface;
  for(const spec of common)addField(form,spec,base[spec[0]]);
  const input=key=>form.elements.namedItem(key);
  const mode=input('interpolation');
  for(const option of mode.options)option.textContent=captions[option.value];
  input('tolerance').min='0.00001';
  input('tolerance').max='0.5';
  const hint=element('p',{class:'property-footnote wide','aria-live':'polite'});
  form.append(hint);
  for(const spec of Object.values(fittedModeFields).flat()){
    const control=addField(form,spec,base[spec[0]]);
    if(spec[0]==='fairness'){
      control.min='0';
      control.max='100';
    }else control.rows=spec[0]==='lockedNodes'?3:2;
  }
  function sync(){
    hint.textContent=hints[mode.value];
    for(const [key,specs] of Object.entries(fittedModeFields)){
      for(const [name] of specs){
        const field=input(name);
        field.closest('label').hidden=field.disabled=mode.value!==key;
      }
    }
  }
  mode.addEventListener('change',sync);
  sync();
  return ()=>{
    sync();
    const p=readParams(form,[...common,...(fittedModeFields[mode.value]??[])]);
    const rows=p.points.length,cols=p.points[0]?.length;
    if(!cols||p.points.some(row=>!Array.isArray(row)||row.length!==cols))throw Error('点阵每行的列数必须一致。');
    if(mode.value==='parameterCubic'){
      for(const [key,count] of [['uParameters',rows],['vParameters',cols]]){
        const axis=p[key];
        if(axis.length!==count)throw Error(key+' 需要 '+count+' 个参数。');
        if(axis[0]!==0||axis.at(-1)!==1)throw Error(key+' 首尾必须是 0 和 1。');
        const i=axis.findIndex((v,i)=>!Number.isFinite(v)||i>0&&v<=axis[i-1]);
        if(i>=0)throw Error(key+'['+i+'] 必须为严格递增的有限数值。');
      }
    }
    if(mode.value==='fairCubic'){
      const seen=new Set();
      for(const [i,node] of p.lockedNodes.entries()){
        if(!Array.isArray(node)||node.length!==2||!node.every(Number.isInteger)||node[0]<0||node[0]>=rows||node[1]<0||node[1]>=cols)
          throw Error('lockedNodes['+i+'] 须为点阵范围内的零基 [行,列] 整数对。');
        if(seen.has(node.join()))throw Error('lockedNodes['+i+'] 重复锁定同一点。');
        seen.add(node.join());
      }
    }
    return p;
  };
}
