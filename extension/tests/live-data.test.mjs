// v0.2 live data: universe source + explicit offline state (no demo / seed
// fallback), live engine honesty rules, the 5 s refresh.
// Run: node extension/tests/live-data.test.mjs
import { readFileSync } from "node:fs";
import { check, done, section } from "./harness.mjs";
import * as Engine from "../lib/engine.js";
import { createEngine, freshnessText, asOfText, safeWebUrl, webUrlProblem, apiOrigin, mergeSettings, DEFAULT_SETTINGS } from "../lib/engine.js";
import { sanitizeUniverse, fetchUniverse, createUniverseSource, reasonText, UNIVERSE_TTL_MS, FAIL_BACKOFF_MS } from "../lib/datasource.js";
import { createDataSession, POLL_MS } from "../lib/live.js";

const raw = JSON.parse(readFileSync(new URL("./fixtures/universe-live.json", import.meta.url), "utf8"));
const NEW_SETUP = { id: "SIG-TCS-TEST", status: "active", direction: "LONG", confidence: 0.6, entryLow: 3110, entryHigh: 3130, stop: 3080, target1: 3180, target2: 3220 };
const json = (body, status = 200, type = "application/json; charset=utf-8") => new Response(typeof body === "string" ? body : JSON.stringify(body), { status, headers: { "content-type": type } });

section("settings & URLs");
check("default webUrl is https://tudumm.in", DEFAULT_SETTINGS.webUrl === "https://tudumm.in");
check("no data-mode setting (live only); a stored legacy dataMode is dropped", !("dataMode" in DEFAULT_SETTINGS) && !("dataMode" in mergeSettings(null)) && !("dataMode" in mergeSettings({ dataMode: "demo" })));
check("https accepted", safeWebUrl("https://tudumm.in/") === "https://tudumm.in");
check("http rejected for a public host", safeWebUrl("http://tudumm.in") === null && /https/.test(webUrlProblem("http://tudumm.in")));
check("http allowed for localhost / 127.0.0.1", safeWebUrl("http://localhost:5180") === "http://localhost:5180" && safeWebUrl("http://127.0.0.1:8789") === "http://127.0.0.1:8789");
check("javascript:/data:/file: rejected", [`javascript:alert(1)`, "data:text/html,x", "file:///etc/passwd"].every((u) => safeWebUrl(u) === null));
check("capital is in rupees: an amount saved in another currency is reset", mergeSettings({ currency: "EUR", capital: 9000 }).currency === "INR" && mergeSettings({ currency: "EUR", capital: 9000 }).capital === DEFAULT_SETTINGS.capital && mergeSettings({ currency: "INR", capital: 9000 }).capital === 9000);
check("settings for removed sites are dropped, kept sites stay", !("oldsite" in mergeSettings({ sites: { oldsite: false, nse: false } }).sites) && mergeSettings({ sites: { nse: false } }).sites.nse === false);
check("credentials in URL rejected", safeWebUrl("https://a:b@tudumm.in") === null);
check("apiOrigin strips the path", apiOrigin("https://tudumm.in/app") === "https://tudumm.in");

section("universe sanitize");
const good = sanitizeUniverse(raw);
check("sample universe accepted", good.ok && good.universe.instruments.length === 8, good.reason);
check("withData counts priced instruments", good.withData === raw.instruments.filter((i) => i.price != null).length);
check("simulated universe refused", sanitizeUniverse({ ...raw, meta: { ...raw.meta, simulated: true } }).reason === "bad-data");
check("missing instruments refused", sanitizeUniverse({ meta: { simulated: false } }).reason === "bad-data");
const few = { ...raw, instruments: raw.instruments.map((i, n) => ({ ...i, price: n < 2 ? i.price || 1 : null })) };
check("fewer than 3 priced → too-few", sanitizeUniverse(few).reason === "too-few" && /Prices are updating/.test(reasonText("too-few", "https://tudumm.in")));
const hostile = { ...raw, instruments: [...raw.instruments, { symbol: "<img src=x>", market: "IN", price: 1 }, { symbol: "OK1", market: "IN", price: Infinity }, null] };
const hs = sanitizeUniverse(hostile);
check("bad symbols dropped", hs.ok && !hs.universe.instruments.some((i) => /</.test(i.symbol)));
check("non-finite price → null", hs.universe.instruments.find((i) => i.symbol === "OK1").price === null);
check("ledger keeps only hashed entries", sanitizeUniverse({ ...raw, ledger: [{ hash: "nope" }, ...raw.ledger] }).universe.ledger.length === raw.ledger.length);

const mixed = sanitizeUniverse({ ...raw, markets: [...raw.markets, { id: "US", label: "United States" }], instruments: [...raw.instruments, { symbol: "OTHER1", market: "US", price: 1 }, { symbol: "OTHER2", price: 1 }] }).universe;
check("only Indian instruments and markets are kept", mixed.instruments.length === 8 && mixed.instruments.every((i) => i.market === "IN") && mixed.markets.length === 1 && mixed.markets[0].id === "IN");
check("the full ledger chain is kept, with each entry's market", good.universe.ledger.length === raw.ledger.length && good.universe.ledger.every((e, n) => e.market === raw.ledger[n].market && e.prevHash === (n ? good.universe.ledger[n - 1].hash : "0".repeat(64))) && good.universe.ledger.some((e) => e.market !== "IN"));

