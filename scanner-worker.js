import { Indicator, PineTS } from './vendor/pinets.min.browser.es.js';

const STEP = { '15': 900, '60': 3600, '240': 14400, D: 86400, W: 604800 };

function toPine(rows, step) {
  return rows.map((b) => ({
    openTime: b.time * 1000,
    closeTime: (b.time + step) * 1000 - 1,
    open: b.open, high: b.high, low: b.low, close: b.close, volume: b.volume || 0,
  }));
}

function weekly(daily) {
  const out = [];
  let cur = null;
  let key = null;
  for (const c of daily) {
    const dt = new Date(c.time * 1000);
    const day = (dt.getUTCDay() + 6) % 7;
    const monday = Date.UTC(dt.getUTCFullYear(), dt.getUTCMonth(), dt.getUTCDate()) - day * 86400000;
    if (key !== monday) {
      if (cur) out.push(cur);
      key = monday;
      cur = { time: c.time, open: c.open, high: c.high, low: c.low, close: c.close, volume: c.volume || 0 };
    } else {
      cur.high = Math.max(cur.high, c.high);
      cur.low = Math.min(cur.low, c.low);
      cur.close = c.close;
      cur.volume += c.volume || 0;
    }
  }
  if (cur) out.push(cur);
  return out;
}

function providerFor(book, tf, step) {
  const iv = { '15': '15m', '60': '1h', '240': '4h', D: '1d' }[tf] || '1h';
  return {
    async getMarketData(_ticker, asked) {
      const norm = String(asked).toUpperCase() === '1D' ? 'D' : String(asked);
      if (norm === tf) return toPine(book[iv] || [], step);
      if ((norm === 'W' || norm === '1W') && book['1d']) return toPine(weekly(book['1d']), 7 * 86400);
      const map = { '15': '15m', '60': '1h', '240': '4h', D: '1d', '15m': '15m', '1h': '1h', '4h': '4h' };
      const key = map[norm];
      if (key && book[key]?.length) return toPine(book[key], STEP[norm] || step);
      throw new Error('Timeframe ' + asked + ' is not loaded for this scan');
    },
  };
}

function hitsOf(plots, lastN) {
  const hits = [];
  for (const [key, plot] of Object.entries(plots || {})) {
    if (key.startsWith('__')) continue;
    const style = String(plot.options?.style || '');
    if (style !== 'shape' && style !== 'char') continue;
    const data = Array.isArray(plot.data) ? plot.data : [];
    const tail = data.slice(-lastN);
    const fired = tail.filter((d) => d.value === true || (typeof d.value === 'number' && d.value !== 0 && Number.isFinite(d.value)));
    if (!fired.length) continue;
    hits.push({
      title: plot.text || plot.title || key,
      count: fired.length,
      last: fired[fired.length - 1].time,
    });
  }
  return hits;
}

self.onmessage = async (event) => {
  const { id, code, tf, step, lastN, books } = event.data;
  const rows = [];
  for (const sym of Object.keys(books)) {
    const book = books[sym];
    const mainIv = { '15': '15m', '60': '1h', '240': '4h', D: '1d' }[tf] || '1h';
    const main = book[mainIv];
    if (!main || main.length < 30) {
      rows.push({ sym, hits: [], error: 'not enough candles' });
      continue;
    }
    try {
      const pine = new PineTS(providerFor(book, tf, step), sym, tf);
      const res = await pine.run(new Indicator(code));
      rows.push({ sym, hits: hitsOf(res.plots, lastN), error: null });
    } catch (err) {
      rows.push({ sym, hits: [], error: String(err && err.message ? err.message : err).slice(0, 180) });
    }
  }
  self.postMessage({ id, rows });
};
