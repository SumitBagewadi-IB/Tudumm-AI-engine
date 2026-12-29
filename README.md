# Tudumm: AI market-intelligence engine (v0.2 live beta)

> Tudumm reads every layer of a market and turns it into clear trade setups with defined risk. It covers Indian markets (four NSE indices and 49 heavily traded NSE stocks, plus a nightly scan of every NSE share), and every call it makes is publicly tracked.

This repo is a **live beta**: a Cloudflare Worker API with real market data, a rule-based signal engine ("engine v0", **not yet calibrated**) and a hash-chained public ledger of every call, plus the web terminal and a Chrome extension. India is realtime via the owner's 5paisa account while the live feed runs (`npm run live`) and end-of-day from the NSE archives otherwise; each instrument is labelled with what actually served it. Orders are only ever placed on the owner's own Zerodha account, after manual confirmation, through `relay/kite-relay.mjs`. Nothing here is investment advice. Trading involves risk of loss.

More docs: `worker/README.md` (API, accounts, admin), `worker/README-market.md` (data sources, engine, live feed), `worker/SECURITY-REVIEW.md`, `docs/BROKERS-SPEC.md`.

```
Tudumm-AI-engine/
├── scripts/
│   └── gen-hero-texture.mjs regenerates the landing hero texture (web/public/assets/hero-terrain.webp)
├── worker/                  Cloudflare Worker: API, accounts, admin, market data, engine v0, Kite broker routes
├── runner/                  Node jobs: NSE end-of-day ingest and the live feed (runner/live.ts)
├── relay/                   static-IP order relay for Zerodha Kite (owner-confirmed orders only)
├── web/                     Vite + React 18 + TypeScript app (landing + terminal + admin)
└── extension/               Chrome MV3 extension, no build step (see extension/README.md)
```

## Run the web app

Requires Node 20.19+ (tested on Node 25 / npm 11).

```bash
cd web
npm install
npm run dev          # http://localhost:5180 (strict port)
```

Other scripts:

```bash
npm run build        # tsc (strict, zero errors) + vite build -> web/dist
npm run preview      # serve the production build on http://localhost:5180
npm run typecheck    # tsc only
```

### Routes

| Route | What it is |
| --- | --- |
| `/` | Landing: live hero signal performing the Reveal, ticker, five layers, anatomy of a signal, sit-outs, proof, markets, personas, extension install, pricing |
| `/app` | Signals feed: regime strip, filters (from your profile), signal cards with Track toggles, drumroll countdown for queued reveals, sit-out list, “Your risk” |
| `/app/i/:symbol` | Instrument deep-dive: Tudumm's own chart (15m–1W) with tools, drawings, rewind and tap-to-alert, EMA 20/50, SL/T1/T2 lines and an entry-zone band, signal panel with position sizer, five evidence tabs, analyst note, related signals |
| `/app/markets` | Heatmap (colour = % change vs previous close), or a sortable table view |
| `/app/proof` | Track record of the Indian calls: KPIs, equity curve + drawdown, monthly R heatmap, paginated ledger, **Verify chain** (Web Crypto SHA-256 over every entry) and **Tamper test** |
| `/app/profile` | Persona, capital, risk %, watchlist/tracking, account and extension settings |

Search anywhere in the terminal with **⌘K / Ctrl K** (symbols, names and aliases such as `RELIANCE.NS`, `^NSEI`).

Guests keep their profile, watchlist and tracked signals in `localStorage` (`tudumm.*` keys); signing in syncs them to the account.

### Verify the ledger yourself

`/app/proof` recomputes the whole hash chain in the browser; the canonical string is in `worker/README-market.md`. The chain also holds calls from markets Tudumm covered before December 2026. They stay because a chain only verifies as a whole; statistics count Indian calls only.

## Load the Chrome extension

Full details: **see [extension/README.md](extension/README.md)**.

1. Open `chrome://extensions` in Chrome.
2. Switch on **Developer mode** (top right).
3. Click **Load unpacked**.
4. Select the `Tudumm-AI-engine/extension` folder, then pin the two-beat icon.

The extension’s “Open terminal” button opens `http://localhost:5180/app/i/{SYMBOL}` by default, so keep `npm run dev` running in `web/`. While the dev server runs, the extension’s no-install preview is also served at `http://localhost:5180/extension/preview.html` (the landing page links to it only when it exists).

## Notes

- Charts are drawn by Tudumm's own canvas engine: `web/src/chart/scale.ts` (arithmetic), `model.ts` (bars and tools to shapes) and `engine.ts` (drawing and gestures).
- Fonts: Instrument Serif, Geist and Geist Mono via Fontsource (bundled, no external requests).
- At launch, Tudumm will register where required (e.g., as a SEBI Research Analyst in India).
