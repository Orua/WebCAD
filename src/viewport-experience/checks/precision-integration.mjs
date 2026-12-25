// Preview the proposed host wiring in the actual app without writing shared files.
function insert(source, before, after, file) {
  const at = source.indexOf(before);
  if (at === -1 || source.indexOf(before, at + before.length) !== -1) {
    throw new Error(`Review the precision line wiring for ${file}: ${before}`);
  }
  return source.slice(0, at) + after + source.slice(at + before.length);
}

export function precisionIntegration() {
  return {
    name: 'webcad-e-precision-integration',
    enforce: 'pre',
    transform(code, id) {
      const file = id.split('?')[0].replaceAll('\\', '/');
      const replace = (before, after) => { code = insert(code, before, after, file); };
      if (file.endsWith('/src/ui/profiles/profile-canvas-ui.js')) {
        replace("const NS=", "import {mountPrecisionLine} from '../../viewport-experience/drafting/precision-line.js';\nconst NS=");
        replace('mountProfileCanvas(host,{read,onAdd,onSelect,onError})',
          'mountProfileCanvas(host,{read,onAdd,onSelect,onError,getFrame})');
        replace('  const drawPreview=', `  const precision = mountPrecisionLine({
    surface: svg, active: () => mode.value === 'line', snapPoint: at, onAdd, onError, getFrame,
    pointerPoint(event) {
      const point = svg.createSVGPoint();
      point.x = event.clientX;
      point.y = event.clientY;
      const local = point.matrixTransform(svg.getScreenCTM().inverse());
      return [local.x, -local.y];
    },
  });
  const drawPreview=`);
        replace('const at=event=>', 'const at=(event,gridOnly=false)=>');
        replace('let best=box[2]*.025;',
          "if(gridOnly)return point;if(mode.value==='circle'&&!points.length){const center=precision.circleCenter(event);if(center)return center;}let best=box[2]*.025;");
        replace('entities=new Map(profile.entities.map(entity=>[entity.id,entity]));',
          'entities=new Map(profile.entities.map(entity=>[entity.id,entity]));precision.setEntities(profile.entities);');
        replace('const clear=()=>{points=[];', 'const clear=()=>{precision.reset();points=[];');
      } else if (file.endsWith('/src/ui/profiles/profile-editor-ui.js')) {
        replace('mountProfileEditor(form, initial)', 'mountProfileEditor(form, initial, {getFrame} = {})');
        replace('mountProfileCanvas(controls,{read:', 'mountProfileCanvas(controls,{getFrame,read:');
        replace('if(undo.length)load(undo.pop());', 'if(undo.length){canvas.finish();load(undo.pop());}');
      } else if (file.endsWith('/src/ui.js')) {
        replace('mountProfileEditor(form,feature?.params)', 'mountProfileEditor(form,feature?.params,{getFrame:()=>plane})');
      } else {
        return;
      }
      return {code, map: null};
    },
  };
}
