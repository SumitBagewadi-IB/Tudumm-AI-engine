// GET /api/v1/market/universe — every instrument, its current call and the ledger.
import { sideWord } from "../lib/words";
import type { EngineView } from "../engine/types";
import { GENESIS_HASH } from "../engine/ledger";
import { INSTRUMENTS, LAYERS, MARKETS, nseSessionOpen, servedFreshness } from "./instruments";
import type { InstrumentDef } from "./types";
import type { MarketDb, Row } from "./store";
import { ledgerHeadStmt, parseJson, stmt } from "./store";
import type { SignalRow } from "./service";
import { confirmed, headlineIndices, isCurrent, LIVE_MAX_SEC, liveStmt, midSession, parseLive } from "./live";

const STALE_SEC: Record<string, number> = { realtime: 1800, eod: 6 * 86400 };

/** In the NSE session a price must have been confirmed in the last minute and traded in the last three;
 *  outside it, the last session's close stays valid over weekends and short holidays. */
function isStale(i: InstrumentDef, freshness: string, asOf: string | null, now: number, confirmedAt: string | null): boolean {
  if (!asOf) return true;
  if (nseSessionOpen(now)) return freshness !== "realtime" || now - Date.parse(confirmedAt ?? asOf) > LIVE_MAX_SEC * 1000 || now - Date.parse(asOf) > 180_000;
  if (freshness === "realtime" && midSession(Date.parse(asOf))) return true; // the feed stopped before the close
  const age = (now - Date.parse(asOf)) / 1000;
  if (i.market === "IN" && freshness === "realtime") return age > 5 * 86400;
  return age > (STALE_SEC[freshness] ?? 86400);
}

export function ledgerOut(r: Row) {
  return {
    seq: Number(r.seq),
    type: String(r.type),
    signalId: String(r.signal_id),
    symbol: String(r.symbol),
    market: String(r.market),
    style: String(r.style),
    strategy: String(r.strategy),
    direction: String(r.direction),
    entryLow: Number(r.entry_low),
    entryHigh: Number(r.entry_high),
    stop: Number(r.stop),
    target1: Number(r.target1),
    target2: Number(r.target2),
    exit: r.exit === null ? null : Number(r.exit),
    outcome: r.outcome === null ? null : String(r.outcome),
    r: r.r === null ? null : Number(r.r),
    at: String(r.at),
    prevHash: String(r.prev_hash),
    hash: String(r.hash),
  };
}

const minsAgo = (iso: string, now: number) => Math.max(0, Math.round((now - Date.parse(iso)) / 60000));

export function publicSignal(r: SignalRow, now: number) {
  const base = {
    id: r.id,
    symbol: r.symbol,
    status: r.status,
    regime: r.regime,
    issuedMinutesAgo: minsAgo(r.issued_at, now),
    issuedAt: r.issued_at,
    layers: parseJson(r.layers, {}),
    layerNotes: parseJson(r.layer_notes, {}),
    layerDetail: parseJson(r.layer_detail, {}),
    thesis: r.thesis,
    invalidation: r.invalidation?.replace("(the stop)", "(Safe, the stop-loss)") ?? null, // saved before the words changed
    direction: r.direction,
    style: r.style,
    timeframe: r.timeframe,
    strategy: r.strategy_label,
    strategyKey: r.strategy,
    confidence: r.confidence,
    entryLow: r.entry_low,
    entryHigh: r.entry_high,
    stop: r.stop,
    stopCurrent: r.stop_current,
    target1: r.target1,
    target2: r.target2,
    rr1: r.rr1,
    rr2: r.rr2,
    activatedAt: r.activated_at,
    t1At: r.t1_at,
    barsElapsed: r.bars_elapsed,
    expiryBars: r.expiry_bars,
    engine: r.analyst_id ? ("analyst" as const) : ("v0" as const),
    analyst: r.analyst_id ? { name: r.analyst_name ?? "Analyst", regNo: r.analyst_reg_no ?? null, disclosure: r.disclosure ?? null } : null,
    calibrated: false as const,
    live: true as const,
  };
  if (r.status !== "closed") return base;
  return { ...base, outcome: r.outcome, exitPrice: r.exit_price, r: r.r, closedAt: r.closed_at };
}

type View = EngineView & { evaluatedAt?: string };