section("universe fetch");
const okFetch = async () => json(raw);
check("fetch ok", (await fetchUniverse("https://tudumm.in", { fetchImpl: okFetch })).ok);
check("200 HTML (API not deployed) → not-deployed", (await fetchUniverse("https://tudumm.in", { fetchImpl: async () => json("<!doctype html>", 200, "text/html") })).reason === "not-deployed");
check("404 → not-deployed", (await fetchUniverse("https://tudumm.in", { fetchImpl: async () => json({ error: "not_found" }, 404) })).reason === "not-deployed");
check("500 → http-500", (await fetchUniverse("https://tudumm.in", { fetchImpl: async () => json({}, 500) })).reason === "http-500");
check("network error → network", (await fetchUniverse("https://tudumm.in", { fetchImpl: async () => { throw new TypeError("fail"); } })).reason === "network");
check("bad JSON → bad-data", (await fetchUniverse("https://tudumm.in", { fetchImpl: async () => json("{nope", 200) })).reason === "bad-data");
let seenInit = null;
await fetchUniverse("https://tudumm.in", { fetchImpl: async (u, init) => ((seenInit = { u, init }), json(raw)) });
check("GET /api/v1/market/universe without credentials", seenInit.u === "https://tudumm.in/api/v1/market/universe" && seenInit.init.credentials === "omit" && !seenInit.init.headers.authorization);
check("reason text names the host", /tudumm\.in/.test(reasonText("network", "https://tudumm.in")));

