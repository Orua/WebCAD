import { pathToFileURL } from 'node:url';
import fs from 'node:fs';
const root = process.cwd(),
  mod = (p) => import(pathToFileURL(root + '/' + p));
const { CadKernel } = await mod('src/cad-kernel.js');
const init = (await mod('vendor/replicad-opencascadejs/dist/replicad_single.js')).default;
const oc = await init({
  wasmBinary: fs.readFileSync(root + '/vendor/replicad-opencascadejs/dist/replicad_single.wasm'),
});
const engine = new CadKernel(oc),
  q = process.argv[2] + '/',
  src = new Uint8Array(fs.readFileSync(q + 'step/subdBody.step'));
const out = { root, samples: [], phases: {}, node: process.version };
const sample = (stage, i) => {
  let m = process.memoryUsage();
  out.samples.push([stage, i, oc.wasmMemory.buffer.byteLength, m.rss, m.heapUsed, m.arrayBuffers]);
};
const doc = {
  version: 2,
  features: [
    { id: 'box', op: 'box', params: { width: 40, depth: 30, height: 10 }, refs: [] },
    { id: 'f', op: 'fillet', params: { edgeIds: [0], radius: 1 }, refs: ['box'] },
  ],
  imports: {},
};
const job = async (name, n, task) => {
  const times = [];
  sample(name, 0);
  for (let i = 1; i <= n; i++) {
    let t = performance.now();
    await task(i);
    times.push(performance.now() - t);
    if (i % 10 === 0) sample(name, i);
  }
  out.phases[name] = {
    total: times.reduce((a, b) => a + b, 0),
    median: times.sort((a, b) => a - b)[Math.floor(n / 2)],
  };
  console.log(name, out.phases[name], out.samples.at(-1));
};
try {
  await job('fillet', 60, async (i) => {
    doc.features[1].params.radius = 0.5 + 0.01 * i;
    await engine.rebuild(doc);
  });
  await job('step', 200, async (i) => {
    const f = await engine.export('step', ['f']);
    if (f.data.length < 4000) throw Error('empty');
  });
  await job('import', 60, async (i) => {
    engine.binaryAssets = { input: src };
    const shape = await engine.loadImport(
      { stock: { format: 'step', assetHash: 'input' } },
      'stock',
      'model',
    );
    shape.delete();
  });
} finally {
  engine.dispose();
  out.rssMaxKiB = process.resourceUsage().maxRSS;
  fs.writeFileSync(q + process.argv[3] + '.json', JSON.stringify(out, null, 2));
}
