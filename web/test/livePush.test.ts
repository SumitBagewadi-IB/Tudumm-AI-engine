import test from "node:test";
import assert from "node:assert/strict";
import { ageInstruments, ageSegments, withoutChainPrices, withoutLevels, pushOntoInstruments, pushOntoRows, pushOntoSegments, tooOld, withoutPrices, type PricePush } from "../src/engine/livePush.ts";

const T = Date.parse("2026-12-30T05:00:00.000Z");
const iso = (s: number) => new Date(T + s * 1000).toISOString();
const sec = (s: number) => T / 1000 + s;
const inst = (symbol: string, price: number, asOf: string, x = {}) => ({ symbol, price, prevClose: 99, asOf, stale: false, ...x }) as any;
const push = (q: PricePush["q"], f: PricePush["f"] = {}, at = iso(0)): PricePush => ({ t: "p", at, q, f });

test("a sent price replaces an older one, and never a newer one", () => {
  const [a, b, c] = pushOntoInstruments([inst("TCS", 100, iso(-6), { stale: true }), inst("INFY", 50, iso(5)), inst("SBIN", 10, iso(-20))], push({ TCS: [101, 1, sec(-1), 98], INFY: [49, 0, sec(-3), 48], SBIN: [11, 1, sec(-2), null] }));
  assert.deepEqual([a.price, a.prevClose, a.stale, a.asOf], [101, 98, false, iso(-1)]);
  assert.equal(b.price, 50);
  assert.deepEqual([c.price, c.prevClose], [11, 99]);
});

test("a price the feed stops confirming is withheld after 20 seconds, and one that stopped trading after three minutes", () => {
  assert.equal(pushOntoInstruments([inst("TCS", 100, iso(-15))], push({}))[0].stale, false);
  assert.equal(pushOntoInstruments([inst("TCS", 100, iso(-21))], push({}))[0].stale, true);
  assert.equal(pushOntoInstruments([inst("TCS", 100, iso(-200))], push({ TCS: [100, 1, sec(-200), 99] }))[0].stale, true);
  // quiet but still confirmed
  assert.equal(pushOntoInstruments([inst("TCS", 100, iso(-100))], push({ TCS: [100, 1, sec(-100), 99] }))[0].stale, false);
});

test("nightly lists: current price, change and distance from the high; nothing when there is no price", () => {
  const rows = [{ symbol: "A", price: 90, changePct: 1, offHighPct: 10 }, { symbol: "B", price: 5, changePct: 0, offHighPct: 0 }, { symbol: "C", price: 50, changePct: 0, offHighPct: 0 }];
  assert.deepEqual(pushOntoRows(rows, push({ A: [95, 6.5, sec(0)], C: [55, 10, sec(0)] })), [{ symbol: "A", price: 95, changePct: 6.5, offHighPct: 5 }, { symbol: "B", price: null, changePct: null, offHighPct: 0 }, { symbol: "C", price: 55, changePct: 10, offHighPct: 0 }]);
});

test("segments: futures and commodities take the newer figures and keep the date of the rest", () => {
  const own = (asOf: string | null) => ({ open: true, live: false, asOf, items: [] });
  const d = { fno: [{ symbol: "TCS", asOf: iso(-9000), future: null, freshness: "eod", restAsOf: null }, { symbol: "SBIN", asOf: iso(-1), future: { price: 1, expiry: "x" }, freshness: "realtime", restAsOf: "r" }], commodity: own(iso(-15)), currency: own(iso(5)) } as any;
  const out = pushOntoSegments(d, push({}, { TCS: [102, sec(-1), "2027-01-27"], SBIN: [2, sec(-1), "2027-01-27"] }), [{ t: "s", at: iso(0), kind: "commodity", items: [{ symbol: "GOLD" }] as any }, { t: "s", at: iso(0), kind: "currency", items: [{ symbol: "USDINR" }] as any }]);
  assert.deepEqual([out.fno[0].future, out.fno[0].freshness, out.fno[0].restAsOf], [{ price: 102, expiry: "2027-01-27" }, "realtime", iso(-9000)]);
  assert.equal(out.fno[1].future?.price, 1);
  assert.deepEqual([out.commodity.items.length, out.commodity.live, out.currency.items.length], [1, true, 0]);
});

