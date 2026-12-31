import "../../runner/lib/register.ts";
import { test } from "node:test";
import assert from "node:assert/strict";
import { breakEven, chargesOf, usualBrokerage, wayOf } from "../src/engine/charges.ts";
import { atExpiry, payoffRange } from "../src/engine/payoff.ts";
import { health } from "../src/engine/portfolio.ts";
const { sectorMoods } = await import("../src/engine/mood.ts");

const near = (a: number, b: number, d = 0.01) => assert.ok(Math.abs(a - b) <= d, `${a} is not ${b}`);
test("delivery: each line of a one-lakh round trip", () => {
  const c = chargesOf({ way: "delivery", qty: 100, buy: 1000, sell: 1000, ...usualBrokerage("delivery") });
  near(c.stt, 200); near(c.stamp, 15); near(c.nse, 6.14); near(c.sebi, 0.2); near(c.gst, 1.14); near(c.total, 237.82);
});
test("same day, futures and options", () => {
  const i = chargesOf({ way: "intraday", qty: 100, buy: 1000, sell: 1000, ...usualBrokerage("intraday") });
  near(i.stt, 25); near(i.brokerage, 40); near(i.stamp, 3); near(i.gst, (40 + 6.14 + 0.2) * 0.18); assert.equal(i.depository, 0);
  near(chargesOf({ way: "future", qty: 65, buy: 25000, sell: 25000, brokerage: 20, depository: 0 }).stt, 812.5);
  const o = chargesOf({ way: "option", qty: 500, buy: 40, sell: 0, brokerage: 20, depository: 0 });
  assert.deepEqual([o.stt, o.brokerage, o.gross], [0, 20, -20000]);
  assert.deepEqual([wayOf("share", true), wayOf("share", false), wayOf("option", true)], ["intraday", "delivery", "option"]);
});
test("selling at the break-even price leaves nothing over", () => {
  for (const way of ["delivery", "intraday", "future", "option"] as const) {
    const x = { way, qty: 75, buy: 432.1, ...usualBrokerage(way) };
    near(chargesOf({ ...x, sell: breakEven(x) }).net, 0, 1e-6);
  }
});
test("option at expiry", () => {
  assert.deepEqual([atExpiry("call", 100, 5, 10, 90), atExpiry("call", 100, 5, 10, 105), atExpiry("call", 100, 5, 10, 120), atExpiry("put", 100, 5, 10, 80), atExpiry("put", 100, 5, 10, 110)], [-50, 0, 150, 150, -50]);
  const [lo, hi] = payoffRange(100, 5, 130);
  assert.ok(lo < 87.5 && hi > 130);
  assert.equal(payoffRange(10, 9, 10)[0], 0, "never below zero");
});
test("portfolio check", () => {
  const r = (symbol: string, v: number, x = {}) => ({ symbol, qty: 1, avg: v, price: v as number | null, changePct: 0, side: "bull" as const, sector: "IT" as string | null, ...x });
  assert.deepEqual(health([]), []);
  assert.deepEqual(health([r("A", 1, { price: null })]), []);
  const bad = Object.fromEntries(health([r("A", 80, { side: "bear", avg: 200 }), r("B", 20)]).map((x) => [x.id, x]));
  assert.ok(Object.values(bad).every((x) => !x.ok));
  assert.match(bad.one!.title, /A is 80%/); assert.match(bad.one!.text, /about 16%/); assert.match(bad.loss!.title, /A is down 60%/);
  const good = health(["IT", "Banks", "Auto", "Pharma", "Energy", "Metals"].map((s, i) => r(`S${i}`, 100, { sector: s })));
  assert.ok(good.every((x) => x.ok) && good.length === 4);
  assert.ok(!health(["a", "b", "c", "d", "e"].map((s) => r(s, 100, { sector: null, side: null }))).some((x) => x.id === "sector" || x.id === "mood"), "nothing is said without data");
});
test("sectors average their stocks, without the indices", () => {
  const s = (v: number) => ({ status: "sit_out", lean: "LONG", layers: { price: v, flow: v, derivatives: v, fundamentals: v, context: v }, thesis: "", sitOutReason: "mixed" }) as never;
  const m = sectorMoods([{ sector: "Index", assetClass: "index", signal: s(-90) }, { sector: "IT", assetClass: "equity", signal: s(60) }, { sector: "IT", assetClass: "equity", signal: s(40) }, { sector: "Banks", assetClass: "equity", signal: s(-30) }]);
  assert.deepEqual(m.sectors.map((x) => [x.name, x.score, x.label]), [["IT", 50, "Strong bull"], ["Banks", -30, "Bear"]]);
  assert.equal(m.all?.score, 23);
});
