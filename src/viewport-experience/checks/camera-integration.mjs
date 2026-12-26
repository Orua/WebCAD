// Preview camera integration in the real host while keeping its source read-only.
export function cameraIntegration() {
  return {
    name: 'webcad-e-camera-integration',
    enforce: 'pre',
    transform(code, id) {
      const file = id.split('?')[0].replaceAll('\\', '/');
      if (!file.endsWith('/src/main.js')) return;
      const anchor = 'installHostInteractionGuard(document,';
      if (code.split(anchor).length !== 2) throw new Error('Review the WebCAD camera integration anchor');
      if (code.split('function refresh(){').length !== 2) throw new Error('Review viewport navigation refresh hook');
      code = code.replace('function refresh(){', 'function refresh(){eBookmarks?.navigation?.check();');
      return {code: `
import {mountCameraBookmarks} from './viewport-experience/navigation/bookmark-panel.js';
import {mountFrameComparison} from './viewport-experience/comparison/comparison-panel.js';
let eBookmarks;
` + code.replace(anchor, `
eBookmarks = mountCameraBookmarks(viewport.host, {
  viewport,
  getContext: () => ({documentId: documentModel.documentId, documentInstanceId, revision}),
  storage: window.localStorage,
  getSelection: () => ({bodyIds: selectedIds, point: selectedTopology?.point}),
  onDisplayChange: () => refresh(),
});
const eComparison = mountFrameComparison(viewport.host, {
  viewport,
  getContext: () => ({documentId: documentModel.documentId, documentInstanceId, revision}),
  restoreCamera: eBookmarks.bookmarks.restoreState,
});
window.webcadViewportExperience = {bookmarks: eBookmarks.bookmarks, comparison: eComparison.comparison, navigation: eBookmarks.navigation};
${anchor}`), map: null};
    },
  };
}
