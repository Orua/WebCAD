import {signedVolume} from './precise-volume.js';

const dispose = value => value?.delete?.();

// Pipe-shell cleanup can remove the last seam wire of a complete torus.
// Keep the original analytic surface and parameterization, and give OCCT
// the natural seam edges needed by projection and Boolean classification.
export function restoreTorusFaceSeams(face, oc) {
  if (face.geomType !== 'TORUS') return null;
  const wires = face.wires;
  try { if (wires.length) return null; }
  finally { wires.forEach(dispose); }
  const { uMin, uMax, vMin, vMax } = face.UVBounds;
  const fullTurn = span => Math.abs(span - 2 * Math.PI) < 1e-10;
  if (!fullTurn(uMax - uMin) || !fullTurn(vMax - vMin)) return null;
  const surface = oc.BRep_Tool.Surface(face.wrapped);
  let maker;
  try {
    maker = new oc.BRepBuilderAPI_MakeFace(surface, uMin, uMax, vMin, vMax, 1e-7);
    if (!maker.IsDone()) throw new Error('无法恢复完整环面的周期缝边');
    const rebuilt = maker.Face();
    rebuilt.Orientation(face.wrapped.Orientation());
    return rebuilt;
  } finally { [maker, surface].forEach(dispose); }
}

export function restoreToroidalSolidSeams(shape, cad) {
  const oc = cad.getOC(), owned = [];
  const keep = value => (owned.push(value), value);
  let result;
  try {
    const faces = shape.faces?.map(keep);
    if (!faces?.length || faces.some(face => face.geomType !== 'TORUS')) return null;
    const solids = shape.solids.map(keep);
    if (solids.length !== 1) return null;
    const shells = Array.from(cad.iterTopo(solids[0].wrapped, 'shell'), keep);
    if (shells.length !== faces.length) return null;
    const repaired = [];
    for (const face of faces) {
      const seamFace = restoreTorusFaceSeams(face, oc);
      if (!seamFace) return null;
      repaired.push(keep(seamFace));
    }
    const topology = keep(new oc.BRep_Builder());
    const builder = keep(new oc.BRepBuilderAPI_MakeSolid());
    for (const face of repaired) {
      const shell = keep(new oc.TopoDS_Shell());
      topology.MakeShell(shell);
      topology.Add(shell, face);
      shell.Closed(true);
      builder.Add(shell);
    }
    result = cad.cast(builder.Solid());
    const check = keep(new oc.BRepCheck_Analyzer(result.wrapped, true, false, true));
    const before = signedVolume(shape, oc), after = signedVolume(result, oc);
    if (!check.IsValid() || !Number.isFinite(after) || after <= 0 || Math.abs(after - before) > Math.max(1e-7, before * 1e-9))
      throw new Error('恢复周期缝边后环形实体的拓扑或体积不一致');
    const ready = result;
    result = null;
    return ready;
  } finally { dispose(result); owned.reverse().forEach(dispose); }
}
