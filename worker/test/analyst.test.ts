// Analyst-published calls: level checks, bar anchoring, ledger, lifecycle. Run: npm run test:analyst
import "../../runner/lib/register.ts";
import { test } from "node:test";
import assert from "node:assert/strict";

const { MemDb } = await import("../../runner/lib/memdb.ts");
const { publishAnalystCall, checkLevels, anchorBar, CallError } = await import("../src/market/analyst.ts");
const { runCycle, holdSignal, invalidateSignalRow } = await import("../src/market/service.ts");
const { verifyChain } = await import("../src/engine/ledger.ts");
const { buildUniverse, ledgerOut } = await import("../src/market/universe.ts");
const { BY_SYMBOL } = await import("../src/market/instruments.ts");
const { upsertCandles, upsertQuotes, upsertSnapshots, stmt } = await import("../src/market/store.ts");
type AnalystCall = import("../src/market/analyst.ts").AnalystCall;
type InstrumentDef = import("../src/market/types.ts").InstrumentDef;

const REL = BY_SYMBOL.get("RELIANCE") as InstrumentDef;
const DAY0 = Date.UTC(2026, 10, 18) / 1000; // a Wednesday
const at = (h: number, m = 0) => new Date((DAY0 + h * 3600 + m * 60) * 1000);
const analyst = { id: "a1", name: "Asha Rao", regNo: "INH000000001" };
const layer = (score: number | null) => ({ score, note: score === null ? "Not used for this call" : "Evidence for this layer" });
const call = (o: Partial<AnalystCall> = {}): AnalystCall => ({
  symbol: "RELIANCE", direction: "LONG", entryLow: 1000, entryHigh: 1010, stop: 980, target1: 1040, target2: 1060, confidence: 65, expiryBars: 20, pendingBars: 5,
  layers: { price: layer(60), flow: layer(30), derivatives: layer(20), fundamentals: layer(null), context: layer(-10) },
  thesis: "Base breakout with rising delivery volumes and long build-up in futures.", invalidation: "Daily close below 980", disclosure: "The analyst reports no position in this instrument.", ...o,
});
const quote = (price: number, when: Date, dayHigh: number, dayLow: number) =>
  upsertQuotes([{ symbol: "RELIANCE", price, prevClose: 1000, changePct: 0, dayHigh, dayLow, asOf: when.toISOString(), source: "5paisa" }], when.toISOString());

async function setup(price = 1005, when = at(6)) {
  const db = new MemDb(["0002_market.sql", "0004_lifecycle_forming.sql", "0005_analyst.sql"]);
  // the session already ranged from 970 to 1045 before the call: through both the stop and T1
  await db.write(quote(price, when, 1045, 970));
  return db;
}
const pub = (db: InstanceType<typeof MemDb>, o: Partial<AnalystCall> = {}, now = at(6), requireApproval = false) => publishAnalystCall(db, { def: REL, call: call(o), analyst, now, requireApproval });
const sig = async (db: InstanceType<typeof MemDb>) => (await db.read([stmt("SELECT * FROM live_signals")]))[0]![0]!;
const code = (c: string, field?: string) => (e: unknown) => e instanceof CallError && e.code === c && (!field || e.field === field);

test("published after hours, a call waits: a price nobody could trade never fills it", async () => {
  const db = await setup(1005, at(9, 59)); // the 15:29 price, inside the entry range
  assert.equal((await pub(db, {}, at(12))).status, "pending");
  assert.equal((await pub(await setup(), {}, at(6))).status, "active", "the same price in the session fills it");
  await runCycle(db, { now: at(12, 15), runBy: "cron", evaluate: [] });
  assert.equal((await sig(db)).status, "pending", "nor does the evening cron");
  await runCycle(db, { now: at(24 + 3, 0), runBy: "cron", evaluate: [] });
  assert.equal((await sig(db)).status, "pending", "nor yesterday's close before the next open");
  const next = DAY0 + 86_400;
  await db.write([...quote(1065, at(24 + 3, 46), 1066, 1062), ...upsertCandles([{ symbol: "RELIANCE", tf: "1D", t: next, o: 1062, h: 1066, l: 1062, c: 1065, v: 1 }])]);
  await runCycle(db, { now: at(24 + 3, 46), runBy: "ingest", evaluate: [] });
  assert.equal((await sig(db)).status, "pending", "a gap past the target is no win: nobody got in");
  await db.write([...quote(1008, at(24 + 5), 1066, 1007), ...upsertCandles([{ symbol: "RELIANCE", tf: "1D", t: next, o: 1062, h: 1066, l: 1007, c: 1008, v: 2 }])]);
  await runCycle(db, { now: at(24 + 5), runBy: "ingest", evaluate: [] });
  assert.equal((await sig(db)).status, "active", "a price people can trade fills it");
});