test("header indices: the pushed price, or none once it is no longer sent", async () => {
  const { pushOntoIndices } = await import("../src/engine/livePush.ts");
  const list = [{ symbol: "SENSEX", name: "BSE Sensex", price: 80000, changePct: 1 }];
  const push = (q: object) => ({ t: "p", at: "2026-12-30T05:00:00Z", q, f: {} }) as never;
  assert.equal(pushOntoIndices(list, push({ SENSEX: [81000.5, 0.4, 1] }))[0]?.price, 81000.5);
  assert.equal(pushOntoIndices(list, push({}))[0]?.price, null);
});

test("after a break the first prices sent bring the page back, even for a stock that hasn't traded since", () => {
  const old = ageInstruments([inst("TCS", 100, iso(-40)), inst("INFY", 50, iso(-40)), inst("SBIN", 10, iso(-40))]);
  assert.deepEqual(old.map((i) => i.stale), [true, true, true]);
  const [a, b, c] = pushOntoInstruments(old, push({ TCS: [101, 1, sec(-1), 99], INFY: [50, 0, sec(-40), 99] }));
  assert.deepEqual([a.price, a.stale, b.price, b.stale], [101, false, 50, false]);
  assert.equal(c.stale, true, "not in the message, so still old");
});

test("lists that can't be refreshed keep their stocks and lose their prices, in market hours only", () => {
  assert.deepEqual([tooOld(T, 20_000, T + 20_000, true), tooOld(T, 20_000, T + 20_001, true), tooOld(T, 20_000, T + 9e6, false)], [false, true, false]);
  assert.deepEqual(withoutPrices([{ symbol: "A", price: 90, changePct: 1, offHighPct: 10 }]), [{ symbol: "A", price: null, changePct: null, offHighPct: 10 }]);
});

test("futures that can't be refreshed lose their price and keep their row, until a push brings it back", () => {
  const own = (open: boolean) => ({ open, live: open, asOf: iso(-30), items: [{ symbol: "GOLD" }] });
  const d = { fno: ["TCS", "NIFTY"].map((symbol) => ({ symbol, asOf: iso(-5), future: { price: 1, expiry: "x" }, pcr: 0.9, freshness: "realtime", restAsOf: null })), commodity: own(true), currency: own(false) } as any;
  assert.deepEqual(ageSegments(d, false, false), d);
  const old = ageSegments(d, true, true);
  assert.deepEqual(old.fno.map((r) => [r.symbol, r.future, r.pcr]), [["TCS", null, 0.9], ["NIFTY", null, 0.9]]);
  assert.deepEqual([old.commodity.live, old.commodity.items.length, old.currency.open], [false, 1, false]);
  // TCS hasn't traded since the page last asked, and is still confirmed; NIFTY is missing from the message
  const back = pushOntoSegments(old, push({}, { TCS: [1, sec(-60), "x"] }), [{ t: "s", at: iso(0), kind: "commodity", items: [{ symbol: "GOLD" }] as any }]);
  assert.deepEqual(back.fno.map((r) => r.future?.price ?? null), [1, null]);
  assert.equal(back.commodity.live, true);
});

test("old option prices and the VIX level go; strikes, open interest, day-end chains and words stay", () => {
  const d = { available: true, source: "5paisa", spot: 100, futuresMarket: { price: 1 }, quoteCoverage: { selected: 1, listed: 1, live: 1, oldestQuoteAgeSec: 1 }, rows: [{ strike: 100, callOI: 5, callLTP: 7, putLTP: 8 }] } as any;
  const x = withoutChainPrices(d);
  assert.deepEqual([x.spot, x.futuresMarket, x.quoteCoverage?.live, x.rows], [null, null, 0, [{ strike: 100, callOI: 5, callLTP: null, putLTP: null }]]);
  assert.equal(withoutChainPrices({ ...d, source: "nse-archives" }).spot, 100);
  assert.deepEqual(withoutLevels({ available: true, items: [{ kind: "sentiment", label: "V", value: 13, note: "n" }, { kind: "macro", label: "T", value: "uptrend" }] }).items?.map((i) => i.value), ["—", "uptrend"]);
});
