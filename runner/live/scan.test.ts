import "../lib/register.ts";
import { test } from "node:test";
import assert from "node:assert/strict";
import type { AllRow, MarketDay } from "../lib/scan.ts";

const { scanMarket: scanBoth } = await import("../lib/scan.ts");
const { foPositions } = await import("../jobs/scan.ts");

/** 520 made-up shares over `n` sessions: the first 40 climb steadily, the rest drift down. */
function market(n: number, tweak?: (sym: number, day: number, close: number) => number): MarketDay[] {
  const close = Array.from({ length: 520 }, () => 100);
  return Array.from({ length: n }, (_, t) => {
    const date = new Date(Date.UTC(2025, 0, 1) + t * 86_400_000).toISOString().slice(0, 10);
    const rows = close.map((prev, s): AllRow => {
      const step = s < 40 ? (t % 5 < 3 ? 0.012 : -0.01) : t % 5 < 2 ? 0.01 : -0.009;
      let c = prev * (1 + step);
      if (tweak) c = tweak(s, t, c);
      close[s] = c;
      return [`S${s}`, prev, Math.max(prev, c) * 1.005, Math.min(prev, c) * 0.995, c, prev, 1e6, 1e8, 5000, `Share ${s} Ltd`, s === 519 ? "INF000000001" : `INE${s}`];
    });
    return { date, rows };
  });
}

const scanMarket = (...a: Parameters<typeof scanBoth>) => scanBoth(...a).opps;

test("scan: lists the climbing shares only, with a stop below the price", () => {
  const s = scanMarket(market(300), new Map([["S1", { buildUp: "Buyers adding", oiChangePct: 3, pcr: 1, lot: 50 }]]), 9, "2025-10-27");
  assert.equal(s.scanned, 519, "a fund (INF…) is not a company share");
  assert.equal(s.rows.length, 40);
  assert.ok(s.rows.every((r) => Number(r.symbol.slice(1)) < 40 && r.stop < r.price && r.days > 5));
  assert.equal(s.rows.find((r) => r.symbol === "S1")?.fut?.lot, 50);
  assert.equal(s.rows.find((r) => r.symbol === "S2")?.fut, null);
  assert.ok(s.record && s.record.avgPct > s.record.marketPct && s.record.sessions === 90); // 300 days, less 200 to start and 10 to finish
  assert.ok(s.funnel.liquid >= s.funnel.uptrend && s.funnel.uptrend >= s.funnel.momentum && s.funnel.nearHigh >= s.funnel.listed);
});

test("scan: search gets every company share, without giving away the paid lists", () => {
  const { shares, opps } = scanBoth(market(300), new Map(), 0, null);
  assert.equal(shares.rows.length, 519);
  assert.equal(shares.date, opps.date);
  const up = shares.rows.filter((r) => r[4] === 1);
  assert.equal(up.length, opps.funnel.uptrend);
  assert.ok(shares.rows.every((r) => r.length === 5 && r[2] > 0));
});

test("scan: a decision never uses later prices", () => {
  const all = market(300, (s, t, c) => (t > 280 && s < 20 ? c * 0.9 : c));
  const early = scanMarket(all.slice(0, 281), new Map(), 0, null);
  const clean = scanMarket(market(281), new Map(), 0, null);
  assert.deepEqual(early.rows, clean.rows);
});

test("scan: a share split isn't mistaken for a crash", () => {
  const days = market(300);
  for (const d of days.slice(290)) for (const r of d.rows) if (r[0] === "S3") for (const k of [1, 2, 3, 4, 5]) (r[k] as number) /= 10;
  assert.ok(scanMarket(days, new Map(), 0, null).rows.some((r) => r.symbol === "S3"));
});

test("scan: refuses to publish from too little data", () => {
  assert.throws(() => scanMarket(market(150), new Map(), 0, null), /only 150 trading days/);
  assert.throws(() => scanMarket(market(300).map((d) => ({ ...d, rows: d.rows.slice(0, 50) })), new Map(), 0, null), /company shares/);
});

test("scan: futures positions read the nearest expiry and all open positions", () => {
  const row = (o: Record<string, string>) => ({ TckrSymb: "ABC", ...o });
  const m = foPositions([
    row({ FinInstrmTp: "STF", XpryDt: "2027-02-23", ClsPric: "50", PrvsClsgPric: "60", OpnIntrst: "100", ChngInOpnIntrst: "10", NewBrdLotQty: "9" }),
    row({ FinInstrmTp: "STF", XpryDt: "2027-01-26", ClsPric: "105", PrvsClsgPric: "100", OpnIntrst: "1000", ChngInOpnIntrst: "90", NewBrdLotQty: "25" }),
    row({ FinInstrmTp: "STO", OptnTp: "CE", OpnIntrst: "400" }),
    row({ FinInstrmTp: "STO", OptnTp: "PE", OpnIntrst: "300" }),
  ]);
  assert.deepEqual(m.get("ABC"), { buildUp: "Buyers adding", oiChangePct: 10, pcr: 0.75, lot: 25 });
});

test("scan: each AI Analyst is a stricter version of the one before", () => {
  const { opps, ai } = scanBoth(market(300), new Map(), 0, null);
  const [basic, mid, pro] = ai.tiers.map((t) => new Set(t.rows.map((r) => r.symbol))) as [Set<string>, Set<string>, Set<string>];
  assert.deepEqual(ai.tiers.map((t) => t.id), ["free", "pro", "elite"]);
  assert.ok([...pro].every((x) => mid.has(x)) && [...mid].every((x) => basic.has(x)));
  assert.deepEqual([...pro], opps.rows.map((r) => r.symbol));
  assert.equal(basic.size, opps.funnel.uptrend);
  assert.equal(mid.size, opps.funnel.momentum);
  assert.deepEqual(ai.tiers[2]!.record, opps.record);
  // what the free list shows must not give away which stocks are on the paid ones
  assert.deepEqual(Object.keys(ai.tiers[0]!.rows[0]!).sort(), ["changePct", "name", "price", "symbol"]);
});
