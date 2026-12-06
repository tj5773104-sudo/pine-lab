# Pine Lab

Pine Lab runs Pine Script v5 and v6 indicators in the browser and draws them on real [Hyperliquid](https://hyperliquid.xyz) candles. It includes the owner's Trap Radar scripts: stop-pool zones and the 70 IQ crowd-mood meter.

It is a static site. There is no build step. The Pine engine is [PineTS](https://github.com/alaa-eddine/PineTS) 0.13.1 (AGPL-3.0). Charts are [TradingView Lightweight Charts](https://tradingview.github.io/lightweight-charts/) 5.0.8 (Apache-2.0).

This project is not affiliated with TradingView. Pine Script and TradingView are trademarks of TradingView, Inc.

## Run it locally

```bash
npm run serve
```

Open http://localhost:5173 . Do not open `index.html` as a file. `fetch` of the candle JSON and the ES module import need HTTP.

```bash
npm run data    # rewrite data/*.json from the public Hyperliquid API
npm test        # Playwright smoke test (needs Google Chrome)
```

## What you can do

- Pick BTC, ETH, SOL, HYPE, XRP or DOGE and 15m, 1h, 4h or 1d.
- The page tries a live Hyperliquid request first and falls back to the snapshot in `data/`.
- Run the built-in examples, paste a script, or upload a `.pine` file or an OHLCV CSV.
- Saved scripts stay in this browser only.

## Licence

GNU AGPL-3.0 or later. Serving this site means the source has to stay available to people who use it. The public repo is that source: https://github.com/tj5773104-sudo/pine-lab
