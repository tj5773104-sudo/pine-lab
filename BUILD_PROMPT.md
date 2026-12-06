# Build prompt: take Pine Lab live and make it stand out

You are a senior full-stack engineer. Read `START.md` first. The project in this folder is a
working draft of a browser-based "TradingView-style" Pine Script runner. Your job: verify it
for real, fix it, polish it, deploy it, then add the standout features below in priority order.

Work autonomously. Make decisions, do not ask me questions unless something truly blocks you
(for example a login you cannot do). Tell me what you did at the end in plain words.

## Rules

- Keep it a static site with no build step unless a feature genuinely needs one. If you add a
  bundler, justify it in one line in `DEPLOY.md`.
- Never claim something works unless you ran it in a real browser (Playwright with Chromium) and
  looked at a screenshot or asserted on the DOM. The previous author could not do this.
- Do not rewrite the app from scratch. Fix and extend `index.html`. Splitting it into
  `app.js` and `style.css` is fine and encouraged once it works.
- Mobile first. The owner uses a phone. Test at 390x844 and at 1440x900.
- Keep the visual style: dark, dense, terminal-like. Fix layout bugs, do not redesign.
- Honesty over polish: any limitation of the Pine engine must be visible to users in the UI,
  not hidden.

## Phase 1: verify and fix (do this before anything else)

1. `npm run serve`, open with Playwright, capture console errors and a screenshot.
2. Confirm the Pine engine loads from `./vendor/pinets.min.browser.es.js`. If the browser ES
   build needs something extra, fix the import.
3. Run each example from the dropdown and check it actually draws:
   - EMA cross: two lines, buy/sell arrows, green/red background tint.
   - RSI: lower pane with the line and three dashed levels.
   - Trap Radar stop pools: red and green zones on the price chart, grey swept zones, TRAP arrows.
   - 70 IQ meter: lower pane with red/green columns and threshold lines.
4. Where the drawing code misreads PineTS output (colour formats, `time` vs bar index, plot
   style names, the shape of `options`, NaN handling), log a real `plots` object to the console, inspect
   it, and fix the reader. The plots reader is the function `runScript()` and the overlay is
   `draw()`.
5. Check pane layout: oscillator plots go in a second pane, overlay plots on the price pane.
   Check that re-running a script cleanly replaces the previous one (no leftover series).
6. Test CSV upload, `.pine` upload, saved scripts, symbol and timeframe switching, and
   resize/rotate on mobile.
7. Make syntax and runtime errors from a bad Pine script appear in the Console card with the
   line number if the engine provides it.

Commit when Phase 1 passes. Write down in `DEPLOY.md` anything you could not fix.

## Phase 2: deploy

1. Create a GitHub repo (public, because of AGPL) and push.
2. Deploy to Cloudflare Pages (preferred) or Vercel. Static, publish directory = repo root.
3. Verify on the live URL, not just locally: chart loads, data loads, all examples draw.
4. Test whether the browser can call `https://api.hyperliquid.xyz/info` directly from the
   deployed origin (CORS). If it can: great, keep the live path. If it cannot: add a minimal
   proxy at `/api/hl` (Cloudflare Pages Function or Vercel function) that forwards only
   `candleSnapshot`, `metaAndAssetCtxs` and `l2Book` request types, and point the page at it.
5. Enable the GitHub Action in `.github/workflows/refresh-data.yml` so snapshots refresh
   every 4 hours. Show the snapshot time from `data/meta.json` in the header chip.
6. Add the footer: AGPL notice, link to the repo, Lightweight Charts attribution, and the
   "not affiliated with TradingView" line.
7. Optional: custom domain if I give you one. Add basic page title, description, favicon, and
   social preview image.

## Phase 3: standout features (in this order, ship each one separately)

1. **Shareable links.** Compress the current script, symbol and timeframe into the URL hash
   (use `CompressionStream` or a tiny lz lib). A "Copy share link" button. Opening the link
   restores everything and runs it. This is what makes the tool spread.
2. **Auto inputs panel.** Parse `input.int/float/bool/string/...` calls from the script
   source, show editable controls, and re-run on change (PineTS accepts an `inputs` object,
   check its docs). This replaces editing numbers in the code.
3. **Multi-symbol scanner.** Run the current script across all six coins on the selected
   timeframe, and list which ones fired a signal in the last N bars (plotshape/plotchar
   true, or a TRAP). Sortable table, tap a row to open that chart. Use a Web Worker so the UI
   does not freeze.
4. **Real crowd data layer (the Trap Radar upgrade).** Pull from Hyperliquid and show on the
   chart as optional overlays: funding rate and open interest history (`fundingHistory`,
   `metaAndAssetCtxs`), and a live order-book depth heat strip (`l2Book`). Feed funding and
   OI into the 70 IQ meter as extra inputs so "crowd is euphoric" is based on real positioning
   and not only candle shape. Keep the score definition documented in the UI.
5. **Strategy tester.** If the script is a `strategy()`, show trades on the chart, an equity
   curve and the usual stats: trades, win rate, profit factor, max drawdown, average R. PineTS
   has a strategy namespace and a broker emulator; read its docs for how to get trades out.
   Always show a "no fees or slippage" warning unless fees are configured.
6. **Trap Radar backtest panel.** Reuse the JS engine from the earlier `trap-radar` build (the
   `analyze()` and `backtest()` functions: sweep-and-reclaim, fade entries, with and without
   the crowd-mood filter) as a built-in "Trap Radar Lab" tab, with adjustable settings and an
   equity curve. Test on all six coins and four timeframes and show a results grid. Be blunt in
   the UI: a first pass on default settings showed no consistent edge, so present it as a research
   tool.
7. **Live mode.** Use the Hyperliquid websocket candle feed to update the last candle and
   re-run the script on candle close. Add alerts: on a TRAP or any plotshape firing, post to
   a Discord or Telegram webhook the owner configures (store the webhook only in the browser
   localStorage, never in the repo).
8. **Script gallery.** A page of curated public-domain/own example indicators (EMA ribbon,
   VWAP, supertrend, order blocks) that load with one tap. Only include scripts you wrote or
   that are clearly open-licensed.

## Phase 4: quality bar before you say done

- Lighthouse performance and accessibility both above 85 on mobile.
- No console errors on load. No uncaught promise rejections.
- A tiny test script (`npm test`) that loads the page in Playwright, runs the four examples,
  and fails if nothing draws.
- `DEPLOY.md`: live URL, repo URL, how to redeploy, how data refresh works, known limitations.

## Known traps

- PineTS array data sources cannot serve other timeframes: scripts using
  `request.security()` on another timeframe will throw. Show a clear message instead of a stack trace.
  A good upgrade is to pre-fetch higher-timeframe candles from the same Hyperliquid API and
  pass them in, if PineTS supports a custom provider.
- Lightweight Charts has no native boxes, lines, labels or table drawing, hence the overlay
  canvas. Keep it in sync on pan, zoom, price-scale drag, and resize.
- `time` values from PineTS are milliseconds; the chart wants seconds.
- Do not put secrets in the repo. There should not be any.

When finished, send me: the live URL, the repo URL, a list of what works and what does not,
and three screenshots (mobile chart, mobile editor, desktop).
