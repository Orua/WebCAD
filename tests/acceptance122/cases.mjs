export function recipes(cards) {
  const examples = Object.fromEntries(cards.map((c) => [c.id, c.minimalExample]));
  const op = (name, params = {}, ...refs) => ({
    op: name,
    params: { ...examples[name]?.params, ...params },
    refs,
  });
  const box = op('box', { width: 40, depth: 30, height: 10 }),
    cyl = op('cylinder', { radius: 5, height: 14 }),
    small = op('box', { width: 8, depth: 6, height: 4 });
  const bend = (x = 0, z = 0) =>
    op('fittedSurface', {
      points: [0, 5, 10].map((y) => [0, 5, 10].map((t) => [x + t, y, z + (t * y) / 100])),
    });
  const shift = (b, x, y = 0, z = 0) => op('transform', { x, y, z }, b);
  const curve = (...points) => ({
    op: 'spatialSpline',
    params: { points, closed: false, method: 'interpolate' },
    refs: [],
  });
  const seg = (a, b) =>
    curve(
      a,
      a.map((v, i) => (v + b[i]) / 2),
      b,
    );
  const lx = seg([0, 0, 0], [10, 0, 0]),
    ly = seg([0, 0, 0], [0, 10, 0]),
    lz = seg([0, 0, 0], [0, 0, 12]);
  const a = op('sketchProfile');
  // Only reviewed fixtures may use the tool example unchanged. New cards must
  // acquire a fixture explicitly, even if they happen to take zero references.
  const cases = {};
  const register = (recipe) => {
    if (Object.hasOwn(cases, recipe.op)) throw Error('Duplicate fixture: ' + recipe.op);
    cases[recipe.op] = recipe;
  };
  const put = (id, ...args) => register(op(id, ...args));
  for (const id of [
    'advancedLoft', 'arcProfile', 'box', 'coil', 'cone', 'curveSweep', 'cylinder', 'ellipsoid',
    'extrude', 'fittedSurface', 'guidedLoft', 'helix', 'loft', 'meshHeightfieldRelief',
    'meshReliefPlate', 'revolve', 'scultaPart', 'sketchProfile', 'spatialSpline', 'sphere',
    'subdBody', 'surfaceFill', 'sweep', 'torus', 'vectorProfile',
  ]) put(id, {});
  for (const id of [
    'copy', 'draftByPlane', 'draftFaces', 'extendCurve', 'extractFaces', 'extractShell',
    'extractSolid', 'faceBoundary', 'faceExtrude', 'holeWizard', 'offsetSolid', 'offsetSurface',
    'planeSection', 'remove', 'shell', 'split', 'transform',
  ]) put(id, {}, box);
  for (const id of ['union', 'cut', 'intersect', 'groupedCut']) put(id, {}, box, cyl);
  put('meshBoolean', {}, box, shift(cyl, 18));
  for (const id of ['linearPattern', 'circularPattern', 'mirror']) put(id, {}, shift(small, 12));
  // 12 mm pitch leaves the five 8 × 6 × 4 seeds disjoint, including at the turn.
  put('pathPattern', {
    count: 5, closed: false, orientation: 'fixed', outputMode: 'compound',
    segments: [
      { type: 'line', points: [[0, 0, 0], [24, 0, 0]] },
      { type: 'line', points: [[24, 0, 0], [24, 24, 0]] },
    ],
  }, small);
  for (const id of ['outerTurn', 'innerTurn']) put(id, { faceId: 1 }, cyl);
  for (const id of ['tap', 'faceGroove', 'badge']) put(id, { faceId: 5 }, box);
  for (const id of ['autoRound', 'fillet', 'chamfer', 'round', 'boundedFillet', 'rounding'])
    put(id, {}, box);
  for (const id of ['curvedLogo', 'thread', 'reflectLines', 'waterlines']) put(id, {}, op('cylinder'));
  for (const id of ['profileOffset', 'profileExtrude', 'referenceExtrude']) put(id, {}, a);
  for (const id of ['profileLoft', 'referenceLoft']) put(id, {}, a, shift(a, 0, 0, 10));
  put('profileRevolve', { axisPoint: [-15, 0, 0] }, a);
  put('profileSweep', {}, a, lz);
  put(
    'multiBoss',
    {
      points: [
        [-10, 0, 10],
        [10, 0, 10],
      ],
    },
    box,
  );
  put(
    'multiHole',
    {
      points: [
        [-10, -5, 10],
        [10, -5, 10],
        [-10, 5, 10],
        [10, 5, 10],
      ],
    },
    box,
  );
  put(
    'multiPocket',
    {
      pockets: [
        { x: -10, y: 0, z: 10, width: 6, height: 4 },
        { x: 10, y: 0, z: 10, width: 6, height: 4, cornerRadius: 0.5 },
      ],
    },
    box,
  );
  put('hole', { z: 10 }, box);
  put('slot', { x: 0, y: 0, z: 10 }, box);
  put('bumpSet', {}, small);

  put('surfaceTrim', {}, bend(), op('box', { width: 10, depth: 10, height: 4 }));
  put('sewFaces', { makeSolid: true }, op('extractFaces', { faceIds: [0, 1, 2, 3, 4, 5] }, box));
  for (const id of ['isoCurve', 'curveOnSurface', 'thickenFace', 'splitSurface']) put(id, {}, bend());
  put('gordonSurface', {}, lx, shift(lx, 0, 10), ly, shift(ly, 10));
  put('joinCurves', {}, lx, shift(ly, 10));
  put(
    'joinSurfaces',
    {},
    op('extractFaces', { faceIds: [0] }, box),
    op('extractFaces', { faceIds: [2] }, box),
  );

  put('wrapCurveOnFace', {}, bend(), lx);
  put('projectCurveOnFace', { curves: [{ refIndex: 1, edgeId: 0 }] }, bend(), seg([1, 2, 3], [8, 8, 3]));
  put('blendCurve', {}, lx, shift(ly, 15, 5));
  put(
    'blendSolid',
    { a: { refIndex: 0, faceId: 5 }, b: { refIndex: 1, faceId: 4 } },
    small,
    shift(small, 0, 0, 10),
  );
  put('mixedCurve', {}, lx, seg([0, 0, 1], [10, 0, 5]));
  put('deform', { axis: 'x', kind: 'bend', rangeMm: [-20, 20], center: [0, 0, 5], angleDeg: 15 }, box);
  put('relief', { faceId: 5 }, box);
  put('quickModel', {
    kind: 'rectBuckle',
    section: 'round',
    sectionSize: 3,
    sectionRadius: 0.3,
    sectionChamfer: 0.6,
    gapWidth: 0,
    innerWidth: 28,
    innerHeight: 20,
    innerRadius: 3,
  });
  const exact = (op, params, ...refs) => ({ op, params, refs });
  put('faceHole', { point: [5, 5, 10], faceId: 5 }, box);
  put('logo', { point: [5, 5, 10], faceId: 5 }, box);
  put('flattenFace', {}, cyl);
  put(
    'projectedGroove',
    {
      pointsMm: Array.from({ length: 9 }, (_, i) => {
        const t = ((i + 1) * Math.PI) / 20;
        return [10 * Math.cos(t), 10 * Math.sin(t), 10];
      }),
    },
    op('cylinder'),
  );
  put('smoothTransition', { faceIds: [0, 2] }, box);
  put('replaceSurfacePatch', {}, box, op('extractFaces', { faceIds: [0] }, box));
  register(exact(
    'patchOpening',
    { mode: 'polygon', boundary: [1, 5, 9, 11].map((edgeId) => ({ sourceIndex: 0, edgeId })) },
    box,
  ));
  const source = {
    profileVersion: 1,
    output: 'wire',
    entities: [
      { id: 'a', type: 'line', startMm: [0, 0], endMm: [20, 0] },
      { id: 'b', type: 'line', startMm: [20, 0], endMm: [20, 10] },
      { id: 'c', type: 'line', startMm: [20, 10], endMm: [0, 10] },
      { id: 'd', type: 'line', startMm: [0, 10], endMm: [0, 0.02] },
    ],
    loops: [],
    chains: [
      { id: 'outline', edges: ['a', 'b', 'c', 'd'].map((entityId) => ({ entityId, reversed: false })) },
    ],
    regions: [],
  };
  put('profileRepair', {}, exact('sketchProfile', source));
  put(
    'profileConstraints',
    { constraints: [{ type: 'diameter', entityId: 'circle-1', diameterMm: 22 }] },
    a,
  );
  put(
    'rodJunction',
    { faceIds: [2, 4], radiusMm: 1.2 },
    op('quickModel', {
      kind: 'sliderBuckle',
      section: 'round',
      sectionSize: 4,
      barDiameter: 4,
      innerWidth: 42,
      innerHeight: 22,
      innerRadius: 0.5,
      barOffset: 0,
      gapWidth: 0,
      jointStyle: 'intersection',
    }),
  );
  put(
    'rotationSweep',
    { radialScale: true },
    curve([5, 0, 0], [3, 4, 0], [0, 5, 0]),
    seg([5, 0, 0], [5, 0, 3]),
  );
  put(
    'slopeContinue',
    {
      output: 'surface',
      seamAnchorMm: [0, -2, 2],
      descentDirectionMm: [0, 1, -0.35],
      neighborAnchorMm: [0, 2, 0],
      sectionLengthMm: 2,
      maxAnchorDistanceMm: 0.05,
    },
    op('box', { width: 8, depth: 4, height: 2 }),
  );
  put(
    'roundEnd',
    { axis: 'Z', profileAxis: 'X', direction: 1, edgeIds: [0], depthMm: 2 },
    op('cylinder', { radius: 2, height: 12 }),
  );
  put('splitCurve', {}, lx);
  put(
    'variableBridge',
    { edgeA: { refIndex: 0, edgeId: 2 }, edgeB: { refIndex: 1, edgeId: 0 } },
    bend(),
    bend(16),
  );
  put(
    'surfaceBridge',
    {
      a: { refIndex: 0, edgeId: 2, faceId: 0, continuity: 'G1' },
      b: { refIndex: 1, edgeId: 0, faceId: 0, continuity: 'G1' },
      pairing: 'direct',
    },
    bend(),
    bend(16),
  );
  put(
    'raisedSpan',
    {
      stations: [
        [-5, 0, 2.6, 1.2, 1],
        [-4.05, 0.32, 3.6, 1.38, 1.03],
        [-3, 0.7, 4.45, 1.55, 1.1],
        [-2.1, 0.7, 5, 1.5, 1.05],
        [-1.3, 0.72, 5.2, 1.32, 0.9],
      ].map((a) => ({ centerMm: a.slice(0, 3), widthMm: a[3], thicknessMm: a[4] })),
      rootLengthMm: 0.68,
      tipLengthMm: 0.68,
      root: {
        sourceIndex: 0,
        zone: { minMm: [-6.4, -1.3, 1.4], maxMm: [-3.7, 1.7, 3.55] },
        minOverlapMm3: 0.15,
        maxOverlapMm3: 6,
      },
      coverage: [{ sourceIndex: 1, xyMm: [-1.55, 0.65], minGapMm: 0.1, maxGapMm: 2.2 }],
    },
    shift(op('sphere', { radius: 1.5 }), -5, 0, 1.6),
    shift(op('sphere', { radius: 2.5 }), 0, 0, 2),
  );
  const file = (file) => ({ op: 'import', file, params: {}, refs: [] });
  register(file('box.step'));
  put('refineShape', {}, file('split-stock.step'));
  put(
    'meshReconstruct',
    { deviationToleranceMm: 0.02, strictDeviation: true, components: [0] },
    file('stock.stl'),
  );
  put(
    'meshReliefEdit',
    { support: { originMm: [0, 0, 0], xAxis: [1, 0, 0], normal: [0, 0, 1] } },
    op('meshReliefPlate'),
  );
  put(
    'networkSurface',
    {
      uEdges: [0, 1].map((refIndex) => ({ refIndex, edgeId: 0 })),
      vEdges: [2, 3].map((refIndex) => ({ refIndex, edgeId: 0 })),
    },
    lx,
    shift(lx, 0, 10),
    ly,
    shift(ly, 10),
  );

  const grid = Array.from({ length: 7 }, (_, j) =>
    Array.from({ length: 7 }, (_, i) => [2 * i, 2 * j, 0.04 * i * i + 0.09 * Math.sin(j)]),
  );
  put(
    'surfaceSculpt',
    { scope: { kind: 'point', pointMm: [6, 6, 0.3727] }, amountMm: 0.35, influenceMm: 4 },
    op('fittedSurface', { points: grid, tolerance: 0.001 }),
  );
  put(
    'surfaceFairing',
    { field: { ...examples.surfaceFairing.params.field, minMm: [-5, -5, 9.5], maxMm: [5, 5, 11.5] } },
    file('relief.step'),
  );
  put(
    'reliefShoulder',
    { faceId: 4, point: [0, 50.2525, 7] },
    { op: 'open', file: 'source.webcad', refs: [] },
  );
  register(exact('jsWorkbenchSolid', {
    source:
      "defineWorkbench({apiVersion:1,fields(){return []},build(v,cad){cad.output({key:'main',shape:cad.model('cylinder',{center:[0,0,0],direction:[0,0,1],radius:4,height:7})});}});",
  }));
  put('group', {}, box, shift(cyl, 32));
  // Preserve the existing registry traversal order while detecting missing
  // and obsolete declarations before any page or output directory is touched.
  if (cards.length !== Object.keys(examples).length) throw Error('Duplicate operation ID');
  for (const {id} of cards)
    if (!Object.hasOwn(cases, id)) throw Error('Missing fixture: ' + id);
  for (const id of Object.keys(cases))
    if (!Object.hasOwn(examples, id)) throw Error('Unexpected fixture: ' + id);
  return Object.fromEntries(cards.map(({id}) => [id, cases[id]]));
}
