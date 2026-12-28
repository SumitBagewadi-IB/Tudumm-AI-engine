// Unit checks for URL/title → symbol detection, alias resolution, formatting,
// and the live engine's honesty rules (no random walk, no client-side reveals,
// ledger stats from closed calls only), over a sample Indian universe.
// Run from the repo root:  node extension/tests/detect.test.mjs
import { readFileSync } from "node:fs";
import { createEngine, siteFor, SITES } from "../lib/engine.js";
import { sanitizeUniverse } from "../lib/datasource.js";

const recorded = sanitizeUniverse(JSON.parse(readFileSync(new URL("./fixtures/universe-live.json", import.meta.url), "utf8")));
if (!recorded.ok) throw new Error(`fixture rejected: ${recorded.reason}`);
// Test data: NIFTY carries the brief's example setup so level formatting can be checked exactly.
const NIFTY_SETUP = { id: "SIG-NIFTY-TEST", symbol: "NIFTY", status: "active", regime: "trending-up", issuedMinutesAgo: 38, layers: { price: 72, flow: 55, derivatives: 81, fundamentals: 20, context: 35 }, thesis: "Test setup.", invalidation: "Hourly close below 25,760.", direction: "LONG", style: "swing", timeframe: "1H", confidence: 0.71, entryLow: 25900, entryHigh: 25960, stop: 25760, target1: 26180, target2: 26350, rr1: 1.47, rr2: 2.47 };
const universe = {
  ...recorded.universe,
  instruments: recorded.universe.instruments.map((i) => (i.symbol === "NIFTY" ? { ...i, price: 25962.4, prevClose: 25884.1, signal: NIFTY_SETUP } : i)),
};
const engine = createEngine(universe, { loadedAt: Date.now() });

import { check, done, section } from "./harness.mjs";

section("detect (live engine)");

