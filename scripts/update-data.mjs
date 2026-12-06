// Refreshes data/{COIN}_{INTERVAL}.json from Hyperliquid's public candle API.
// Usage: node scripts/update-data.mjs            (Node 18+, no dependencies)
import { mkdir, writeFile } from 'node:fs/promises';
const COINS = ['BTC', 'ETH', 'SOL', 'HYPE', 'XRP', 'DOGE'];
const STEPS = { '15m': 900, '1h': 3600, '4h': 14400, '1d': 86400 };
const BARS = 1500;
await mkdir('data', { recursive: true });
const now = Date.now();
let ok = 0, fail = 0;
for (const coin of COINS) {
  for (const [iv, s] of Object.entries(STEPS)) {
    try {
      const r = await fetch('https://api.hyperliquid.xyz/info', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ type: 'candleSnapshot', req: { coin, interval: iv, startTime: now - BARS * s * 1000, endTime: now } }),
      });
      if (!r.ok) throw new Error('HTTP ' + r.status);
      const j = await r.json();
      const rows = j.map(c => [Math.floor(c.t / 1000), +c.o, +c.h, +c.l, +c.c, +c.v]);
      if (rows.length < 80) throw new Error('only ' + rows.length + ' rows');
      await writeFile(`data/${coin}_${iv}.json`, '[\n' + rows.map(x => JSON.stringify(x)).join(',\n') + '\n]');
      ok++;
    } catch (e) { fail++; console.error(coin, iv, e.message); }
  }
}
await writeFile('data/meta.json', JSON.stringify({ generatedAt: new Date().toISOString(), source: 'Hyperliquid candleSnapshot', coins: COINS, intervals: Object.keys(STEPS) }));
console.log(`done: ${ok} ok, ${fail} failed`);
if (ok === 0) process.exit(1);
