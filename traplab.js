// Reimplemented from the Trap Radar Pine scripts. The original analyze() and
// backtest() functions were not in the project archive.

export const DEFAULTS = {
  len: 5,
  tolAtr: 0.25,
  fadeBars: 40,
  reclaimBars: 3,
  cap: 24,
  hold: 10,
  stopAtr: 1,
  targetAtr: 1.5,
  mood: 25,
};

function wilder(trs, len) {
  const out = new Array(trs.length).fill(NaN);
  let seed = 0;
  for (let i = 0; i < trs.length; i++) {
    if (i < len) {
      seed += trs[i];
      if (i === len - 1) out[i] = seed / len;
    } else {
      out[i] = (out[i - 1] * (len - 1) + trs[i]) / len;
    }
  }
  return out;
}

export function atr(bars, len = 14) {
  const trs = bars.map((b, i) => {
    if (i === 0) return b.high - b.low;
    const prev = bars[i - 1].close;
    return Math.max(b.high - b.low, Math.abs(b.high - prev), Math.abs(b.low - prev));
  });
  return wilder(trs, len);
}

function ema(values, len) {
  const out = new Array(values.length).fill(NaN);
  const k = 2 / (len + 1);
  let prev = NaN;
  let seed = 0;
  let n = 0;
  for (let i = 0; i < values.length; i++) {
    const v = values[i];
    if (!Number.isFinite(v)) continue;
    if (!Number.isFinite(prev)) {
      seed += v;
      n++;
      if (n === len) {
        prev = seed / len;
        out[i] = prev;
      }
      continue;
    }
    prev = v * k + prev * (1 - k);
    out[i] = prev;
  }
  return out;
}

function rsi(closes, len) {
  const gains = [];
  const losses = [];
  for (let i = 0; i < closes.length; i++) {
    if (i === 0) { gains.push(0); losses.push(0); continue; }
    const d = closes[i] - closes[i - 1];
    gains.push(Math.max(d, 0));
    losses.push(Math.max(-d, 0));
  }
  const ag = wilder(gains, len);
  const al = wilder(losses, len);
  return closes.map((_, i) => {
    if (!Number.isFinite(ag[i]) || !Number.isFinite(al[i])) return NaN;
    if (al[i] === 0) return 100;
    const rs = ag[i] / al[i];
    return 100 - 100 / (1 + rs);
  });
}

function stdev(values, len, i) {
  if (i < len - 1) return NaN;
  let s = 0;
  for (let k = i - len + 1; k <= i; k++) s += values[k];
  const m = s / len;
  let v = 0;
  for (let k = i - len + 1; k <= i; k++) {
    const d = values[k] - m;
    v += d * d;
  }
  return Math.sqrt(v / len);
}

function sma(values, len, i) {
  if (i < len - 1) return NaN;
  let s = 0;
  for (let k = i - len + 1; k <= i; k++) s += values[k];
  return s / len;
}

/** JS port of the 70 IQ meter weights. Not a second Pine run. */
export function crowdScore(bars) {
  const closes = bars.map((b) => b.close);
  const vols = bars.map((b) => b.volume || 0);
  const atrs = atr(bars, 14);
  const rsiN = rsi(closes, 14).map((v) => (Number.isFinite(v) ? (v - 50) / 50 : NaN));
  const ema20 = ema(closes, 20);
  const distN = closes.map((c, i) => {
    if (!Number.isFinite(ema20[i]) || !Number.isFinite(atrs[i]) || atrs[i] === 0) return NaN;
    return Math.max(-1, Math.min(1, (c - ema20[i]) / atrs[i] / 3));
  });
  const run = new Array(bars.length).fill(0);
  for (let i = 0; i < bars.length; i++) {
    const up = bars[i].close > bars[i].open;
    const dn = bars[i].close < bars[i].open;
    const prev = i ? run[i - 1] : 0;
    run[i] = up ? (prev > 0 ? prev + 1 : 1) : dn ? (prev < 0 ? prev - 1 : -1) : 0;
  }
  const runN = run.map((v) => Math.max(-1, Math.min(1, v / 5)));
  const volN = vols.map((v, i) => {
    const sd = stdev(vols, 50, i);
    const mean = sma(vols, 50, i);
    if (!Number.isFinite(sd) || sd === 0) return 0;
    const z = Math.max(0, Math.min(1, ((v - mean) / sd) / 3));
    const sign = bars[i].close > bars[i].open ? 1 : bars[i].close < bars[i].open ? -1 : 0;
    return z * sign;
  });
  const raw = closes.map((_, i) => {
    if (![rsiN[i], distN[i], runN[i]].every(Number.isFinite)) return NaN;
    return 100 * (0.3 * rsiN[i] + 0.3 * distN[i] + 0.2 * runN[i] + 0.2 * volN[i]);
  });
  return ema(raw, 3);
}

function confirmedPivot(bars, i, len, isHigh) {
  const p = i - len;
  if (p < len || i >= bars.length) return NaN;
  const v = isHigh ? bars[p].high : bars[p].low;
  for (let k = p - len; k <= p + len; k++) {
    if (k === p) continue;
    const x = isHigh ? bars[k].high : bars[k].low;
    if (isHigh ? x >= v : x <= v) return NaN;
  }
  return v;
}

