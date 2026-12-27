import {mountSurfaceSculptDrag} from '../freeform/surface-sculpt-drag.js';

export function showSurfaceSculpt({getState,openDialog,element,button,emit,bindParameterForm,setGuide,viewport}){
  const d=openDialog('局部曲面变形','在同一张曲面上点选位置或圈出一块区域。外沿和孔圈固定。',{returnToSelect:true});
  d.dataset.commandId='surfaceSculpt';
  const form=element('form',{class:'parameter-form'}), target=element('p',{class:'task-target wide','aria-live':'polite'});
  const label=(name,input)=>{const row=element('label',{class:'form-field'});row.append(element('span',{},name),input);return row;};
  const select=items=>{const input=element('select');for(const [value,title] of items)input.append(element('option',{value},title));return input;};
  const number=(name,value,min,max)=>element('input',{type:'number',name,value,min,max,step:'any',required:''});
  const mode=select([['point','点选位置'],['region','圈选区域']]);
  const direction=select([['normal','沿面法线'],['angled','按角度'],['vector','三维方向']]);
  mode.name='sculptScope';direction.name='sculptDirection';
  const strategy=select([['displace','推压'],['fair','修顺']]);strategy.name='strategy';
  const amount=number('amountMm',.8,-20,20),influence=number('influenceMm',4,.15,60);
  const tilt=number('tiltDeg',30,0,90),azimuth=number('azimuthDeg',0,-360,360);
  const vector=[number('directionX',0,-10000,10000),number('directionY',0,-10000,10000),number('directionZ',1,-10000,10000)];
  const angles=[label('倾角（相对法线）',tilt),label('方位角（从曲面 U 向起）',azimuth)];
  const components=vector.map((input,i)=>label('方向 '+['X','Y','Z'][i],input));
  const range=label('影响半径（mm）',influence);
  const amountRow=label('位移（mm，负数反向）',amount);
  const enableFairing=element('input',{type:'checkbox',name:'boundedFairing'});
  const wholeFace=element('input',{type:'checkbox',name:'wholeFace'});
  const strength=number('fairStrength',.65,.01,1),iterations=number('fairIterations',12,1,32);
  const rings=number('lockRings',0,0,8);
  iterations.step=rings.step='1';
  const fairRows=[label('启用光顺参数与质量对照',enableFairing),label('整面修顺（点选定向）',wholeFace),
    label('光顺强度',strength),label('迭代次数',iterations),label('保护点外扩圈数',rings)];
  const controls=element('div',{class:'dialog-footer wide'});
  const dragHint=element('p',{class:'property-footnote wide'},
    '在曲面上按住并拖动可升降选区，也可输入位移。拖动显示草稿，点击「预览」检查实际曲面。');
  let source=null,points=[],locks=[],pickingLock=false;
  let dragView, dragSnapshot, closed=false;
  function motionDirection(){
    const kind=direction.value;
    if(kind==='angled')return {kind,tiltDeg:Number(tilt.value),azimuthDeg:Number(azimuth.value)};
    if(kind==='vector')return {kind,vector:vector.map(input=>input.valueAsNumber)};
    return {kind};
  }

  function refresh(message){
    const fair=strategy.value==='fair';
    for(const [index,row] of fairRows.entries()){
      row.hidden=!fair||(index>0&&!enableFairing.checked);
      row.querySelector('input').disabled=row.hidden;
    }
    if(mode.value!=='point'){wholeFace.disabled=true;wholeFace.checked=false;}
    if(!locks.length){rings.disabled=true;rings.value='0';}
    const name=getState().bodies.find(body=>body.id===source?.bodyId)?.name;
    const ready=!!name&&(mode.value==='point'?points.length===1:points.length>=3);
    target.dataset.ready=String(ready);
    target.textContent=message??(name?`${name} · 面 ${source.faceId} · ${points.length} 个定位点`:
      mode.value==='point'?'请点击曲面上的变形中心。':'请沿同一曲面依次点击至少 3 个边界点。');
    for(const control of form.querySelectorAll('button[type="submit"],button[data-preview]'))if(!getState().busy)control.disabled=!ready;
    clear.disabled=!points.length;remove.disabled=mode.value!=='region'||!points.length;
    lock.disabled=!source||locks.length>=16;
    lock.textContent=pickingLock?'锁点选取中':'标记保护点'+(locks.length?' ('+locks.length+')':'');
    dragHint.hidden=!viewport||strategy.value!=='displace'||mode.value!=='point';
    dragHint.textContent=direction.value==='angled'?
      '按角度推压时输入位移，再用「预览」检查实际曲面。':
      '在曲面上按住并拖动可升降选区，也可输入位移。拖动显示草稿，点击「预览」检查实际曲面。';
    setGuide(points.length?{points,closed:mode.value==='region'&&points.length>=3}:null);
    dragView?.refresh();
  }
  function changed(){form.dispatchEvent(new Event('input',{bubbles:true}));refresh();}
  const clear=button('重新选面',()=>{source=null;points=[];locks=[];pickingLock=false;changed();},'secondary');
  const remove=button('移除末点',()=>{points=points.slice(0,-1);if(!points.length)source=null;changed();},'secondary');
  const lock=button('标记保护点',()=>{pickingLock=!pickingLock;refresh(pickingLock?'请在当前面点选要锁定的位置。':undefined);},'secondary');
  controls.append(clear,remove,lock);
  function directionFields(){
    const groups=[[direction.value==='angled',angles],[direction.value==='vector',components]];
    for(const [on,items] of groups)for(const row of items){row.hidden=!on;row.querySelector('input').disabled=!on;}
  }
  mode.addEventListener('change',()=>{
    source=null;points=[];locks=[];pickingLock=false;
    range.firstChild.textContent=mode.value==='point'?'影响半径（mm）':'圈外过渡宽度（mm）';changed();
  });
  direction.addEventListener('change',()=>{directionFields();refresh();});directionFields();
  strategy.addEventListener('change',()=>{
    const fair=strategy.value==='fair';
    amountRow.firstChild.textContent=fair?'修顺限幅（mm，留空自动）':'位移（mm，负数反向）';
    amount.min=fair?'0':'-20';
    amount.required=!fair;
    amount.value=fair?'':'.8';
    changed();
  });
  enableFairing.addEventListener('change',()=>refresh());
  form.append(target,dragHint,label('操作',strategy),label('选区方式',mode),label('方向',direction),amountRow,range,...angles,...components,...fairRows,controls);

  d._surfaceSculptPick=hit=>{
    if(hit?.type!=='face'||!hit.point)return false;
    if(!getState().bodies.some(body=>body.id===hit.id))return false;
    if(pickingLock){
      if(source?.bodyId!==hit.id||source.faceId!==hit.topologyId){refresh('保护点须在当前编辑面内。');return 'ignored';}
      locks.push([...hit.point]);pickingLock=false;changed();return true;
    }
    if(mode.value==='region'&&source&&(source.bodyId!==hit.id||source.faceId!==hit.topologyId)){
      refresh('圈选请保持在同一张面内。更换目标前请重新选面。');return 'ignored';
    }
    if(mode.value==='region'&&points.length>=32){refresh('一个区域最多 32 个边界点。');return 'ignored';}
    if(source&&(source.bodyId!==hit.id||source.faceId!==hit.topologyId))locks=[];
    source={bodyId:hit.id,faceId:hit.topologyId};
    // Capture the ray while the actual picking camera is active, including
    // in a split view. Preselected points may have no matching current ray.
    const ray=viewport?.raycaster?.ray;
    if(mode.value==='point'&&ray){
      const point=ray.origin.clone().fromArray(hit.point);
      if(ray.distanceToPoint(point)<1e-6)
        source.pickRay={originMm:ray.origin.toArray(),direction:ray.direction.toArray()};
    }
    points=mode.value==='point'?[[...hit.point]]:[...points,[...hit.point]];
    changed();
    return true;
  };
  if(viewport){
    dragView=mountSurfaceSculptDrag(viewport,{
      read:()=>({
        enabled:!closed&&!getState().busy&&!viewport.interactionLocked&&!pickingLock&&
          mode.value==='point'&&strategy.value==='displace'&&direction.value!=='angled',
        source:mode.value==='point'&&strategy.value==='displace'?source:null,
        point:points[0], direction:motionDirection(), radius:influence.valueAsNumber, amount:amount.valueAsNumber,
      }),
      onPick(hit){
        const previous={source,points,locks,amount:amount.value};
        if(d._surfaceSculptPick(hit)!==true)return false;
        dragSnapshot=previous;
        return true;
      },
      onAmount(value){
        if(amount.valueAsNumber===value)return;
        amount.value=String(value);
        form.dispatchEvent(new Event('input',{bubbles:true}));
      },
      onFinish(cancelled){
        const previous=dragSnapshot;
        dragSnapshot=null;
        if(closed||!cancelled||!previous)return;
        ({source,points,locks}=previous);
        amount.value=previous.amount;
        changed();
      },
    });
    d._cancelPicking=()=>dragView.cancel();
    form.addEventListener('input',()=>dragView.refresh());
  }
  d._onClose=()=>{
    closed=true;
    dragView?.close();
    setGuide(null);
  };
  bindParameterForm(form,'surfaceSculpt',()=>{
    if(dragSnapshot)throw Error('结束拖动后再预览或应用。');
    if(!source||(mode.value==='region'&&points.length<3))throw Error('先点选中心或圈出有效区域。');
    const motion=motionDirection();
    const scope=mode.value==='point'?{kind:'point',pointMm:points[0],...(source.pickRay?{pickRay:source.pickRay}:{})}:
      {kind:'region',pointsMm:points};
    dragView?.clear();
    setGuide(null);
    const fairing=strategy.value==='fair'&&enableFairing.checked?{
      strength:Number(strength.value),iterations:Number(iterations.value),wholeFace:wholeFace.checked,lockRings:Number(rings.value)
    }:null;
    return {...(fairing?{fairing}:{}),faceId:source.faceId,scope,direction:motion,strategy:strategy.value,
      ...(locks.length?{lockPointsMm:locks}:{}),...(amount.value===''?{}:{amountMm:Number(amount.value)}),
      influenceMm:Number(influence.value),_targetRefs:[source.bodyId]};
  });
  d.append(form);refresh();
  const selected=getState().selectedTopology;
  if(selected?.type==='face'&&selected.ids.length===1&&selected.point)d._surfaceSculptPick({type:'face',id:selected.bodyId,topologyId:selected.ids[0],point:selected.point});
  void emit('selectMode',{mode:'face'});
}
