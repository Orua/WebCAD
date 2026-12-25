// Run a repository-owned Playwright suite with an isolated temporary browser profile.
import fs from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const suite = process.argv[2];
const supported = ['page-api-browser','page-products-browser','page-ui-browser','page-parameters-browser','page-boundaries-browser','trial-browser'];
if (!supported.includes(suite)) throw new Error('Unknown browser suite');
const { chromium } = await import(pathToFileURL(path.resolve(process.env.WEBCAD_PLAYWRIGHT_MODULE)).href);
const output = path.resolve(process.env.WEBCAD_TEST_OUTPUT || 'agent/temp/browser-tests');
await fs.mkdir(output, { recursive: true });
process.env.WEBCAD_TEST_OUTPUT = output;
const source = await fs.readFile(new URL('../tests/' + suite + '.js', import.meta.url), 'utf8');
const suiteModule = 'data:text/javascript;base64,' + Buffer.from('export default ' + source + '\n//# sourceURL=' + new URL('../tests/' + suite + '.js', import.meta.url).href).toString('base64');
const run = (await import(suiteModule)).default;
const browser = await chromium.launch({headless:true});
try {
  const result = await run(await browser.newPage());
  await fs.writeFile(path.join(output, suite + '.json'), JSON.stringify(result));
  console.log('PASS', suite);
} finally {
  await browser.close();
}
