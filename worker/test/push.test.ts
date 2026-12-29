// What open connections receive. Run: npm run test:live
import "../../runner/lib/register.ts";
import { test } from "node:test";
import assert from "node:assert/strict";

const { hubMessages, tellVisitors } = await import("../src/market/push.ts");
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
