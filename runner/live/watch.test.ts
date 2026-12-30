import "../lib/register.ts";
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const L = await import("../../worker/src/market/live.ts");
const W = await import("./watch.ts");
const O = Date.parse("2026-12-29T05:00:00Z"); // Tuesday 10:30 IST, market open
const SHUT = Date.parse("2026-12-29T11:30:00Z"); // 17:00 IST
const row = { symbol: "ABC", price: 100, changePct: 1 };
const live = (at: number, p = 110) => ({ at: new Date(at).toISOString(), q: { ABC: { p, c: 10, a: at / 1000 } } });

test("in market hours a list shows the current price or none, never an old close", () => {
  assert.deepEqual(L.listPrices(live(O - 5_000), "2026-12-28", O).price(row), { price: 110, changePct: 10 });
  for (const l of [null, live(O - 61_000), live(O - 86_400_000)]) {
    const x = L.listPrices(l, "2026-12-28", O);
    assert.equal(x.state, "updating");
    assert.deepEqual(x.price(row), { price: null, changePct: null });
  }
  // a stock the live row doesn't have is withheld on its own
  assert.equal(L.listPrices(live(O), "2026-12-28", O).price({ ...row, symbol: "XYZ" }).price, null);
});

test("after the close: today's last price until the new list arrives, then the list's own", () => {
  assert.equal(L.listPrices(live(SHUT - 5_400_000), "2026-12-28", SHUT).price(row).price, 110);
  assert.equal(L.listPrices(live(SHUT - 5_400_000), "2026-12-29", SHUT).price(row).price, 100);
  // no price from today at all: nothing, not yesterday's close
  for (const l of [null, live(SHUT - 86_400_000)]) {
    assert.equal(L.listPrices(l, "2026-12-28", SHUT).state, "updating");
    assert.equal(L.listPrices(l, "2026-12-28", SHUT).price(row).price, null);
  }
  assert.equal(L.listPrices(live(SHUT - 5_400_000), "2026-12-28", SHUT).price({ ...row, symbol: "XYZ" }).price, null);
  // before the next open, on a weekend and on a holiday the newest close stays right
  const at = (s: string) => Date.parse(s);
  assert.equal(L.listPrices(null, "2026-12-29", at("2026-12-30T03:00:00Z")).price(row).price, 100);
  assert.equal(L.listPrices(null, "2027-01-01", at("2027-01-03T06:00:00Z")).price(row).price, 100);
  assert.equal(L.listPrices(null, "2027-01-25", at("2027-01-26T06:00:00Z")).price(row).price, 100);
  assert.equal(L.lastCloseDay(at("2027-04-16T03:00:00Z")), "2027-04-13");
});

test("closing prices come from today's trades only", () => {
  const tick = (Token: number, LastRate: number, ms: number) => ({ Token, LastRate, PClose: 100, TickDt: `/Date(${ms})/` }) as never;
  const q = W.closingPrices([tick(1, 110, SHUT - 5_400_000), tick(2, 50, SHUT - 86_400_000), tick(3, 9, SHUT)], new Map([[1, "ABC"], [2, "OLD"]]), SHUT);
  assert.deepEqual(Object.keys(q), ["ABC"]);
  assert.equal(q.ABC?.c, 10);
});

test("today's bar follows the live row and other days stay as stored", () => {
  const d = (s: string) => Date.parse(`${s}T00:00:00Z`) / 1000;
  const bars = [{ t: d("2026-12-28"), o: 1, h: 2, l: 1, c: 2, v: 5 }, { t: d("2026-12-29"), o: 2, h: 3, l: 2, c: 2.5, v: 6 }];
  const q = { p: 4, c: 1, a: O / 1000, d: [2, 3.5, 1.9, 9] as [number, number, number, number], b: [[1000, 1, 2, 1, 2, 3]] as [number, number, number, number, number, number][] };
  const out = L.withLiveBars(bars, q, new Date(O).toISOString(), "1D");
  assert.deepEqual(out, [bars[0], { t: d("2026-12-29"), o: 2, h: 4, l: 1.9, c: 4, v: 9 }]);
  assert.deepEqual(L.withLiveBars([{ t: 1000, o: 0.9, h: 3, l: 0.5, c: 1, v: 8 }], q, "x", "15m"), [{ t: 1000, o: 0.9, h: 3, l: 0.5, c: 2, v: 8 }]);
});

