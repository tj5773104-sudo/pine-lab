# START HERE: Pine Lab

Read this first, then read `BUILD_PROMPT.md` for the actual job.

## What this is

A static website (no build step, no backend) that works like a stripped-down TradingView:
a candlestick chart, a Pine Script editor, and a runner. The user pastes or uploads any
Pine Script v5/v6 indicator and it draws on real Hyperliquid candles.

It also carries the owner's own indicator, **Trap Radar** ("the 70 IQ bar"): it shades the price
zones where retail traders likely put their stop losses, flags a TRAP arrow when price sweeps a
zone and snaps back, and shows a crowd-mood meter. The scripts are in `pine-examples/`.

## Status: be honest about it

- `index.html` was written WITHOUT being run in a real browser. Syntax-checked only.
- The Pine engine (PineTS) was never executed in the author's sandbox. The code that reads its
  output (`plots` object shapes) was written from its type definitions and source. Expect
  small bugs, mostly in how plots, shapes, boxes, lines and labels are read and drawn.
- Your first job is to run it for real and fix whatever is broken. See `BUILD_PROMPT.md`, Phase 1.

## Layout

```
index.html                  the whole app (HTML + CSS + JS in one file)
vendor/                     self-hosted libraries (no CDN needed)
  lightweight-charts...js     TradingView Lightweight Charts 5.0.8 (Apache-2.0)
  pinets.min.browser.es.js    PineTS 0.13.1, the Pine runtime (AGPL-3.0)
data/                       saved real Hyperliquid candles, {COIN}_{INTERVAL}.json
  rows are [unixSeconds, open, high, low, close, volume]
  meta.json                   when the snapshot was generated
scripts/update-data.mjs     refreshes data/ from Hyperliquid (Node 18+, no deps)
.github/workflows/          cron job that refreshes data every 4 hours
pine-examples/              the Trap Radar scripts as .pine files
vercel.json, _headers       cache headers for Vercel and Cloudflare Pages / Netlify
```

## Run it locally

```bash
npm run serve        # http://localhost:5173  (needs internet for first npx download)
# or: python3 -m http.server 5173
```
Do not open `index.html` by double-click (file://). `fetch()` of `data/*.json` and ES module
imports need a real HTTP server.

## Refresh the data

```bash
npm run data         # rewrites data/*.json from api.hyperliquid.xyz
```

## Key facts you need

- Hyperliquid public API: `POST https://api.hyperliquid.xyz/info`, no key needed.
  - Candles: `{"type":"candleSnapshot","req":{"coin":"BTC","interval":"1h","startTime":ms,"endTime":ms}}`
    returns up to 5000 candles with string fields `t,T,o,h,l,c,v,n`.
  - Funding, open interest, mark price: `{"type":"metaAndAssetCtxs"}`
  - Order book: `{"type":"l2Book","coin":"BTC"}`
  - WebSocket: `wss://api.hyperliquid.xyz/ws`, subscribe `{"method":"subscribe","subscription":{"type":"candle","coin":"BTC","interval":"1h"}}`
- The page tries a live call first and falls back to `data/*.json`. Whether the live call
  works from a deployed domain depends on CORS. VERIFY this. If it is blocked, add a tiny
  proxy (Cloudflare Worker or Vercel function) at `/api/hl` that forwards POSTs to the info endpoint.
- PineTS takes candles as `{openTime(ms), closeTime(ms), open, high, low, close, volume}`.
  `new PineTS(candles, tickerId, timeframe)` then `await pine.run(sourceString)`.
  The result has `.plots`, keyed by plot title. Drawing objects live under `__boxes__`,
  `__lines__`, `__labels__` (plus `*_overlay__` variants). Each plot is
  `{title, data:[{time(ms), value, options}], options:{style, color, overlay, ...}}`.
- PineTS cannot fetch other timeframes from an array data source, so `request.security()`
  with a different timeframe will likely fail. That is why the Trap Radar example has its
  prior-day/week lines stripped out.

## Licensing (do not skip)

PineTS is AGPL-3.0. Serving it to users means the site's source must be available to them
under AGPL terms. Easiest compliant route: keep the repo public, add a visible "Source" link in
the page footer, and keep `vendor/PINETS-LICENSE-AGPL-3.0.txt`. Lightweight Charts is
Apache-2.0: keep its notice (already in the file header) and add an attribution line.
Pine Script and TradingView are TradingView, Inc. trademarks; this project is unaffiliated.
Add a short disclaimer saying so.

## Definition of done

1. Loads with no console errors. Chart shows real candles. Default EMA example draws.
2. All four examples run and draw: EMA cross, RSI levels, Trap Radar stop pools, 70 IQ meter.
3. Uploading a `.pine` file and a CSV both work.
4. Live in production on HTTPS with a URL the owner can open on a phone.
5. Data refresh runs on a schedule.
6. Footer has licence, source link and not-affiliated disclaimer.
7. A short `DEPLOY.md` says what you did and how to redeploy.
