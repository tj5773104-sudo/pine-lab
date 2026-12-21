import { readFileSync } from 'node:fs';
import { Indicator, PineTS } from '../vendor/pinets.min.browser.es.js';

const descriptions = [
  'RSI divergence with buy and sell arrows',
  'Rolling VWAP with upper and lower bands one standard deviation away',
  'Supertrend that changes colour when the direction flips',
  'MACD histogram coloured green above zero and red below',
  'Bollinger squeeze: plot the bandwidth and mark bars when the bands are unusually tight',
  'Volume spike markers when volume is more than twice its 20-bar average',
  'EMA ribbon using lengths 8, 21 and 55 on the price',
  'Stochastic oscillator with dashed lines at 80 and 20',
  'ATR trailing stop drawn as a line on the price',
  'Donchian channel of the highest high and lowest low over 20 bars',
  'CCI with overbought and oversold levels at 100 and -100',
  'On-balance volume as a line in a lower pane',
  'Williams percent R with dashed levels at -20 and -80',
  'Keltner channels around a 20-period EMA',
  'Green or red background tint when the close is above or below the 50 EMA',
  'Parabolic SAR dots on the price',
  'Money flow index with a midline at 50',
  'Hull moving average of the close on the price chart',
  'Choppiness index in a lower pane with a level at 61.8',
  'Columns showing whether the bar closed up or down, scaled by volume',
];

const base = process.argv[2];
if (!base || base.startsWith('-')) {
  console.error('Usage: npm run eval -- <baseUrl>');
  process.exit(1);
}

const rows = JSON.parse(readFileSync(new URL('../data/BTC_1h.json', import.meta.url), 'utf8')).slice(-300);
const candles = rows.map((row) => ({
  openTime: row[0] * 1000,
  closeTime: (row[0] + 3600) * 1000 - 1,
  open: row[1],
  high: row[2],
  low: row[3],
  close: row[4],
  volume: row[5],
}));

function draws(plots) {
  for (const [key, plot] of Object.entries(plots || {})) {
    if (key.startsWith('__') || !plot) continue;
    const style = String(plot.options?.style || '');
    const data = Array.isArray(plot.data) ? plot.data : [];
    if (style === 'shape' || style === 'char') {
      if (data.some((point) => point.value === true || (typeof point.value === 'number' && point.value !== 0 && Number.isFinite(point.value)))) return true;
      continue;
    }
    if (data.some((point) => typeof point.value === 'number' && Number.isFinite(point.value))) return true;
  }
  return false;
}

async function judge(script) {
  const pine = new PineTS(candles, 'BTC', '60');
  const result = await pine.run(new Indicator(script));
  if (!draws(result.plots)) return 'no plot or shape';
  return '';
}

const endpoint = base.replace(/\/$/, '') + '/api/generate';
const headers = { 'Content-Type': 'application/json' };
if (process.env.EVAL_TOKEN) headers['x-eval-token'] = process.env.EVAL_TOKEN;

let passed = 0;
console.log('description'.padEnd(42) + 'result');
for (const description of descriptions) {
  let result = 'fail';
  try {
    const response = await fetch(endpoint, {
      method: 'POST',
      headers,
      body: JSON.stringify({ description }),
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(data.error || ('HTTP ' + response.status));
    const problem = await judge(data.script);
    if (problem) throw new Error(problem);
    result = 'pass';
    passed += 1;
  } catch (err) {
    result = 'fail: ' + (err && err.message ? err.message : err);
  }
  console.log(description.slice(0, 40).padEnd(42) + result.slice(0, 80));
}
const rate = Math.round(100 * passed / descriptions.length);
console.log('');
console.log(passed + '/' + descriptions.length + ' passed (' + rate + '%)');