section("universe source (cache + offline)");
{
  let t = 1_000_000;
  let calls = 0;
  let mode = "ok";
  const settings = { webUrl: "https://tudumm.in", dataMode: "live" };
  const src = createUniverseSource({
    fetchImpl: async () => {
      calls++;
      if (mode === "down") throw new TypeError("down");
      return json(raw);
    },
    getSettings: async () => mergeSettings(settings),
    now: () => t,
  });
  const a = await src.get();
  check("live by default", a.mode === "live" && calls === 1);
  t += UNIVERSE_TTL_MS - 1000;
  await src.get();
  check("cached for 5 s", calls === 1);
  t += 2000;
  await src.get();
  check("refetched after 5 s", calls === 2);
  mode = "down";
  t += UNIVERSE_TTL_MS + 1;
  const s = await src.get();
  check("one missed refresh → last data for a few seconds, marked", s.mode === "live" && s.stale === true && s.reason === "network");
  t += 30_001;
  const d = await src.get({ force: true });
  check("API down for longer → offline with reason, never fallback data", d.mode === "offline" && d.reason === "network" && d.universe === null && /Couldn't reach/.test(d.reasonText) && d.retryInMs > 0);
  const c = calls;
  await src.get();
  check("failures back off (no hammering)", calls === c);
  t += FAIL_BACKOFF_MS + 1;
  mode = "ok";
  check("recovers to live after backoff", (await src.get()).mode === "live");
  settings.dataMode = "demo"; // a stored v0.2-draft setting: there is no demo mode
  const chosen = await src.get();
  check("legacy dataMode:'demo' is ignored → still live", chosen.mode === "live" && chosen.universe && chosen.universe.meta.simulated === false);
  delete settings.dataMode;
  settings.webUrl = "http://evil.example";
  const bad = await src.get();
  check("invalid web URL → offline invalid-url (no data)", bad.mode === "offline" && bad.reason === "invalid-url" && bad.universe === null);
}

section("live engine honesty");
const live = createEngine(good.universe, { live: true });
const tcs = live.get("TCS");
check("engine is live", live.live === true);
const p1 = live.priceAt("TCS", Date.now());
const p2 = live.priceAt("TCS", Date.now() + 3_600_000);
check("Live never random-walks (price is constant without new data)", p1 === p2 && p1 === tcs.price);
const noPrice = live.instruments.find((i) => i.price == null);
if (noPrice) {
  const sn = live.snapshot(noPrice.symbol);
  check("no price → 'Updating…', hasPrice false, no fake as-of", sn.priceText === "Updating…" && sn.changePct === null && sn.hasPrice === false && (sn.asOfText === null || typeof sn.asOfText === "string"));
}
const snap = live.snapshot("TCS");
check("freshness badge text", snap.freshnessText === freshnessText(tcs) && /^LIVE PRICE$/.test(snap.freshnessText), snap.freshnessText);
check("engine tag on live signals", snap.engineText === "SCORE, NOT A CHANCE");
check("no queued drumroll in live", live.instruments.every((i) => live.signalState(i.symbol).status !== "queued"));
const nextPx = tcs.price + 10;
check("new quote: newer price applies", live.setQuote("TCS", { price: nextPx, at: Date.now() + 1000, source: "nse-archives" }) === true && live.quote("TCS").price === nextPx);
check("new quote: older price ignored", live.setQuote("TCS", { price: 1, at: Date.now() - 86_400_000 }) === false);
check("a data vendor is never named", !/NSE|5PAISA/i.test(live.snapshot("TCS").freshnessText));
check("a new price bumps the tick counter", live.quote("TCS").tick >= 1);
check("as-of null for missing time (no 1 Jan 1970)", asOfText(null) === null && asOfText(0) === null && asOfText("nope") === null);
const ls = live.ledgerStats();
check("live ledger: closes only, too few to judge under 30", ls.live && ls.count === raw.ledger.filter((e) => e.market === "IN" && e.type === "close" && e.r != null).length && ls.tooFew === true);
check("no demo engine: no simulation or seed loader exported", !("loadSeed" in Engine) && !("mulberry32" in Engine) && !("hashString" in Engine) && createEngine({ instruments: [] }).live === true);
const broken = createEngine({ ...good.universe, instruments: [{ ...good.universe.instruments[4], signal: { ...raw.instruments[4].signal, status: "active", direction: "LONG", entryLow: 10, entryHigh: 11, stop: 20, target1: 30, target2: 40 } }] }, { live: true });
check("inconsistent levels become an honest sit-out", broken.instruments[0].signal.status === "sit_out");
const unknown = createEngine({ ...good.universe, instruments: [{ ...good.universe.instruments[0], signal: { status: "held" } }] }, { live: true });
check("unknown status → sitting out", unknown.instruments[0].signal.status === "sit_out");
const size = live.sizePosition("RELIANCE", { capital: 500000, currency: "INR", riskPct: 1 });
check("sizing in rupees: 1% of ₹5,00,000 over a ₹24 stop → 208 shares", size.riskCap === 5000 && size.qty === 208 && size.unit === "shares" && size.maxLoss === 4992, JSON.stringify(size));
check("sizing in another currency explains instead of guessing", typeof live.sizePosition("RELIANCE", { capital: 5000, currency: "EUR", riskPct: 1 }).unavailable === "string");

section("data session (5 s refresh)");
{
  const store = { set: setInterval, clear: clearInterval };
  let poll = null;
  globalThis.setInterval = (fn, ms) => ((poll = { fn, ms }), 1);
  globalThis.clearInterval = () => {};
  const doc = { visibilityState: "visible", listeners: {}, addEventListener(t, f) { this.listeners[t] = f; } };
  let universe = good.universe;
  let mode = "live";
  let loads = 0;
  const modes = [];
  const signals = [];
  const payload = () => ({ mode, universe: mode === "live" ? universe : null, origin: "https://tudumm.in", fetchedAt: Date.now(), stale: false, reason: null, retryInMs: 15_000 });
  const session = createDataSession({ loader: async () => (loads++, payload()), doc, onMode: (p) => modes.push(p.mode), onSignals: (x) => signals.push(x.added) });
  const settle = () => new Promise((r) => setTimeout(r, 0));
  await session.start();
  const first = session.engine;
  check("polls every 5 s", poll.ms === POLL_MS && POLL_MS === 5_000 && loads === 1);
  const at = new Date(Date.parse(good.universe.instruments.find((i) => i.symbol === "TCS").asOf) + 60_000).toISOString();
  universe = { ...good.universe, instruments: good.universe.instruments.map((i) => (i.symbol === "TCS" ? { ...i, price: 3125, asOf: at } : i)) };
  poll.fn();
  await settle();
  check("a refresh updates Indian prices in place", session.engine === first && first.quote("TCS").price === 3125 && first.quote("TCS").tick === 1);
  doc.visibilityState = "hidden";
  poll.fn();
  await settle();
  check("no polling while the page is hidden", loads === 2);
  doc.visibilityState = "visible";
  universe = { ...universe, instruments: universe.instruments.map((i) => (i.symbol === "TCS" ? { ...i, stale: true, signal: { ...NEW_SETUP } } : i)) };
  poll.fn();
  await settle();
  check("a new signal rebuilds the engine and keeps the stale mark", session.engine !== first && signals.length === 1 && signals[0].join() === "TCS" && session.engine.snapshot("TCS").stale === true);
  const kept = universe;
  universe = { ...universe, instruments: universe.instruments.map((i) => (i.symbol === "TCS" ? { ...i, price: null } : i)) };
  poll.fn();
  await settle();
  const gone = session.engine.snapshot("TCS");
  check("a withheld price takes the old one off the screen", gone.hasPrice === false && gone.priceText === "Updating…" && gone.changePct === null);
  universe = kept;
  poll.fn();
  await settle();
  check("and it comes back when it's current", session.engine.snapshot("TCS").hasPrice === true);
  mode = "offline";
  poll.fn();
  await settle();
  check("offline drops the engine and says so", session.engine === null && modes.at(-1) === "offline");
  mode = "live";
  await session.retry();
  check("retry recovers", session.engine !== null && modes.at(-1) === "live");
  session.stop();
  globalThis.setInterval = store.set;
  globalThis.clearInterval = store.clear;
}

await done(import.meta.url);
