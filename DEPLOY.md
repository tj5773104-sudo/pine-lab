# Deploy Pine Lab

Pine Lab is a static site. Publish the repository root. There is no build step and no bundler.

## Describe an indicator

`POST /api/generate` writes a Pine script with the Vercel AI SDK and AI Gateway. The model is `anthropic/claude-haiku-5.5` (about $0.10 / $0.50 per million input / output tokens). Output is capped at 1200 tokens. Descriptions are capped at 500 characters.

On Vercel, the AI SDK authenticates with the project OIDC token. **No API key belongs in the repo, and none is required for the default path**, as long as `AI_GATEWAY_API_KEY` is not set on the project. A set key is used instead of OIDC, even if the key is wrong.

The owner needs, on the Vercel project `pine-lab`:

- AI Gateway enabled, with billing or credits that can pay for `anthropic/claude-haiku-5.5`.
- `AI_GATEWAY_API_KEY` left unset, so OIDC is used.

Local calls need `vercel link` and `vercel env pull`, which writes a short-lived `VERCEL_OIDC_TOKEN` into `.env.local`. That file is gitignored. This environment cannot call the gateway.

A visitor can turn on "Use my own key". The key and an optional https base URL (default `https://ai-gateway.vercel.sh/v1`, or `https://api.openai.com/v1` for an OpenAI key) stay in `localStorage` (`pinelab.userKey`, `pinelab.userBase`). The page sends the key only on that request, in the `x-user-key` header. The function does not write it anywhere and strips it from error text. Those requests skip the shared limit and use the visitor's account. OpenAI's host is called with model `gpt-5-mini`; any other base URL is called with `anthropic/claude-haiku-5.5`.

Shared requests (no visitor key) are counted in Upstash Redis with `@upstash/ratelimit` fixed windows of one UTC day: 10 per IP and 300 for everyone together. Each automatic PineTS fix counts. The windows reset at 00:00 UTC because a one-day fixed window is aligned to the Unix epoch. If `UPSTASH_REDIS_REST_URL` or `UPSTASH_REDIS_REST_TOKEN` is missing, or Redis cannot be reached, the shared path returns “The generator is unavailable.” and does not call the model. The rate-limit client timeout is 0, so a slow Redis does not fail open. Own-key requests do not touch Redis.

Vercel Firewall rate limits were not used. They are short sliding windows set in the dashboard, not a UTC-day counter, and they cannot keep a global daily total, fail closed inside this function, and still let own-key and eval requests through.

Bot check on the shared path is Vercel BotID at the free Basic level (`checkLevel: 'basic'`), not Deep Analysis. The page loads `vendor/botid-client.mjs` (botid 1.5.15) only when the host is not localhost, because Vercel serves the challenge script. No BotID key is required. `checkBotId()` uses the project OIDC token, which Vercel supplies on the deployment. Own-key requests skip the bot check.

`x-eval-token` skips both the bot check and the rate limits only when it matches the `EVAL_TOKEN` environment variable, compared by SHA-256 in constant time. If `EVAL_TOKEN` is unset, the header does nothing. Do not commit a token. `npm run eval -- <baseUrl>` sends that header from the `EVAL_TOKEN` in the shell, then runs each script through PineTS on `data/BTC_1h.json`.

What to add on the Vercel project `pine-lab`:

1. Storage or Marketplace → Upstash → Redis → create a database and connect it to this project. Accept the prompt that adds `UPSTASH_REDIS_REST_URL` and `UPSTASH_REDIS_REST_TOKEN` to Production and Preview. The Upstash free database is enough.
2. Confirm Settings → Security → OIDC is enabled (it is the default). Leave `AI_GATEWAY_API_KEY` unset. AI Gateway still needs credits for `anthropic/claude-haiku-5.5`.
3. Nothing to click for BotID Basic. Do not enable Deep Analysis unless you want the paid check.
4. Optional, for the eval script only: Settings → Environment Variables → add `EVAL_TOKEN` with a random secret you keep out of git. Then run `EVAL_TOKEN='that secret' npm run eval -- https://pine-lab-mu.vercel.app`.
5. Redeploy so the function sees the Upstash variables.

Until step 1 is done, the shared Write button returns “The generator is unavailable.” Own-key requests still work.

## Live URL

The production site is https://pine-lab-mu.vercel.app (Vercel project `pine-lab`). Pushes to `main` deploy there. Framework preset is Other (`"framework": null` in `vercel.json`), there is no build command, and the output is the repository root. `/api/generate.js` is a Vercel Function beside the static files.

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
