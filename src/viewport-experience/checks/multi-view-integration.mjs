export function multiViewIntegration() {
  return {
    name: 'webcad-e-multi-view', enforce: 'pre',
    transform(source, id) {
      const file = id.split('?')[0].replaceAll('\\', '/');
      const replace = (before, after) => {
        if (source.split(before).length !== 2) throw new Error(`Review E split viewport wiring: ${file} ${before}`);
        source = source.replace(before, after);
      };
      if (file.endsWith('/src/main.js')) {
        source = `import {createMultiView, addViewLayoutChoice} from './viewport-experience/navigation/multi-view.js';
import './viewport-experience/navigation/multi-view.css';
let eMultiView;
` + source;
        replace('const viewport=new CADViewport(document.getElementById(\'viewport\'),{',
          "const viewport=new CADViewport(document.getElementById('viewport'),{onExperienceRender:()=>eMultiView?.draw(),onExperiencePick:event=>eMultiView?.pick(event),isExperienceSplit:()=>eMultiView?.active(),");
        replace('installHostInteractionGuard(document,', `
eMultiView = createMultiView(viewport);
window.webcadViewportExperience.multiView = eMultiView;
addViewLayoutChoice(viewport.host.querySelector('.viewport-e-render-modes section'), eMultiView, viewport);
installHostInteractionGuard(document,`);
      } else if (file.endsWith('/src/viewport.js')) {
        const draw = 'this.metalOcclusion.render(this.scene,this.camera,{enabled:useOcclusion,clippingPlanes:this.clipPlanes});this.renderer.render(this.scene,this.camera);';
        replace(draw, 'if(!this.callbacks.onExperienceRender?.()){' + draw + '}');
        replace('  pick(e){', '  pick(e){if(!e.viewportExperienceRect&&this.callbacks.onExperiencePick?.(e))return;');
        replace('ray(e){const r=this.renderer.domElement.getBoundingClientRect();',
          'ray(e){const r=e.viewportExperienceRect??this.renderer.domElement.getBoundingClientRect();');
        replace("const rect=this.renderer.domElement.getBoundingClientRect(),radius=event.pointerType",
          "const rect=event.viewportExperienceRect??this.renderer.domElement.getBoundingClientRect(),radius=event.pointerType");
        replace('rect=this.renderer.domElement.getBoundingClientRect(),occlusionRay',
          'rect=e.viewportExperienceRect??this.renderer.domElement.getBoundingClientRect(),occlusionRay');
        replace('this.renderer.domElement.clientWidth,this.renderer.domElement.clientHeight,9)',
          '(e.viewportExperienceRect?.width??this.renderer.domElement.clientWidth),(e.viewportExperienceRect?.height??this.renderer.domElement.clientHeight),9)');
      } else if (file.endsWith('/src/viewport/rectangle-selection.js')) {
        replace('const down=e=>{if(drag||', 'const down=e=>{if(viewport.callbacks.isExperienceSplit?.()||drag||');
      } else {
        return;
      }
      return {code: source, map: null};
    },
  };
}
