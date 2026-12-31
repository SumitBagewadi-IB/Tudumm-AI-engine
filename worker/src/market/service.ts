// Engine cycle: lifecycle for open signals + (re)evaluation + issuance + ledger + outbox events.
// Runner-safe: depends only on MarketDb (D1 in the Worker, wrangler in Node) and pure modules.
// Hooks are NOT called here: events land in signal_events with notified_at NULL and the Worker
// dispatches them (market/outbox.ts), so runner-issued signals notify users on the next cron.
import { dayOfBar, daySide, type MoodInput } from "../engine/mood";
import type { Candle, EngineView } from "../engine/types";
import { evaluate } from "../engine/engine";
import type { LifecycleSignal, Transition } from "../engine/lifecycle";
import { invalidate, stepLifecycle } from "../engine/lifecycle";
import type { LedgerEntry } from "../engine/ledger";
import { appendEntry, GENESIS_HASH } from "../engine/ledger";
import type { InstrumentDef, SignalEvent } from "./types";
import { BY_SYMBOL, INSTRUMENTS, nseSessionOpen } from "./instruments";
import { indiaQuoteProblem } from "./watchdog";
import { isCurrent, LIVE_KEY, type LiveSnapshot, withLiveBars } from "./live";
import type { MarketDb, Row, SqlStmt } from "./store";
import { jsonList, parseJson, readCandlesStmt, readSnapshotsStmt, stmt } from "./store";
import type { LoadedData } from "./inputs";
import { auxQuotesFor, barIsFinal, buildEngineInput, completedBars, eodInputsAt, snapshotKeysFor } from "./inputs";

export const OPEN = ["pending", "active", "t1_hit"] as const;

export interface CycleInput {
  now: Date;
  runBy: "cron" | "runner" | "ingest" | "admin";
  /** Symbols to evaluate when they have a new completed bar (or always with force). */
  evaluate: string[];
  force?: boolean;
  /** In-memory bars (engine tf, may include the forming bar). */
  memBars?: Record<string, Candle[]>;
  /** Fresh snapshots fetched this run (key -> {json, asOf}); override stored ones. */
  memSnapshots?: Record<string, { json: unknown; asOf: string }>;
  /** Fresh prices fetched this run. */
  memQuotes?: Record<string, { price: number; prevClose: number | null; asOf: string }>;
  /** Lifecycle-step every open signal (default true). */
  lifecycleAll?: boolean;
  /** Feature flag require_signal_approval (read by the caller; defaults to off). */
  requireApproval?: boolean;
  /** Publish engine setups as calls. Off on the live site, where analysts decide; the backtest and lifecycle tests use it. */
  publishAll?: boolean;
}

export interface CycleResult {
  evaluated: string[];
  unchanged: string[];
  issued: string[];
  held: string[];
  sitOut: string[];
  transitions: { symbol: string; type: string; outcome?: string }[];
  events: number;
  ledgerAppended: number;
}

export interface SignalRow {
  id: string;
  symbol: string;
  market: string;
  status: string;
  held: number;
  published: number;
  direction: "LONG" | "SHORT";
  style: string;
  timeframe: string;
  tf_sec: number;
  strategy: string;
  strategy_label: string;
  regime: string;
  confidence: number;
  entry_low: number;
  entry_high: number;
  stop: number;
  stop_current: number;
  target1: number;
  target2: number;
  rr1: number;
  rr2: number;
  decimals: number;
  layers: string;
  layer_notes: string;
  layer_detail: string;
  thesis: string;
  invalidation: string | null;
  issued_at: string;
  issued_bar_t: number;
  expiry_bars: number;
  pending_bars: number;
  bars_elapsed: number;
  checked_through_t: number | null;
  activated_at: string | null;
  t1_at: string | null;
  closed_at: string | null;
  closed_bar_t: number | null;
  outcome: string | null;
  exit_price: number | null;
  r: number | null;
  hold_reason: string | null;
  forming_t?: number | null;
  forming_hi?: number | null;
  forming_lo?: number | null;
  source: string;
  freshness: string;
  updated_at: string;
  /* set only on calls published from the analyst desk (0005_analyst.sql) */
  analyst_id?: string | null;
  analyst_name?: string | null;
  analyst_reg_no?: string | null;
  disclosure?: string | null;
}

