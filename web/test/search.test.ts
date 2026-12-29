import test from "node:test";
import assert from "node:assert/strict";
import { buildIndex, parseQuery, search, typos, type Entry } from "../src/engine/search.ts";

let w = 1000;
const e = (symbol: string, name: string, x: Partial<Entry> = {}): Entry => ({
  key: symbol, kind: "stock", symbol, name, aliases: [symbol, `${symbol}.NS`, `NSE:${symbol}`], sector: null, to: `/app/i/${symbol}`, pct: 0, price: "₹1", lean: null, leanLabel: null, call: null, listed: false, isNew: false, fno: true, buildUp: null, weight: w--, ...x,
});
const ALL = buildIndex([
  e("NIFTY", "NIFTY 50", { kind: "index", pct: 0.4 }), e("BANKNIFTY", "Nifty Bank", { kind: "index", pct: -0.2 }),
  e("RELIANCE", "Reliance Industries", { sector: "Energy", pct: 1.2, lean: "up" }), e("HDFCBANK", "HDFC Bank", { sector: "Banks", pct: 0.8, lean: "up", listed: true }),
  e("ICICIBANK", "ICICI Bank", { sector: "Banks", pct: 2.1, lean: "up", listed: true, isNew: true, buildUp: "Buyers adding" }), e("SBIN", "State Bank of India", { sector: "Banks", pct: -1.4, lean: "down" }),
  e("BANKBARODA", "Bank of Baroda", { sector: "Banks", pct: null }), e("TCS", "Tata Consultancy Services", { sector: "IT", pct: -0.6, call: { direction: "SHORT", confidence: 0.6 } }),
  e("ITC", "ITC", { sector: "Consumer", pct: 0.1 }), e("LT", "Larsen & Toubro", { sector: "Industrials", pct: 0.3 }), e("PFC", "Power Finance Corporation", { sector: "Finance" }),
  e("TATASTEEL", "Tata Steel", { sector: "Metals", pct: 3 }), e("ETERNAL", "Eternal (Zomato)", { sector: "Consumer" }),
  e("GOLD", "Gold", { kind: "commodity", fno: false, pct: 0.5 }), e("GOLDM", "Gold Mini", { kind: "commodity", fno: false }), e("USDINR", "US dollar", { kind: "currency", fno: false }),
  e("HINDUNILVR", "Hindustan Unilever", { kind: "share", fno: false, pct: null }), e("TATAPOWER", "Tata Power Company Limited", { kind: "share", fno: false }), e("DOLLAR", "Dollar Industries", { kind: "share" }), e("GMRL", "Godrej Mills Rubber", { kind: "share" }), e("M&M", "Mahindra & Mahindra Limited", { kind: "share", fno: false }),
]);
const top = (q: string) => { const r = search(ALL, q); return (r.best ?? r.rows[0])?.symbol; };
const rows = (q: string) => { const r = search(ALL, q); return [r.best, ...r.rows].filter(Boolean).map((x) => x!.symbol); };

test("search: finds an instrument however it is written", () => {
  for (const [q, s] of Object.entries({
    reliance: "RELIANCE", "RELIANCE.NS": "RELIANCE", "nse:tcs": "TCS", ril: "RELIANCE", sbi: "SBIN", "state bank": "SBIN", "bank nifty": "BANKNIFTY", "nifty bank": "BANKNIFTY", nifty: "NIFTY", "nifty 50": "NIFTY",
    "l&t": "LT", zomato: "ETERNAL", hul: "HINDUNILVR", gmr: "GMRL", "m&m": "M&M", "bank of baroda": "BANKBARODA", "power finance": "PFC", itc: "ITC", hdfc: "HDFCBANK", dollar: "USDINR", "usd inr": "USDINR", gold: "GOLD", "tata power": "TATAPOWER",
  })) assert.equal(top(q), s, q);
});
test("search: forgives spelling mistakes and says it guessed", () => {
  for (const [q, s] of Object.entries({ relaince: "RELIANCE", relianse: "RELIANCE", icicbank: "ICICIBANK", "tata stel": "TATASTEEL", zomatto: "ETERNAL", hindustn: "HINDUNILVR" })) assert.equal(top(q), s, q);
  assert.equal(search(ALL, "relaince").guess, true);
  assert.equal(search(ALL, "reliance").guess, false);
  assert.deepEqual(rows("qwertyzx"), []);
  assert.equal(search(ALL, "tata").best, null, "three Tata companies: a list, not a guess");
  assert.equal(typos("ab", "ba", 1), 1);
});
test("search: understands what is being asked for", () => {
  assert.deepEqual(rows("top gainers").slice(0, 3), ["TATASTEEL", "ICICIBANK", "RELIANCE"]);
  assert.equal(rows("losers")[0], "SBIN");
  assert.deepEqual(rows("bank stocks rising"), ["ICICIBANK", "HDFCBANK"]);
  assert.deepEqual(rows("hot picks"), ["HDFCBANK", "ICICIBANK"]);
  assert.deepEqual(rows("new today"), ["ICICIBANK"]);
  assert.deepEqual(rows("sell calls"), ["TCS"]);
  assert.deepEqual(rows("commodity"), ["GOLD", "GOLDM"]);
  assert.deepEqual(rows("it"), ["TCS", "ITC"]);
  assert.deepEqual(search(ALL, "banks bullish").understood.sort(), ["Banks", "Trend up"]);
  assert.deepEqual(rows("buyers adding"), ["ICICIBANK"]);
});
test("search: one instrument plus a fact", () => {
  const r = search(ALL, "tcs pcr");
  assert.equal(r.best?.symbol, "TCS");
  assert.equal(r.fno, true);
  assert.equal(search(ALL, "reliance futures").best?.symbol, "RELIANCE");
  assert.equal(search(ALL, "gold price today").best?.symbol, "GOLD");
  assert.equal(parseQuery("chart of tcs").text, "tcs");
});
test("search: no current price never counts as a rise or a fall", () => {
  assert.ok(!rows("banks rising").includes("BANKBARODA"));
  assert.ok(!rows("banks falling").includes("BANKBARODA"));
});
