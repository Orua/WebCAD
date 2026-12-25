import { cross, dot, scope, sub, unit } from '../../modeling/freeform/exact-input.js';
import { ownNativeBoolean } from '../../modeling/io/native-boolean-lifetime.js';
import { isWasmMemoryError } from '../../modeling/io/display-budget.js';

// Extra operations are bounded separately from the existing Section checks.
// Both near-gap Sections and Common operations consume this allowance.
const extraBudget = 32;
export function coplanarScreen(cad) {
  const oc = cad.getOC(), toleranceMm = oc.Precision.Confusion();
  const stats = { toleranceMm, extraBudget, commonChecks:0, nearGapSections:0 };
  function spend(key, pair) {
    if (stats.commonChecks + stats.nearGapSections >= extraBudget) {
      throw Object.assign(new Error('SubD additional contact check budget exhausted'),
        { overlap:{ ...stats, pair, status:'inconclusive' } });
    }
    stats[key]++;
  }

  // A planar control net bounds the entire nonrational patch in the same
  // thin slab. Coincidence of planes alone never establishes shared area.
  function plane(net) {
    const origin = net[0][0];
    const n = unit(cross(sub(net.at(-1)[0],origin),sub(net[0].at(-1),origin)));
    if (!n) return null;
    const inPlane = p => Math.abs(dot(n,sub(p,origin))) <= toleranceMm;
    if (!net.every(row => row.every(inPlane))) return null;
    const components = n.map(Math.abs);
    return { inPlane, drop:components.indexOf(Math.max(...components)) };
  }

  function check(left, right, pair) {
    spend('commonChecks',pair);
    const start = performance.now(), {hold,close} = scope();
    try {
      const args = hold(new oc.NCollection_List_TopoDS_Shape()), tools = hold(new oc.NCollection_List_TopoDS_Shape());
      args.Append(left.wrapped); tools.Append(right.wrapped);
      const op = ownNativeBoolean(new oc.BRepAlgoAPI_Common(),hold);
      op.SetArguments(args); op.SetTools(tools); op.SetNonDestructive(true);
      op.SetRunParallel(false); op.SetToFillHistory(false);
      op.Build();
      if (!op.IsDone() || op.HasErrors()) throw new Error('SubD coplanar Common failed');
      const result = hold(op.Shape());
      if (result.IsNull()) throw new Error('Missing SubD coplanar Common result');
      let areaMm2 = 0, commonFaces = 0;
      for (const raw of cad.iterTopo(result,'face')) {
        // iterTopo already yields a typed TopoDS_Face. Let the wrapper
        // release that handle when the area measurement finishes.
        const face = new cad.Face(raw);
        try {
          const area = cad.measureArea(face);
          if (!(area > 0 && Number.isFinite(area))) throw new Error('Invalid SubD common face area');
          areaMm2 += area;
          if (!Number.isFinite(areaMm2)) throw new Error('SubD common area overflow');
          commonFaces++;
        } finally { face.delete(); }
      }
      if (commonFaces) {
        throw Object.assign(new Error(`SubD coplanar overlap between patches ${pair.join(',')}: ${areaMm2} mm²`),
          { overlap:{ ...stats, status:'overlap', pair, commonFaces, areaMm2, elapsedMs:performance.now()-start } });
      }
    } catch (error) {
      if (error?.overlap || isWasmMemoryError(error) || error instanceof RangeError || error?.code) throw error;
      throw Object.assign(new Error(error?.message || 'SubD coplanar Common inconclusive'),
        { overlap:{ ...stats, status:'inconclusive', pair, elapsedMs:performance.now()-start } });
    } finally { close(); }
  }
  return { stats, plane, check, spend };
}
