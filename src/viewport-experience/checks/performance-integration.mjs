export function performanceIntegration() {
  return {
    name: 'webcad-e-idle-frame-policy', enforce: 'pre',
    transform(source, id) {
      const file = id.split('?')[0].replaceAll('\\', '/');
      const replace = (before, after) => {
        if (source.split(before).length !== 2) throw new Error(`Review E idle frame wiring: ${file} ${before}`);
        source = source.replace(before, after);
      };
      if (file.endsWith('/src/main.js')) {
        source = `import {mountFramePerformance} from './viewport-experience/performance/performance-panel.js';
let eFramePerformance;
` + source;
        replace('const viewport=new CADViewport(document.getElementById(\'viewport\'),{',
          "const viewport=new CADViewport(document.getElementById('viewport'),{onExperienceFrameStart:(force,frame)=>eFramePerformance?.frameStart(force,frame),onExperienceStamp:()=>eFramePerformance?.fingerprint(),");
        replace('installHostInteractionGuard(document,', `
eFramePerformance = mountFramePerformance(viewport, viewport.host.querySelector('.viewport-e-render-modes section'));
window.webcadViewportExperience.framePerformance = eFramePerformance;
installHostInteractionGuard(document,`);
      } else if (file.endsWith('/src/viewport.js')) {
        replace('renderFrame(forceFine=false,frame={}){', `renderFrame(forceFine=false,frame={}){
    const experienceTiming=this.callbacks.onExperienceFrameStart?.(forceFine,frame);
    if(experienceTiming?.skip)return;
    try{
`);
        replace('const stamp=[this.camera.matrixWorld.elements,this.camera.projectionMatrix.elements,',
          'const experienceStamp=this.callbacks.onExperienceStamp?.();const stamp=[experienceStamp?experienceStamp(this.camera.matrixWorld.elements):this.camera.matrixWorld.elements,experienceStamp?experienceStamp(this.camera.projectionMatrix.elements):this.camera.projectionMatrix.elements,');
        replace('this.scene.traverse(o=>{if(o.geometry||o.isLight)stamp.push([o.id,o.visible,o.matrixWorld.elements,',
          "this.scene[experienceStamp?'traverseVisible':'traverse'](o=>{if(o.geometry||o.isLight)stamp.push([o.id,o.visible,experienceStamp?experienceStamp(o.matrixWorld.elements):o.matrixWorld.elements,");
        replace('} finally { restoreExperience?.(); }',
          '} finally { restoreExperience?.(); }\n    } finally { experienceTiming?.end?.(); }');
      } else {
        return;
      }
      return {code: source, map: null};
    },
  };
}