export function analyze(bars, settings = {}) {
  const s = { ...DEFAULTS, ...settings };
  const atrs = atr(bars, 14);
  const pools = [];
  const signals = [];
  for (let i = 0; i < bars.length; i++) {
    const a = atrs[i];
    const ph = confirmedPivot(bars, i, s.len, true);
    const pl = confirmedPivot(bars, i, s.len, false);
    if (Number.isFinite(a) && a > 0) {
      if (Number.isFinite(ph)) addPool(pools, ph, true, i, a, s);
      if (Number.isFinite(pl)) addPool(pools, pl, false, i, a, s);
    }
    let bear = false;
    let bull = false;
    for (const p of pools) {
      if (!p.swept) {
        const swept = p.isHigh ? bars[i].high > p.lvl : bars[i].low < p.lvl;
        if (swept) {
          p.swept = true;
          p.sweptAt = i;
        }
      }
      if (p.swept && !p.signaled && i - p.sweptAt <= s.reclaimBars) {
        if (p.isHigh && bars[i].close < p.lvl) {
          bear = true;
          p.signaled = true;
        } else if (!p.isHigh && bars[i].close > p.lvl) {
          bull = true;
          p.signaled = true;
        }
      }
    }
    for (let k = pools.length - 1; k >= 0; k--) {
      const p = pools[k];
      if (p.swept && i - p.sweptAt > s.fadeBars) pools.splice(k, 1);
    }
    if (bear) signals.push({ i, side: 'short', level: bars[i].close });
    if (bull) signals.push({ i, side: 'long', level: bars[i].close });
  }
  return { signals, pools };
}

function addPool(pools, lvl, isHigh, i, a, s) {
  for (const p of pools) {
    if (p.isHigh === isHigh && !p.swept && Math.abs(p.lvl - lvl) <= s.tolAtr * a) {
      p.touches += 1;
      p.lvl = isHigh ? Math.max(p.lvl, lvl) : Math.min(p.lvl, lvl);
      return;
    }
  }
  pools.push({ lvl, isHigh, touches: 1, swept: false, sweptAt: -1, signaled: false, born: i });
  if (pools.length > s.cap) pools.shift();
}

export function backtest(bars, settings = {}) {
  const s = { ...DEFAULTS, ...settings };
  const { signals } = analyze(bars, s);
  const atrs = atr(bars, 14);
  const mood = s.useMood ? crowdScore(bars) : null;
  const trades = [];
  let lastExit = -1;
  for (const sig of signals) {
    if (sig.i <= lastExit) continue;
    if (mood) {
      const score = mood[sig.i];
      if (!Number.isFinite(score)) continue;
      if (sig.side === 'short' && score < s.mood) continue;
      if (sig.side === 'long' && score > -s.mood) continue;
    }
    const entryBar = sig.i + 1;
    if (entryBar >= bars.length) continue;
    const risk = atrs[sig.i];
    if (!Number.isFinite(risk) || risk <= 0) continue;
    const dir = sig.side === 'long' ? 1 : -1;
    const entry = bars[entryBar].open;
    const stop = entry - dir * s.stopAtr * risk;
    const target = entry + dir * s.targetAtr * risk;
    let exit = entry;
    let exitBar = entryBar;
    let reason = 'time';
    const last = Math.min(bars.length - 1, entryBar + s.hold - 1);
    for (let j = entryBar; j <= last; j++) {
      const b = bars[j];
      const stopHit = dir === 1 ? b.low <= stop : b.high >= stop;
      const targetHit = dir === 1 ? b.high >= target : b.low <= target;
      if (stopHit) { exit = stop; exitBar = j; reason = 'stop'; break; }
      if (targetHit) { exit = target; exitBar = j; reason = 'target'; break; }
      exit = b.close;
      exitBar = j;
    }
    trades.push({
      side: sig.side,
      entryBar,
      exitBar,
      entry,
      exit,
      reason,
      pnl: dir * (exit - entry) / entry,
      r: dir * (exit - entry) / risk,
    });
    lastExit = exitBar;
  }
  let eq = 1;
  let peak = 1;
  let maxDd = 0;
  let wins = 0;
  let gp = 0;
  let gl = 0;
  const curve = [1];
  for (const t of trades) {
    if (t.pnl > 0) { wins++; gp += t.pnl; }
    else gl += Math.abs(t.pnl);
    eq *= 1 + t.pnl;
    curve.push(eq);
    peak = Math.max(peak, eq);
    maxDd = Math.max(maxDd, peak > 0 ? (peak - eq) / peak : 0);
  }
  return {
    trades,
    curve,
    stats: {
      trades: trades.length,
      winRate: trades.length ? wins / trades.length : 0,
      profitFactor: gl === 0 ? (gp > 0 ? Infinity : 0) : gp / gl,
      maxDd,
      avgR: trades.length ? trades.reduce((sum, t) => sum + t.r, 0) / trades.length : 0,
      ret: eq - 1,
    },
  };
}

export function gridSummary(cells) {
  const pos = (key) => cells.filter((c) => c[key] && c[key].ret > 0).length;
  const median = (key) => {
    const xs = cells.map((c) => c[key]?.ret).filter((v) => Number.isFinite(v)).sort((a, b) => a - b);
    if (!xs.length) return 0;
    const m = Math.floor(xs.length / 2);
    return xs.length % 2 ? xs[m] : (xs[m - 1] + xs[m]) / 2;
  };
  return {
    cells: cells.length,
    plainPositive: pos('plain'),
    moodPositive: pos('mood'),
    plainMedian: median('plain'),
    moodMedian: median('mood'),
  };
}
