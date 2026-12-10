import { backtest, gridSummary, DEFAULTS } from './traplab.js';

const $ = (id) => document.getElementById(id);
const LW = window.LightweightCharts;

function log(message, cls) {
  const row = document.createElement('div');
  if (cls) row.className = cls;
  row.textContent = new Date().toISOString().slice(11, 19) + '  ' + message;
  $('con').prepend(row);
}

const state = {
  data: [],
  step: 3600,
  sym: 'BTC',
  iv: '1h',
  tf: '60',
  bundle: {},
  bundleVia: {},
  kind: 'demo',
  inputOverrides: {},
  crowd: { funding: [], oi: null, fundingNow: null, mark: null, book: null, showFunding: false, showBook: false, blend: false },
  hasRun: false,
  indSeries: [],
  markerHandles: [],
  candleMarkers: null,
  draw: { boxes: [], lines: [], labels: [], bg: [], tables: [] },
  lastSig: '',
  dataSeq: 0,
  runSeq: 0,
  pine: null,
};

const STEP_OF = { '15m': 900, '1h': 3600, '4h': 14400, '1d': 86400 };
const TF_OF = { '15m': '15', '1h': '60', '4h': '240', '1d': 'D' };
const IV_OF_TF = { '15': '15m', '60': '1h', '240': '4h', D: '1d', '1D': '1d' };

function stepOf(iv) { return STEP_OF[iv] || 3600; }
function tfOf(iv) { return TF_OF[iv] || '60'; }

function normTf(tf) {
  const t = String(tf || '').trim();
  const up = t.toUpperCase();
  if (up === 'D' || up === '1D' || up === '1440') return 'D';
  if (up === 'W' || up === '1W') return 'W';
  if (up === '1H' || t === '60') return '60';
  if (up === '4H' || t === '240') return '240';
  if (t === '15' || up === '15M') return '15';
  return t;
}

function tfFromStep(step) {
  if (step >= 86400 * 6) return 'W';
  if (step >= 86400 * 0.9) return 'D';
  const known = Object.entries(STEP_OF).find(([, s]) => Math.abs(s - step) < 2);
  if (known) return tfOf(known[0]);
  return String(Math.max(1, Math.round(step / 60)));
}

function inferStep(rows) {
  if (!rows || rows.length < 2) return 3600;
  const diffs = [];
  for (let i = 1; i < Math.min(rows.length, 80); i++) diffs.push(rows[i].time - rows[i - 1].time);
  diffs.sort((a, b) => a - b);
  return diffs[Math.floor(diffs.length / 2)] || 3600;
}

function priceFormat(price) {
  const a = Math.abs(Number(price) || 0);
  const precision = a >= 100 ? 2 : a >= 1 ? 4 : a >= 0.01 ? 5 : 8;
  return { type: 'price', precision, minMove: Number((10 ** -precision).toFixed(precision)) };
}