export function toLifecycle(r: SignalRow): LifecycleSignal {
  return {
    direction: r.direction,
    status: r.status as LifecycleSignal["status"],
    entryLow: r.entry_low,
    entryHigh: r.entry_high,
    stop: r.stop,
    stopCurrent: r.stop_current,
    target1: r.target1,
    target2: r.target2,
    decimals: r.decimals,
    issuedBarT: r.issued_bar_t,
    tfSec: r.tf_sec,
    expiryBars: r.expiry_bars,
    pendingBars: r.pending_bars,
    barsElapsed: r.bars_elapsed,
    checkedThroughT: r.checked_through_t,
    activatedAt: r.activated_at,
    t1At: r.t1_at,
    closedAt: r.closed_at,
    closedBarT: r.closed_bar_t,
    outcome: (r.outcome as LifecycleSignal["outcome"]) ?? null,
    exit: r.exit_price,
    r: r.r,
    formingT: r.forming_t ?? null,
    formingHigh: r.forming_hi ?? null,
    formingLow: r.forming_lo ?? null,
  };
}

export interface Pending {
  stmts: SqlStmt[];
  events: SignalEvent[];
  ledger: LedgerEntry[];
  head: { seq: number; hash: string };
}

export function eventStmt(e: SignalEvent): SqlStmt {
  return stmt(
    `INSERT INTO signal_events (signal_id, symbol, market, type, direction, at, detail) VALUES (?, ?, ?, ?, ?, ?, ?)`,
    e.signalId,
    e.symbol,
    e.market,
    e.type,
    e.direction,
    e.at,
    e.detail ? JSON.stringify(e.detail) : null,
  );
}