test("an open call can't be closed at an old price", async () => {
  const db = await setup();
  const { id } = await pub(db);
  assert.deepEqual(await invalidateSignalRow(db, id, "A", "changed my mind", at(7)), { ok: false, error: "stale_price" });
  assert.equal((await sig(db)).status, "active");
});

test("levels must be coherent for the direction and not already hit", () => {
  assert.throws(() => checkLevels(call({ stop: 1001 }), 2, 1005), code("invalid_input", "stop"));
  assert.throws(() => checkLevels(call({ target1: 1009 }), 2, 1005), code("invalid_input", "target1"));
  assert.throws(() => checkLevels(call({ target2: 1040 }), 2, 1005), code("invalid_input", "target2"));
  assert.throws(() => checkLevels(call(), 2, 979), code("invalid_input", "stop"));
  assert.throws(() => checkLevels(call(), 2, 1040), code("invalid_input", "target1"));
  const short = { direction: "SHORT" as const, stop: 1030, target1: 970, target2: 950 };
  assert.equal(checkLevels(call(short), 2, 1005).stop, 1030);
  assert.throws(() => checkLevels(call({ ...short, stop: 990 }), 2, 1005), code("invalid_input", "stop"));
});

test("publishing writes an attributed call and a valid ledger entry", async () => {
  const db = await setup();
  const r = await pub(db);
  assert.equal(r.status, "active");
  const [led] = await db.read([stmt("SELECT * FROM live_ledger ORDER BY seq")]);
  assert.equal(led!.length, 1);
  assert.equal((await verifyChain(led!.map(ledgerOut) as never)).ok, true);
  const s = (await buildUniverse(db, at(6).getTime())).instruments.find((x) => x.symbol === "RELIANCE")!.signal as Record<string, unknown>;
  assert.equal(s.id, r.id);
  assert.equal(s.engine, "analyst");
  assert.equal((s.analyst as { name: string }).name, "Asha Rao");
  assert.deepEqual(s.layerNotes, { fundamentals: "Not used for this call" });
});

test("prices printed before the call never fill, stop or hit a target on it", async () => {
  const db = await setup();
  await pub(db);
  const bar = (h: number, l: number, c: number) => upsertCandles([{ symbol: "RELIANCE", tf: "1D", t: DAY0, o: 1000, h, l, c, v: 1 }]);
  await db.write([...bar(1045, 970, 1006), ...quote(1006, at(6, 5), 1045, 970)]);
  await runCycle(db, { now: at(6, 5), runBy: "ingest", evaluate: [] });
  assert.equal((await sig(db)).status, "active", "the pre-call range is ignored");
  await db.write([...bar(1045, 970, 1041), ...quote(1041, at(7), 1045, 970)]);
  await runCycle(db, { now: at(7), runBy: "ingest", evaluate: [] });
  assert.equal((await sig(db)).status, "t1_hit", "a live price at T1 after the call counts");
  await db.write([...bar(1061, 970, 1058), ...quote(1058, at(8), 1061, 970)]);
  await runCycle(db, { now: at(8), runBy: "ingest", evaluate: [] });
  const s = await sig(db);
  assert.equal(s.outcome, "target", "a new high after the call counts");
  const [led] = await db.read([stmt("SELECT * FROM live_ledger ORDER BY seq")]);
  assert.deepEqual(led!.map((e) => e.type), ["issue", "close"]);
  assert.equal((await verifyChain(led!.map(ledgerOut) as never)).ok, true);
});