function cssColor(c) {
  if (typeof c !== 'string' || !c || c === 'na' || c === 'NaN') return null;
  const m = c.match(/^#([0-9a-fA-F]{8})$/);
  if (!m) return c;
  const n = m[1];
  const r = parseInt(n.slice(0, 2), 16);
  const g = parseInt(n.slice(2, 4), 16);
  const b = parseInt(n.slice(4, 6), 16);
  const a = parseInt(n.slice(6, 8), 16) / 255;
  return `rgba(${r},${g},${b},${a.toFixed(3)})`;
}

function num(v) { return typeof v === 'number' && Number.isFinite(v); }

function toPine(rows, step) {
  return rows.map((b) => ({
    openTime: b.time * 1000,
    closeTime: (b.time + step) * 1000 - 1,
    open: b.open,
    high: b.high,
    low: b.low,
    close: b.close,
    volume: b.volume || 0,
  }));
}

function aggregateWeekly(daily) {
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

function makeProvider() {
  return {
    async getMarketData(_ticker, tf) {
      const norm = normTf(tf);
      if (norm === state.tf) return toPine(state.data, state.step);
      if (norm === 'W' && state.bundle['1d']?.length) {
        return toPine(aggregateWeekly(state.bundle['1d']), 7 * 86400);
      }
      const iv = IV_OF_TF[norm];
      if (iv && state.bundle[iv]?.length) return toPine(state.bundle[iv], stepOf(iv));
      const loaded = Object.keys(state.bundle).filter((k) => state.bundle[k]?.length);
      throw new Error(
        `Timeframe ${tf} is not loaded. Pine Lab does not invent other timeframes from the bars on the chart. ` +
        (state.kind === 'csv' || state.kind === 'demo'
          ? 'This dataset is a single timeframe. Remove request.security, or load a Hyperliquid symbol (15m, 1h, 4h, 1D, and a Monday-UTC weekly aggregate).'
          : `Loaded extra timeframes: ${loaded.join(', ') || 'none'}. Weekly is built from 1D only.`)
      );
    },
  };
}

// ---- chart ----
const chartEl = $('chart');
const chart = LW.createChart(chartEl, {
  autoSize: true,
  layout: {
    background: { type: 'solid', color: '#0a0d13' },
    textColor: '#a8b3c7',
    panes: { separatorColor: '#1f2a3b' },
  },
  grid: { vertLines: { color: '#121925' }, horzLines: { color: '#121925' } },
  rightPriceScale: { borderColor: '#1f2a3b' },
  timeScale: { borderColor: '#1f2a3b', timeVisible: true, secondsVisible: false, rightOffset: 8 },
  crosshair: { mode: 0 },
});
const candle = chart.addSeries(LW.CandlestickSeries, {
  upColor: '#26a69a',
  downColor: '#ef5350',
  wickUpColor: '#26a69a',
  wickDownColor: '#ef5350',
  borderVisible: false,
}, 0);

function setSrc(text, cls) {
  const el = $('src');
  el.textContent = text;
  el.className = 'chip ' + cls;
}

function applyData(rows, label, cls) {
  state.data = rows;
  setSrc(label, cls);
  const fmt = priceFormat(rows.at(-1)?.close);
  candle.applyOptions({ priceFormat: fmt });
  candle.setData(rows.map((b) => ({ time: b.time, open: b.open, high: b.high, low: b.low, close: b.close })));
  chart.timeScale().setVisibleLogicalRange({ from: Math.max(0, rows.length - 180), to: rows.length + 8 });
  state.lastSig = '';
}

function mulberry32(a) {
  return function () {
    a |= 0; a = a + 0x6D2B79F5 | 0;
    let t = Math.imul(a ^ a >>> 15, 1 | a);
    t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t;
    return ((t ^ t >>> 14) >>> 0) / 4294967296;
  };
}
function genDemo(seed, n, step) {
  const rnd = mulberry32(seed);
  const g = () => {
    let u = 0, v = 0;
    while (!u) u = rnd();
    while (!v) v = rnd();
    return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
  };
  const now = Math.floor(Date.now() / 1000 / step) * step;
  let p = 60000, vol = 0.004, drift = 0;
  const out = [];
  for (let i = 0; i < n; i++) {
    if (i % 120 === 0) drift = (rnd() - 0.5) * 0.0012;
    vol = 0.9 * vol + 0.1 * 0.004 + 0.0012 * Math.abs(g()) * 0.6;
    const o = p;
    let hi = o, lo = o, c = o;
    for (let k = 0; k < 6; k++) {
      c = c * (1 + drift / 6 + vol * g() / 2.4);
      hi = Math.max(hi, c);
      lo = Math.min(lo, c);
    }
    if (rnd() < 0.04) {
      const s = (rnd() < 0.5 ? 1 : -1) * vol * o * (1.5 + rnd() * 2);
      if (s > 0) hi = Math.max(hi, o + s);
      else lo = Math.min(lo, o + s);
    }
    out.push({
      time: now - (n - 1 - i) * step,
      open: o, high: hi, low: lo, close: c,
      volume: 1000 * (1 + Math.abs(c - o) / (o * vol) * 0.8) * Math.exp(0.35 * g()),
    });
    p = c;
  }
  return out;
}

const candleCache = new Map();
async function fetchCandles(sym, iv) {
  const key = sym + '|' + iv;
  if (candleCache.has(key)) return candleCache.get(key);
  const pack = await fetchCandlesUncached(sym, iv);
  if (pack) candleCache.set(key, pack);
  return pack;
}
async function fetchSnapshotOnly(sym, iv) {
  const r = await fetch('data/' + sym + '_' + iv + '.json');
  if (!r.ok) return null;
  const j = await r.json();
  const rows = j.map((a) => ({ time: a[0], open: a[1], high: a[2], low: a[3], close: a[4], volume: a[5] }));
  return rows.length >= 80 ? { rows, via: 'snapshot' } : null;
}
async function fetchLiveOnly(sym, iv) {
  const step = stepOf(iv);
  const now = Date.now();
  try {
    const ctl = new AbortController();
    const timer = setTimeout(() => ctl.abort(), 8000);
    const r = await fetch('https://api.hyperliquid.xyz/info', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      signal: ctl.signal,
      body: JSON.stringify({
        type: 'candleSnapshot',
        req: { coin: sym, interval: iv, startTime: now - 1500 * step * 1000, endTime: now },
      }),
    });
    clearTimeout(timer);
    if (!r.ok) return null;
    const j = await r.json();
    const rows = (Array.isArray(j) ? j : []).map((c) => ({
      time: Math.floor(c.t / 1000), open: +c.o, high: +c.h, low: +c.l, close: +c.c, volume: +c.v,
    })).filter((b) => [b.open, b.high, b.low, b.close].every(Number.isFinite));
    return rows.length >= 80 ? { rows, via: 'live' } : null;
  } catch {
    return null;
  }
}
async function fetchCandlesUncached(sym, iv) {
  return (await fetchLiveOnly(sym, iv)) || (await fetchSnapshotOnly(sym, iv));
}
function showCandles(sym, iv, pack) {
  state.kind = pack.via === 'live' ? 'live' : 'snapshot';
  state.bundle[iv] = pack.rows;
  state.bundleVia[iv] = pack.via;
  const label = pack.via === 'live'
    ? `LIVE Hyperliquid ${sym} ${iv}`
    : `HYPERLIQUID ${sym} ${iv} (snapshot)`;
  applyData(pack.rows, label, 'live');
}
async function prefetchExtras(sym, iv, seq) {
  const others = ['15m', '1h', '4h', '1d'].filter((x) => x !== iv);
  const got = await Promise.all(others.map(async (x) => [x, await fetchCandles(sym, x)]));
  if (seq !== state.dataSeq) return;
  const notes = [];
  for (const [x, pack] of got) {
    if (!pack) continue;
    state.bundle[x] = pack.rows;
    state.bundleVia[x] = pack.via;
    notes.push(x + (pack.via === 'snapshot' ? ' snapshot' : ' live'));
  }
  if (state.bundle['1d']) notes.push('1W aggregated from 1D, Monday UTC');
  if (notes.length) log('Extra timeframes for request.security: ' + notes.join(', ') + '.', 'ok');
  if (seq === state.dataSeq && /request\.security\s*\(/.test($('code').value)) runScript();
}

function holdBundle() {
  let release = () => {};
  state.bundleReady = new Promise((resolve) => { release = resolve; });
  return release;
}

async function loadSymbol(sym, iv) {
  const seq = ++state.dataSeq;
  const release = holdBundle();
  state.sym = sym;
  state.iv = iv;
  state.step = stepOf(iv);
  state.tf = tfOf(iv);
  $('msg').textContent = 'Loading the saved ' + sym + ' ' + iv + ' snapshot…';
  state.bundle = {};
  state.bundleVia = {};
  let showed = false;
  try {
    const snap = await fetchSnapshotOnly(sym, iv);
    if (seq !== state.dataSeq) return seq;
    if (snap) {
      showCandles(sym, iv, snap);
      $('msg').textContent = 'Saved snapshot on screen. Asking Hyperliquid for newer candles…';
      showed = true;
      release();
      runScript();
    }
    const live = await fetchLiveOnly(sym, iv);
    if (seq !== state.dataSeq) return seq;
    if (live) {
      candleCache.set(sym + '|' + iv, live);
      showCandles(sym, iv, live);
      $('msg').textContent = 'Live Hyperliquid candles loaded.';
      showed = true;
      runScript();
    } else if (snap) {
      candleCache.set(sym + '|' + iv, snap);
      $('msg').textContent = 'Live feed unreachable. Showing the saved snapshot.';
    } else {
      $('msg').textContent = 'Could not load that pair. Try Demo data or upload a CSV.';
    }
    if (showed) prefetchExtras(sym, iv, seq);
    return seq;
  } finally {
    release();
    if (seq === state.dataSeq && showed) {
      if (state.kind === 'live' || state.kind === 'snapshot') loadCrowd(sym, seq);
      if (liveOn) startLive();
    }
  }
}

function parseCSV(txt) {
  const lines = txt.trim().split(/\r?\n/).filter(Boolean);
  const sp = (l) => l.split(/[,;\t]/).map((s) => s.trim().replace(/"/g, ''));
  const head = sp(lines[0]).map((s) => s.toLowerCase());
  let start = 1;
  let ix = { t: 0, o: 1, h: 2, l: 3, c: 4, v: 5 };
  if (head.some((h) => h.includes('open') || h.includes('close'))) {
    const f = (n) => head.findIndex((h) => h.includes(n));
    ix = {
      t: [f('time'), f('date'), f('timestamp')].find((x) => x >= 0) ?? 0,
      o: f('open'), h: f('high'), l: f('low'), c: f('close'), v: f('vol'),
    };
  } else start = 0;
  const out = [];
  for (let i = start; i < lines.length; i++) {
    const c = sp(lines[i]);
    let t = c[ix.t];
    t = /^\d+(\.\d+)?$/.test(t) ? +t : Date.parse(t);
    if (!Number.isFinite(t)) continue;
    if (t > 1e12) t /= 1000;
    const b = {
      time: Math.floor(t),
      open: +c[ix.o], high: +c[ix.h], low: +c[ix.l], close: +c[ix.c],
      volume: ix.v >= 0 ? (+c[ix.v] || 0) : 0,
    };
    if ([b.open, b.high, b.low, b.close].every(Number.isFinite)) out.push(b);
  }
  out.sort((a, b) => a.time - b.time);
  return out.filter((b, i) => i === 0 || b.time > out[i - 1].time);
}

$('csv').addEventListener('change', (e) => {
  const f = e.target.files[0];
  e.target.value = '';
  if (!f) return;
  const rd = new FileReader();
  rd.onload = () => {
    try {
      const d = parseCSV(String(rd.result));
      if (d.length < 30) throw new Error('only ' + d.length + ' valid rows (need at least 30)');
      state.dataSeq++;
      state.bundle = {};
      state.bundleVia = {};
      state.kind = 'csv';
  state.crowd.funding = [];
  state.crowd.book = null;
  state.crowd.oi = null;
  state.crowd.fundingNow = null;
      state.step = inferStep(d);
      state.tf = tfFromStep(state.step);
      state.sym = f.name.replace(/\.\w+$/, '').slice(0, 24) || 'CSV';
      $('msg').textContent = d.length + ' CSV candles loaded. Other timeframes are not available for this file.';
      state.bundleReady = Promise.resolve();
      applyData(d, 'CSV: ' + f.name, 'file');
      writeCrowdReadout();
      runScript();
    } catch (err) {
      $('msg').textContent = 'CSV problem: ' + err.message;
      log('CSV problem: ' + err.message, 'err');
    }
  };
  rd.readAsText(f);
});

$('btnLive').onclick = () => loadSymbol($('sym').value, $('iv').value);
$('sym').onchange = () => loadSymbol($('sym').value, $('iv').value);
$('iv').onchange = () => loadSymbol($('sym').value, $('iv').value);
$('btnDemo').onclick = () => {
  state.dataSeq++;
  state.bundle = {};
  state.bundleVia = {};
  state.kind = 'demo';
  state.crowd.funding = [];
  state.crowd.book = null;
  state.crowd.oi = null;
  state.crowd.fundingNow = null;
  state.iv = $('iv').value;
  state.step = stepOf(state.iv);
  state.tf = tfOf(state.iv);
  state.sym = $('sym').value + '-DEMO';
  $('msg').textContent = 'Synthetic demo prices. They are not a market.';
  state.bundleReady = Promise.resolve();
  applyData(genDemo((Math.random() * 1e5) | 0, 1200, state.step), 'DEMO DATA (synthetic)', 'demo');
  writeCrowdReadout();
  runScript();
};

// ---- engine ----
let engine = null;
const enginePromise = import('./vendor/pinets.min.browser.es.js')
  .then((m) => {
    engine = m;
    $('eng').textContent = 'engine: PineTS ready';
    $('eng').className = 'chip live';
    log('PineTS engine loaded', 'ok');
    return m;
  })
  .catch((e) => {
    $('eng').textContent = 'engine: failed to load';
    $('eng').className = 'chip demo';
    log('Could not load PineTS: ' + (e && e.message ? e.message : e), 'err');
    throw e;
  });

function linesMentioning(code, method) {
  if (!method || !code) return [];
  const tail = String(method).split('.').pop();
  const hits = [];
  code.split('\n').forEach((line, i) => {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('//')) return;
    if (line.includes(method) || (tail && line.includes(tail + '('))) hits.push(i + 1);
  });
  return hits;
}

function explainError(code, err) {
  const msg = String(err && err.message ? err.message : err);
  const at = msg.match(/\bat (\d+):(\d+)/);
  let line = at ? Number(at[1]) : null;
  let col = at ? Number(at[2]) : null;
  let extra = '';
  if (line == null && err && err.method) {
    const hits = linesMentioning(code, err.method);
    if (hits.length === 1) line = hits[0];
    else if (hits.length > 1 && hits.length <= 6) extra = ' Possible lines: ' + hits.join(', ') + '.';
  }
  const where = line ? ('Line ' + line + (col ? ', column ' + col : '') + ': ') : '';
  const method = err && err.method ? (err.name || 'Error') + ' in ' + err.method + ': ' : '';
  let text = where + method + msg + extra;
  if (/not loaded|Invalid value of the 'timeframe'/i.test(msg)) {
    text = where + 'request.security could not run. ' + msg;
  }
  return { text, line };
}

function focusLine(n) {
  if (!n) return;
  const ta = $('code');
  const lines = ta.value.split('\n');
  if (n < 1 || n > lines.length) return;
  let pos = 0;
  for (let i = 0; i < n - 1; i++) pos += lines[i].length + 1;
  ta.focus();
  ta.setSelectionRange(pos, pos + lines[n - 1].length);
}

function dedupePoints(pts) {
  const map = new Map();
  for (const p of pts) map.set(p.time, p);
  return [...map.keys()].sort((a, b) => a - b).map((t) => map.get(t));
}

function clearInd() {
  for (const h of state.markerHandles) {
    try { h.setMarkers([]); } catch { /* series already gone */ }
  }
  state.markerHandles = [];
  if (state.candleMarkers) {
    try { state.candleMarkers.setMarkers([]); } catch { /* ignore */ }
  }
  for (const s of state.indSeries) {
    try { chart.removeSeries(s); } catch { /* ignore */ }
  }
  state.indSeries = [];
  state.draw = { boxes: [], lines: [], labels: [], bg: [], tables: [] };
  renderTables();
  state.lastSig = '';
}

function drawList(plots, base) {
  const p = plots[base];
  const rows = p && p.data && p.data[0] && Array.isArray(p.data[0].value) ? p.data[0].value : [];
  return rows.filter((o) => o && !o._deleted);
}

function markerShape(shape) {
  const sh = String(shape || '').toLowerCase();
  if (sh.includes('down')) return 'arrowDown';
  if (sh.includes('up') && !sh.includes('label')) return 'arrowUp';
  if (sh.includes('square') || sh.includes('diamond')) return 'square';
  return 'circle';
}

function markerPos(loc) {
  const s = String(loc || 'abovebar').toLowerCase();
  if (s.includes('below') || s === 'bottom') return 'belowBar';
  if (s.includes('above') || s === 'top') return 'aboveBar';
  return 'inBar';
}

function setMarkers(series, markers, bucket) {
  if (!markers.length) return;
  markers.sort((a, b) => a.time - b.time || String(a.text || '').localeCompare(String(b.text || '')));
  try {
    const handle = LW.createSeriesMarkers(series, markers);
    bucket.push(handle);
  } catch {
    const byTime = new Map();
    for (const m of markers) {
      const prev = byTime.get(m.time);
      if (!prev) byTime.set(m.time, { ...m });
      else if (m.text && !String(prev.text || '').includes(m.text)) prev.text = (prev.text ? prev.text + ' ' : '') + m.text;
    }
    try {
      bucket.push(LW.createSeriesMarkers(series, [...byTime.values()]));
    } catch (err) {
      log('Could not place markers: ' + err.message, 'warn');
    }
  }
}

let inputSig = '';
function renderInputs(code) {
  const card = $('inputs-card');
  const host = $('inputs');
  if (!engine || !card || !host) return;
  let meta = [];
  try { meta = new engine.Indicator(code).getInputsMeta() || []; }
  catch { meta = []; }
  const sig = JSON.stringify(meta.map((m) => [m.id, m.title, m.type, m.defval, m.minval, m.maxval, m.step, m.options, m.group]));
  if (!meta.length) {
    card.hidden = true;
    host.replaceChildren();
    inputSig = '';
    return;
  }
  card.hidden = false;
  if (sig === inputSig) return;
  inputSig = sig;
  const titles = new Set(meta.map((m) => m.title || m.name));
  for (const key of Object.keys(state.inputOverrides)) {
    if (!titles.has(key)) delete state.inputOverrides[key];
  }
  host.replaceChildren();
  let box = host;
  let lastGroup = null;
  for (const m of meta) {
    const group = m.group || '';
    if (group !== lastGroup) {
      lastGroup = group;
      if (group) {
        const fs = document.createElement('fieldset');
        const legend = document.createElement('legend');
        legend.textContent = group;
        fs.appendChild(legend);
        host.appendChild(fs);
        box = fs;
      } else box = host;
    }
    const title = m.title || m.name || m.id;
    const row = document.createElement('label');
    row.className = 'inrow';
    const span = document.createElement('span');
    span.textContent = title;
    row.appendChild(span);
    const current = Object.prototype.hasOwnProperty.call(state.inputOverrides, title) ? state.inputOverrides[title] : m.defval;
    let control;
    const commit = (value) => {
      state.inputOverrides[title] = value;
      runScript();
    };
    if (m.type === 'bool') {
      control = document.createElement('input');
      control.type = 'checkbox';
      control.checked = !!current;
      control.addEventListener('change', () => commit(control.checked));
    } else if (m.type === 'source' || (Array.isArray(m.options) && m.options.length)) {
      control = document.createElement('select');
      const opts = m.options && m.options.length ? m.options : ['open', 'high', 'low', 'close', 'hl2', 'hlc3', 'ohlc4'];
      for (const opt of opts) {
        const o = document.createElement('option');
        o.value = String(opt);
        o.textContent = String(opt);
        control.appendChild(o);
      }
      control.value = String(current ?? m.defval ?? '');
      control.addEventListener('change', () => commit(m.type === 'int' ? parseInt(control.value, 10) : control.value));
    } else if (m.type === 'int' || m.type === 'float') {
      control = document.createElement('input');
      control.type = 'number';
      if (m.minval != null) control.min = String(m.minval);
      if (m.maxval != null) control.max = String(m.maxval);
      control.step = m.step != null ? String(m.step) : (m.type === 'int' ? '1' : 'any');
      control.value = current == null ? '' : String(current);
      control.addEventListener('change', () => {
        const n = m.type === 'int' ? parseInt(control.value, 10) : Number(control.value);
        if (!Number.isFinite(n)) return;
        commit(n);
      });
    } else {
      control = document.createElement('input');
      control.type = 'text';
      control.value = current == null ? '' : String(current);
      control.addEventListener('change', () => commit(control.value));
    }
    row.appendChild(control);
    box.appendChild(row);
  }
}
let inputTimer = 0;
$('code').addEventListener('input', () => {
  clearTimeout(inputTimer);
  inputTimer = setTimeout(() => { if (engine) renderInputs($('code').value); }, 350);
});

async function runScript() {
  const code = $('code').value;
  if (!code.trim()) return;
  const seq = ++state.runSeq;
  await state.bundleReady;
  if (seq !== state.runSeq) return;
  let eng;
  try { eng = await enginePromise; } catch { return; }
  if (seq !== state.runSeq) return;
  if (state.data.length < 30) {
    log('Load some candles first', 'err');
    $('chartbox').dataset.status = 'error';
    return;
  }
  clearInd();
  state.hasRun = true;
  state.crowd.blended = false;
  state.lastShapes = [];
  const t0 = performance.now();
  const box = $('chartbox');
  let pine = null;
  try {
    pine = new eng.PineTS(makeProvider(), state.sym, state.tf);
    state.pine = pine;
    const ind = new eng.Indicator(code);
    for (const [key, value] of Object.entries(state.inputOverrides)) {
      try { ind.input[key] = value; } catch { /* title is not an input */ }
    }
    renderInputs(code);
    let decl = 'script';
    try { decl = ind.getDeclarationType() || 'script'; } catch { /* keep generic */ }
    const res = await pine.run(ind);
    if (seq !== state.runSeq) return;
    const plots = res.plots || {};
    const timeSet = new Map(state.data.map((b, i) => [b.time, i]));
    const fmt = priceFormat(state.data.at(-1).close);
    const markersByPane = new Map();
    const seriesByPane = new Map();
    let nPlots = 0;
    const skipped = [];

    for (const key of Object.keys(plots)) {
      if (key.startsWith('__')) continue;
      const p = plots[key];
      const o = p.options || {};
      const st = String(o.style || '');
      const dat = Array.isArray(p.data) ? p.data : [];
      const pane = o.overlay ? 0 : 1;

      if (st === 'background') {
        for (const d of dat) {
          const c = cssColor((d.options && d.options.color) || o.color);
          const i = timeSet.get(Math.floor(d.time / 1000));
          if (d.value && c && i !== undefined) state.draw.bg.push({ i, c, pane });
        }
        nPlots++;
        continue;
      }
      if (st === 'shape' || st === 'char') {
        const list = markersByPane.get(pane) || [];
        for (const d of dat) {
          const v = d.value;
          const on = v === true || (typeof v === 'string' && v !== '') || (num(v) && v !== 0);
          if (!on) continue;
          const t = Math.floor(d.time / 1000);
          if (!timeSet.has(t)) continue;
          const op = Object.assign({}, o, d.options || {});
          list.push({
            time: t,
            position: markerPos(op.location),
            shape: markerShape(op.shape || (st === 'char' ? 'circle' : '')),
            color: cssColor(op.color) || '#f0b35e',
            text: st === 'char' ? String(op.char || op.text || '') : String(op.text || ''),
          });
          state.lastShapes.push({ time: t, title: String(p.title || key) });
        }
        markersByPane.set(pane, list);
        nPlots++;
        continue;
      }
      if (/^(fill|bar|candle|barcolor|table|linefill|polyline|drawing_)/.test(st) || ['fill', 'bar', 'candle', 'barcolor', 'table', 'linefill', 'polyline'].includes(st)) {
        skipped.push((p.title || key) + ' (' + st + ')');
        continue;
      }

      const hist = /hist|column/.test(st);
      const stepLine = /stepline/.test(st);
      const dots = /circle|cross/.test(st);
      const area = /area/.test(st);
      const base = cssColor(o.color) || (pane === 0 ? '#2962ff' : '#b388ff');
      const pts = [];
      for (const d of dat) {
        const t = Math.floor(d.time / 1000);
        if (!timeSet.has(t)) continue;
        if (!num(d.value)) { pts.push({ time: t }); continue; }
        let value = d.value;
        let c = cssColor(d.options && d.options.color);
        if (state.crowd.blend && /crowd score/i.test(String(p.title || key)) && state.crowd.funding.length) {
          const z = Math.max(-1, Math.min(1, fundingZ(t)));
          value = Math.max(-100, Math.min(100, value + 25 * z));
          c = value >= 0 ? 'rgba(239,83,80,0.85)' : 'rgba(38,166,154,0.85)';
          state.crowd.blended = true;
        }
        pts.push(c && c !== base ? { time: t, value, color: c } : { time: t, value });
      }
      const clean = dedupePoints(pts);
      if (!clean.some((pt) => num(pt.value))) continue;
      const common = {
        color: base,
        priceLineVisible: false,
        lastValueVisible: false,
        title: p.title || key,
        priceFormat: pane === 0 ? fmt : { type: 'price', precision: 2, minMove: 0.01 },
      };
      let s;
      if (hist) s = chart.addSeries(LW.HistogramSeries, { ...common, base: 0 }, pane);
      else if (area && LW.AreaSeries) s = chart.addSeries(LW.AreaSeries, { ...common, lineWidth: 2, topColor: base, bottomColor: 'rgba(41,98,255,0.05)' }, pane);
      else if (st === 'hline') {
        const dash = String(o.linestyle || '');
        s = chart.addSeries(LW.LineSeries, {
          ...common,
          lineWidth: 1,
          lineStyle: /dash/.test(dash) ? 2 : /dot/.test(dash) ? 1 : 0,
          crosshairMarkerVisible: false,
        }, pane);
      } else {
        s = chart.addSeries(LW.LineSeries, {
          ...common,
          lineWidth: Math.max(1, Math.min(4, o.linewidth | 0 || 1)),
          lineType: stepLine ? 1 : 0,
          lineVisible: !dots,
          pointMarkersVisible: dots,
          crosshairMarkerVisible: false,
        }, pane);
      }
      s.setData(clean);
      state.indSeries.push(s);
      if (!seriesByPane.has(pane)) seriesByPane.set(pane, s);
      nPlots++;
    }

    const overlayMarkers = markersByPane.get(0) || [];
    if (!state.candleMarkers) state.candleMarkers = LW.createSeriesMarkers(candle, []);
    try { state.candleMarkers.setMarkers([]); } catch { /* ignore */ }
    setMarkers(candle, overlayMarkers, state.markerHandles);
    for (const [pane, list] of markersByPane) {
      if (pane === 0) continue;
      const host = seriesByPane.get(pane);
      if (host) setMarkers(host, list, state.markerHandles);
      else log('Shapes for a lower pane had no series to attach to, so they were skipped.', 'warn');
    }

    if (state.crowd.showFunding && state.crowd.funding.length) addFundingSeries(timeSet, seriesByPane);
    state.draw.boxes = drawList(plots, '__boxes__');
    state.draw.lines = drawList(plots, '__lines__');
    state.draw.labels = drawList(plots, '__labels__');
    state.draw.tables = drawList(plots, '__tables__');
    renderTables();
    try {
      const panes = chart.panes();
      if (panes.length > 1) panes[0].setStretchFactor(3);
    } catch { /* older builds */ }
    state.lastSig = '';
    const ms = Math.round(performance.now() - t0);
    log(
      `Ran OK in ${ms} ms: ${nPlots} plot(s), ${overlayMarkers.length + [...markersByPane].filter(([p]) => p !== 0).reduce((n, [, l]) => n + l.length, 0)} marker(s), ${state.draw.boxes.length} box(es), ${state.draw.lines.length} line(s), ${state.draw.labels.length} label(s), ${state.draw.bg.length} background bar(s).`,
      'ok'
    );
    if (skipped.length) log('Not drawn here: ' + skipped.join(', '), 'warn');
    if (state.crowd.blended) log('70 IQ score includes the funding adjustment described in the Crowd data card.', 'ok');
    state.crowd.blended = false;
    renderStrategy(res, decl, timeSet);
    const warnings = Array.isArray(res.warnings) ? res.warnings : [];
    for (const w of warnings) {
      const text = typeof w === 'string' ? w : (w && (w.message || w.text)) || JSON.stringify(w);
      if (text) log('Engine warning: ' + text, 'warn');
    }
    if (nPlots + state.draw.boxes.length + state.draw.lines.length + state.draw.labels.length === 0) {
      log('The script ran but produced nothing this viewer can draw.', 'warn');
    }
    box.dataset.status = 'ok';
    box.dataset.plots = String(nPlots);
    box.dataset.markers = String((markersByPane.get(0) || []).length + (markersByPane.get(1) || []).length);
    box.dataset.boxes = String(state.draw.boxes.length);
    box.dataset.lines = String(state.draw.lines.length);
    box.dataset.backgrounds = String(state.draw.bg.length);
    box.dataset.panes = String(chart.panes().length);
    box.dataset.decl = decl;
  } catch (e) {
    if (seq !== state.runSeq) return;
    const explained = explainError(code, e);
    log(explained.text, 'err');
    $('msg').textContent = explained.line ? 'Pine error on line ' + explained.line + '. See the console.' : 'Pine error. See the console.';
    if (explained.line) focusLine(explained.line);
    box.dataset.status = 'error';
    box.dataset.plots = '0';
    box.dataset.markers = '0';
    box.dataset.boxes = '0';
    box.dataset.lines = '0';
    box.dataset.backgrounds = '0';
  }
}

$('run').onclick = () => runScript();
$('code').addEventListener('keydown', (e) => {
  if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') { e.preventDefault(); runScript(); }
  if (e.key === 'Tab') {
    e.preventDefault();
    const t = e.target;
    const s = t.selectionStart;
    t.value = t.value.slice(0, s) + '    ' + t.value.slice(t.selectionEnd);
    t.selectionStart = t.selectionEnd = s + 4;
  }
});

// ---- overlay ----
const ov = $('ov');
const octx = ov.getContext('2d');

function paneGeom() {
  let panes = [];
  try { panes = chart.panes(); } catch { panes = []; }
  const geom = [];
  let y = 0;
  for (const p of panes) {
    const h = typeof p.getHeight === 'function' ? p.getHeight() : 0;
    geom.push({ top: y, height: h });
    y += h;
  }
  const gap = chartEl.clientHeight - y;
  if (geom.length > 1 && gap > 0) {
    const each = gap / (geom.length - 1);
    for (let i = 1; i < geom.length; i++) geom[i].top += each * i;
  }
  if (!geom.length) geom.push({ top: 0, height: chartEl.clientHeight });
  return geom;
}

function renderTables() {
  const host = $('tables');
  host.replaceChildren();
  state.draw.tables.forEach((tb, idx) => {
    const table = document.createElement('table');
    const pos = String(tb.position || 'top_right');
    table.className = 'tvtable ' + pos.replace(/[^a-z_]/g, '');
    table.style.marginTop = (idx * 8) + 'px';
    const cells = Array.isArray(tb.cells) ? tb.cells : [];
    for (const row of cells) {
      const tr = document.createElement('tr');
      const list = Array.isArray(row) ? row : [];
      for (const cell of list) {
        const td = document.createElement('td');
        td.textContent = cell && cell.text != null ? String(cell.text) : '';
        if (cell && cell.text_color) td.style.color = cssColor(cell.text_color) || cell.text_color;
        tr.appendChild(td);
      }
      table.appendChild(tr);
    }
    if (table.rows.length) host.appendChild(table);
  });
}

async function postInfo(body) {
  const r = await fetch('https://api.hyperliquid.xyz/info', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  if (!r.ok) throw new Error('Hyperliquid HTTP ' + r.status);
  return r.json();
}
function fundingZ(barSec) {
  const f = state.crowd.funding;
  if (!f.length) return 0;
  let lo = 0;
  let hi = f.length - 1;
  let idx = -1;
  while (lo <= hi) {
    const m = (lo + hi) >> 1;
    if (f[m].time <= barSec) { idx = m; lo = m + 1; }
    else hi = m - 1;
  }
  if (idx < 5) return 0;
  const from = Math.max(0, idx - 99);
  let sum = 0;
  for (let i = from; i <= idx; i++) sum += f[i].rate;
  const n = idx - from + 1;
  const mean = sum / n;
  let v = 0;
  for (let i = from; i <= idx; i++) {
    const d = f[i].rate - mean;
    v += d * d;
  }
  const sd = Math.sqrt(v / n);
  return sd === 0 ? 0 : (f[idx].rate - mean) / sd;
}
function addFundingSeries(timeSet, seriesByPane) {
  const pts = [];
  for (const b of state.data) {
    const idxRate = (() => {
      const f = state.crowd.funding;
      let lo = 0, hi = f.length - 1, idx = -1;
      while (lo <= hi) {
        const m = (lo + hi) >> 1;
        if (f[m].time <= b.time) { idx = m; lo = m + 1; }
        else hi = m - 1;
      }
      return idx >= 0 ? f[idx].rate : null;
    })();
    if (idxRate == null || !timeSet.has(b.time)) pts.push({ time: b.time });
    else pts.push({ time: b.time, value: idxRate * 100, color: idxRate >= 0 ? 'rgba(239,83,80,0.8)' : 'rgba(38,166,154,0.8)' });
  }
  const clean = dedupePoints(pts);
  if (!clean.some((p) => num(p.value))) return;
  let pane = 1;
  while (seriesByPane.has(pane)) pane++;
  const s = chart.addSeries(LW.HistogramSeries, {
    priceLineVisible: false,
    lastValueVisible: true,
    title: 'Funding %',
    base: 0,
    priceFormat: { type: 'price', precision: 5, minMove: 0.00001 },
  }, pane);
  s.setData(clean);
  state.indSeries.push(s);
  seriesByPane.set(pane, s);
}
function drawBook(pw) {
  const book = state.crowd.book;
  if (!state.crowd.showBook || !book) return;
  const levels = book.bids.concat(book.asks);
  const max = levels.reduce((m, l) => Math.max(m, l.sz), 0) || 1;
  const x = Math.max(0, pw - 16);
  for (const l of book.bids) {
    const y = candle.priceToCoordinate(l.px);
    if (y == null) continue;
    octx.fillStyle = 'rgba(38,166,154,' + (0.2 + 0.7 * l.sz / max).toFixed(3) + ')';
    octx.fillRect(x, y, 12, 3);
  }
  for (const l of book.asks) {
    const y = candle.priceToCoordinate(l.px);
    if (y == null) continue;
    octx.fillStyle = 'rgba(239,83,80,' + (0.2 + 0.7 * l.sz / max).toFixed(3) + ')';
    octx.fillRect(x, y, 12, 3);
  }
}
function writeCrowdReadout() {
  const el = $('crowd-read');
  if (!el) return;
  if (state.kind === 'demo' || state.kind === 'csv') {
    el.textContent = 'Funding and open interest are Hyperliquid fields. Demo data and a CSV do not have them.';
    return;
  }
  const c = state.crowd;
  if (c.oi == null && !c.funding.length) {
    el.textContent = 'No crowd data for this symbol yet.';
    return;
  }
  const fund = c.fundingNow == null ? '—' : (c.fundingNow * 100).toFixed(5) + '%';
  const oi = c.oi == null ? '—' : c.oi.toLocaleString(undefined, { maximumFractionDigits: 2 });
  const mark = c.mark == null ? '' : ' Mark ' + c.mark;
  el.textContent = state.sym + ' funding now ' + fund + ' per hour. Open interest ' + oi + ' coins (latest snapshot only).' + mark + '. Funding history points: ' + c.funding.length + '.';
}
async function refreshBook(sym) {
  try {
    const book = await postInfo({ type: 'l2Book', coin: sym });
    const bids = (book.levels?.[0] || []).map((l) => ({ px: +l.px, sz: +l.sz })).filter((l) => l.px && l.sz);
    const asks = (book.levels?.[1] || []).map((l) => ({ px: +l.px, sz: +l.sz })).filter((l) => l.px && l.sz);
    if (sym !== state.sym) return;
    state.crowd.book = { bids, asks, time: book.time || Date.now() };
    state.lastSig = '';
  } catch (err) {
    log('Order book failed: ' + err.message, 'warn');
  }
}
async function loadCrowd(sym, seq) {
  try {
    const now = Date.now();
    const [fund, ctx] = await Promise.all([
      postInfo({ type: 'fundingHistory', coin: sym, startTime: now - 40 * 24 * 3600 * 1000 }),
      postInfo({ type: 'metaAndAssetCtxs' }),
    ]);
    if (seq !== state.dataSeq || sym !== state.sym) return;
    state.crowd.funding = (Array.isArray(fund) ? fund : [])
      .map((x) => ({ time: Math.floor(x.time / 1000), rate: +x.fundingRate }))
      .filter((x) => Number.isFinite(x.rate))
      .sort((a, b) => a.time - b.time);
    const names = ctx?.[0]?.universe || [];
    const i = names.findIndex((u) => u.name === sym);
    const asset = i >= 0 ? ctx[1][i] : null;
    state.crowd.oi = asset ? +asset.openInterest : null;
    state.crowd.fundingNow = asset ? +asset.funding : null;
    state.crowd.mark = asset ? +asset.markPx : null;
    writeCrowdReadout();
    if (state.crowd.showBook) await refreshBook(sym);
    if (state.crowd.blend || state.crowd.showFunding) runScript();
  } catch (err) {
    if (seq === state.dataSeq) {
      $('crowd-read').textContent = 'Crowd data failed: ' + err.message;
      log('Crowd data failed: ' + err.message, 'warn');
    }
  }
}
$('show-fund').addEventListener('change', () => {
  state.crowd.showFunding = $('show-fund').checked;
  runScript();
});
$('show-book').addEventListener('change', () => {
  state.crowd.showBook = $('show-book').checked;
  state.lastSig = '';
  if (state.crowd.showBook && (state.kind === 'live' || state.kind === 'snapshot')) refreshBook(state.sym);
});
$('blend-fund').addEventListener('change', () => {
  state.crowd.blend = $('blend-fund').checked;
  runScript();
});
setInterval(() => {
  if (state.crowd.showBook && (state.kind === 'live' || state.kind === 'snapshot')) refreshBook(state.sym);
}, 20000);

function renderStrategy(res, decl, timeSet) {
  const card = $('strat-card');
  const st = res && res.strategy;
  if (!card) return;
  if (decl !== 'strategy' || !st) {
    card.hidden = true;
    return;
  }
  card.hidden = false;
  const closed = Array.isArray(st.closedtrades) ? st.closedtrades : [];
  const wins = closed.filter((t) => (t.profit || 0) > 0);
  const losses = closed.filter((t) => (t.profit || 0) < 0);
  const grossProfit = wins.reduce((s, t) => s + t.profit, 0);
  const grossLoss = Math.abs(losses.reduce((s, t) => s + t.profit, 0));
  const profitFactor = grossLoss === 0 ? (grossProfit > 0 ? '∞' : '0') : (grossProfit / grossLoss).toFixed(2);
  const winRate = closed.length ? Math.round(100 * wins.length / closed.length) + '%' : '—';
  const rVals = closed.map((t) => (t.max_drawdown > 0 ? t.profit / t.max_drawdown : null)).filter((v) => v != null);
  const avgR = rVals.length ? (rVals.reduce((a, b) => a + b, 0) / rVals.length).toFixed(2) : '—';
  const cfg = st.config || {};
  const noFees = !(Number(cfg.commission_value) > 0) && !(Number(cfg.slippage) > 0);
  const feeLine = noFees
    ? 'No fees or slippage. PineTS filled these inside the candle model. This is not a live fill and it is not an edge.'
    : 'PineTS commission is ' + cfg.commission_value + ' (' + (cfg.commission_type || 'cash') + '), slippage ' + (cfg.slippage || 0) + '. Still a simulation, not a live fill.';
  const empty = closed.length + (st.opentrades || []).length === 0
    ? ' No trades were opened. A fixed quantity that costs more than the account is skipped. percent_of_equity is the setting that usually fills.'
    : '';
  $('strat-warn').textContent = feeLine + empty;
  const stats = [
    ['Closed trades', String(closed.length)],
    ['Open trades', String((st.opentrades || []).length)],
    ['Win rate', winRate],
    ['Profit factor', String(profitFactor)],
    ['Net profit', (st.netprofit ?? 0).toFixed(2) + ' ' + (st.account_currency || cfg.currency || '')],
    ['Max drawdown', (st.max_drawdown ?? 0).toFixed(2)],
    ['Average R', avgR + (avgR === '—' ? '' : ' (1R = that trade\'s worst open loss)')],
  ];
  const host = $('strat-stats');
  host.replaceChildren();
  const table = document.createElement('table');
  table.className = 'scan';
  for (const [k, v] of stats) {
    const tr = document.createElement('tr');
    const a = document.createElement('td');
    a.textContent = k;
    const b = document.createElement('td');
    b.textContent = v;
    tr.append(a, b);
    table.appendChild(tr);
  }
  host.appendChild(table);
  const marks = [];
  for (const t of closed.concat(st.opentrades || [])) {
    const side = (t.size || 0) >= 0 ? 1 : -1;
    const et = Math.floor((t.entry_time || 0) / 1000);
    if (timeSet.has(et)) {
      marks.push({
        time: et,
        position: side > 0 ? 'belowBar' : 'aboveBar',
        shape: side > 0 ? 'arrowUp' : 'arrowDown',
        color: '#7cf0c0',
        text: t.entry_id || 'entry',
      });
    }
    if (t.exit_time) {
      const xt = Math.floor(t.exit_time / 1000);
      if (timeSet.has(xt)) {
        marks.push({
          time: xt,
          position: side > 0 ? 'aboveBar' : 'belowBar',
          shape: 'circle',
          color: (t.profit || 0) >= 0 ? '#26a69a' : '#ef5350',
          text: 'exit',
        });
      }
    }
  }
  setMarkers(candle, marks, state.markerHandles);
  let equity = Number(st.initial_capital || cfg.initial_capital || 0);
  const start = state.data[0] && state.data[0].time;
  const pts = start ? [{ time: start, value: equity }] : [];
  const ordered = closed.slice().sort((a, b) => (a.exit_time || 0) - (b.exit_time || 0));
  for (const t of ordered) {
    equity += Number(t.profit) || 0;
    const time = Math.floor((t.exit_time || 0) / 1000);
    if (timeSet.has(time)) pts.push({ time, value: equity });
  }
  const clean = dedupePoints(pts);
  if (clean.some((p) => num(p.value))) {
    const pane = Math.max(1, chart.panes().length);
    const s = chart.addSeries(LW.LineSeries, {
      color: '#f0b35e',
      lineWidth: 2,
      priceLineVisible: false,
      lastValueVisible: true,
      title: 'Equity',
      priceFormat: { type: 'price', precision: 2, minMove: 0.01 },
    }, pane);
    s.setData(clean);
    state.indSeries.push(s);
    try { chart.panes()[0].setStretchFactor(3); } catch { /* ignore */ }
  }
  log('Strategy simulation: ' + closed.length + ' closed trades. Nothing was sent to an exchange.', noFees ? 'warn' : 'ok');
}

function draw() {
  const w = chartEl.clientWidth;
  const h = chartEl.clientHeight;
  const dpr = devicePixelRatio || 1;
  if (ov.width !== Math.round(w * dpr) || ov.height !== Math.round(h * dpr)) {
    ov.width = Math.round(w * dpr);
    ov.height = Math.round(h * dpr);
  }
  octx.setTransform(dpr, 0, 0, dpr, 0, 0);
  octx.clearRect(0, 0, w, h);
  if (!state.data.length) return;
  const ts = chart.timeScale();
  let scaleW = 56;
  try { scaleW = chart.priceScale('right').width(); } catch { /* default */ }
  const pw = Math.max(0, w - scaleW);
  const geom = paneGeom();
  const pricePane = geom[0];
  const N = state.data.length;
  const xRaw = (i) => ts.logicalToCoordinate(i);
  const xOf = (i) => {
    const direct = xRaw(i);
    if (direct !== null && direct !== undefined) return direct;
    const x1 = xRaw(N - 1);
    const x0 = xRaw(N - 2);
    if (x1 == null || x0 == null) return null;
    return x1 + (x1 - x0) * (i - (N - 1));
  };
  const yOf = (p) => candle.priceToCoordinate(p);
  const barW = Math.max(1, Math.abs((xRaw(N - 1) ?? 0) - (xRaw(N - 2) ?? 0)));

  octx.save();
  octx.beginPath();
  octx.rect(0, 0, pw, h);
  octx.clip();
  for (const b of state.draw.bg) {
    const g = geom[b.pane] || pricePane;
    const x = xOf(b.i);
    if (x == null || !g) continue;
    octx.fillStyle = b.c;
    octx.fillRect(x - barW / 2, g.top, barW + 0.5, g.height);
  }
  octx.restore();

  octx.save();
  octx.beginPath();
  octx.rect(0, pricePane.top, pw, pricePane.height);
  octx.clip();
  for (const b of state.draw.boxes) {
    const l = idxOf(b.left, b.xloc);
    const r = idxOf(b.right, b.xloc);
    if (l == null || r == null || !num(b.top) || !num(b.bottom)) continue;
    let x1 = xOf(l), x2 = xOf(r), y1 = yOf(b.top), y2 = yOf(b.bottom);
    if (x1 == null || x2 == null || y1 == null || y2 == null) continue;
    const ext = String(b.extend || '');
    if (ext === 'right' || ext === 'both') x2 = pw;
    if (ext === 'left' || ext === 'both') x1 = 0;
    const bg = cssColor(b.bgcolor);
    const bd = cssColor(b.border_color);
    const left = Math.min(x1, x2);
    const top = Math.min(y1, y2);
    const rw = Math.abs(x2 - x1);
    const rh = Math.max(1, Math.abs(y2 - y1));
    if (bg) { octx.fillStyle = bg; octx.fillRect(left, top, rw, rh); }
    if (bd) { octx.strokeStyle = bd; octx.lineWidth = b.border_width || 1; octx.strokeRect(left, top, rw, rh); }
    if (b.text) {
      octx.fillStyle = cssColor(b.text_color) || '#d6deeb';
      octx.font = '11px system-ui';
      octx.fillText(String(b.text), left + 4, top + 13);
    }
  }
  for (const l of state.draw.lines) {
    const a = idxOf(l.x1, l.xloc);
    const c = idxOf(l.x2, l.xloc);
    if (a == null || c == null || !num(l.y1) || !num(l.y2)) continue;
    let x1 = xOf(a), x2 = xOf(c), y1 = yOf(l.y1), y2 = yOf(l.y2);
    if (x1 == null || x2 == null || y1 == null || y2 == null) continue;
    const ext = String(l.extend || '');
    if (ext === 'right' || ext === 'both') {
      const k = (x2 - x1) || 1;
      y2 = y2 + ((y2 - y1) / k) * (pw - x2);
      x2 = pw;
    }
    if (ext === 'left' || ext === 'both') {
      const k = (x2 - x1) || 1;
      y1 = y1 + ((y2 - y1) / k) * (0 - x1);
      x1 = 0;
    }
    octx.strokeStyle = cssColor(l.color) || '#d6deeb';
    octx.lineWidth = l.width || 1;
    const style = String(l.style || '');
    octx.setLineDash(/dash/.test(style) ? [6, 4] : /dot/.test(style) ? [2, 3] : []);
    octx.beginPath();
    octx.moveTo(x1, y1);
    octx.lineTo(x2, y2);
    octx.stroke();
    octx.setLineDash([]);
  }
  for (const l of state.draw.labels) {
    const i = idxOf(l.x, l.xloc);
    if (i == null || i < 0 || i >= state.data.length) continue;
    let price = l.y;
    const yloc = String(l.yloc || '');
    if (yloc === 'abovebar') price = state.data[i].high;
    else if (yloc === 'belowbar') price = state.data[i].low;
    if (!num(price)) continue;
    const x = xOf(i);
    const y = yOf(price);
    if (x == null || y == null) continue;
    const t = String(l.text || '');
    if (!t) continue;
    octx.font = '11px system-ui';
    const tw = octx.measureText(t).width + 10;
    octx.fillStyle = cssColor(l.color) || 'rgba(41,98,255,.9)';
    octx.fillRect(x - tw / 2, y - 9, tw, 18);
    octx.fillStyle = cssColor(l.textcolor) || '#fff';
    octx.fillText(t, x - tw / 2 + 5, y + 4);
  }
  drawBook(pw);
  octx.restore();
}

function idxOf(v, xloc) {
  if (!num(v)) return null;
  const loc = String(xloc || 'bi');
  if (loc === 'bt' || loc === 'bar_time') {
    const t = v > 1e12 ? v / 1000 : v;
    let lo = 0;
    let hi = state.data.length - 1;
    while (lo < hi) {
      const m = (lo + hi) >> 1;
      if (state.data[m].time < t) lo = m + 1;
      else hi = m;
    }
    return lo;
  }
  return v;
}

function loop() {
  if (state.data.length) {
    const ts = chart.timeScale();
    const N = state.data.length;
    const geom = paneGeom();
    const sig = [
      chartEl.clientWidth, chartEl.clientHeight,
      geom.map((g) => g.top + 'x' + g.height).join(','),
      ts.logicalToCoordinate(0), ts.logicalToCoordinate(N - 1),
      candle.priceToCoordinate(state.data[0].close),
      candle.priceToCoordinate(state.data[N - 1].close),
      state.draw.boxes.length, state.draw.lines.length, state.draw.bg.length,
    ].join('|');
    if (sig !== state.lastSig) { state.lastSig = sig; draw(); }
  }
  requestAnimationFrame(loop);
}

// ---- examples, files, saved scripts ----
const EX = {
  ema: 'EMA cross + RSI (overlay)',
  rsi: 'RSI with levels',
  trap: 'Trap Radar: stop pools',
  iq: 'Trap Radar: 70 IQ meter',
};
for (const k of Object.keys(EX)) {
  const o = document.createElement('option');
  o.value = k;
  o.textContent = EX[k];
  $('ex').appendChild(o);
}
$('ex').onchange = () => {
  const k = $('ex').value;
  if (!k) return;
  const node = $('ex-' + k);
  $('code').value = node ? node.textContent : '';
  $('ex').value = '';
  runScript();
};
$('pf').addEventListener('change', (e) => {
  const f = e.target.files[0];
  e.target.value = '';
  if (!f) return;
  const rd = new FileReader();
  rd.onload = () => {
    $('code').value = String(rd.result);
    $('sname').value = f.name.replace(/\.\w+$/, '');
    log('Loaded ' + f.name, 'ok');
    runScript();
  };
  rd.readAsText(f);
});
$('copy').onclick = async () => {
  try {
    await navigator.clipboard.writeText($('code').value);
    log('Copied script to clipboard', 'ok');
  } catch {
    $('code').select();
    log('Clipboard is blocked here. The script is selected so you can copy it.', 'warn');
  }
};

function store() {
  try { return JSON.parse(localStorage.getItem('pinelab.scripts') || '{}'); }
  catch { return {}; }
}
function putStore(o) {
  try {
    localStorage.setItem('pinelab.scripts', JSON.stringify(o));
    return true;
  } catch {
    log('Could not save in this browser. Use Copy instead.', 'warn');
    return false;
  }
}
function refreshSaved() {
  const sel = $('saved');
  sel.replaceChildren();
  const first = document.createElement('option');
  first.value = '';
  first.textContent = 'Saved scripts...';
  sel.appendChild(first);
  for (const k of Object.keys(store())) {
    const opt = document.createElement('option');
    opt.value = k;
    opt.textContent = k;
    sel.appendChild(opt);
  }
}
$('save').onclick = () => {
  const n = $('sname').value.trim();
  if (!n) { log('Type a name first', 'warn'); return; }
  const s = store();
  s[n] = $('code').value;
  if (putStore(s)) { log('Saved "' + n + '" in this browser only', 'ok'); refreshSaved(); }
};
$('saved').onchange = () => {
  const n = $('saved').value;
  if (!n) return;
  const s = store();
  if (s[n] !== undefined) {
    $('code').value = s[n];
    $('sname').value = n;
    runScript();
  }
};
$('del').onclick = () => {
  const n = $('saved').value;
  if (!n) return;
  const s = store();
  delete s[n];
  putStore(s);
  refreshSaved();
  log('Deleted "' + n + '"');
};

const USER_KEY = 'pinelab.userKey';
const USER_BASE = 'pinelab.userBase';
function loadOwnKey() {
  try {
    const key = localStorage.getItem(USER_KEY) || '';
    const base = localStorage.getItem(USER_BASE) || '';
    if (key) {
      $('own-key').value = key;
      $('own-key-on').checked = true;
      $('own-key-box').hidden = false;
    }
    if (base) $('own-base').value = base;
  } catch { /* private mode */ }
}
$('own-key-on').addEventListener('change', () => {
  $('own-key-box').hidden = !$('own-key-on').checked;
});
function persistOwnKey() {
  try {
    if (!$('own-key-on').checked) return;
    const key = $('own-key').value.trim();
    const base = $('own-base').value.trim();
    if (key) localStorage.setItem(USER_KEY, key);
    else localStorage.removeItem(USER_KEY);
    if (base) localStorage.setItem(USER_BASE, base);
    else localStorage.removeItem(USER_BASE);
  } catch { /* private mode */ }
}
function scriptName(description) {
  const clean = description.replace(/\s+/g, ' ').trim().slice(0, 42);
  return clean || 'Generated indicator';
}
function saveNamed(name, code) {
  const saved = store();
  saved[name] = code;
  if (putStore(saved)) {
    refreshSaved();
    $('saved').value = name;
  }
}
function latestPineError() {
  const row = document.querySelector('#con .err');
  if (!row) return 'PineTS rejected the script.';
  return row.textContent.replace(/^\d{2}:\d{2}:\d{2}\s+/, '');
}
async function callGenerate(description, previous, error) {
  persistOwnKey();
  const headers = { 'Content-Type': 'application/json' };
  const body = { description };
  if ($('own-key-on').checked) {
    const key = $('own-key').value.trim();
    if (key) headers['x-user-key'] = key;
    const base = $('own-base').value.trim();
    if (base) body.baseUrl = base;
  }
  if (previous) body.previous = previous;
  if (error) body.error = error;
  const response = await fetch('/api/generate', { method: 'POST', headers, body: JSON.stringify(body) });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.error || ('Generator returned HTTP ' + response.status));
  if (!data.script) throw new Error('The generator returned no script.');
  return data.script;
}
$('describe-go').onclick = async () => {
  const description = $('describe').value.trim();
  const status = $('describe-status');
  if (!description) {
    status.textContent = 'Type what the indicator should do.';
    return;
  }
  if (description.length > 500) {
    status.textContent = 'Keep the description to 500 characters.';
    return;
  }
  if (state.data.length < 30) {
    status.textContent = 'Load candles first, then try again.';
    return;
  }
  const button = $('describe-go');
  button.disabled = true;
  const name = scriptName(description);
  $('sname').value = name;
  let previous = '';
  let pineError = '';
  try {
    for (let attempt = 0; attempt < 3; attempt++) {
      status.textContent = attempt === 0
        ? 'Writing the script…'
        : 'PineTS rejected it. Asking for a fix (' + attempt + ' of 2)…';
      const script = await callGenerate(description, previous, pineError);
      previous = script;
      $('code').value = script;
      state.inputOverrides = {};
      inputSig = '';
      saveNamed(name, script);
      await runScript();
      if ($('chartbox').dataset.status === 'ok') {
        status.textContent = 'On the chart, saved as “' + name + '”. Generated scripts can be wrong. Rename it below if you want.';
        log('Generated indicator saved as "' + name + '".', 'ok');
        return;
      }
      pineError = latestPineError();
    }
    status.textContent = 'Still failing after two fixes. ' + pineError;
  } catch (err) {
    status.textContent = err.message;
    log(err.message, 'err');
  } finally {
    button.disabled = false;
  }
};
loadOwnKey();

async function loadMeta() {
  try {
    const r = await fetch('data/meta.json');
    if (!r.ok) throw new Error('missing');
    const j = await r.json();
    const when = new Date(j.generatedAt);
    const label = Number.isNaN(when.getTime())
      ? 'snapshot time unknown'
      : 'snapshot ' + when.toISOString().slice(0, 16).replace('T', ' ') + ' UTC';
    $('snap').textContent = label;
    $('snap').title = 'Candles saved in data/ were fetched from Hyperliquid at ' + (j.generatedAt || 'an unknown time');
  } catch {
    $('snap').textContent = 'snapshot unavailable';
  }
}

new ResizeObserver(() => { state.lastSig = ''; }).observe(chartEl);
function bytesToB64url(bytes) {
  let s = '';
  for (let i = 0; i < bytes.length; i++) s += String.fromCharCode(bytes[i]);
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}
function b64urlToBytes(text) {
  const pad = text.length % 4 === 0 ? '' : '='.repeat(4 - (text.length % 4));
  const bin = atob(text.replace(/-/g, '+').replace(/_/g, '/') + pad);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}
async function packShare(obj) {
  const bytes = new TextEncoder().encode(JSON.stringify(obj));
  const stream = new Blob([bytes]).stream().pipeThrough(new CompressionStream('gzip'));
  const buf = new Uint8Array(await new Response(stream).arrayBuffer());
  return bytesToB64url(buf);
}
async function unpackShare(text) {
  const stream = new Blob([b64urlToBytes(text)]).stream().pipeThrough(new DecompressionStream('gzip'));
  const json = await new Response(stream).text();
  return JSON.parse(json);
}
function sharePayload() {
  return {
    v: 1,
    sym: $('sym').value,
    iv: $('iv').value,
    code: $('code').value,
    name: $('sname').value.trim(),
    inputs: state.inputOverrides,
  };
}
async function readShare() {
  const hash = location.hash.startsWith('#p=') ? location.hash.slice(3) : '';
  if (!hash) return null;
  try {
    const obj = await unpackShare(hash);
    if (!obj || typeof obj.code !== 'string') return null;
    return obj;
  } catch (err) {
    log('This share link could not be read: ' + err.message, 'err');
    return null;
  }
}
async function copyShareLink() {
  try {
    const packed = await packShare(sharePayload());
    const url = location.origin + location.pathname + '#p=' + packed;
    history.replaceState(null, '', '#p=' + packed);
    try {
      await navigator.clipboard.writeText(url);
      log('Share link copied. Opening it restores the script, symbol and timeframe.', 'ok');
    } catch {
      log('Share link is in the address bar. Copy it from there.', 'warn');
    }
    $('msg').textContent = 'Share link is in the address bar.';
  } catch (err) {
    log('Could not build a share link: ' + err.message, 'err');
  }
}
$('share').onclick = () => copyShareLink();

function hitCount(row) {
  return (row.hits || []).reduce((n, h) => n + h.count, 0);
}
let scanWorker = null;
let scanSeq = 0;
function renderScan(rows) {
  const host = $('scan-out');
  host.replaceChildren();
  const table = document.createElement('table');
  table.className = 'scan';
  const head = document.createElement('tr');
  const cols = [
    ['sym', 'Coin'],
    ['count', 'Hits'],
    ['what', 'Signals'],
  ];
  for (const [key, label] of cols) {
    const th = document.createElement('th');
    th.scope = 'col';
    th.textContent = label;
    th.addEventListener('click', () => {
      const dir = th.dataset.dir === 'asc' ? 'desc' : 'asc';
      const sorted = rows.slice().sort((a, b) => {
        const av = key === 'count' ? hitCount(a) : key === 'sym' ? a.sym : a.hits.map((h) => h.title).join(', ');
        const bv = key === 'count' ? hitCount(b) : key === 'sym' ? b.sym : b.hits.map((h) => h.title).join(', ');
        const cmp = typeof av === 'number' ? av - bv : String(av).localeCompare(String(bv));
        return dir === 'asc' ? cmp : -cmp;
      });
      renderScan(sorted);
    });
    head.appendChild(th);
  }
  table.appendChild(head);
  for (const row of rows) {
    const tr = document.createElement('tr');
    tr.tabIndex = 0;
    const open = () => { $('sym').value = row.sym; loadSymbol(row.sym, $('iv').value); };
    tr.addEventListener('click', open);
    tr.addEventListener('keydown', (e) => { if (e.key === 'Enter') open(); });
    const coin = document.createElement('td');
    coin.textContent = row.sym;
    const hits = document.createElement('td');
    hits.textContent = row.error ? '—' : String(hitCount(row));
    const what = document.createElement('td');
    if (row.error) {
      what.className = 'err';
      what.textContent = row.error;
    } else if (!row.hits.length) {
      what.textContent = 'No signal in this window';
    } else {
      what.textContent = row.hits.map((h) => h.title + ' ×' + h.count).join(', ');
    }
    tr.append(coin, hits, what);
    table.appendChild(tr);
  }
  host.appendChild(table);
}
$('scan').onclick = async () => {
  const btn = $('scan');
  const id = ++scanSeq;
  btn.disabled = true;
  $('scan-out').textContent = 'Loading candles for six coins…';
  const iv = $('iv').value;
  const books = {};
  try {
    await Promise.all(['BTC', 'ETH', 'SOL', 'HYPE', 'XRP', 'DOGE'].map(async (sym) => {
      const book = {};
      await Promise.all(['15m', '1h', '4h', '1d'].map(async (x) => {
        const pack = await fetchCandles(sym, x);
        if (pack) book[x] = pack.rows;
      }));
      books[sym] = book;
    }));
    if (id !== scanSeq) return;
    $('scan-out').textContent = 'Scanning in the background. The chart stays usable.';
    if (!scanWorker) {
      scanWorker = new Worker(new URL('./scanner-worker.js', import.meta.url), { type: 'module' });
      scanWorker.onerror = (ev) => {
        btn.disabled = false;
        log('Scanner failed to start: ' + (ev.message || 'worker error'), 'err');
      };
    }
    scanWorker.onmessage = (ev) => {
      if (!ev.data || ev.data.id !== scanSeq) return;
      btn.disabled = false;
      const rows = ev.data.rows.slice().sort((a, b) => hitCount(b) - hitCount(a) || a.sym.localeCompare(b.sym));
      renderScan(rows);
      const fired = rows.filter((r) => hitCount(r) > 0).length;
      log('Scan finished. ' + fired + ' of ' + rows.length + ' coins fired in the window.', 'ok');
    };
    scanWorker.postMessage({
      id,
      code: $('code').value,
      tf: tfOf(iv),
      step: stepOf(iv),
      lastN: Math.max(1, Math.min(200, parseInt($('scan-n').value, 10) || 20)),
      books,
    });
  } catch (err) {
    btn.disabled = false;
    $('scan-out').textContent = '';
    log('Scan could not load candles: ' + err.message, 'err');
  }
};

const LAB_FIELDS = [
  ['len', 'Swing', 1, 2],
  ['reclaimBars', 'Reclaim', 1, 0],
  ['hold', 'Hold bars', 1, 1],
  ['stopAtr', 'Stop ATR', 0.1, 0.2],
  ['targetAtr', 'Target ATR', 0.1, 0.2],
  ['mood', 'Mood filter', 1, 0],
];
const labSettings = { ...DEFAULTS };
function labControls() {
  const host = $('lab-settings');
  for (const [key, label, step] of LAB_FIELDS) {
    const lab = document.createElement('label');
    lab.textContent = label + ' ';
    const input = document.createElement('input');
    input.type = 'number';
    input.step = String(step);
    input.value = String(labSettings[key]);
    input.style.width = '64px';
    input.addEventListener('change', () => {
      const n = Number(input.value);
      if (Number.isFinite(n)) labSettings[key] = n;
    });
    lab.appendChild(input);
    host.appendChild(lab);
  }
}
function paintEquity(plain, mood) {
  const canvas = $('lab-eq');
  const ctx = canvas.getContext('2d');
  const w = canvas.width;
  const h = canvas.height;
  ctx.clearRect(0, 0, w, h);
  const draw = (curve, color) => {
    if (!curve || curve.length < 2) return;
    const min = Math.min(...curve);
    const max = Math.max(...curve);
    ctx.strokeStyle = color;
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    curve.forEach((v, i) => {
      const x = 4 + (i / (curve.length - 1)) * (w - 8);
      const y = h - 6 - ((v - min) / ((max - min) || 1)) * (h - 12);
      if (i === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    });
    ctx.stroke();
  };
  draw(plain, '#ef5350');
  draw(mood, '#7cf0c0');
}
function fmtPct(v) {
  if (!Number.isFinite(v)) return '—';
  return (v * 100).toFixed(1) + '%';
}
function fmtStat(s) {
  if (!s) return '—';
  return fmtPct(s.ret) + ' · ' + s.trades + ' trades · win ' + Math.round(s.winRate * 100) + '% · PF ' + (Number.isFinite(s.profitFactor) ? s.profitFactor.toFixed(2) : '∞') + ' · avg R ' + s.avgR.toFixed(2);
}
$('lab-one').onclick = () => {
  if (state.data.length < 30) { log('Load candles before the lab.', 'warn'); return; }
  const plain = backtest(state.data, { ...labSettings, useMood: false });
  const mood = backtest(state.data, { ...labSettings, useMood: true });
  paintEquity(plain.curve, mood.curve);
  $('lab-one-out').textContent = state.sym + ' ' + state.iv + '. No filter: ' + fmtStat(plain.stats) + '. Crowd-mood filter (only fade when the 70 IQ port is past the threshold): ' + fmtStat(mood.stats) + '. Red curve is unfiltered, mint is filtered.';
};
$('lab-grid').onclick = async () => {
  const btn = $('lab-grid');
  btn.disabled = true;
  $('lab-summary').textContent = 'Running the grid on the six coins and four timeframes…';
  const cells = [];
  try {
    for (const sym of ['BTC', 'ETH', 'SOL', 'HYPE', 'XRP', 'DOGE']) {
      for (const iv of ['15m', '1h', '4h', '1d']) {
        const pack = await fetchCandles(sym, iv);
        if (!pack) {
          cells.push({ sym, iv, plain: null, mood: null });
          continue;
        }
        cells.push({
          sym,
          iv,
          plain: backtest(pack.rows, { ...labSettings, useMood: false }).stats,
          mood: backtest(pack.rows, { ...labSettings, useMood: true }).stats,
        });
        await new Promise((r) => setTimeout(r, 0));
      }
    }
    const sum = gridSummary(cells.filter((c) => c.plain));
    $('lab-summary').textContent =
      'On the candles loaded just now, default-or-edited settings were positive on ' + sum.plainPositive + ' of ' + sum.cells +
      ' cells without the crowd filter and ' + sum.moodPositive + ' of ' + sum.cells + ' with it. Median return ' +
      fmtPct(sum.plainMedian) + ' without the filter and ' + fmtPct(sum.moodMedian) +
      ' with it. A positive cell is not a consistent edge, and a negative median means the defaults do not pay on this sample.';
    const host = $('lab-grid-out');
    host.replaceChildren();
    const table = document.createElement('table');
    table.className = 'scan';
    const head = document.createElement('tr');
    for (const label of ['Coin', 'TF', 'No filter', 'With mood filter']) {
      const th = document.createElement('th');
      th.textContent = label;
      head.appendChild(th);
    }
    table.appendChild(head);
    const sorted = cells.slice().sort((a, b) => (b.plain?.ret || -999) - (a.plain?.ret || -999));
    for (const c of sorted) {
      const tr = document.createElement('tr');
      const open = () => { $('sym').value = c.sym; $('iv').value = c.iv; loadSymbol(c.sym, c.iv); };
      tr.addEventListener('click', open);
      for (const text of [c.sym, c.iv, c.plain ? fmtPct(c.plain.ret) : '—', c.mood ? fmtPct(c.mood.ret) : '—']) {
        const td = document.createElement('td');
        td.textContent = text;
        tr.appendChild(td);
      }
      table.appendChild(tr);
    }
    host.appendChild(table);
  } finally {
    btn.disabled = false;
  }
};
labControls();

const GALLERY = [
  { name: 'EMA cross', from: 'ex-ema', blurb: 'Two EMAs, arrows and a faint background.' },
  { name: 'RSI levels', from: 'ex-rsi', blurb: 'RSI with dashed 70, 50 and 30.' },
  { name: 'Stop pools', from: 'ex-trap', blurb: 'Trap Radar zones and TRAP arrows.' },
  { name: '70 IQ meter', from: 'ex-iq', blurb: 'Crowd-mood columns.' },
  { name: 'EMA ribbon', file: 'pine-examples/ema_ribbon.pine', blurb: 'Five EMAs. Written here.' },
  { name: 'Rolling VWAP', file: 'pine-examples/rolling_vwap.pine', blurb: 'Length VWAP, not a session VWAP. Written here.' },
  { name: 'Supertrend', file: 'pine-examples/supertrend.pine', blurb: 'ATR band and flip arrows. Written here.' },
  { name: 'Order blocks', file: 'pine-examples/order_blocks.pine', blurb: 'Last opposite candle before a break. A drawing aid, not an edge. Written here.' },
];
const galleryHost = $('gallery');
for (const item of GALLERY) {
  const btn = document.createElement('button');
  btn.type = 'button';
  btn.textContent = item.name;
  btn.title = item.blurb;
  btn.addEventListener('click', async () => {
    try {
      const code = item.from
        ? $(item.from).textContent
        : await (await fetch(item.file)).text();
      $('code').value = code;
      $('sname').value = item.name;
      inputSig = '';
      state.inputOverrides = {};
      log('Gallery: ' + item.name + '. ' + item.blurb, 'ok');
      runScript();
    } catch (err) {
      log('Could not load ' + item.name + ': ' + err.message, 'err');
    }
  });
  galleryHost.appendChild(btn);
}


let liveSocket = null;
let liveOn = false;
let liveBarTime = null;
function upsertBar(bar) {
  const data = state.data;
  if (!data.length) return;
  if (bar.time > data[data.length - 1].time) data.push(bar);
  else if (bar.time === data[data.length - 1].time) data[data.length - 1] = bar;
  else return;
  candle.update({ time: bar.time, open: bar.open, high: bar.high, low: bar.low, close: bar.close });
}
function fireAlerts(closedTime) {
  const hits = (state.lastShapes || []).filter((s) => s.time === closedTime);
  if (!hits.length) return;
  const text = state.sym + ' ' + state.iv + ': ' + hits.map((h) => h.title).join(', ');
  log('Alert on candle close: ' + text, 'warn');
  let url = '';
  try { url = localStorage.getItem('pinelab.webhook') || ''; } catch { url = ''; }
  if (!url) {
    log('No webhook is saved in this browser, so the alert stayed on the page.', 'warn');
    return;
  }
  const body = /discord\.com\/api\/webhooks/i.test(url)
    ? { content: text }
    : { text, symbol: state.sym, interval: state.iv };
  fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
    .then((r) => log(r.ok ? 'Webhook accepted the alert.' : 'Webhook returned HTTP ' + r.status, r.ok ? 'ok' : 'err'))
    .catch((err) => log('Webhook failed: ' + err.message, 'err'));
}
function startLive() {
  if (liveSocket) { liveSocket.close(); liveSocket = null; }
  if (!liveOn) {
    log('Live feed stopped.', 'ok');
    return;
  }
  if (state.kind !== 'live' && state.kind !== 'snapshot') {
    log('Live mode needs a Hyperliquid symbol. Demo data and CSV files have no websocket.', 'warn');
    liveOn = false;
    $('live-btn').textContent = 'Live candles';
    return;
  }
  const sym = state.sym;
  const iv = state.iv;
  liveBarTime = state.data.length ? state.data[state.data.length - 1].time : null;
  let socket;
  try { socket = new WebSocket('wss://api.hyperliquid.xyz/ws'); }
  catch (err) { log('Could not open the live feed: ' + err.message, 'err'); return; }
  liveSocket = socket;
  socket.onopen = () => {
    if (socket !== liveSocket) return;
    socket.send(JSON.stringify({ method: 'subscribe', subscription: { type: 'candle', coin: sym, interval: iv } }));
    log('Live feed subscribed: ' + sym + ' ' + iv + '.', 'ok');
  };
  socket.onmessage = (ev) => {
    if (socket !== liveSocket) return;
    let msg;
    try { msg = JSON.parse(ev.data); } catch { return; }
    if (!msg || msg.channel !== 'candle' || !msg.data) return;
    const c = msg.data;
    if (c.s !== sym || c.i !== iv) return;
    const time = Math.floor(c.t / 1000);
    const bar = { time, open: +c.o, high: +c.h, low: +c.l, close: +c.c, volume: +c.v || 0 };
    const closed = liveBarTime != null && time !== liveBarTime;
    const closedTime = liveBarTime;
    liveBarTime = time;
    upsertBar(bar);
    if (closed) runScript().then(() => fireAlerts(closedTime));
  };
  socket.onerror = () => log('The live websocket reported an error.', 'err');
}
$('live-btn').onclick = () => {
  liveOn = !liveOn;
  $('live-btn').textContent = liveOn ? 'Stop live' : 'Live candles';
  $('live-btn').setAttribute('aria-pressed', liveOn ? 'true' : 'false');
  startLive();
};
try {
  const savedHook = localStorage.getItem('pinelab.webhook') || '';
  if (savedHook) $('hook').value = savedHook;
} catch { /* private mode */ }
$('hook-save').onclick = () => {
  const value = $('hook').value.trim();
  try {
    if (!value) {
      localStorage.removeItem('pinelab.webhook');
      log('Webhook removed from this browser.', 'ok');
      return;
    }
    const parsed = new URL(value);
    if (parsed.protocol !== 'https:') {
      log('The webhook has to be an https URL.', 'err');
      return;
    }
    localStorage.setItem('pinelab.webhook', value);
    log('Webhook saved in this browser only. It is not in the project.', 'ok');
  } catch {
    log('Could not save that webhook URL.', 'err');
  }
};

async function boot() {
  refreshSaved();
  requestAnimationFrame(loop);
  state.bundleReady = Promise.resolve();
  loadMeta();
  const shared = await readShare();
  if (shared) {
    $('code').value = shared.code;
    if (shared.sym && [...$('sym').options].some((o) => o.value === shared.sym)) $('sym').value = shared.sym;
    if (shared.iv && [...$('iv').options].some((o) => o.value === shared.iv)) $('iv').value = shared.iv;
    if (shared.name) $('sname').value = shared.name;
    if (shared.inputs && typeof shared.inputs === 'object') state.inputOverrides = shared.inputs;
    log('Opened a shared script for ' + $('sym').value + ' ' + $('iv').value + '.', 'ok');
  } else {
    $('code').value = $('ex-ema').textContent;
  }
  loadSymbol($('sym').value, $('iv').value);
}
boot();
