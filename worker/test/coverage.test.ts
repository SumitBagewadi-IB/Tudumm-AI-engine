// The wider instrument list, late end-of-day data, share splits and the opportunity shortlist.
import "../../runner/lib/register.ts";
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const { MemDb } = await import("../../runner/lib/memdb.ts");
const { adjustSplits } = await import("../src/engine/util.ts");
const { runCycle } = await import("../src/market/service.ts");
const { publishAnalystCall } = await import("../src/market/analyst.ts");
const { buildUniverse } = await import("../src/market/universe.ts");
const { BY_SYMBOL, CORE, INSTRUMENTS } = await import("../src/market/instruments.ts");
const { oppsView, OPPS_KEY, FREE_OPPS } = await import("../src/market/opps.ts");
const { PLANS } = await import("../src/lib/plans.ts");
const { stmt, upsertCandles, upsertQuotes, upsertSnapshots } = await import("../src/market/store.ts");
type Db = InstanceType<typeof MemDb>;

const DAY = 86400;
const LAST = Date.UTC(2026, 11, 23) / 1000; // a Wednesday
const evening = new Date((LAST + 15 * 3600) * 1000);
const iso = evening.toISOString();
const fresh = () => new MemDb(["0002_market.sql", "0004_lifecycle_forming.sql", "0005_analyst.sql", "0009_more_instruments.sql"]);

/** Weekday bars in a steady climb with small pullbacks. */
function climb(symbol: string, n = 260) {
  const days: number[] = [];
  for (let t = LAST; days.length < n; t -= DAY) if (![0, 6].includes(new Date(t * 1000).getUTCDay())) days.unshift(t);
  let c = 100;
  return days.map((t, i) => {
    const o = c;
    c = o * (i % 4 === 3 ? 0.993 : 1.006);
    return { symbol, tf: "1D" as const, t, o, h: Math.max(o, c) * 1.004, l: Math.min(o, c) * 0.996, c, v: c > o ? 2e6 : 1e6 };
  });
}
async function load(db: Db, symbol: string) {
  const bars = climb(symbol);
  const c = bars.at(-1)!.c;
  await db.write([...upsertCandles(bars), ...upsertQuotes([{ symbol, price: c, prevClose: null, changePct: null, asOf: new Date((LAST + 36000) * 1000).toISOString(), source: "nse-archives" }], iso)]);
  return c;
}
const eod = (symbol: string, at: string) =>
  upsertSnapshots(
    ["eod", "deriv"].map((k) => ({
      key: `${k}:${symbol}`,
      json: { symbol, expiry: "2027-01-26", dte: 30, pcr: 1.3, maxPain: 210, ivAtm: 14, buildUp: null, callWall: null, putWall: null, totals: { callOI: 1, putOI: 1, callDOI: null, putDOI: null }, rows: [], futures: { nearExpiry: "2027-01-26", close: 205, prevClose: 200, oi: 100, oiChange: 5, priceChangePct: 2.5, oiChangePct: 5, class: "long_buildup", lotSize: 1 }, asOf: at },
      asOf: at,
      source: "nse-archives" as const,
    })),
    iso,
  );
const view = async (db: Db, s: string) => JSON.parse(String((await db.read([stmt("SELECT view FROM engine_state WHERE symbol = ?", s)]))[0]![0]!.view)) as Record<string, unknown>;

