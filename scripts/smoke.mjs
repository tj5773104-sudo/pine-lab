import { createServer } from 'node:http';
import { existsSync, readFileSync } from 'node:fs';
import { extname, join, normalize } from 'node:path';
import { gzipSync } from 'node:zlib';
import { chromium } from 'playwright-core';

const root = process.cwd();
const types = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.txt': 'text/plain; charset=utf-8',
};

const server = createServer((req, res) => {
  const url = new URL(req.url, 'http://127.0.0.1');
  const rel = decodeURIComponent(url.pathname).replace(/^\/+/, '') || 'index.html';
  const path = normalize(join(root, rel));
  if (!path.startsWith(root) || !existsSync(path)) {
    res.writeHead(404);
    res.end('not found');
    return;
  }
  const body = readFileSync(path);
  const ext = extname(path);
  const headers = { 'Content-Type': types[ext] || 'application/octet-stream', 'Cache-Control': 'no-cache' };
  const gzip = String(req.headers['accept-encoding'] || '').includes('gzip') && body.length > 800 && ext !== '.png' && ext !== '.ico';
  const out = gzip ? gzipSync(body) : body;
  if (gzip) headers['Content-Encoding'] = 'gzip';
  res.writeHead(200, headers);
  res.end(out);
});

await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
const port = server.address().port;
const base = 'http://127.0.0.1:' + port + '/';
const chrome = process.env.CHROME_PATH || '/usr/bin/google-chrome';
const browser = await chromium.launch({
  executablePath: chrome,
  args: ['--no-sandbox', '--disable-dev-shm-usage'],
});

const failures = [];
function expect(cond, message) {
  if (!cond) failures.push(message);
}

try {
  const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
  const errors = [];
  page.on('pageerror', (err) => errors.push(err.message));
  page.on('console', (msg) => { if (msg.type() === 'error') errors.push(msg.text()); });
  await page.goto(base, { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => document.querySelector('#chartbox')?.dataset.status === 'ok', null, { timeout: 20000 });
  expect(errors.length === 0, 'console errors on load: ' + errors.join(' | '));
  expect((await page.locator('#eng').innerText()).includes('PineTS'), 'engine did not become ready');

  const cases = [
    ['EMA cross + RSI (overlay)', (ds) => Number(ds.plots) >= 2 && Number(ds.markers) > 0 && Number(ds.backgrounds) > 0, 'EMA did not draw lines, arrows and a background'],
    ['RSI with levels', (ds) => Number(ds.panes) >= 2 && Number(ds.plots) >= 4, 'RSI did not draw a lower pane with levels'],
    ['Trap Radar: stop pools', (ds) => Number(ds.boxes) > 0 && Number(ds.markers) > 0, 'Trap Radar did not draw zones and arrows'],
    ['Trap Radar: 70 IQ meter', (ds) => Number(ds.panes) >= 2 && Number(ds.plots) >= 4, '70 IQ meter did not draw columns and levels'],
  ];
  for (const [label, check, message] of cases) {
    const before = await page.locator('#con').innerText();
    await page.selectOption('#ex', { label });
    await page.waitForFunction((prev) => {
      const line = document.querySelector('#con').innerText.split('\n')[0];
      return document.querySelector('#con').innerText !== prev && /Ran OK|Line |Error/.test(line);
    }, before, { timeout: 20000 });
    const ds = await page.evaluate(() => ({ ...document.querySelector('#chartbox').dataset }));
    expect(ds.status === 'ok' && check(ds), message + ' ' + JSON.stringify(ds));
  }
  expect(errors.length === 0, 'console errors after examples: ' + errors.join(' | '));
} finally {
  await browser.close();
  server.close();
}

if (failures.length) {
  console.error(failures.join('\n'));
  process.exit(1);
}
console.log('smoke ok: four examples drew on ' + base);