// [url, title, expected symbol | null, expected ticker for "Not covered yet" | undefined]
const CASES = [
  // Every example URL listed in the brief
  ["https://www.tradingview.com/chart/?symbol=NSE%3ARELIANCE", "", "RELIANCE"],
  ["https://www.tradingview.com/symbols/NSE-RELIANCE/", "", "RELIANCE"],
  ["https://finance.yahoo.com/quote/RELIANCE.NS", "", "RELIANCE"],
  ["https://finance.yahoo.com/quote/%5ENSEI", "", "NIFTY"],
  ["https://www.google.com/finance/quote/RELIANCE:NSE", "", "RELIANCE"],
  ["https://kite.zerodha.com/chart/ext/ciq/NSE/RELIANCE/738561", "", "RELIANCE"],
  ["https://kite.zerodha.com/chart/web/tvc/NSE/RELIANCE/738561", "", "RELIANCE"],
  ["https://www.nseindia.com/get-quotes/equity?symbol=RELIANCE", "", "RELIANCE"],
  // Title-only sites
  ["https://www.investing.com/equities/reliance-industries", "Reliance Industries Stock Price Today - Investing.com", "RELIANCE"],
  ["https://www.investing.com/equities/infosys", "Infosys Ltd (INFY) Stock Price Today - Investing.com", "INFY"],
  ["https://www.investing.com/indices/s-p-cnx-nifty", "Nifty 50 Index Today - Investing.com", "NIFTY"],
  ["https://www.moneycontrol.com/india/stockpricequote/refineries/relianceindustries/RI", "Reliance Industries Share Price Today, Reliance Industries Stock Price NSE/BSE", "RELIANCE"],
  ["https://www.moneycontrol.com/indian-indices/nifty-bank-23.html", "Nifty Bank Live - Nifty Bank Index Today | Moneycontrol", "BANKNIFTY"],
  ["https://www.moneycontrol.com/indian-indices/nifty-50-9.html", "Nifty 50 Live - NIFTY 50 Index Today | Moneycontrol", "NIFTY"],
  // Variants seen in the wild
  ["https://www.tradingview.com/chart/xyz123/?symbol=BSE%3ASBIN", "", "SBIN"],
  ["https://www.tradingview.com/chart/xyz123/?symbol=NSE%3AINFY", "", "INFY"],
  ["https://finance.yahoo.com/quote/INFY.NS", "", "INFY"],
  ["https://finance.yahoo.com/quote/SBIN.BO", "", "SBIN"],
  ["https://www.google.com/finance/quote/INFY:NSE", "", "INFY"],
  ["https://www.moneycontrol.com/india/stockpricequote/banks-public-sector/statebankindia/SBI", "SBI Share Price Today - Moneycontrol", "SBIN"],
  ["https://www.tradingview.com/chart/abc/", "RELIANCE 1,486.20 ▲ +0.99% Unnamed", "RELIANCE"],
  ["https://finance.yahoo.com/quote/RELIANCE.NS/", "", "RELIANCE"],
  ["https://finance.yahoo.com/quote/^NSEI/", "", "NIFTY"],
  ["https://www.google.com/finance/quote/NIFTY_50:INDEXNSE", "", "NIFTY"],
  ["https://kite.zerodha.com/chart/ext/ciq/NSE/NIFTY%2050/256265", "", "NIFTY"],
  ["https://kite.zerodha.com/chart/web/tvc/NSE/SBIN/779521", "", "SBIN"],
  ["https://www.nseindia.com/get-quotes/derivatives?symbol=BANKNIFTY", "", "BANKNIFTY"],
  // Supported site, ticker not covered → "Not covered yet"
  ["https://www.tradingview.com/chart/?symbol=NASDAQ%3AAMZN", "", null, "AMZN"],
  ["https://www.tradingview.com/symbols/NASDAQ-AMZN/", "", null, "AMZN"],
  ["https://kite.zerodha.com/chart/ext/ciq/NSE/WIPRO/969473", "", null, "WIPRO"],
  ["https://finance.yahoo.com/quote/AMZN", "", null, "AMZN"],
  // Same ticker or name, another listing: never matched to the Indian one
  ["https://www.tradingview.com/chart/?symbol=NYSE%3AINFY", "", null, "NYSE:INFY"],
  ["https://www.tradingview.com/symbols/NYSE-INFY/", "", null, "NYSE:INFY"],
  ["https://www.tradingview.com/symbols/NASDAQ-SBIN/", "", null, "NASDAQ:SBIN"],
  ["https://www.tradingview.com/chart/?symbol=NSE%3ARELIANCE%2FNSE%3ATCS", "", null],
  ["https://www.google.com/finance/quote/INFY:NYSE", "", null, "NYSE:INFY"],
  ["https://www.google.com/finance/quote/TCS:NYSE", "", null, "NYSE:TCS"],
  ["https://kite.zerodha.com/chart/ext/ciq/MCX/RELIANCE/1", "", null, "MCX:RELIANCE"],
  // …and with no exchange to tell them apart, nothing is shown
  ["https://finance.yahoo.com/quote/INFY", "Infosys Limited (INFY)", null, null],
  ["https://finance.yahoo.com/quote/SBIN", "", null, null],
  ["https://www.tradingview.com/symbols/INFY/", "", null, null],
  ["https://www.tradingview.com/chart/abc/", "INFY 17.20 ▲ +0.99% Unnamed", null, null],
  ["https://www.tradingview.com/chart/abc/", "AMZN 210.10 ▲ +0.99% RELIANCE watch", null, "AMZN"],
  ["https://www.investing.com/equities/infosys-technologies-adr", "Infosys ADR (INFY) Stock Price Today - Investing.com", null, null],
  ["https://www.investing.com/equities/infosys?cid=1", "Infosys Ltd (INFY) Stock Price Today - Investing.com", null, null],
  ["https://www.investing.com/equities/icici-bank-ltd", "ICICI Bank Ltd (IBN) Stock Price Today - Investing.com", null, null],
  ["https://www.investing.com/equities/container-store-group", "Container Store Group Inc (TCS) Stock Price Today - Investing.com", null, null],
  ["https://www.investing.com/equities/sbi-holdings", "SBI Holdings Inc Stock Price Today - Investing.com", null, null],
  ["https://www.investing.com/equities/reliance-steel", "Reliance Steel & Aluminum (RS) Stock Price Today - Investing.com", null, null],
  ["https://www.moneycontrol.com/us-markets/stockpricequote/infosys/INFY", "Infosys Share Price", null, null],
  ["https://www.moneycontrol.com/india/stockpricequote/finance/sbicards/SCP", "SBI Cards Share Price Today - Moneycontrol", null, null],
  // Supported site, nothing to detect → no chip
  ["https://www.tradingview.com/", "TradingView — Track All Markets", null, null],
  ["https://kite.zerodha.com/dashboard", "Dashboard / Kite", null, null],
  ["https://www.investing.com/news/", "Latest News - Investing.com", null, null],
];

for (const [url, title, sym, ticker] of CASES) {
  const d = engine.detect(url, title);
  check(`detect ${url}`, d.symbol === sym, `got ${d.symbol}, want ${sym}`);
  check(`site ${url}`, d.site !== null, "site not recognized");
  if (ticker !== undefined) check(`ticker ${url}`, d.ticker === ticker, `got ${d.ticker}, want ${ticker}`);
}

