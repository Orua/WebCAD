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
      return {code: `
import {mountCameraBookmarks} from './viewport-experience/navigation/bookmark-panel.js';
import {mountFrameComparison} from './viewport-experience/comparison/comparison-panel.js';
` + code.replace(anchor, `
const eBookmarks = mountCameraBookmarks(viewport.host, {
  viewport,
  getContext: () => ({documentId: documentModel.documentId, documentInstanceId, revision}),
  storage: window.localStorage,
});
const eComparison = mountFrameComparison(viewport.host, {
  viewport,
  getContext: () => ({documentId: documentModel.documentId, documentInstanceId, revision}),
  restoreCamera: eBookmarks.bookmarks.restoreState,
});
window.webcadViewportExperience = {bookmarks: eBookmarks.bookmarks, comparison: eComparison.comparison};
${anchor}`), map: null};
    },
  };
}
