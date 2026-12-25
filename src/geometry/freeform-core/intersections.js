import { chartPoles } from './single-chart.js';
import { ownNativeBoolean } from '../../modeling/io/native-boolean-lifetime.js';
import { cross, dot, scope, tuple, unit } from '../../modeling/freeform/exact-input.js';

function bounds(patch) {
  const poles = patch.poles.flat();
  return [0,1,2].map(k => {
    const values = poles.map(p => p[k]);
    return [Math.min(...values), Math.max(...values)];
  });
}

// Screen for local folds at chart stations. This does not establish global
// injectivity of one patch or prove separated interiors of incident charts.
function checkChart(oc, face, index) {
  const {hold, close} = scope();
  try {
    const surface = hold(oc.BRep_Tool.Surface(face.wrapped));
    const p = hold(new oc.gp_Pnt()), du = hold(new oc.gp_Vec()), dv = hold(new oc.gp_Vec());
    const normals = [];
    for (let i = 0; i <= 8; i++) {
      let prev;
      for (let j = 0; j <= 8; j++) {
        surface.D1(i/8, j/8, p, du, dv);
        const n = unit(cross(tuple(du), tuple(dv)));
        if (!n || (prev && dot(prev, n) <= 0) || (i && dot(normals[j], n) <= 0)) {
          throw new Error(`Singular or folded SubD chart ${index} near ${i}/8,${j}/8`);
        }
        normals[j] = prev = n;
      }
    }
  } finally { close(); }
}

// The legacy fit has no JS patch record. Use the true fitted surface rather
// than the training lattice, whose bounding box may miss an overshoot.
function fittedBounds(face, oc) {
  const { hold, close } = scope();
  try {
    const adaptor = hold(new oc.BRepAdaptor_Surface(face.wrapped, false));
    if (adaptor.GetType() !== oc.GeomAbs_SurfaceType.GeomAbs_BSplineSurface) throw new Error('Expected a fitted SubD spline');
    const spline = hold(adaptor.BSpline());
    if (spline.IsURational() || spline.IsVRational()) throw new Error('Unexpected rational SubD fit');
    return bounds({ poles:chartPoles(spline) });
  } finally { close(); }
}

export function screenPatchIntersections(cage, patches, faces, cad, inspectSectionEdges = !patches) {
  const oc = cad.getOC(), boxes = patches ? patches.map(bounds) : faces.map(face => fittedBounds(face,oc));
  let nonIncidentPairs = 0, sectionChecks = 0;
  for (let i = 0; i < faces.length; i++) {
    checkChart(oc, faces[i], i);
    for (let j = 0; j < i; j++) {
      if (cage.faces[i].some(v => cage.faces[j].includes(v))) continue;
      nonIncidentPairs++;
      // Each non-rational tensor surface lies in its poles' convex hull.
      if (boxes[i].some(([min,max], k) => min > boxes[j][k][1] || max < boxes[j][k][0])) continue;
      const {hold, close} = scope();
      try {
        sectionChecks++;
        const section = ownNativeBoolean(new oc.BRepAlgoAPI_Section(faces[i].wrapped, faces[j].wrapped, false), hold);
        section.SetNonDestructive(true);
        section.Build();
        if (!section.IsDone() || section.HasErrors()) throw new Error(`SubD section inconclusive for patches ${j},${i}`);
        const shape = hold(section.Shape());
        for (const kind of inspectSectionEdges ? ['edge','vertex'] : ['vertex']) {
          for (const contact of cad.iterTopo(shape,kind)) {
            hold(contact);
            throw new Error(`SubD self-intersection between nonincident patches ${j},${i} (${kind})`);
          }
        }
      } finally { close(); }
    }
  }
  return { method: 'sampled-chart-normals-and-nonincident-occt-sections', normalSamples: faces.length * 81,
    nonIncidentPairs, sectionChecks, globalSelfIntersectionCertified: false };
}
