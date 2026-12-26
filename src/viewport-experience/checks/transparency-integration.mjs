export function transparencyIntegration() {
  return {
    name: 'webcad-e-crossing-transparency', enforce: 'pre',
    transform(source, id) {
      const file = id.split('?')[0].replaceAll('\\', '/');
      const replace = (before, after) => {
        if (source.split(before).length !== 2) throw new Error(`Review E transparency wiring: ${file} ${before}`);
        source = source.replace(before, after);
      };
      if (file.endsWith('/src/main.js')) {
        source = `import {createCrossingTransparency} from './viewport-experience/rendering/crossing-transparency.js';
let eCrossingTransparency;
` + source;
        replace('onExperienceRender:()=>eMultiView?.draw(),', `onExperienceRender:()=>{
    const split=eMultiView?.draw();
    if(split)eCrossingTransparency?.clear('split-view');
    return split;
  },onExperienceTransparency:draw=>eCrossingTransparency?.draw(draw),`);
        replace('installHostInteractionGuard(document,', `
eCrossingTransparency = createCrossingTransparency(viewport);
window.webcadViewportExperience.transparency = eCrossingTransparency;
const eTransparencyOption = document.createElement('label');
const eTransparencyToggle = document.createElement('input');
eTransparencyToggle.type = 'checkbox';
eTransparencyToggle.checked = true;
eTransparencyToggle.addEventListener('change', () => eCrossingTransparency.setEnabled(eTransparencyToggle.checked));
eTransparencyOption.append(eTransparencyToggle, '交叉透明排序');
viewport.host.querySelector('.viewport-e-render-modes section').append(eTransparencyOption);
installHostInteractionGuard(document,`);
      } else if (file.endsWith('/src/viewport.js')) {
        const target = 'this.metalOcclusion.render(this.scene,this.camera,{enabled:useOcclusion,clippingPlanes:this.clipPlanes});this.renderer.render(this.scene,this.camera);';
        replace(target, `this.metalOcclusion.render(this.scene,this.camera,{enabled:useOcclusion,clippingPlanes:this.clipPlanes});const drawPrimary=()=>this.renderer.render(this.scene,this.camera);if(!this.callbacks.onExperienceTransparency?.(drawPrimary))drawPrimary();`);
      } else {
        return;
      }
      return {code: source, map: null};
    },
  };
}