const scrip = (o: object) => ({ exch: "N", exchType: "C", code: 1, names: [], series: "", scripType: "", expiry: "", strikeRate: null, tickSize: null, lotSize: null, qtyLimit: null, multiplier: null, isin: "", scripData: "", fullName: "", ...o });
test("list stocks and the nearest unexpired future are found by name", () => {
  const rows = [scrip({ code: 5, names: ["ABC_EQ"] }), scrip({ code: 6, names: ["ABC"], series: "EQ" }), scrip({ code: 7, names: ["TCS_EQ"] }), scrip({ code: 8, names: ["M&M_EQ"] })];
  assert.deepEqual([...W.listScrips(rows, ["ABC", "TCS", "M&M"], new Set(["TCS"]))].map(([s, x]) => [s, x.code]), [["ABC", 5], ["M&M", 8]]);
  const f = (code: number, expiry: string) => scrip({ exchType: "D", scripType: "XX", code, names: [`TCS ${expiry}`], expiry: `${expiry} 14:30:00` });
  assert.equal(W.nearFutures([f(1, "2026-11-24"), f(3, "2027-01-27"), f(2, "2026-12-29")], O).get("TCS")?.scrip.code, 2);
});

test("a watched price is sent only while something keeps confirming it", () => {
  const b = new W.WatchBook();
  b.set(new Map([["ABC", { exch: "N", exchType: "C", code: 5 }]]), new Map([["TCS", { scrip: { exch: "N", exchType: "D", code: 9 }, expiry: "2026-12-29" }]]));
  const tick = (Token: number, at: number, LastRate = 50) => ({ Token, LastRate, PClose: 40, TickDt: `/Date(${at})/` });
  b.apply([tick(5, O - 600_000), tick(9, O)] as never, O);
  assert.equal(b.take(O + 1_000, 90_000).q.ABC?.p, 50); // last traded ten minutes ago, confirmed now
  assert.equal(b.take(O + 1_000, 90_000).f.TCS?.c, 25);
  assert.deepEqual(b.take(O + 91_000, 90_000), { q: {}, f: {} });
  assert.equal(b.quiet(O + 46_000, 45_000).length, 2);
  b.apply([tick(9, O - 1_000, 45)] as never, O + 1_500);
  assert.equal(b.take(O + 2_000, 90_000).f.TCS?.p, 50); // an older answer never replaces a newer price
  b.apply([tick(5, O - 86_400_000, 1)] as never, O + 2_000); // yesterday's trade isn't today's price
  assert.equal(b.take(O + 3_000, 90_000).q.ABC?.p, 50);
});

test("feed, server and browser limits add up to a minute at most", () => {
  const ms = (file: string, re: RegExp) => Number(re.exec(readFileSync(new URL(file, import.meta.url), "utf8"))![1]!.replaceAll("_", ""));
  const feed = ms("./main.ts", /livePrices\(now, alive \? [\d_]+ : ([\d_]+)\)/);
  const page = Math.max(ms("../../web/src/components/DataProvider.tsx", /SHOW_MAX_MS = ([\d_]+)/), ms("../../web/src/api/live.ts", /KEEP_PRICES_MS = ([\d_]+)/));
  assert.ok(feed + L.LIVE_MAX_SEC * 1000 + page <= 60_000);
});

test("Sensex in the header: live in the session, the close after it, nothing old", async () => {
  const L = await import("../../worker/src/market/live.ts");
  const ms = (x: string) => Date.parse(`2026-12-${x}:00+05:30`);
  const row = (x: string) => ({ at: new Date(ms(x)).toISOString(), q: { SENSEX: { p: 81000, c: 0.5, a: ms(x) / 1000 } } });
  const px = (r: string, now: string) => L.headlineIndices(row(r), ms(now))[0]?.price;
  assert.equal(px("30T11:00", "30T11:00"), 81000);
  assert.equal(px("30T11:00", "30T11:05"), null, "not confirmed for 5 minutes");
  assert.equal(px("30T15:33", "31T08:00"), 81000);
  assert.equal(px("29T15:33", "30T18:00"), null, "yesterday's close isn't today's");
});
