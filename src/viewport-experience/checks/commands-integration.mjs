export function commandsIntegration() {
  return {
    name: 'webcad-e-context-commands', enforce: 'pre',
    transform(source, id) {
      const file = id.split('?')[0].replaceAll('\\', '/');
      const replace = (before, after) => {
        if (source.split(before).length !== 2) throw new Error(`Review E command wiring: ${file} ${before}`);
        source = source.replace(before, after);
      };
      if (file.endsWith('/src/main.js')) {
        source = `import {mountContextMenu} from './viewport-experience/interaction/context-menu.js';
let eContextMenu;
` + source;
        replace('installHostInteractionGuard(document,', `
eContextMenu = mountContextMenu({
  viewport, storage: window.localStorage,
  getContext: () => ({
    key: JSON.stringify([documentInstanceId, revision, selectedIds, selectedTopology, viewport.selectionMode]),
    type: selectedTopology?.ids?.length ? selectedTopology.type === 'face' && selectedTopology.geomType === 'PLANE'
      ? 'planar' : selectedTopology.type : selectedIds.length ? 'body' : 'none',
    blocked: busy || !kernelReady || !!previewNext || ui.hasActiveTask() || viewport.interactionLocked || !!viewport.measuring,
  }),
  getEntries: () => ui.contextCommandEntries(),
  run: action => ui.runContextCommand(action),
});
installHostInteractionGuard(document,`);
        replace('function refresh(){', 'function refresh(){eContextMenu?.check();');
      } else if (file.endsWith('/src/ui.js')) {
        replace(' api.showPickCandidates=', `
 api.contextCommandEntries=()=>{
   const actions = new Set(UI_LAYOUT.tabs.flatMap(tab => tab.groups.flatMap(([, group]) => group)));
   const custom = [
     {id:'hideSelected',label:'隐藏',available:state.selectedIds.length===1},
     {id:'isolateSelected',label:'仅看选中',available:state.selectedIds.length>0},
     {id:'appearance',label:'材质',available:state.selectedIds.length===1 && !!q('.appearance-panel')},
   ];
   const aliases = {fillet:'圆角 倒圆',faceExtrude:'拉伸 切除',offsetSurface:'偏移',moveTool:'平移'};
   return [...[...actions].map(action=>({id:action,label:names[action]||action,keywords:aliases[action],
     available:!toolDisabledReason(action,state)})),...custom];
 };
 api.runContextCommand=action=>{
   if(action==='hideSelected')return callbacks.onVisibility?.(state.selectedIds[0]);
   if(action==='isolateSelected')return callbacks.onTemporaryDisplay?.('selectedOnly');
   if(action==='appearance'){
     const property=q('.appearance-panel');
     property?.scrollIntoView({block:'nearest'});
     property?.querySelector('select')?.focus({preventScroll:true});
     return;
   }
   return run(action);
 };
 api.showPickCandidates=`);
      } else {
        return;
      }
      return {code: source, map: null};
    },
  };
}
