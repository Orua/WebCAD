export function measureIntegration() {
  return {
    name: 'webcad-e-instant-measure',
    enforce: 'pre',
    transform(source, id) {
      const file = id.split('?')[0].replaceAll('\\', '/');
      if (!file.endsWith('/src/main.js')) return;
      const replace = (before, after) => {
        if (source.split(before).length !== 2) throw new Error(`Review E measurement wiring: ${before}`);
        source = source.replace(before, after);
      };
      source = `import {mountInstantMeasure} from './viewport-experience/selection/measure-panel.js';
let eInstantMeasure;
function eMeasureStatus(message) {
  void eInstantMeasure?.measurePoints(viewport.measuring.map(point => point.toArray()));
  setStatus(message);
}
` + source;
      replace('onMeasure:(distance,delta)=>setStatus(', 'onMeasure:(distance,delta)=>eMeasureStatus(');
      replace('onInteraction:mode=>ui.update({interactionMode:mode}),',
        'onInteraction:mode=>{ui.update({interactionMode:mode});queueMicrotask(()=>eInstantMeasure?.update());},');
      replace('installHostInteractionGuard(document,', `
eInstantMeasure = mountInstantMeasure(viewport.host, {
  api: {
    measure: input => pageAPI.measure(input),
    measureRelation: input => pageAPI.measureRelation(input),
    queryGeometry: input => pageAPI.queryGeometry(input),
  },
  readState: () => ({
    context: {sessionId: pageSessionId, documentId: documentModel.documentId, documentInstanceId, revision},
    selection: {bodyIds: selectedIds, topology: selectedTopology},
    blocked: busy || !kernelReady || previewComputing || !!previewNext,
    measuring: !!viewport.measuring,
  }),
  findBody: id => bodies.find(body => body.id === id),
});
window.webcadViewportExperience.instantMeasure = eInstantMeasure;
installHostInteractionGuard(document,`);
      replace('function refresh(){', 'function refresh(){eInstantMeasure?.update();');
      return {code: source, map: null};
    },
  };
}