const liveRow = (when: Date, q: { p: number; h: number; l: number }) =>
  upsertSnapshots([{ key: "live:prices", json: { at: when.toISOString(), q: { RELIANCE: { p: q.p, c: 1, pc: 995, a: when.getTime() / 1000, d: [1000, q.h, q.l, 5] } } }, asOf: when.toISOString(), source: "5paisa" }], when.toISOString());

test("the live row alone drives a call: price, day range and closing", async () => {
  const db = await setup(); // the stored quote stays at 06:00; only the live row moves after it
  await db.write(liveRow(at(6, 4), { p: 1007, h: 1045, l: 970 }));
  await pub(db, {}, at(6, 4));
  assert.equal((await sig(db)).status, "active");
  await db.write(liveRow(at(6, 6), { p: 1010, h: 1061, l: 970 }));
  await runCycle(db, { now: at(6, 6), runBy: "ingest", evaluate: [] });
  assert.equal((await sig(db)).outcome, "target", "a high between two pushes counts without a stored bar");
});

test("in the session a price the feed hasn't confirmed for 20 seconds is marked old", async () => {
  const db = await setup();
  await db.write(liveRow(at(6, 1), { p: 1012, h: 1046, l: 970 }));
  const stale = async (sec: number) => (await buildUniverse(db, at(6, 1).getTime() + sec * 1000)).instruments.find((x) => x.symbol === "RELIANCE")!.stale;
  assert.deepEqual([await stale(5), await stale(19), await stale(25)], [false, false, true]);
});

test("quotes_now takes whichever price traded last", async () => {
  const db = await setup();
  const get = async () => (await db.read([stmt("SELECT price, prev_close, change_pct, day_high, day_low, as_of, source, updated_at FROM quotes_now WHERE symbol = 'RELIANCE'")]))[0]![0]!;
  assert.equal((await get()).price, 1005, "no live row yet");
  await db.write(liveRow(at(5, 59), { p: 990, h: 995, l: 985 }));
  assert.equal((await get()).price, 1005, "an older live row never wins");
  await db.write(liveRow(at(6, 1), { p: 1012, h: 1046, l: 969 }));
  assert.deepEqual({ ...(await get()) }, { price: 1012, prev_close: 995, change_pct: 1, day_high: 1046, day_low: 969, as_of: at(6, 1).toISOString(), source: "5paisa", updated_at: at(6, 1).toISOString() });
  await db.write(quote(1020, at(10), 1050, 969));
  assert.equal((await get()).price, 1020, "the stored close wins once it is newer");
});

test("bar anchor: before the open, mid-session without a range, and after the close", () => {
  const q = { price: 1005, dayHigh: null, dayLow: null, asOf: at(0).toISOString() };
  assert.equal(anchorBar(REL, [], q, DAY0 + 2 * 3600).issuedBarT, DAY0 - 86400, "pre-open: today's bar counts in full");
  assert.equal(anchorBar(REL, [], q, DAY0 + 6 * 3600).issuedBarT, DAY0, "unknown range: today's bar is skipped");
  assert.equal(anchorBar(REL, [], { ...q, dayHigh: 1045, dayLow: 970 }, DAY0 + 12 * 3600).issuedBarT, DAY0, "after the close: today's bar is history");
});

test("guards: agreement, stale price, open call, kill switch", async () => {
  await assert.rejects(pub(await setup(), { layers: { ...call().layers, derivatives: layer(10) } }), code("insufficient_agreement"));
  await assert.rejects(pub(await setup(), {}, new Date(at(6).getTime() + 30 * 86400_000)), code("stale_price"));
  const db = await setup();
  await pub(db);
  await assert.rejects(pub(db, {}, at(6, 2)), code("open_call_exists"));
  const off = await setup();
  await off.write([stmt("UPDATE strategies SET enabled = 0 WHERE strategy = 'analyst_research' AND market = 'IN'")]);
  await assert.rejects(pub(off), code("publishing_paused"));
});

