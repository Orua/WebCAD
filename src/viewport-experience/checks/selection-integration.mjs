export function selectionIntegration() {
  return {
    name: 'webcad-e-selection-integration',
    enforce: 'pre',
    transform(source, id) {
      const file = id.split('?')[0].replaceAll('\\', '/');
      const replace = (before, after) => {
        if (source.split(before).length !== 2) throw new Error(`Review E selection wiring: ${file} ${before}`);
        source = source.replace(before, after);
      };
      if (file.endsWith('/src/main.js')) {
        source = `import {createCandidateChooser} from './viewport-experience/selection/pick-candidates.js';
let ePickChooser;
` + source;
        replace('onPickCandidates:candidates=>ui.showPickCandidates(candidates),',
          'onPickCandidates:candidates=>ePickChooser.open(candidates),');
        replace('installHostInteractionGuard(document,', `
ePickChooser = createCandidateChooser({viewport,
  readContext: () => ({documentInstanceId, revision, selection: {ids: selectedIds, topology: selectedTopology}}),
  getName: id => bodies.find(body => body.id === id)?.name,
  onPick: candidate => pick(candidate, false),
});
installHostInteractionGuard(document,`);
        replace('function refresh(){', 'function refresh(){ePickChooser?.check();');
      } else if (file.endsWith('/src/viewport.js')) {
        source = "import {raycastThroughSurfaces} from './viewport-experience/selection/preview-pick.js';\n" + source;
        replace('const hits=ray.intersectObjects(visibleEntries.map(v=>v.mesh),false).filter',
          'const meshesAtPointer=visibleEntries.map(v=>v.mesh),hits=(e.altKey&&!this.measuring?raycastThroughSurfaces(ray,meshesAtPointer):ray.intersectObjects(meshesAtPointer,false)).filter');
        replace("raw=type==='edge'?ray.intersectObjects(visibleEntries.filter(v=>!v.body.member).flatMap(v=>this.edgePickTargets(v)),false).filter(hit=>this.isVisiblePoint(hit.point)):hits",
          "raw=type==='edge'?rankEdgeHits(ray.intersectObjects(visibleEntries.filter(v=>!v.body.member).flatMap(v=>this.edgePickTargets(v)),false).filter(hit=>this.isVisiblePoint(hit.point)),this.camera,this.pointer,this.renderer.domElement.clientWidth,this.renderer.domElement.clientHeight,9):hits");
      } else {
        return;
      }
      return {code: source, map: null};
    },
  };
}
