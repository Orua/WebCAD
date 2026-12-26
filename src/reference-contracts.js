import {canonicalJson} from './contracts/operation-schema.js';
import {identityFrame,validateFrame,validateReferenceSystem} from './work-frame.js';

const fail=(code,path,message)=>{throw Object.assign(new Error(message),{code,path,recoveryAction:'READ_STATE_AND_REPLAN'});};
const exact=(value,keys,path='args')=>{if(!value||typeof value!=='object'||Array.isArray(value)||Object.keys(value).some(k=>!keys.includes(k)))fail('PARAM_SCHEMA_INVALID',path,'Unexpected reference action fields');};
const name=value=>{if(typeof value!=='string'||!value.trim()||value.length>100)fail('PARAM_SCHEMA_INVALID','args.name','Name must be 1–100 characters');return value.trim();};
const version=(value,field='expectedFrameVersion')=>{
  if(!Number.isSafeInteger(value)||value<1)fail('PARAM_SCHEMA_INVALID','args.'+field,'Positive version required');
};
function current(item,expected,kind){
  if(!item)fail('STALE_REFERENCE','args.'+kind+'Id','Unknown '+kind);
  if(item[kind+'Version']!==expected)fail('STALE_REFERENCE',kind==='anchor'?'args.expectedAnchorVersion':'args.expectedFrameVersion','The '+kind+' version changed');
}
function update(item,patch,field='frameVersion'){
  if(Object.keys(patch).some(key=>canonicalJson(item[key])!==canonicalJson(patch[key]))){
    Object.assign(item,patch);
    item[field]++;
  }
}
export const REFERENCE_ACTIONS=Object.freeze(['reference.setWorkFrame','reference.resetWorkFrame','reference.setLocked','reference.saveFrame','reference.activateFrame','reference.renameFrame','reference.deleteFrame','reference.setBodyAnchor','reference.deleteBodyAnchor']);
export function applyReferenceAction(referenceSystem,action,args,proof){
  const next=validateReferenceSystem(referenceSystem),work=next.workFrame;
  if(!REFERENCE_ACTIONS.includes(action))fail('PARAM_SCHEMA_INVALID','action','Unknown reference action');
  if(action==='reference.setWorkFrame'){
    exact(args,['origin','quaternion','sourceLabel']);if(work.locked)fail('REFERENCE_LOCKED','args','Work frame is locked');
    const frame=validateFrame({origin:args.origin,quaternion:args.quaternion},'args');
    update(work,{...frame,sourceLabel:args.sourceLabel===undefined?'手动设置':name(args.sourceLabel),provenance:{kind:'manual'}});
  }else if(action==='reference.resetWorkFrame'){
    exact(args,['scope']);if(work.locked)fail('REFERENCE_LOCKED','args','Work frame is locked');
    if(!['position','orientation','all'].includes(args.scope))fail('PARAM_SCHEMA_INVALID','args.scope','Use position, orientation, or all');
    const id=identityFrame(),origin=args.scope==='orientation'?work.origin:id.origin;
    const quaternion=args.scope==='position'?work.quaternion:id.quaternion;
    update(work,{origin,quaternion,sourceLabel:origin.every(value=>value===0)&&quaternion.every((value,index)=>value===id.quaternion[index])?'世界原点':'手动设置',provenance:{kind:'manual'}});
  }else if(action==='reference.setLocked'){
    exact(args,['locked']);if(typeof args.locked!=='boolean')fail('PARAM_SCHEMA_INVALID','args.locked','Boolean required');
    if(work.locked!==args.locked){work.locked=args.locked;work.frameVersion++;}
  }else if(action==='reference.saveFrame'){
    exact(args,['name','frame','frameId','expectedFrameVersion']);const label=name(args.name),frame=validateFrame(args.frame,'args.frame');
    if(args.frameId===undefined){if(args.expectedFrameVersion!==undefined)fail('PARAM_SCHEMA_INVALID','args.expectedFrameVersion','Version only applies to update');next.savedFrames.push({frameId:crypto.randomUUID(),frameVersion:1,name:label,...frame});}
    else{const saved=next.savedFrames.find(x=>x.frameId===args.frameId);version(args.expectedFrameVersion);current(saved,args.expectedFrameVersion,'frame');update(saved,{...frame,name:label});}
  }else if(action==='reference.activateFrame'){
    exact(args,['frameId','expectedFrameVersion']);if(work.locked)fail('REFERENCE_LOCKED','args','Work frame is locked');version(args.expectedFrameVersion);
    const saved=next.savedFrames.find(x=>x.frameId===args.frameId);current(saved,args.expectedFrameVersion,'frame');
    update(work,{origin:[...saved.origin],quaternion:[...saved.quaternion],sourceLabel:saved.name,provenance:{kind:'saved',frameId:saved.frameId,frameVersion:saved.frameVersion}});
  }else if(action==='reference.renameFrame'||action==='reference.deleteFrame'){
    exact(args,action==='reference.renameFrame'?['frameId','expectedFrameVersion','name']:['frameId','expectedFrameVersion']);version(args.expectedFrameVersion);
    const index=next.savedFrames.findIndex(x=>x.frameId===args.frameId);current(next.savedFrames[index],args.expectedFrameVersion,'frame');
    if(action==='reference.deleteFrame')next.savedFrames.splice(index,1);else update(next.savedFrames[index],{name:name(args.name)});
  }else if(action==='reference.setBodyAnchor'){
    exact(args,['bodyId','anchorId','name','referenceId','quaternion','expectedAnchorVersion']);
    if(typeof args.bodyId!=='string'||!args.bodyId||typeof args.referenceId!=='string'||!args.referenceId)fail('PARAM_SCHEMA_INVALID','args','Current body and reference token required');
    const label=name(args.name),quaternion=validateFrame({origin:[0,0,0],quaternion:args.quaternion},'args').quaternion;
    if(!proof||proof.bodyId!==args.bodyId||!proof.geometryFingerprint?.startsWith('brep-sha256:')||!Array.isArray(proof.worldPoint))fail('STALE_REFERENCE','args.referenceId','Verified body reference required');
    if(args.anchorId===undefined){if(args.expectedAnchorVersion!==undefined)fail('PARAM_SCHEMA_INVALID','args.expectedAnchorVersion','Version only applies to an update');next.bodyAnchors.push({anchorId:crypto.randomUUID(),anchorVersion:1,bodyId:args.bodyId,name:label,worldPoint:[...proof.worldPoint],quaternion,geometryFingerprint:proof.geometryFingerprint,status:'valid'});}
    else{version(args.expectedAnchorVersion,'expectedAnchorVersion');const anchor=next.bodyAnchors.find(item=>item.anchorId===args.anchorId&&item.bodyId===args.bodyId);current(anchor,args.expectedAnchorVersion,'anchor');update(anchor,{name:label,worldPoint:[...proof.worldPoint],quaternion,geometryFingerprint:proof.geometryFingerprint,status:'valid'},'anchorVersion');}
  }else if(action==='reference.deleteBodyAnchor'){
    exact(args,['bodyId','anchorId','expectedAnchorVersion']);version(args.expectedAnchorVersion,'expectedAnchorVersion');
    const index=next.bodyAnchors.findIndex(item=>item.anchorId===args.anchorId&&item.bodyId===args.bodyId);
    current(next.bodyAnchors[index],args.expectedAnchorVersion,'anchor');next.bodyAnchors.splice(index,1);
  }else fail('PARAM_SCHEMA_INVALID','action','Unknown reference action');
  return next;
}
