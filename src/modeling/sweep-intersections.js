import {scope} from './freeform/exact-input.js';
import {ownNativeBoolean} from './io/native-boolean-lifetime.js';

const tolerance = 1e-6;

// A returning arc can intersect a preceding span even when the two
// surfaces *also* share their intended seam. Check the trimmed faces,
// not just the closest distance between the two path edges.
function checkPair(a, b, cad, oc) {
  const {hold, close} = scope();
  try {
    const cut = ownNativeBoolean(new oc.BRepAlgoAPI_Section(a.face.wrapped, b.face.wrapped, false), hold);
    cut.SetNonDestructive(true);
    cut.Build();
    if (!cut.IsDone() || cut.HasErrors()) throw Error('无法复核分段扫掠的面间交线');
    const result = hold(cad.cast(cut.Shape()));
    const shared = a.edges.filter(edge => b.edges.some(other => edge.isSame(other)));
    for (const edge of result.edges.map(hold)) {
      if (shared.some(other => edge.isSame(other)) || cad.measureLength(edge) <= tolerance) continue;
      // OCCT may return a seam in pieces. A fragment on that seam is
      // ordinary adjacency, not evidence of interference.
      for (const t of [.5, .25, .75]) {
        const point = hold(cad.makeVertex(hold(edge.pointAt(t)).toTuple()));
        if (!shared.some(border => cad.measureDistanceBetween(point, border) <= tolerance))
          throw Error('分段扫掠产生接缝外自交，请调整回绕或交叉路径，或减小截面');
      }
    }
  } finally { close(); }
}

export function checkSweepIntersections(solid, cad) {
  const {hold, close} = scope(), oc = cad.getOC();
  try {
    const faces = solid.faces.map(hold).map(face => ({
      face, edges: face.edges.map(hold), box: hold(face.boundingBox).bounds,
    }));
    for (let i = 0; i < faces.length; i++) for (let j = 0; j < i; j++) {
      const a = faces[i], b = faces[j];
      if (a.box[0].some((lo, k) => lo > b.box[1][k] + tolerance || b.box[0][k] > a.box[1][k] + tolerance)) continue;
      checkPair(a, b, cad, oc);
    }
  } finally { close(); }
}