test("a ledger race is retried on the new head and leaves one intact chain", async () => {
  const db = await setup();
  const write = db.write.bind(db);
  let raced = false;
  db.write = async (s) => {
    if (!raced) {
      raced = true;
      await write(upsertQuotes([{ symbol: "TCS", price: 1005, prevClose: 1000, changePct: 0, asOf: at(6).toISOString(), source: "5paisa" }], at(6).toISOString()));
      await publishAnalystCall(db, { def: BY_SYMBOL.get("TCS") as InstrumentDef, call: call({ symbol: "TCS" }), analyst, now: at(6), requireApproval: false });
    }
    return write(s);
  };
  await pub(db);
  const [led] = await db.read([stmt("SELECT * FROM live_ledger ORDER BY seq")]);
  assert.deepEqual(led!.map((e) => e.symbol), ["TCS", "RELIANCE"]);
  assert.equal((await verifyChain(led!.map(ledgerOut) as never)).ok, true);
});

test("approval: held calls stay off the ledger until released; closing is recorded", async () => {
  const db = await setup();
  const r = await pub(db, {}, at(6), true);
  assert.equal(r.held, true);
  const count = async () => (await db.read([stmt("SELECT type FROM live_ledger ORDER BY seq")]))[0]!.map((x) => x.type);
  assert.deepEqual(await count(), []);
  await holdSignal(db, r.id, false, "admin", "ok", at(6, 1));
  assert.deepEqual(await count(), ["issue"]);
  await invalidateSignalRow(db, r.id, analyst.name, "Thesis broken", at(6, 2));
  assert.deepEqual(await count(), ["issue", "close"]);
  assert.equal((await sig(db)).outcome, "invalidated");
});

test("the engine still issues and runs without the analyst migration", async () => {
  const db = new MemDb();
  await runCycle(db, { now: at(6), runBy: "cron", evaluate: ["RELIANCE"] });
  assert.equal((await db.read([stmt("SELECT COUNT(*) AS n FROM engine_state")]))[0]![0]!.n, 1);
});

test("a stale cycle can't reopen a call that was closed while it was running", async () => {
  const db = await setup();
  const r = await pub(db);
  await db.write(quote(1006, at(6, 1), 1045, 970));
  await db.write(upsertCandles([{ symbol: "RELIANCE", tf: "1D", t: DAY0, o: 1000, h: 1046, l: 969, c: 1006, v: 1 }]));
  const write = db.write.bind(db);
  let raced = false;
  db.write = async (s) => {
    if (!raced) {
      raced = true; // the cycle has read the open row; the analyst closes it before the cycle writes
      assert.equal((await invalidateSignalRow(db, r.id, analyst.name, "Thesis broken", at(6, 2))).ok, true);
    }
    return write(s);
  };
  await runCycle(db, { now: at(6, 3), runBy: "ingest", evaluate: [] });
  assert.equal(raced, true);
  assert.equal((await sig(db)).status, "closed");
  const [led] = await db.read([stmt("SELECT type FROM live_ledger ORDER BY seq")]);
  assert.deepEqual(led!.map((e) => e.type), ["issue", "close"]);
});

test("a bar cut short by a dead feed is not evaluated until its close arrives", async () => {
  const db = new MemDb(["0002_market.sql", "0004_lifecycle_forming.sql", "0005_analyst.sql"]);
  await db.write(upsertCandles([{ symbol: "RELIANCE", tf: "1D", t: DAY0, o: 1000, h: 1010, l: 990, c: 1005, v: 1 }]));
  const run = async () => (await runCycle(db, { now: at(11), runBy: "cron", evaluate: ["RELIANCE"] })).evaluated;
  await db.write(quote(1005, at(5, 30), 1010, 990)); // feed died at 11:00 IST
  assert.deepEqual(await run(), []);
  await db.write(quote(1005, at(9, 59), 1010, 990));
  assert.deepEqual(await run(), ["RELIANCE"]);
});

test("a held call that already moved can't be released onto the public record", async () => {
  const db = await setup();
  const r = await pub(db, {}, at(6), true);
  await db.write(quote(1030, at(6, 1), 1045, 970));
  assert.deepEqual(await holdSignal(db, r.id, false, "admin", "ok", at(6, 2)), { ok: false, error: "already_moved" });
  assert.equal((await db.read([stmt("SELECT * FROM live_ledger")]))[0]!.length, 0);
});

test("publishing needs a current live price during the NSE session", async () => {
  const db = await setup(1005, at(5));
  await assert.rejects(pub(db), code("stale_price", "symbol"));
});
