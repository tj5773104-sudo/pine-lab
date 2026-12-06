# Deploy Pine Lab

Pine Lab is a static site. Publish the repository root. There is no build step and no bundler.

## Live URL

**Not deployed.** This environment has no Vercel token and no Cloudflare account, so nothing was published. The repo is ready for Vercel:

1. Import `https://github.com/tj5773104-sudo/pine-lab` in the Vercel dashboard, or run `npx vercel` after `vercel login`.
2. Framework preset: **Other**. `vercel.json` sets `"framework": null`.
3. Build command: empty.
4. Output directory: the repository root.
5. Production branch: `main`, after this pull request is merged.

`npx serve . -l 5173` is the local equivalent (`npm run serve`).

## CORS

`POST https://api.hyperliquid.xyz/info` responds with `Access-Control-Allow-Origin: *`. That was checked by sending an `Origin` header, and the page loaded live BTC candles in Chromium from `http://127.0.0.1`. The page calls Hyperliquid directly. A `/api/hl` proxy was not added. If a future host blocks the call, forward only `candleSnapshot`, `metaAndAssetCtxs`, `l2Book` and `fundingHistory`.

The websocket `wss://api.hyperliquid.xyz/ws` is used by Live mode and worked from Chromium (a subscribe for BTC 1h returned).

## Data refresh

`.github/workflows/refresh-data.yml` runs `node scripts/update-data.mjs` every 4 hours (`0 */4 * * *`) and on `workflow_dispatch`. It rewrites `data/*.json` and `data/meta.json`, then pushes when something changed.

GitHub runs the schedule only from the default branch, and only if Actions are enabled. The header chip reads `generatedAt` from `data/meta.json`.

The page shows the saved snapshot immediately, then replaces it when the live candle call returns. If the live call fails, the snapshot stays and the message says so.

## What was verified in Chromium

Playwright with system Chrome, at 390×844 and 1440×900. `npm test` loads the page and fails if any of the four examples does not draw.

- PineTS loads from `vendor/pinets.min.browser.es.js`.
- EMA cross: two lines, buy/sell arrows, faint green/red background (the script asks for 92% transparency).
- RSI: lower pane, line, three dashed levels.
- Trap Radar: stop-pool boxes, TRAP arrows, round-number lines, sweep table. The full `.pine` file also draws prior-day and prior-week lines once 15m, 1h, 4h and 1D candles are loaded. Weekly is aggregated from daily bars on Monday UTC, and the console says so.
- 70 IQ meter: lower pane, red/green columns, threshold lines, mood table.
- Re-running a script removes the previous series.
- CSV upload, `.pine` upload, saved scripts, symbol and timeframe changes.
- Syntax errors show `Line N, column M` when PineTS includes `at N:M`. Runtime errors show a line when that call appears once in the source, plus the engine's function name (`array.get`). PineTS does not attach a line number to every runtime error. Debug mode is left off because it makes some valid scripts fail with `Undeclared identifier "__maxLoops"`.
- Share links, the inputs panel, the six-coin scanner (Web Worker), funding and open-interest readout, funding overlay, order-book strip, funding blend into "Crowd score", strategy stats, Trap Radar Lab grid, live candle subscribe, and the gallery all ran in Chromium.
- Lighthouse 12, mobile, against this machine with gzip: performance **99**, accessibility **100**. That is a local number, not a production trace.

## Trap Radar Lab

`analyze()` and `backtest()` from an earlier trap-radar project were **not in the zip**. They were reimplemented from the Pine scripts in `traplab.js`. The page says that.

On the candles loaded during the check, default settings were positive on **3 of 24** symbol/timeframe cells without the crowd filter and **8 of 24** with it. Median return was about **−7%** without the filter and **−5%** with it. That is not a consistent edge. No fees. One position at a time. If a bar hits the stop and the target, the stop is used.

## Known limits

- Not TradingView. Fills, polylines and bar coloring are named in the console and skipped. Tables are a plain HTML readout.
- Background alpha comes from PineTS and is often very faint.
- A CSV or the demo series is one timeframe. `request.security` on another timeframe errors instead of inventing bars.
- Open interest is the latest `metaAndAssetCtxs` snapshot. Hyperliquid's info endpoint does not return open-interest history, so it is not mixed into the historical 70 IQ score. Funding history is. The formula is on the Crowd data card.
- Strategy results include fees only when the script sets `commission_value` or `slippage`. Otherwise the card says there are no fees or slippage. A fixed quantity larger than the account opens no trade.
- Alert webhooks live in `localStorage` under `pinelab.webhook`. They are not in the repo and not in share links. An alert fires only after a live candle closes, for a plotshape or TRAP on that bar.
- Nothing on the page sends an order.
- Demo data is synthetic.
