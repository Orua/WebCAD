import * as cad from 'replicad';

// CSS colors are sRGB. OCCT stores linear RGB and STEPConstruct_Styles writes sRGB.
// Replicad's hex assembly colors enter OCCT as linear bytes, so assign precise
// linear floats before writing instead of quantizing a second hex color.
const linear = value => value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;

// OCCT can reconstruct the complement of a spherical trim when its loop
// starts by going up and back along one of two pole seams. Rotate the
// cyclic list to start on an ordinary edge after the second seam. Never
// reverse the wire or rewrite source assets, coordinates, names or colors.
export function stabilizeSphereLoops(bytes) {
  // One code unit per input byte keeps offsets valid even for non-ASCII names.
  const text = new TextDecoder('latin1').decode(bytes);
  if (!text.includes('SPHERICAL_SURFACE') || !text.includes('SEAM_CURVE')) return bytes;
  const spheres = new Set(), faces = new Map(), bounds = new Map(), loops = new Map();
  // Match the empty-name Part 21 records emitted by OCCT. Skip quoted
  // strings and comments so embedded STEP-looking text stays opaque.
  const records = /'(?:[^']|'')*'|\/\*[\s\S]*?\*\/|(#\d+)\s*=\s*(SPHERICAL_SURFACE|ADVANCED_FACE|FACE_(?:OUTER_)?BOUND|EDGE_LOOP)\s*\(\s*'',\s*([#\d,.TF()\s]+)\);/g;
  for (const match of text.matchAll(records)) {
    const [,id,type,args] = match;
    if (!id) continue;
    if (type === 'SPHERICAL_SURFACE') spheres.add(id);
    else if (type === 'ADVANCED_FACE') {
      const refs = args.match(/#\d+/g);
      if (refs?.length === 2) faces.set(refs[0],refs[1]);
    } else if (type === 'EDGE_LOOP') {
      if (/^\(#\d+(?:,\s*#\d+){5,}\)$/.test(args))
        loops.set(id,{args,offset:match.index + match[0].length - 2 - args.length});
    } else bounds.set(id,args.split(',')[0]);
  }
  const targets = [], edges = new Map();
  for (const [bound,surface] of faces) {
    const loop = loops.get(bounds.get(bound));
    if (!spheres.has(surface) || !loop) continue;
    const refs = loop.args.match(/#\d+/g);
    for (const ref of refs) edges.set(ref,null);
    targets.push({...loop,refs});
  }
  if (!targets.length) return bytes;
  const oriented = /'(?:[^']|'')*'|\/\*[\s\S]*?\*\/|(#\d+)\s*=\s*ORIENTED_EDGE\('',\*,\*,(#\d+),\.([TF])\.\);/g;
  for (const [,id,edge,sense] of text.matchAll(oriented))
    if (edges.has(id)) edges.set(id,{edge,sense});
  let result = bytes;
  for (const {args,offset,refs} of targets) {
    const path = refs.map(ref => edges.get(ref));
    if (path.some(edge => !edge)) continue;
    const paired = i => path[i].edge === path[i+1].edge && path[i].sense !== path[i+1].sense;
    if (!paired(0)) continue;
    const second = path.findIndex((edge,i) => i > 1 && i+2 < path.length &&
      edge.edge !== path[0].edge && paired(i));
    if (second < 0) continue;
    const start = second + 2;
    if (path.filter(e => e.edge === path[start].edge).length !== 1) continue;
    const rotated = [...refs.slice(start), ...refs.slice(0,start)].join(',');
    if (result === bytes) result = new Uint8Array(bytes);
    result.set(new TextEncoder().encode(rotated.padEnd(args.length-2)),offset+1);
  }
  return result;
}

export function exportColoredSTEP(configs, oc) {
  const owned = [], hold = value => { owned.push(value); return value; };
  const filename = '/webcad-export.step';
  try {
    const assembly = hold(cad.createAssembly(configs));
    const main = hold(assembly.wrapped.Main());
    const shapes = hold(oc.XCAFDoc_DocumentTool.ShapeTool(main));
    const colors = hold(oc.XCAFDoc_DocumentTool.ColorTool(main));
    for (const {shape, color} of configs) {
      const label = hold(shapes.FindShape(shape.wrapped, true));
      const rgb = [1,3,5].map(index => linear(parseInt(color.slice(index, index + 2), 16) / 255));
      const rgba = hold(new oc.Quantity_ColorRGBA(...rgb, 1));
      colors.SetColor(label, rgba, oc.XCAFDoc_ColorType.XCAFDoc_ColorSurf);
    }
    hold(new oc.STEPCAFControl_Writer());
    oc.Interface_Static.SetCVal('xstep.cascade.unit', 'MM');
    oc.Interface_Static.SetCVal('write.step.unit', 'MM');
    const session = hold(new oc.XSControl_WorkSession());
    const writer = hold(new oc.STEPCAFControl_Writer(session, false));
    writer.SetColorMode(true); writer.SetNameMode(true); writer.SetLayerMode(true);
    oc.Interface_Static.SetIVal('write.surfacecurve.mode', 1);
    oc.Interface_Static.SetIVal('write.precision.mode', 0);
    oc.Interface_Static.SetIVal('write.step.assembly', 2);
    oc.Interface_Static.SetIVal('write.step.schema', 5);
    if (!writer.Perform(assembly.wrapped, filename, hold(new oc.Message_ProgressRange()))) throw new Error('STEP 导出失败');
    return stabilizeSphereLoops(new Uint8Array(oc.FS.readFile(filename)));
  } finally {
    try { oc.FS.unlink(filename); } catch { /* A failed writer may not create a file. */ }
    owned.reverse().forEach(value => { try { value.delete(); } catch { /* Release the remaining owned handles. */ } });
  }
}