// Unsupported sites are ignored entirely
for (const url of ["https://www.google.com/search?q=reliance", "https://example.com/quote/RELIANCE.NS", "http://finance.yahoo.com/quote/INFY.NS", "not a url"]) {
  const d = engine.detect(url, "Reliance Industries");
  check(`unsupported ${url}`, d.site === null && d.symbol === null, JSON.stringify(d));
}
check("google finance requires /finance path", siteFor("https://www.google.com/finance/quote/TCS:NSE")?.key === "google" && siteFor("https://www.google.com/maps") === null);
check("7 supported sites", SITES.length === 7);

// Every alias resolves to its own instrument (no cross-symbol collisions)
for (const inst of universe.instruments) {
  for (const a of [inst.symbol, ...inst.aliases]) {
    check(`alias ${a}`, engine.resolve(a) === inst.symbol, `got ${engine.resolve(a)}`);
  }
}

// Prices change only when real data arrives: no random walk, ever.
const t0 = Date.now();
check("deterministic across engines", createEngine(universe).priceAt("NIFTY", t0) === engine.priceAt("NIFTY", t0));
for (const inst of universe.instruments) {
  const want = inst.price ?? null;
  let moved = 0;
  for (let i = 0; i < 400; i++) if (engine.priceAt(inst.symbol, t0 + i * 17_000) !== want) moved++;
  check(`no random walk ${inst.symbol}`, moved === 0, `${moved} prices differ from the universe's ${want}`);
}

// A legacy "queued" signal (v0.1 demo drumroll) is never shown: no client-side reveal.
{
  const tcs = universe.instruments.find((i) => i.symbol === "TCS");
  const legacy = createEngine({ ...universe, instruments: [{ ...tcs, signal: { ...NIFTY_SETUP, symbol: "TCS", status: "queued", revealAfterSec: 25 } }] });
  const later = legacy.signalState("TCS");
  const snap = legacy.snapshot("TCS");
  check("legacy queued → sitting out", legacy.instruments[0].signal.status === "sit_out" && later.status === "sit_out" && snap.status === "sit_out");
  check("no countdown / reveal fields", !("countdown" in snap) && !("secondsToReveal" in snap) && !("revealAt" in later));
}

// Snapshot levels match the brief's NIFTY example exactly
const nifty = engine.snapshot("NIFTY");
check("NIFTY levels", nifty.levels.entry === "25,900–25,960" && nifty.levels.stop === "25,760" && nifty.levels.t1 === "26,180" && nifty.levels.t2 === "26,350" && nifty.levels.rr === "1.47 / 2.47", JSON.stringify(nifty.levels));
check("NIFTY confidence 71%", nifty.confidencePct === 71);
check("NIFTY map labels", nifty.map.stop.rText === "−1R" && nifty.map.entry.rText === "0" && nifty.map.t1.rText === "+1.5R" && nifty.map.t2.rText === "+2.5R");
check("INR grouping", engine.snapshot("NIFTY").priceText.startsWith("₹") && /₹\d{2},\d{3}\.\d{2}/.test(nifty.priceText), nifty.priceText);
check("stock price in rupees", engine.snapshot("TCS").priceText === "₹3,120.50", engine.snapshot("TCS").priceText);
check("sit-out has no levels", engine.snapshot("BANKNIFTY").levels === null && engine.snapshot("BANKNIFTY").invalidation === null);

// Ledger stats computed from the live (v2) ledger, never hard-coded: closed calls only.
const L = universe.ledger;
const IN = L.filter((e) => e.market === "IN");
const ls = engine.ledgerStats();
check("ledger: issues aren't counted as closed calls", ls.entries === IN.length && ls.count === 1 && ls.head === L[L.length - 1].hash);
check("ledger: under 30 closes is too few to judge", ls.tooFew === true);
{
  const close = { ...IN[0], type: "close", r: 1.5, outcome: "target", hash: "f".repeat(64) };
  const st = createEngine({ ...universe, ledger: [...L, close] }).ledgerStats();
  const old = createEngine({ ...universe, ledger: [...L, { ...close, market: "US" }] }).ledgerStats();
  check("ledger: closes for markets no longer covered aren't counted", L.some((e) => e.type === "close" && e.market !== "IN") && ls.totalR === -1 && old.count === ls.count && old.entries === ls.entries && old.totalR === ls.totalR);
  check("ledger: the head is the whole chain's", old.head === close.hash);
  check("ledger: a close counts, with its R", st.count === ls.count + 1 && st.totalR === (ls.totalR || 0) + 1.5 && st.head === close.hash);
}

await done(import.meta.url);
