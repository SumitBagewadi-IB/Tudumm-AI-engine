// What open connections receive. Run: npm run test:live
import "../../runner/lib/register.ts";
import { test } from "node:test";
import assert from "node:assert/strict";

const { hubMessages, lateCopy, tellVisitors } = await import("../src/market/push.ts");
const NOW = Date.parse("2026-12-30T05:00:00Z");
const at = new Date(NOW).toISOString();
const snap = (key: string, json: unknown, source = "5paisa") => ({ key, json, asOf: at, source }) as any;

test("one message carries every price, without saying which list a stock is on", () => {
  const [m] = hubMessages([snap("live:prices", { at, q: { TCS: { p: 10, c: 1, a: 5, pc: 9, d: [1, 2, 3, 4], b: [] }, ZEEL: { p: 3, c: null, a: 4 } }, f: { TCS: { p: 11, c: 1, a: 5, e: "2027-01-27" } } })], NOW) as any[];
  assert.deepEqual(m, { t: "p", at, q: { TCS: [10, 1, 5, 9], ZEEL: [3, null, 4] }, f: { TCS: [11, 5, "2027-01-27"] } });
});

test("only live index chains and futures with prices are sent; nightly files and lists never are", () => {
  const chain = { asOf: at, source: "5paisa", rows: [], notes: [] };
  const out = hubMessages([snap("deriv:NIFTY", chain), snap("deriv:BANKNIFTY", chain, "nse-archives"), snap("deriv:TCS", chain), snap("seg:commodity", { asOf: at, items: [{ symbol: "GOLD" }] }), snap("seg:currency", { asOf: at, items: [] }), snap("opps:stocks", { rows: [1] }), snap("ai:analysts", {})], NOW) as any[];
  assert.deepEqual(out.map((m) => [m.t, m.symbol ?? m.kind]), [["d", "NIFTY"], ["s", "commodity"]]);
  assert.equal(out[0].view.available, true);
});

test("a broken connection hub never breaks saving prices", async () => {
  const HUB = { idFromName: () => "x", get: () => ({ publish: async () => { throw new Error("down"); } }) };
  await tellVisitors({ HUB } as any, [{ t: "calls", at }]);
  await tellVisitors({} as any, [{ t: "calls", at }]);
});

test("in market hours a held-up price is not sent as new, nor one the feed confirmed too long ago", () => {
  const row = { at, q: { TCS: { p: 10, c: 1, a: 5 }, QUIET: { p: 3, c: 0, a: 4, k: 30 } }, f: { TCS: { p: 11, c: 1, a: 5, e: "x", k: 30 } } };
  const sent = (sec: number, from = NOW) => (hubMessages([snap("live:prices", { ...row, at: new Date(from).toISOString() })], from + sec * 1000) as any[]).map((m) => [Object.keys(m.q), Object.keys(m.f)])[0];
  assert.deepEqual(sent(8), [["TCS", "QUIET"], ["TCS"]]);
  assert.deepEqual(sent(15), [["TCS"], []]);
  assert.equal(sent(21), undefined);
  assert.deepEqual(sent(90, Date.parse("2026-12-30T10:20:00Z")), [["TCS", "QUIET"], ["TCS"]], "closing prices are not in a hurry");
  assert.equal(hubMessages([snap("deriv:NIFTY", { asOf: at, source: "5paisa", rows: [], notes: [] })], NOW + 21_000).length, 0);
});

test("a new connection is told how old its first prices are", () => {
  assert.deepEqual(JSON.parse(lateCopy(JSON.stringify({ t: "p", at }), 4_000.4)), { late: 4000, t: "p", at });
});

test("commodities are sent in the evening too, but not once their newest trade is old", () => {
  const evening = Date.parse("2026-12-30T14:00:00Z"); // 19:30 IST, NSE shut
  const seg = (seenAgo: number) => hubMessages([snap("seg:commodity", { asOf: new Date(evening).toISOString(), seen: new Date(evening - seenAgo * 1000).toISOString(), items: [{ symbol: "GOLD" }] })], evening).length;
  assert.deepEqual([seg(5), seg(30), seg(31)], [1, 1, 0]);
});
