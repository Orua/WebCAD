// One process owns a temporary loopback fixture, a fresh browser context, and the MCP test.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { mkdir, readFile, realpath, stat, writeFile } from 'node:fs/promises';
import http from 'node:http';
import { once } from 'node:events';
import { createRequire } from 'node:module';
import path from 'node:path';
import { setTimeout } from 'node:timers/promises';
import { createMCPBridge, localRequestAllowed } from './mcp-bridge.mjs';

const require = createRequire(import.meta.url);
function setting(name) {
  const value = process.env[name];
  if (!value) throw new Error(`Set ${name} before running the M1 fixture.`);
  return path.resolve(value);
}
const root = await realpath(setting('WEBCAD_TEST_DIST'));
const output = setting('WEBCAD_TEST_OUTPUT');
const index = await readFile(path.join(root, 'index.html'));
const playwright = require(process.env.WEBCAD_PLAYWRIGHT_MODULE || 'playwright');
const mime = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.mjs': 'text/javascript',
  '.css': 'text/css', '.json': 'application/json', '.wasm': 'application/wasm',
  '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.woff2': 'font/woff2',
};
await mkdir(output, { recursive: true });
const evidence = {
  status: 'started', fixture: 'process-owned loopback', indexSha256: createHash('sha256').update(index).digest('hex'),
  messages: [], types: {},
};

let bridge, browser;
async function serve(req, res) {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Cache-Control', 'no-store');
  if (!localRequestAllowed(req)) { res.writeHead(403).end('Local Host/Origin required'); return; }
  const url = new URL(req.url ?? '/', fixtureUrl);
  if (url.pathname === '/mcp') { await bridge.handle(req, res); return; }
  if (!['GET', 'HEAD'].includes(req.method)) { res.writeHead(405).end(); return; }

  const pathname = decodeURIComponent(url.pathname);
  if (/[\\:\0]/.test(pathname) || pathname.split('/').some(part => part === '..')) { res.writeHead(403).end(); return; }
  const candidate = await realpath(path.join(root, pathname === '/' ? 'index.html' : pathname));
  const relative = path.relative(root, candidate);
  if (!relative || relative.startsWith('..' + path.sep) || path.isAbsolute(relative)) { res.writeHead(403).end(); return; }
  const file = await stat(candidate);
  if (!file.isFile()) { res.writeHead(404).end(); return; }

  const type = path.extname(candidate).toLowerCase();
  evidence.types[type] = (evidence.types[type] ?? 0) + 1;
  res.writeHead(200, { 'Content-Type': mime[type] ?? 'application/octet-stream', 'Content-Length': file.size });
  if (req.method === 'HEAD') { res.end(); return; }
  const stream = createReadStream(candidate);
  stream.on('error', () => res.destroy());
  stream.pipe(res);
}

let fixtureUrl;
const server = http.createServer((req, res) => {
  void serve(req, res).catch(() => { if (res.headersSent) res.destroy(); else res.writeHead(404).end(); });
});
try {
  bridge = createMCPBridge(server, { artifactRoot: path.join(output, 'fixture-artifacts') });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  fixtureUrl = `http://127.0.0.1:${server.address().port}`;
  evidence.network = { bind: '127.0.0.1', port: server.address().port, dynamic: true };

  const executablePath = process.env.WEBCAD_TEST_BROWSER_EXECUTABLE;
  browser = await playwright.chromium.launch({ headless: true, ...(executablePath ? { executablePath } : {}) });
  evidence.chromium = browser.version();
  const context = await browser.newContext({ serviceWorkers: 'block' });
  await context.route('**/*', route => {
    const origin = new URL(route.request().url()).origin;
    return origin === fixtureUrl ? route.continue() : route.abort();
  });
  const page = await context.newPage();
  page.on('pageerror', error => evidence.messages.push(`browser: ${error.message}`));
  page.on('console', message => {
    if (message.type() === 'error') evidence.messages.push(message.text());
  });
  await page.goto(`${fixtureUrl}/?agent=1`, { waitUntil: 'domcontentloaded' });
  const deadline = Date.now() + 45_000;
  for (;;) {
    assert.ok(bridge.sessions.size <= 1, 'More than one browser connected to the test fixture');
    const session = [...bridge.sessions.values()][0];
    if (session?.state?.kernelReady && !session.state.busy) {
      assert.deepEqual(session.state.features, []);
      assert.deepEqual(session.state.bodies, []);
      evidence.initialSession = { sessionId: session.sessionId, documentInstanceId: session.state.documentInstanceId,
        kernelReady: true, featureCount: 0, bodyCount: 0 };
      break;
    }
    if (Date.now() >= deadline) throw new Error('The integrated page did not register one ready WASM session.');
    await setTimeout(200);
  }
  process.env.WEBCAD_TEST_URL = `${fixtureUrl}/mcp`;
  await import('../tests/m1-e2e.mjs');
  evidence.status = 'pass';
} catch (error) {
  evidence.status = 'failed';
  evidence.error = error.message;
  throw error;
} finally {
  try {
    await browser?.close();
  } finally {
    try {
      await bridge?.close();
    } finally {
      if (server.listening) {
        const closed = once(server, 'close');
        server.close();
        server.closeAllConnections();
        await closed;
      }
      evidence.listenerClosed = !server.listening;
      await writeFile(path.join(output, 'm1-fixture.json'), JSON.stringify(evidence, null, 2));
    }
  }
}