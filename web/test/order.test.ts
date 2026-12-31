import "../../runner/lib/register.ts";
import { test } from "node:test";
import assert from "node:assert/strict";
const o = await import("../src/engine/order.ts");
type Row = [number, number | null, number | null, number, number];
const rows = [1180, 1190, 1200, 1210, 1220, 1230, 1240].map((k): Row => [k, 1, 2, 0, 0]);

test("contracts carry the name broker apps use", () => {
  assert.equal(o.optionName("RELIANCE", "2027-01-25", 1220, "call"), "RELIANCE 25 JAN 1220 CE");
  assert.equal(o.optionName("ITC", "2027-02-04", 402.5, "put"), "ITC 4 FEB 402.5 PE");
  assert.equal(o.futureName("NIFTY", "2027-01-26"), "NIFTY 26 JAN FUT");
});
test("order prices sit on a step the exchange accepts", () => {
  const s = { entryLow: 1267.16, entryHigh: 1278.97, stop: 1308.52, target1: 1219.88, target2: 1184.43 };
  assert.deepEqual(o.orderPrices(s), { tick: 0.1, entryLow: 1267.2, entryHigh: 1279, stop: 1308.5, target1: 1219.9, target2: 1184.4 });
  for (const [p, t] of [[100, 0.01], [160, 0.01], [240, 0.05], [600, 0.05], [900, 0.1], [3_000, 0.1], [4_900, 0.5], [12_000, 1], [30_000, 5]] as const) assert.equal(o.tickFor(p), t, String(p));
  for (const v of [0.07, 123.456, 999.99, 4321.05]) for (const t of [0.01, 0.05, 0.1, 0.5, 1, 5]) assert.ok(Math.abs(o.toTick(v, t) / t - Math.round(o.toTick(v, t) / t)) < 1e-6);
});
test("the strikes shown surround the price, also at the ends of the list", () => {
  const k = (p: number, n = 1) => o.around(rows, p, n).map((r) => r[0]);
  assert.deepEqual(k(1211), [1200, 1210, 1220]);
  assert.deepEqual(k(1), [1180, 1190, 1200]);
  assert.deepEqual(k(9999), [1220, 1230, 1240]);
  assert.deepEqual(k(NaN), [1180, 1190, 1200]);
  assert.equal(o.around([], 5, 2).length, 0);
  assert.equal(o.around(rows, 1211, 20).length, rows.length);
});
test("a call's levels are marked only at listed strikes", () => {
  const m = o.levelMarks(rows, { direction: "SHORT", entryLow: 1218, entryHigh: 1224, stop: 1300, target1: 1191, target2: 1189 });
  assert.deepEqual([...m], [[1220, ["Drop"]], [1190, ["T1", "T2"]]]);
});
test("one lot's cost and break-even", () => {
  assert.deepEqual(o.oneLot("call", 1220, 28.4, 500), { cost: 14200, even: 1248.4 });
  assert.equal(o.oneLot("put", 1220, 20, 500).even, 1200);
});
