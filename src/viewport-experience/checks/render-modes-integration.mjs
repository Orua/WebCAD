export function renderModesIntegration() {
  return {
    name: 'webcad-e-render-modes', enforce: 'pre',
    transform(source, id) {
      const file = id.split('?')[0].replaceAll('\\', '/');
      const replace = (before, after) => {
        if (source.split(before).length !== 2) throw new Error(`Review E render mode wiring: ${file} ${before}`);
        source = source.replace(before, after);
      };
      if (file.endsWith('/src/main.js')) {
        source = `import {mountRenderModes} from './viewport-experience/rendering/mode-panel.js';
let eRenderModes;
` + source;
        replace('const viewport=new CADViewport(document.getElementById(\'viewport\'),{',
          "const viewport=new CADViewport(document.getElementById('viewport'),{onExperienceFrame:()=>eRenderModes?.beforeFrame(),");
        replace('installHostInteractionGuard(document,', `
eRenderModes = mountRenderModes(viewport, {
  getContext: () => ({documentInstanceId, revision}),
  comparison: window.webcadViewportExperience.comparison,
});
window.webcadViewportExperience.sweep = eRenderModes.sweep;
window.webcadViewportExperience.renderModes = eRenderModes.modes;
installHostInteractionGuard(document,`);
      } else if (file.endsWith('/src/viewport.js')) {
        replace('    // Keep the surface and the already presented canvas intact.',
          '    const restoreExperience = this.callbacks.onExperienceFrame?.();\n    try {\n    // Keep the surface and the already presented canvas intact.');
        replace('this.callbacks.onPerformanceTick?.();}',
          'this.callbacks.onPerformanceTick?.();}\n    } finally { restoreExperience?.(); }');
      } else {
        return;
      }
      return {code: source, map: null};
    },
  };
}
