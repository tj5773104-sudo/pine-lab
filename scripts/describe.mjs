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
const SCRIPT = `//@version=6
indicator("Described EMA", overlay=true)
plot(ta.ema(close, 9), "Fast", color.orange, 2)
plot(ta.ema(close, 21), "Slow", color.aqua, 2)
`;
const DESCRIPTION = 'RSI divergence with buy and sell arrows';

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
const chrome = process.env.CHROME_PATH || '/usr/bin/google-chrome';
const browser = await chromium.launch({
  executablePath: chrome,
  args: ['--no-sandbox', '--disable-dev-shm-usage'],
});

let failed = '';
try {
  const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
  const errors = [];
  let calls = 0;
  page.on('pageerror', (err) => errors.push(err.message));
  page.on('console', (msg) => { if (msg.type() === 'error') errors.push(msg.text()); });
  await page.route('**/api/generate', async (route) => {
    calls += 1;
    const payload = route.request().postDataJSON();
    if (!payload || payload.description !== DESCRIPTION) {
      await route.fulfill({ status: 400, contentType: 'application/json', body: JSON.stringify({ error: 'unexpected description' }) });
      return;
    }
    if (route.request().headers()['x-user-key']) {
      await route.fulfill({ status: 400, contentType: 'application/json', body: JSON.stringify({ error: 'own key was sent' }) });
      return;
    }
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ script: SCRIPT }),
    });
  });
  await page.goto('http://127.0.0.1:' + port + '/', { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => document.querySelector('#chartbox')?.dataset.status === 'ok', null, { timeout: 20000 });
  await page.fill('#describe', DESCRIPTION);
  await page.click('#describe-go');
  await page.waitForFunction(() => /On the chart/.test(document.querySelector('#describe-status').textContent || ''), null, { timeout: 20000 });
  const result = await page.evaluate((description) => {
    const saved = JSON.parse(localStorage.getItem('pinelab.scripts') || '{}');
    return {
      code: document.querySelector('#code').value,
      name: document.querySelector('#sname').value,
      stored: saved[description] || '',
      status: document.querySelector('#chartbox').dataset.status,
      plots: Number(document.querySelector('#chartbox').dataset.plots),
      note: document.querySelector('#describe-box').innerText,
    };
  }, DESCRIPTION);
  if (calls !== 1) failed = 'expected 1 generate call, got ' + calls;
  else if (!result.code.includes('indicator("Described EMA"')) failed = 'editor did not receive the script';
  else if (result.name !== DESCRIPTION) failed = 'save name was ' + result.name;
  else if (!result.stored.includes('Described EMA')) failed = 'script was not saved';
  else if (result.status !== 'ok' || result.plots < 1) failed = 'chart did not draw ' + JSON.stringify(result);
  else if (!/can be wrong/i.test(result.note)) failed = 'missing honesty note';
  else if (errors.length) failed = 'console errors: ' + errors.join(' | ');
  await page.locator('#describe-box').scrollIntoViewIfNeeded();
  await page.screenshot({ path: '/opt/cursor/artifacts/describe-mobile.png' });
} catch (err) {
  failed = err && err.message ? err.message : String(err);
} finally {
  await browser.close();
  server.close();
}

if (failed) {
  console.error(failed);
  process.exit(1);
}
console.log('describe ok');
