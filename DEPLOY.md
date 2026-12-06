# Deploy Pine Lab

Pine Lab is a static site. The publish directory is the repository root. There is no build step.

## What was checked in a real browser

Phase 1 was run in headless Chromium (Playwright, 1440×900 and 390×844) against `http://127.0.0.1:5173`.

- PineTS loads from `vendor/pinets.min.browser.es.js`.
- Live Hyperliquid candles load for BTC (the page calls `https://api.hyperliquid.xyz/info` directly). The response includes `Access-Control-Allow-Origin: *`, so a browser on another origin can call it too. No proxy is required unless a future host strips that.
- EMA cross draws two lines, buy/sell arrows and a faint green/red background (the script asks for 92% transparency).
- RSI draws in a lower pane with the line and three dashed levels.
- Trap Radar draws stop-pool boxes, TRAP arrows, round-number lines and the sweep table.
- The 70 IQ meter draws red/green columns, threshold lines and its mood table in the lower pane.
- Re-running a script removes the previous series.
- CSV upload, `.pine` upload, saved scripts, and symbol/timeframe changes work.
- A syntax error shows `Line 4, column 1`. A runtime error shows `Line 4` when that call appears once in the script. PineTS does not attach a line number to every runtime error; the page uses the engine's `at line:column` text when it exists, otherwise the named function (`array.get`).
- `request.security` on 15m, 1h, 4h and 1D uses candles loaded for that symbol. Weekly is aggregated from daily candles on Monday UTC, and the console says so. A CSV or the demo series is one timeframe, and the page says that instead of inventing bars.
- Turning on PineTS debug mode makes some valid scripts fail with `Undeclared identifier "__maxLoops"`, so debug mode stays off.

## Production

This environment has no Vercel token and no Cloudflare account, so the site was **not deployed**. The repository is ready for Vercel:

1. Import `https://github.com/tj5773104-sudo/pine-lab` in the Vercel dashboard (or run `npx vercel` after `vercel login`).
2. Framework preset: **Other**. `vercel.json` sets `"framework": null`.
3. Build command: empty. There is no build.
4. Output directory: the repository root (`.`).
5. Production branch: `main`, after this pull request is merged.

Live URL: **not available until that import is done.**

### CORS

`POST https://api.hyperliquid.xyz/info` answers with `Access-Control-Allow-Origin: *` (checked with an `Origin` header). The page calls that URL directly. A `/api/hl` proxy was not added, because it is not needed for candle, funding, meta or book requests. If a future host ever blocks it, the only request types to forward are `candleSnapshot`, `metaAndAssetCtxs`, `l2Book` and `fundingHistory`.

The 4-hour refresh workflow is in `.github/workflows/refresh-data.yml`. GitHub runs the schedule only from the default branch, and only if Actions are enabled on the repository. `workflow_dispatch` can run it by hand. Each run rewrites `data/*.json` and `data/meta.json`, then pushes. The header chip shows `generatedAt` from `meta.json`.

## Run and refresh

```bash
npm run serve          # http://localhost:5173
npm run data           # rewrite data/*.json
```

GitHub Actions workflow `.github/workflows/refresh-data.yml` refreshes `data/` every 4 hours and on manual dispatch. The schedule runs only after this file is on the default branch. The header chip reads `data/meta.json`.

## Known limits

- Not TradingView. Plots, shapes, backgrounds, boxes, lines and a plain HTML table are drawn. Fills, polylines and barcolor are named in the console and skipped.
- Background alpha comes from PineTS and is often very faint.
- Strategy scripts draw their plots. The trade list is not on the chart yet.
- No orders are sent. Demo data is synthetic.
- Saved scripts and, later, alert webhooks stay in the browser only.