function ledgerStmt(e: LedgerEntry, market: string, style: string, strategy: string): SqlStmt {
  return stmt(
    `INSERT INTO live_ledger (seq, type, signal_id, symbol, market, style, strategy, direction, entry_low, entry_high, stop, target1, target2, exit, outcome, r, at, prev_hash, hash)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    e.seq,
    e.type,
    e.signalId,
    e.symbol,
    market,
    style,
    strategy,
    e.direction,
    e.entryLow,
    e.entryHigh,
    e.stop,
    e.target1,
    e.target2,
    e.exit,
    e.outcome,
    e.r,
    e.at,
    e.prevHash,
    e.hash,
  );
}

/** Append a ledger entry for a signal row (issue or close) and queue its INSERT. */
export async function queueLedger(p: Pending, r: Pick<SignalRow, "id" | "symbol" | "market" | "style" | "strategy" | "direction" | "entry_low" | "entry_high" | "stop" | "target1" | "target2">, type: "issue" | "close", at: string, close?: { exit: number | null; outcome: string; r: number | null }): Promise<void> {
  const e = await appendEntry(p.head, {
    type,
    signalId: r.id,
    symbol: r.symbol,
    direction: r.direction,
    entryLow: r.entry_low,
    entryHigh: r.entry_high,
    stop: r.stop,
    target1: r.target1,
    target2: r.target2,
    exit: close ? close.exit : null,
    outcome: close ? close.outcome : null,
    r: close ? close.r : null,
    at,
  });
  p.head = { seq: e.seq, hash: e.hash };
  p.ledger.push(e);
  p.stmts.push(ledgerStmt(e, r.market, r.style, r.strategy));
}

/** The row changed between our read and our write (another cycle, an admin or an analyst got there first). */
export const isRace = (e: unknown) => /ledger_chain_mismatch|live_ledger\.|live_signals\.(status|symbol|id)/.test(e instanceof Error ? e.message : String(e));

/** Batches are atomic, so a lost race wrote nothing: read again and recompute. */
export async function retryRace<T>(f: () => Promise<T>): Promise<T> {
  for (let attempt = 0; ; attempt++) {
    try {
      return await f();
    } catch (e) {
      if (attempt >= 2 || !isRace(e)) throw e;
    }
  }
}

/**
 * `readAt` is the row's updated_at when it was read. If the row has moved on since, status becomes NULL,
 * which violates NOT NULL and aborts the whole batch: a stale cycle can never reopen a closed call or
 * undo an activation or T1.
 */
export function lifecycleUpdateStmt(id: string, readAt: string, s: LifecycleSignal, now: string, closeReason: string | null = null): SqlStmt {
  return stmt(
    `UPDATE live_signals SET status = CASE WHEN status = 'closed' OR updated_at <> ? THEN NULL ELSE ? END, stop_current = ?, bars_elapsed = ?, checked_through_t = ?, forming_t = ?, forming_hi = ?, forming_lo = ?, activated_at = ?, t1_at = ?, closed_at = ?, closed_bar_t = ?,
       outcome = ?, exit_price = ?, r = ?, close_reason = COALESCE(?, close_reason), updated_at = ? WHERE id = ?`,
    readAt,
    s.status,
    s.stopCurrent,
    s.barsElapsed,
    s.checkedThroughT,
    s.formingT ?? null,
    s.formingHigh ?? null,
    s.formingLow ?? null,
    s.activatedAt,
    s.t1At,
    s.closedAt,
    s.closedBarT,
    s.outcome,
    s.exit,
    s.r,
    closeReason,
    now,
    id,
  );
}

/** Queue events (+ ledger close entry when published) for lifecycle transitions. */
export async function applyTransitions(p: Pending, row: SignalRow, ts: Transition[], next: LifecycleSignal, extraDetail: Record<string, unknown> = {}): Promise<void> {
  if (row.analyst_id) extraDetail = { engine: "analyst", ...extraDetail };
  for (const t of ts) {
    const base = { signalId: row.id, symbol: row.symbol, market: row.market, direction: row.direction, at: t.at };
    if (t.type === "activated") p.events.push({ ...base, type: "activated", detail: { price: t.price, ...extraDetail } });
    else if (t.type === "t1_hit") p.events.push({ ...base, type: "t1_hit", detail: { price: t.price, stopMovedTo: next.stopCurrent, ...extraDetail } });
    else if (t.type === "closed") {
      const type = t.outcome === "invalidated" ? "invalidated" : "closed";
      p.events.push({ ...base, type, detail: { outcome: t.outcome, exit: t.exit ?? null, r: t.r ?? null, filled: t.filled ?? null, ...extraDetail } });
      if (row.published) await queueLedger(p, row, "close", t.at, { exit: t.exit ?? null, outcome: t.outcome as string, r: t.r ?? null });
    }
  }
}

export function sigId(symbol: string, now: Date): string {
  const iso = now.toISOString(); // 2026-11-10T17:15:00.000Z
  return `SIG-${symbol}-${iso.slice(0, 4)}${iso.slice(5, 7)}${iso.slice(8, 10)}T${iso.slice(11, 13)}${iso.slice(14, 16)}`;
}

export async function readFlag(db: MarketDb, key: string, fallback: boolean): Promise<boolean> {
  try {
    const [rows] = await db.read([stmt(`SELECT enabled FROM feature_flags WHERE key = ?`, key)]);
    const r = rows?.[0];
    return r ? Number(r.enabled) === 1 : fallback;
  } catch (e) {
    // table not created yet (0001 not applied) => default. Any other failure must surface: guessing "off"
    // for require_signal_approval would publish an unreviewed call.
    if (/no such table/i.test(e instanceof Error ? e.message : "")) return fallback;
    throw e;
  }
}

export async function readHead(db: MarketDb): Promise<{ seq: number; hash: string }> {
  const [rows] = await db.read([stmt(`SELECT seq, hash FROM live_ledger ORDER BY seq DESC LIMIT 1`)]);
  const r = rows?.[0];
  return r ? { seq: Number(r.seq), hash: String(r.hash) } : { seq: 0, hash: GENESIS_HASH };
}

/** Run one engine cycle. Writes everything in ONE batch at the end; a lost race is recomputed. */
export async function runCycle(db: MarketDb, input: CycleInput): Promise<CycleResult> {
  return retryRace(() => cycleOnce(db, input));
}

async function cycleOnce(db: MarketDb, input: CycleInput): Promise<CycleResult> {
  const now = input.now;
  const nowIso = now.toISOString();
  const nowSec = Math.floor(now.getTime() / 1000);
  const evalDefs = input.evaluate.map((s) => BY_SYMBOL.get(s)).filter((x): x is InstrumentDef => !!x);

  // ---------- read state (one round trip)
  const [openRows, enabledRows, stateRows, stratRows, headRows, closedRows] = await db.read([
    stmt(`SELECT * FROM live_signals WHERE status IN ('pending', 'active', 't1_hit')`),
    stmt(`SELECT symbol, enabled FROM instruments`),
    stmt(`SELECT symbol, last_bar_t, json_extract(view, '$.decision') AS decision, json_extract(view, '$.inputsAt') AS inputs_at FROM engine_state WHERE symbol IN (SELECT value FROM json_each(?))`, jsonList(evalDefs.map((i) => i.symbol))),
    stmt(`SELECT strategy, market, enabled FROM strategies`),
    stmt(`SELECT seq, hash FROM live_ledger ORDER BY seq DESC LIMIT 1`),
    stmt(
      `SELECT symbol, MAX(closed_bar_t) AS closed_bar_t FROM live_signals WHERE status = 'closed' AND symbol IN (SELECT value FROM json_each(?)) GROUP BY symbol`,
      jsonList(evalDefs.map((i) => i.symbol)),
    ),
  ]);
  const open = (openRows ?? []) as unknown as SignalRow[];
  const disabledInst = new Set((enabledRows ?? []).filter((r) => Number(r.enabled) === 0).map((r) => String(r.symbol)));
  const lastBarT = new Map((stateRows ?? []).map((r) => [String(r.symbol), r.last_bar_t === null ? null : Number(r.last_bar_t)]));
  const satOutOn = new Map((stateRows ?? []).filter((r) => r.decision === "sit_out").map((r) => [String(r.symbol), r.inputs_at ? String(r.inputs_at) : ""]));
  const stratOn = new Map((stratRows ?? []).map((r) => [`${r.strategy}|${r.market}`, Number(r.enabled) === 1]));
  const lastClosedBar = new Map((closedRows ?? []).map((r) => [String(r.symbol), r.closed_bar_t === null ? null : Number(r.closed_bar_t)]));
  const h0 = headRows?.[0];
  const p: Pending = { stmts: [], events: [], ledger: [], head: h0 ? { seq: Number(h0.seq), hash: String(h0.hash) } : { seq: 0, hash: GENESIS_HASH } };

  const lifeDefs = (input.lifecycleAll ?? true) ? open.map((r) => BY_SYMBOL.get(r.symbol)).filter((x): x is InstrumentDef => !!x) : [];
  const evalActive = evalDefs.filter((i) => !disabledInst.has(i.symbol));
  const need = new Map<string, InstrumentDef>();
  for (const i of [...evalActive, ...lifeDefs]) need.set(i.symbol, i);

  // ---------- data reads: snapshots, quotes, bars (one round trip)
  const keys = new Set<string>([LIVE_KEY]);
  const qsyms = new Set<string>();
  for (const i of need.values()) {
    for (const k of snapshotKeysFor(i)) keys.add(k);
    for (const q of auxQuotesFor(i)) qsyms.add(q);
  }
  // full history only for instruments we evaluate (+ their benchmark); open signals elsewhere only
  // need the bars after their issue bar (one join query).
  const barNeed = new Map<string, string[]>(); // tf -> symbols
  const evalSet = new Set(evalActive.map((i) => i.symbol));
  for (const i of evalActive) {
    if (!input.memBars?.[i.symbol]) barNeed.set(i.tf, [...(barNeed.get(i.tf) ?? []), i.symbol]);
    if (i.benchmark && !evalSet.has(i.benchmark) && !input.memBars?.[i.benchmark]) {
      const a = barNeed.get("1D") ?? [];
      if (!a.includes(i.benchmark)) barNeed.set("1D", [...a, i.benchmark]);
    }
  }
  const lifeOnly = open.filter((r) => !evalSet.has(r.symbol) && !input.memBars?.[r.symbol]).map((r) => [r.symbol, r.timeframe, r.issued_bar_t]);
  const tfs = [...barNeed.keys()];
  const reads: SqlStmt[] = [
    readSnapshotsStmt([...keys]),
    stmt(`SELECT symbol, price, prev_close, as_of FROM quotes_now WHERE symbol IN (SELECT value FROM json_each(?))`, jsonList([...qsyms])),
    stmt(
      `SELECT c.symbol AS symbol, c.t AS t, c.o AS o, c.h AS h, c.l AS l, c.c AS c, c.v AS v FROM candles c
       JOIN json_each(?) j ON c.symbol = json_extract(j.value, '$[0]') AND c.tf = json_extract(j.value, '$[1]') AND c.t > json_extract(j.value, '$[2]')
       ORDER BY c.symbol, c.t`,
      JSON.stringify(lifeOnly),
    ),
  ];
  for (const tf of tfs) reads.push(readCandlesStmt(barNeed.get(tf) ?? [], tf, 400));
  const res = await db.read(reads);
  const data: LoadedData = { snapshots: new Map(), quotes: new Map(), bars: new Map() };
  for (const r of res[0] ?? []) data.snapshots.set(String(r.key), { json: parseJson(r.json, null), asOf: String(r.as_of) });
  for (const r of res[1] ?? []) data.quotes.set(String(r.symbol), { price: Number(r.price), prevClose: r.prev_close === null ? null : Number(r.prev_close), asOf: String(r.as_of) });
  for (let k = 2; k < res.length; k++) {
    for (const r of res[k] ?? []) {
      const s = String(r.symbol);
      let a = data.bars.get(s);
      if (!a) data.bars.set(s, (a = []));
      a.push({ t: Number(r.t), o: Number(r.o), h: Number(r.h), l: Number(r.l), c: Number(r.c), v: Number(r.v) });
    }
  }
  for (const [s, b] of Object.entries(input.memBars ?? {})) data.bars.set(s, b);
  for (const [k, v] of Object.entries(input.memSnapshots ?? {})) data.snapshots.set(k, v);
  for (const [s, q] of Object.entries(input.memQuotes ?? {})) {
    const stored = data.quotes.get(s);
    if (!stored || Date.parse(q.asOf) >= Date.parse(stored.asOf)) data.quotes.set(s, q); // a delayed push may carry an older price
  }
  // stored bars are copied only every few minutes: today's bar comes from the live row, so a stop or target
  // touched between two pushes still counts at once
  const live = data.snapshots.get(LIVE_KEY)?.json as LiveSnapshot | null | undefined;
  if (live?.q && isCurrent(live, now.getTime())) {
    for (const i of need.values()) {
      if (input.memBars?.[i.symbol] || i.tf !== "1D") continue;
      data.bars.set(i.symbol, withLiveBars(data.bars.get(i.symbol) ?? [], live.q[i.symbol], live.at, "1D"));
    }
  }

  const out: CycleResult = { evaluated: [], unchanged: [], issued: [], held: [], sitOut: [], transitions: [], events: 0, ledgerAppended: 0 };
  const priceOf = (i: InstrumentDef): number | null => {
    const q = data.quotes.get(i.symbol);
    if (q && q.price > 0) return q.price;
    const b = data.bars.get(i.symbol);
    return b && b.length ? (b[b.length - 1] as Candle).c : null;
  };

  /** Ended by the clock, but our newest data for it is from before its end (feed died or not refreshed yet). */
  const partial = (i: InstrumentDef): Candle | null => {
    if (input.memBars?.[i.symbol]) return null;
    const done = completedBars(i, data.bars.get(i.symbol) ?? [], nowSec);
    const last = done[done.length - 1];
    return last && !barIsFinal(i, last, data) ? last : null;
  };

  // ---------- lifecycle for every open signal
  const stillOpen = new Set<string>();
  // Outside the session the last price is one nobody can trade at, so only completed bars move a call.
  const tradable = nseSessionOpen(now.getTime());
  for (const row of open) {
    const i = BY_SYMBOL.get(row.symbol);
    if (!i) continue;
    // A share split moves the price away from the call's levels at once. Leave the call for a person to close
    // instead of recording a stop or target nobody traded.
    const at = priceOf(i);
    const ref = (row.entry_low + row.entry_high) / 2;
    if (at !== null && (at / ref < 0.7 || at / ref > 1.5)) {
      console.warn(`${row.id}: price ${at} is far from its levels (split?); not stepped`);
      stillOpen.add(row.symbol);
      continue;
    }
    const bars = (data.bars.get(row.symbol) ?? []).filter((b) => b.t > row.issued_bar_t);
    const lateBar = partial(i); // not final yet: keep treating it as forming
    const { signal: next, transitions } = stepLifecycle(toLifecycle(row), bars, tradable ? priceOf(i) : null, nowSec, lateBar ? nowSec - lateBar.t + 1 : i.closeOffsetSec);
    const changed =
      transitions.length > 0 ||
      next.barsElapsed !== row.bars_elapsed ||
      next.checkedThroughT !== row.checked_through_t ||
      (next.formingT ?? null) !== (row.forming_t ?? null) ||
      (next.formingHigh ?? null) !== (row.forming_hi ?? null) ||
      (next.formingLow ?? null) !== (row.forming_lo ?? null);
    if (changed) p.stmts.push(lifecycleUpdateStmt(row.id, row.updated_at, next, nowIso));
    await applyTransitions(p, row, transitions, next);
    for (const t of transitions) out.transitions.push({ symbol: row.symbol, type: t.type, outcome: t.outcome });
    if (next.status === "closed") lastClosedBar.set(row.symbol, Math.max(lastClosedBar.get(row.symbol) ?? 0, next.closedBarT ?? nowSec));
    else stillOpen.add(row.symbol);
  }

  // ---------- evaluation + issuance
  for (const i of evalActive) {
    const all = data.bars.get(i.symbol) ?? [];
    const done = completedBars(i, all, nowSec);
    const barT = done.length ? (done[done.length - 1] as Candle).t : null;
    const inputsAt = eodInputsAt(i, data);
    const newInputs = satOutOn.has(i.symbol) && !stillOpen.has(i.symbol) && (inputsAt ?? "") > (satOutOn.get(i.symbol) as string);
    if (!input.force && barT !== null && lastBarT.get(i.symbol) === barT && !newInputs) {
      out.unchanged.push(i.symbol);
      continue;
    }
    // Never judge (or publish on) a bar we only hold part of. No engine_state is written, so it is evaluated
    // as soon as the final bar arrives.
    if (partial(i)) {
      out.unchanged.push(i.symbol);
      continue;
    }
    const price = priceOf(i) ?? (done.length ? (done[done.length - 1] as Candle).c : 0);
    const view: EngineView & { evaluatedAt?: string; blockedBy?: string | null; inputsAt?: string | null } = evaluate(buildEngineInput(i, done, price, data, nowSec));
    view.evaluatedAt = nowIso;
    view.blockedBy = null;
    view.inputsAt = inputsAt;
    out.evaluated.push(i.symbol);
    if (view.decision === "trade" && view.levels && view.direction) {
      const closedBar = lastClosedBar.get(i.symbol) ?? null;
      const strategyEnabled = stratOn.get(`${view.strategy}|${i.market}`) ?? true;
      if (stillOpen.has(i.symbol)) {
        view.blockedBy = "open_signal";
      } else if (closedBar !== null && barT !== null && barT <= closedBar) {
        downgrade(view, "cooldown", "Cooling down: the last consideration on this instrument closed during the current bar. A new consideration needs at least one more completed bar.");
      } else if (!strategyEnabled) {
        downgrade(view, "strategy_disabled", `The ${view.strategyLabel ?? "strategy"} is paused for ${i.market} by the risk desk, so no new consideration is published.`);
      } else if (!input.publishAll) {
        // The rules lost money in the two-year backtest, so a setup is only a
        // suggestion on the analyst desk. No call is stored: a parked one would block the analyst's own.
        downgrade(view, "needs_analyst", `Enough checks agree with a move ${view.direction === "LONG" ? "up" : "down"}. An analyst decides whether it becomes a consideration.`);
      } else {
        const id = sigId(i.symbol, now);
        const lv = view.levels;
        const inZone = price >= lv.entryLow && price <= lv.entryHigh;
        const status = !lv.pending && inZone && nseSessionOpen(now.getTime()) ? "active" : "pending";
        const held = input.requireApproval ? 1 : 0;
        const row: SignalRow = {
          id,
          symbol: i.symbol,
          market: i.market,
          status,
          held,
          published: held ? 0 : 1,
          direction: view.direction,
          style: i.style,
          timeframe: i.tf,
          tf_sec: i.tfSec,
          strategy: view.strategy as string,
          strategy_label: view.strategyLabel as string,
          regime: view.regime,
          confidence: view.confidence as number,
          entry_low: lv.entryLow,
          entry_high: lv.entryHigh,
          stop: lv.stop,
          stop_current: lv.stop,
          target1: lv.target1,
          target2: lv.target2,
          rr1: lv.rr1,
          rr2: lv.rr2,
          decimals: lv.entryLow < 1 ? Math.max(i.decimals, 4) : i.decimals,
          layers: JSON.stringify(view.layers),
          layer_notes: JSON.stringify(view.layerNotes),
          layer_detail: JSON.stringify(view.layerDetail),
          thesis: view.thesis,
          invalidation: view.invalidation,
          issued_at: nowIso,
          issued_bar_t: barT as number,
          expiry_bars: i.expiryBars,
          pending_bars: i.pendingBars,
          bars_elapsed: 0,
          checked_through_t: null,
          ...formingFrom(all, barT as number, price),
          activated_at: status === "active" ? nowIso : null,
          t1_at: null,
          closed_at: null,
          closed_bar_t: null,
          outcome: null,
          exit_price: null,
          r: null,
          hold_reason: held ? "approval_required" : null,
          source: i.source,
          freshness: i.freshness,
          updated_at: nowIso,
        };
        p.stmts.push(insertSignalStmt(row, input.runBy));
        const detail = { status, entryLow: lv.entryLow, entryHigh: lv.entryHigh, stop: lv.stop, target1: lv.target1, target2: lv.target2, confidence: view.confidence, strategy: view.strategy, engine: "v0", calibrated: false };
        if (held) {
          p.events.push({ type: "held", signalId: id, symbol: i.symbol, market: i.market, direction: view.direction, at: nowIso, detail: { ...detail, reason: "approval_required" } });
          out.held.push(i.symbol);
        } else {
          p.events.push({ type: "issued", signalId: id, symbol: i.symbol, market: i.market, direction: view.direction, at: nowIso, detail });
          await queueLedger(p, row, "issue", nowIso);
          out.issued.push(i.symbol);
        }
        (view as EngineView & { signalId?: string }).signalId = id;
      }
    }
    if (view.decision === "sit_out") out.sitOut.push(i.symbol);
    // while a consideration is open the site shows its reading, so the history keeps that one too
    const held = open.find((r) => r.symbol === i.symbol && stillOpen.has(r.symbol) && r.published === 1 && r.held === 0);
    const day = held ? daySide({ decision: "trade", direction: held.direction, layers: parseJson<Record<string, number | null>>(held.layers, {}) }) : daySide(view as unknown as MoodInput);
    if (day && barT !== null)
      p.stmts.push(stmt(`INSERT INTO mood_history (symbol, day, side, strong, score) VALUES (?, ?, ?, ?, ?) ON CONFLICT (symbol, day) DO UPDATE SET side = excluded.side, strong = excluded.strong, score = excluded.score`, i.symbol, dayOfBar(barT), day.side, day.strong ? 1 : 0, day.score));
    p.stmts.push(
      stmt(
        `INSERT OR REPLACE INTO engine_state (symbol, last_bar_t, evaluated_at, view, run_by) VALUES (?, ?, ?, ?, ?)`,
        i.symbol,
        barT,
        nowIso,
        JSON.stringify(view),
        input.runBy,
      ),
    );
  }

  for (const e of p.events) p.stmts.push(eventStmt(e));
  if (p.ledger.length) p.stmts.push(stmt(`INSERT INTO snapshots (key, json, as_of, source, updated_at) VALUES ('meta:ledger_head', ?, ?, 'engine', ?) ON CONFLICT (key) DO UPDATE SET json = excluded.json, as_of = excluded.as_of, source = excluded.source, updated_at = excluded.updated_at`, JSON.stringify(p.head), nowIso, nowIso));
  // pushes that only step open calls (every 5 s) don't count as an engine run unless something happened
  if (input.runBy !== "ingest" || evalDefs.length || out.transitions.length) p.stmts.push(stmt(`INSERT INTO snapshots (key, json, as_of, source, updated_at) VALUES ('meta:engine_run', ?, ?, 'engine', ?) ON CONFLICT (key) DO UPDATE SET json = excluded.json, as_of = excluded.as_of, source = excluded.source, updated_at = excluded.updated_at`, JSON.stringify({ runBy: input.runBy, evaluated: out.evaluated.length, issued: out.issued.length, transitions: out.transitions.length }), nowIso, nowIso));
  await db.write(p.stmts);
  out.events = p.events.length;
  out.ledgerAppended = p.ledger.length;
  return out;
}

/** What the current bar had already done when a call is issued mid-bar: none of it may fill or stop the call. */
function formingFrom(bars: Candle[], barT: number, price: number) {
  const cur = bars.filter((b) => b.t > barT).at(-1);
  return cur ? { forming_t: cur.t, forming_hi: Math.max(cur.h, price), forming_lo: Math.min(cur.l, price) } : { forming_t: null, forming_hi: null, forming_lo: null };
}

function downgrade(v: EngineView & { blockedBy?: string | null }, reason: "cooldown" | "strategy_disabled" | "needs_analyst", thesis: string): void {
  v.decision = "sit_out";
  v.sitOutReason = reason;
  v.thesis = thesis;
  v.direction = null;
  v.confidence = null;
  v.levels = null;
  v.invalidation = null;
}

export function insertSignalStmt(r: SignalRow, runBy: string): SqlStmt {
  const cols: (keyof SignalRow)[] = [
    "id", "symbol", "market", "status", "held", "hold_reason", "published", "direction", "style", "timeframe", "tf_sec", "strategy", "strategy_label",
    "regime", "confidence", "entry_low", "entry_high", "stop", "stop_current", "target1", "target2", "rr1", "rr2", "decimals", "layers", "layer_notes",
    "layer_detail", "thesis", "invalidation", "issued_at", "issued_bar_t", "expiry_bars", "pending_bars", "bars_elapsed", "checked_through_t",
    "activated_at", "source", "freshness", "updated_at",
  ];
  // the analyst columns only for analyst rows, so the engine still runs if 0005 isn't applied yet
  cols.push("forming_t", "forming_hi", "forming_lo");
  if (r.analyst_id) cols.push("analyst_id", "analyst_name", "analyst_reg_no", "disclosure");
  return stmt(
    `INSERT INTO live_signals (${cols.join(", ")}, engine, calibrated, issued_by) VALUES (${cols.map(() => "?").join(", ")}, ?, 0, ?)`,
    ...cols.map((c) => (r[c] ?? null) as string | number | null),
    r.analyst_id ? "analyst" : "v0",
    runBy,
  );
}

/* ---------------- admin-triggered changes (shared with market/admin.ts) ---------------- */

export async function loadSignal(db: MarketDb, id: string): Promise<SignalRow | null> {
  const [rows] = await db.read([stmt(`SELECT * FROM live_signals WHERE id = ?`, id)]);
  return ((rows?.[0] as unknown) as SignalRow) ?? null;
}

type ChangeResult = { ok: boolean; error?: string };

export async function holdSignal(db: MarketDb, id: string, hold: boolean, actor: string, reason: string, now: Date): Promise<ChangeResult> {
  return retryRace(() => holdOnce(db, id, hold, actor, reason, now));
}

async function holdOnce(db: MarketDb, id: string, hold: boolean, actor: string, reason: string, now: Date): Promise<ChangeResult> {
  const row = await loadSignal(db, id);
  if (!row) return { ok: false, error: "not_found" };
  if (row.status === "closed") return { ok: false, error: "already_closed" };
  if (Boolean(row.held) === hold) return { ok: true };
  const nowIso = now.toISOString();
  if (!hold && !row.published && row.status !== "pending") {
    // A held call keeps moving. Publishing it after it left its entry zone would put a fill or a win on the
    // public record that nobody could have taken.
    const [q] = await db.read([stmt(`SELECT price FROM quotes_now WHERE symbol = ?`, row.symbol)]);
    const px = Number(q?.[0]?.price ?? 0);
    if (!nseSessionOpen(now.getTime())) return { ok: false, error: "market_closed" };
    if (row.status !== "active" || px < row.entry_low || px > row.entry_high) return { ok: false, error: "already_moved" };
  }
  const p: Pending = { stmts: [], events: [], ledger: [], head: await readHead(db) };
  p.stmts.push(
    stmt(
      `UPDATE live_signals SET status = CASE WHEN status = 'closed' OR updated_at <> ? THEN NULL ELSE status END, held = ?, hold_reason = ?, updated_at = ? WHERE id = ?`,
      row.updated_at, hold ? 1 : 0, hold ? reason.slice(0, 300) : null, nowIso, id,
    ),
  );
  p.events.push({ type: hold ? "held" : "released", signalId: id, symbol: row.symbol, market: row.market, direction: row.direction, at: nowIso, detail: { actor, reason: reason.slice(0, 300) } });
  if (!hold && !row.published) {
    // first publication: the "issue" ledger entry is written when users can first see the signal
    await queueLedger(p, row, "issue", nowIso);
    p.stmts.push(stmt(`UPDATE live_signals SET published = 1 WHERE id = ?`, id));
    p.events.push({ type: "issued", signalId: id, symbol: row.symbol, market: row.market, direction: row.direction, at: nowIso, detail: { released: true, entryLow: row.entry_low, entryHigh: row.entry_high, stop: row.stop, target1: row.target1, target2: row.target2, confidence: row.confidence, engine: row.analyst_id ? "analyst" : "v0", calibrated: false } });
  }
  for (const e of p.events) p.stmts.push(eventStmt(e));
  await db.write(p.stmts);
  return { ok: true };
}

export async function invalidateSignalRow(db: MarketDb, id: string, actor: string, reason: string, now: Date): Promise<ChangeResult> {
  return retryRace(() => invalidateOnce(db, id, actor, reason, now));
}

async function invalidateOnce(db: MarketDb, id: string, actor: string, reason: string, now: Date): Promise<ChangeResult> {
  const row = await loadSignal(db, id);
  if (!row) return { ok: false, error: "not_found" };
  if (row.status === "closed") return { ok: false, error: "already_closed" };
  const [q] = await db.read([stmt(`SELECT price, as_of, source FROM quotes_now WHERE symbol = ?`, row.symbol)]);
  const price = q?.[0] ? Number(q[0].price) : null;
  // A call people may hold is closed at a real, current price or not at all.
  if (row.status !== "pending" && row.published && indiaQuoteProblem(q?.[0] ? { as_of: String(q[0].as_of), source: String(q[0].source) } : null, now.getTime())) return { ok: false, error: "stale_price" };
  const nowIso = now.toISOString();
  const { signal: next, transitions } = invalidate(toLifecycle(row), price, Math.floor(now.getTime() / 1000));
  const p: Pending = { stmts: [], events: [], ledger: [], head: await readHead(db) };
  p.stmts.push(lifecycleUpdateStmt(id, row.updated_at, next, nowIso, `invalidated by ${actor}: ${reason}`.slice(0, 300)));
  await applyTransitions(p, row, transitions, next, { actor, reason: reason.slice(0, 300) });
  for (const e of p.events) p.stmts.push(eventStmt(e));
  await db.write(p.stmts);
  return { ok: true };
}

export function defsFor(market?: string): InstrumentDef[] {
  return market ? INSTRUMENTS.filter((i) => i.market === market) : INSTRUMENTS;
}

export type { Row };