function sitOutSignal(i: InstrumentDef, view: View | null, now: number, over?: { reason: string; thesis: string }, lastClosed?: SignalRow | null) {
  const at = view?.evaluatedAt ?? new Date(now).toISOString();
  return {
    id: `SIT-${i.symbol}-${view?.barT ?? 0}`,
    symbol: i.symbol,
    status: "sit_out" as const,
    regime: view?.regime ?? "range",
    issuedMinutesAgo: minsAgo(at, now),
    issuedAt: at,
    layers: view?.layers ?? { price: null, flow: null, derivatives: null, fundamentals: null, context: null },
    layerNotes: view?.layerNotes ?? {},
    layerDetail: view?.layerDetail ?? {},
    thesis: over?.thesis ?? view?.thesis?.replace("it becomes a call.", "it becomes a consideration.") ?? "The first prices for this one haven't arrived yet.",
    invalidation: null,
    direction: null,
    confidence: null,
    style: i.style,
    timeframe: i.tf,
    sitOutReason: over?.reason ?? view?.sitOutReason ?? "no_data",
    candidate: view?.candidate ?? null,
    lean: view?.lean ?? null,
    lastClosed: lastClosed ? { id: lastClosed.id, outcome: lastClosed.outcome, r: lastClosed.r, closedAt: lastClosed.closed_at } : null,
    engine: "v0" as const,
    calibrated: false as const,
    live: true as const,
  };
}

const OUTCOME_WORD: Record<string, string> = { target: "hit target 2", trailed: "closed at its entry price after T1", stopped: "hit its Safe price", expired: "expired", invalidated: "was withdrawn" };

/** Last closed call per symbol + recent ledger. They only change when the ledger grows, so one copy per
 *  isolate is reused while the ledger head is the same (at most a minute): these are the bulk of the rows
 *  the universe reads, and it is rebuilt every 10 s against D1's daily read quota. */
let history: { head: string; at: number; recent: Row[]; ledger: Row[] } | null = null;

async function readHistory(db: MarketDb, head: string | null, now: number) {
  if (history && head && history.head === head && Math.abs(now - history.at) < 60_000) return history;
  const [recent, ledger] = await db.read([
    stmt(
      `SELECT s.* FROM (SELECT symbol, MAX(closed_at) AS closed_at FROM live_signals WHERE status = 'closed' AND published = 1 GROUP BY symbol) x
       CROSS JOIN live_signals s WHERE s.symbol = x.symbol AND s.closed_at = x.closed_at AND s.status = 'closed' AND s.published = 1`,
    ),
    stmt(`SELECT * FROM (SELECT * FROM live_ledger ORDER BY seq DESC LIMIT 200) ORDER BY seq`),
  ]);
  const fresh = { head: head ?? "", at: now, recent: recent ?? [], ledger: ledger ?? [] };
  if (head) history = fresh;
  return fresh;
}

/** Rows that change slowly (the stored quotes only back up the live row). Reused for a few seconds so the
 *  universe can be rebuilt every 3 s without reading ~170 rows each time. */
let slow: { at: number; quotes: Row[]; states: Row[]; enabled: Row[] } | null = null;
const SLOW_MS = 20_000;