test("site, server and database list the same instruments and plan features", () => {
  const symbols = INSTRUMENTS.map((i) => i.symbol).sort();
  const web = readFileSync(new URL("../../web/src/engine/universe.ts", import.meta.url), "utf8");
  assert.deepEqual(/COVERED = new Set\(\s*`([^`]+)`/.exec(web)![1]!.trim().split(/\s+/).sort(), symbols);
  const sql = readFileSync(new URL("../migrations/0009_more_instruments.sql", import.meta.url), "utf8");
  assert.deepEqual([...sql.matchAll(/^ {2}\('([^']+)'/gm)].map((m) => m[1]).sort(), symbols);
  const cfg = readFileSync(new URL("../../web/src/api/config.ts", import.meta.url), "utf8");
  for (const p of PLANS) for (const f of p.features) assert.ok(cfg.includes(JSON.stringify(f)), f);
  for (const s of CORE) assert.ok(BY_SYMBOL.has(s));
});

test("a split is adjusted; an ordinary fall is not", () => {
  const b = (c: number, v = 100) => ({ o: c, h: c, l: c, c, v });
  const out = adjustSplits([b(1000), b(1010), b(101, 900)]);
  assert.deepEqual(out.map((x) => Math.round(x.c)), [100, 101, 101]);
  assert.equal(Math.round(out[0]!.v), 1000);
  const fall = [b(100), b(80), b(78)];
  assert.equal(adjustSplits(fall), fall);
});

test("a bar without volume never wipes the volume already stored", async () => {
  const db = fresh();
  const bar = { symbol: "NIFTY", tf: "1D" as const, t: LAST, o: 1, h: 2, l: 1, c: 2, v: 500 };
  await db.write([...upsertCandles([bar]), ...upsertCandles([{ ...bar, c: 1.5, v: 0 }])]);
  const [rows] = await db.read([stmt("SELECT c, v FROM candles")]);
  assert.deepEqual({ ...rows![0] }, { c: 1.5, v: 500 });
});

test("sending the same bars again writes nothing", async () => {
  const db = fresh();
  const bars = climb("AXISBANK", 50);
  await db.write(upsertCandles(bars));
  const count = async () => Number((await db.read([stmt("SELECT total_changes() AS n")]))[0]![0]!.n);
  const before = await count();
  await db.write(upsertCandles(bars));
  assert.equal(await count(), before);
  await db.write(upsertCandles([{ ...bars[49]!, c: bars[49]!.c + 1 }]));
  assert.equal(await count(), before + 1);
});

test("every setup waits for an analyst, who can publish on it", async () => {
  const db = fresh();
  const price = await load(db, "AXISBANK");
  await load(db, "RELIANCE");
  await db.write([...eod("AXISBANK", iso), ...eod("RELIANCE", iso)]);
  const r = await runCycle(db, { now: evening, runBy: "runner", evaluate: ["AXISBANK", "RELIANCE"] });
  assert.deepEqual(r.issued, []);
  assert.equal((await view(db, "RELIANCE")).sitOutReason, "needs_analyst");
  assert.deepEqual(r.held, []);
  const v = await view(db, "AXISBANK");
  assert.equal(v.sitOutReason, "needs_analyst");
  assert.equal(v.candidate, "LONG");
  assert.equal(v.levels, null);
  const [open] = await db.read([stmt("SELECT symbol FROM live_signals")]);
  assert.deepEqual(open, []);
  const s = (await buildUniverse(db, evening.getTime())).instruments.find((x) => x.symbol === "AXISBANK")!.signal as Record<string, unknown>;
  assert.equal(s.status, "sit_out");
  const layer = { score: 40, note: "Evidence for this layer" };
  const out = await publishAnalystCall(db, {
    def: BY_SYMBOL.get("AXISBANK")!, analyst: { id: "a", name: "A", regNo: null }, now: evening, requireApproval: false,
    call: { symbol: "AXISBANK", direction: "LONG", entryLow: price * 0.99, entryHigh: price * 1.01, stop: price * 0.95, target1: price * 1.06, target2: price * 1.1, confidence: 60, expiryBars: 10, pendingBars: 5, layers: { price: layer, flow: layer, derivatives: layer, fundamentals: layer, context: layer }, thesis: "x".repeat(50), invalidation: "Closes below the stop", disclosure: "None held." },
  });
  assert.equal(out.status, "pending", "published in the evening: it fills only at a price from the next session");
});

test("publishAll replays the raw rules for the backtest", async () => {
  const db = fresh();
  await load(db, "AXISBANK");
  await db.write(eod("AXISBANK", iso));
  assert.deepEqual((await runCycle(db, { now: evening, runBy: "runner", evaluate: ["AXISBANK"], publishAll: true })).issued, ["AXISBANK"]);
});

test("an instrument without a call is judged again when later figures for the day arrive", async () => {
  const db = fresh();
  await load(db, "AXISBANK");
  const run = (h: number) => runCycle(db, { now: new Date(evening.getTime() + h * 3600_000), runBy: "runner", evaluate: ["AXISBANK"] });
  assert.deepEqual((await run(0)).evaluated, ["AXISBANK"]);
  assert.deepEqual((await run(1)).unchanged, ["AXISBANK"]);
  await db.write(eod("AXISBANK", iso));
  assert.deepEqual((await run(2)).evaluated, ["AXISBANK"]);
  assert.deepEqual((await run(3)).unchanged, ["AXISBANK"], "once per arrival, not every time");
});

test("a share split doesn't stop out an open call", async () => {
  const db = fresh();
  const price = await load(db, "RELIANCE");
  await db.write(eod("RELIANCE", iso));
  await runCycle(db, { now: evening, runBy: "runner", evaluate: ["RELIANCE"], publishAll: true });
  const next = new Date((LAST + DAY + 5 * 3600) * 1000);
  await db.write(upsertQuotes([{ symbol: "RELIANCE", price: price / 10, prevClose: price, changePct: -90, asOf: next.toISOString(), source: "5paisa" }], next.toISOString()));
  const r = await runCycle(db, { now: next, runBy: "ingest", evaluate: [] });
  assert.deepEqual(r.transitions, []);
  const [rows] = await db.read([stmt("SELECT status FROM live_signals")]);
  assert.equal(rows!.length, 1);
  assert.notEqual(rows![0]!.status, "closed");
});

test("the shortlist: free accounts see a few stocks and the true total", async () => {
  const db = fresh();
  assert.deepEqual(await oppsView(db, true), { available: false });
  const row = (n: number) => ({ symbol: `S${n}`, fut: n % 2 ? { buildUp: "Buyers adding", oiChangePct: 1, pcr: null, lot: 1 } : null });
  const json = { date: "2026-12-23", rows: Array.from({ length: 12 }, (_, n) => row(n)) };
  await db.write(upsertSnapshots([{ key: OPPS_KEY, json, asOf: iso, source: "nse-archives" }], iso));
  const free = await oppsView(db, false);
  const full = await oppsView(db, true);
  assert.ok(free.available && full.available);
  assert.equal(free.rows.length, FREE_OPPS);
  assert.equal(free.locked, 12 - FREE_OPPS);
  assert.equal(free.fnoCount, 6);
  assert.ok(!JSON.stringify(free).includes("S11"), "locked names never leave the server");
  assert.equal(full.rows.length, 12);
  assert.equal(full.locked, 0);
});
