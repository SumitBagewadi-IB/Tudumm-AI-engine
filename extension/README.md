# Tudumm: Market Signals (Chrome extension, MV3)

The Tudumm verdict on every chart you open: a floating chip on supported sites, a toolbar popup and a side panel. It covers Indian markets only: NIFTY, BANKNIFTY, RELIANCE, HDFCBANK, TCS, INFY, ICICIBANK and SBIN on NSE. It shows live data from the Tudumm API. Nothing here is investment advice.

There's no build step: plain ES modules, plain CSS and bundled fonts. Load the folder as it is.

## Install the developer build

1. Open `chrome://extensions` (Chrome 116 or newer).
2. Switch on **Developer mode** (top right).
3. Click **Load unpacked** and select `Tudumm-AI-engine/extension`.
4. Pin the two-beat icon. Open a supported page, e.g. `https://www.tradingview.com/chart/?symbol=NSE%3ARELIANCE`.

The web terminal opens at `https://tudumm.in/app/i/{SYMBOL}` by default. You can change this under **Options**.

## Preview without installing

```bash
cd Tudumm-AI-engine/extension
python3 -m http.server 5190
```

- `http://localhost:5190/preview.html`: the chip on a mock chart page, the popup (380×600) and the side panel (400 wide) side by side. Pick an example page, or paste any URL, and all three follow it.
- `http://localhost:5190/popup.html?symbol=RELIANCE`: `?symbol=` simulates page detection. `?url=…&title=…` also works.
- `http://localhost:5190/sidepanel.html?symbol=INFY`: add `&tab=feed` or `&tab=watch`.
- `http://localhost:5190/options.html`
- Add `?universe=tests/fixtures/universe-live.json` to any of them to use the sample test data instead of the API.

Outside Chrome the pages use a small shim. Storage is held in memory and mirrored to `localStorage` so the preview frames share it. Controls that need a Chrome API, such as opening the side panel, show **"Available when installed"**. Python's `http.server` has a listen backlog of 5, so on macOS it can refuse a burst of parallel requests. When a module fails to load, `lib/boot-check.js` retries the page (up to 3 times). If that still fails, it shows a Reload button.

## Supported sites

| Site | Detection |
| --- | --- |
| tradingview.com | `?symbol=NSE%3ARELIANCE`, `/symbols/NSE-RELIANCE/`, chart title fallback |
| finance.yahoo.com | `/quote/RELIANCE.NS`, `/quote/SBIN.BO`, `/quote/%5ENSEI` |
| google.com/finance | `/quote/RELIANCE:NSE` |
| kite.zerodha.com | `/chart/ext/ciq/NSE/RELIANCE/…`, `/chart/web/tvc/NSE/RELIANCE/…` |
| nseindia.com | `/get-quotes/equity?symbol=RELIANCE` |
| investing.com, moneycontrol.com | page title only |

Candidates are resolved against each instrument's `aliases` from the API. When the site gives an exchange, it must be NSE or BSE: `NYSE:INFY` isn't matched to Infosys on NSE. When it doesn't, tickers that can also mean a listing elsewhere (INFY, TCS, SBIN) show no chip. A ticker that isn't covered shows **"Not covered yet"**. A page with no ticker shows no chip.

## Files

| File | Role |
| --- | --- |
| `manifest.json` | MV3 manifest. Permissions are `storage`, `sidePanel` and `activeTab`. Content scripts run only on the seven sites |
| `background.js` | Module service worker. It owns the market data and engine, answers the chip, stores per-tab detections in `chrome.storage.session`, and opens the side panel and terminal |
| `lib/engine.js` | Alias resolution, URL/title detection, sizing, ledger stats and formatting |
| `lib/datasource.js`, `lib/live.js` | Fetch, check and cache the universe; the 60 s refresh used by the popup and side panel |
| `lib/account.js`, `lib/accountui.js` | Account linking and the synced watchlist |
| `lib/protocol.js` | Chip ↔ background messages. Strict allowlist and schema validation |
| `lib/ui.js`, `lib/ui.css` | SignalCard, TradeMap, ConfluenceMeter, pills, rows, layer bars, sizer. Shared by the popup, side panel and preview |
| `lib/platform.js` | Chrome APIs when installed, the preview shim otherwise |
| `lib/tokens.css` | Design tokens and `@font-face` rules for extension pages |
| `content.js` | Classic, self-contained chip in a closed Shadow DOM with system fonts. It exposes `window.TudummChip` in preview |
| `popup.*`, `sidepanel.*`, `options.*`, `preview.*` | The surfaces |
| `fonts/` | Instrument Serif, Geist and Geist Mono (latin + latin-ext woff2, OFL) |
| `icons/` | 16, 32, 48 and 128 px PNGs of the two-beat mark on ink |
| `tests/` | `npm run test:ext` from the repo root: detection, live data, account linking and message checks |

## Live data

- One source: `GET {web app}/api/v1/market/universe`, cached for 60 s. Every price shows its source, whether it is real-time or end-of-day, and when it was last updated.
- The popup and side panel refresh every 60 s while visible. Nothing is simulated.
- If a refresh fails, data up to 5 minutes old stays on screen marked **stale**. After that the surfaces say the data is unavailable and retry.
- Only instruments with market `IN` are shown. The ledger arrives as the full hash chain, including older entries for markets Tudumm no longer covers, because the chain verifies only as a whole. Counts and stats use the `IN` entries.

## Security

- **Untrusted page data.** The content script builds its DOM only with `createElement` and `textContent`. It never uses `innerHTML`, `eval` or `new Function`, anywhere in the extension.
- **Messaging.** The background ignores any sender whose `sender.id` isn't the extension, and checks every message against a strict type allowlist with schema checks (`lib/protocol.js`). A `detect` message must come from a tab's top frame with a matching origin. There is no `externally_connectable` key.
- **No `web_accessible_resources`.** The chip inlines its mark and styles.
- **CSP.** `script-src 'self'; object-src 'none'` for extension pages, with no remote code. The pages have no inline scripts or handlers.
- **"Open terminal".** The URL is validated (https, or http on localhost) before `chrome.tabs.create`, in Options, in the popup and side panel, and again in the background.