export async function buildUniverse(db: MarketDb, now = Date.now(), reuse = false) {
  const [open, headRows, liveRows] = await db.read([
    stmt(`SELECT * FROM live_signals WHERE status IN ('pending', 'active', 't1_hit')`),
    ledgerHeadStmt(),
    liveStmt(),
  ]);
  const row = parseLive(liveRows?.[0]?.json);
  const live = isCurrent(row, now) ? row : null;
  // without a current live row the stored prices are what is shown, so they must be read each time
  let base = reuse && live && slow && Math.abs(now - slow.at) < SLOW_MS ? slow : null;
  if (!base) {
    const [q0, s0, e0] = await db.read([
      stmt(`SELECT symbol, price, prev_close, change_pct, as_of, source FROM quotes_now`),
      stmt(`SELECT symbol, evaluated_at, view FROM engine_state`),
      stmt(`SELECT symbol, enabled FROM instruments`),
    ]);
    base = { at: now, quotes: q0 ?? [], states: s0 ?? [], enabled: e0 ?? [] };
    if (reuse) slow = base;
  }
  const { quotes, states, enabled } = base;
  const { recent, ledger } = await readHistory(db, headRows?.[0] ? String(headRows[0].hash) : null, now);
  const q = new Map(quotes.map((r) => [String(r.symbol), r]));
  for (const [s, x] of Object.entries(live?.q ?? {})) {
    const old = q.get(s);
    const asOf = new Date(x.a * 1000).toISOString();
    if (x.pc === undefined || (old && Date.parse(String(old.as_of)) - 1000 > x.a * 1000)) continue;
    q.set(s, { symbol: s, price: x.p, prev_close: x.pc ?? old?.prev_close ?? null, change_pct: x.c, as_of: asOf, source: "5paisa" });
  }
  const st = new Map(states.map((r) => [String(r.symbol), { at: String(r.evaluated_at), view: parseJson<View | null>(r.view, null) }]));
  const op = new Map(((open ?? []) as unknown as SignalRow[]).map((r) => [r.symbol, r]));
  const lc = new Map(((recent ?? []) as unknown as SignalRow[]).map((r) => [r.symbol, r]));
  const off = new Set(enabled.filter((r) => Number(r.enabled) === 0).map((r) => String(r.symbol)));

  const instruments = INSTRUMENTS.filter((i) => !off.has(i.symbol)).map((i) => {
    const qr = q.get(i.symbol);
    const asOf = qr ? String(qr.as_of) : null;
    const freshness = servedFreshness(i, qr ? String(qr.source) : null);
    const stale = isStale(i, freshness, asOf, now, live && confirmed(live, live.q[i.symbol], now) ? live.at : null);
    const s = st.get(i.symbol);
    const o = op.get(i.symbol);
    const closed = lc.get(i.symbol) ?? null;
    let signal;
    if (o && !o.held) signal = publicSignal(o, now);
    else if (o && o.held) signal = sitOutSignal(i, s?.view ?? null, now, { reason: "under_review", thesis: "A new setup is under review and isn't published yet." });
    else if (closed && (!s || Date.parse(String(closed.closed_at)) >= Date.parse(s.at))) {
      signal = sitOutSignal(i, s?.view ?? null, now, {
        reason: "closed",
        thesis: `The last ${sideWord(closed.direction)} ${OUTCOME_WORD[closed.outcome ?? ""] ?? "closed"} (${(closed.r ?? 0) >= 0 ? "+" : ""}${closed.r ?? 0}R). Waiting for the next completed ${i.tf} bar before a new consideration.`,
      }, closed);
    } else signal = sitOutSignal(i, s?.view ?? null, now, undefined, closed);
    return {
      symbol: i.symbol,
      name: i.name,
      exchange: i.exchange,
      market: i.market,
      assetClass: i.assetClass,
      currency: i.currency,
      decimals: i.decimals,
      sector: i.sector,
      price: qr ? Number(qr.price) : null,
      prevClose: qr && qr.prev_close !== null ? Number(qr.prev_close) : null,
      aliases: i.aliases,
      changePct: qr && qr.change_pct !== null ? Number(qr.change_pct) : null,
      source: qr && qr.source ? String(qr.source) : i.source,
      proxyNote: i.proxyNote,
      freshness,
      asOf,
      stale,
      hasData: !!qr,
      ohlc: i.ohlc,
      live: true,
      engine: "v0",
      calibrated: false,
      signal,
    };
  });
  const iso = new Date(now).toISOString();
  return {
    meta: {
      product: "Tudumm",
      version: 2,
      simulated: false,
      live: true,
      engine: "v0",
      calibrated: false,
      note: "Indian market prices, live or from the last close as marked. Confidence is a score for comparing considerations, not a chance of profit. Not investment advice.",
      generatedFor: iso.slice(0, 10),
      generatedAt: iso,
      ledgerVersion: 2,
      ledgerHash: "sha256(JSON.stringify([prevHash,seq,type,signalId,symbol,direction,entryLow,entryHigh,stop,target1,target2,exit,outcome,r,at]))",
      ledgerGenesisPrevHash: GENESIS_HASH,
    },
    markets: MARKETS,
    layers: LAYERS,
    instruments,
    indices: headlineIndices(row, now),
    ledger: (ledger ?? []).map(ledgerOut),
  };
}
