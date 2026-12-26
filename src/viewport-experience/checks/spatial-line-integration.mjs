export function spatialLineIntegration() {
  return {
    name: 'webcad-e-spatial-line',
    enforce: 'pre',
    transform(source, id) {
      const file = id.split('?')[0].replaceAll('\\', '/');
      if (!file.endsWith('/src/main.js')) return;
      const replace = (before, after) => {
        if (source.split(before).length !== 2) throw new Error(`Review E spatial line wiring: ${before}`);
        source = source.replace(before, after);
      };
      source = `import {mountSpatialLine} from './viewport-experience/drafting/spatial-line-panel.js';
let eSpatialLine;
` + source;
      replace('function refresh(){', 'function refresh(){eSpatialLine?.check();');
      replace('installHostInteractionGuard(document,', `
eSpatialLine = mountSpatialLine(viewport, {
  getContext: () => pageAPI.createRequestContext(),
  getFrame: () => documentModel.referenceSystem.workFrame,
  canStart: () => kernelReady && !busy && !previewNext && !previewComputing && !ui.hasActiveTask()
    && !viewport.sketch && !viewport.measuring && !viewport.locationMarking && !viewport.anchorDragEnabled
    && !viewport.interactionLocked && viewport.gizmoMode === 'off'
    && !window.webcadViewportExperience.multiView?.active(),
  api: {
    queryGeometry: input => pageAPI.queryGeometry(input),
    run: input => pageAPI.run(input),
  },
});
window.webcadViewportExperience.spatialLine = eSpatialLine;
installHostInteractionGuard(document,`);
      return {code: source, map: null};
    },
  };
}
