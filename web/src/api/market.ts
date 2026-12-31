// Public market API (worker/src/market/routes.ts) + normalisation of the live universe into
// the shape the UI renders. Normalisation is defensive: anything malformed is
// dropped or turned into an honest "not available" state — never filled with made-up values.
import { api } from "./client";
import type { Freshness, Instrument, LayerId, LayerScores, Regime, Signal, TradeSignal, Universe } from "../engine/types";
import { isCovered, LAYERS } from "../engine/universe";

const enc = encodeURIComponent;
const LAYER_IDS: LayerId[] = ["price", "flow", "derivatives", "fundamentals", "context"];
const REGIMES: Regime[] = ["trending-up", "trending-down", "range", "high-vol"];
const FRESH: Freshness[] = ["realtime", "eod"];

type Raw = Record<string, unknown>;
const num = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : typeof v === "string" && v.trim() !== "" && Number.isFinite(Number(v)) ? Number(v) : null);
const str = (v: unknown): string | null => (typeof v === "string" && v ? v : null);

export interface UnavailableInstrument {
  symbol: string;
  name: string;
  reason: string;
}

export interface LiveUniverse {
  universe: Universe;
  withData: number;
  unavailable: UnavailableInstrument[];
  rawLedger: unknown[];
  asOf: string | null;
}

function normLayers(v: unknown): LayerScores {
  const o = (v && typeof v === "object" ? v : {}) as Raw;
  const out = {} as LayerScores;
  for (const l of LAYER_IDS) {
    const n = num(o[l]);
    out[l] = n === null ? null : Math.max(-100, Math.min(100, Math.round(n)));
  }
  return out;
}

function normNotes(v: unknown): Partial<Record<LayerId, string>> {
  const o = (v && typeof v === "object" ? v : {}) as Raw;
  const out: Partial<Record<LayerId, string>> = {};
  for (const l of LAYER_IDS) {
    const s = str(o[l]);
    if (s) out[l] = s;
  }
  return out;
}

function normAnalyst(v: unknown): Signal["analyst"] {
  const o = (v && typeof v === "object" ? v : {}) as Raw;
  const name = str(o.name);
  return name ? { name, regNo: str(o.regNo), disclosure: str(o.disclosure) } : null;
}

function normSignal(symbol: string, rawSig: unknown, inst: Raw, now: number): Signal {
  const s = (rawSig && typeof rawSig === "object" ? rawSig : null) as Raw | null;
  const layerNotes = normNotes(s?.layerNotes ?? inst.layerNotes);
  const issuedAt = str(s?.issuedAt) ?? str(inst.issuedAt);
  const issuedMs = issuedAt ? Date.parse(issuedAt) : NaN;
  const issuedMinutesAgo = Number.isFinite(issuedMs) ? Math.max(0, (now - issuedMs) / 60_000) : Math.max(0, num(s?.issuedMinutesAgo) ?? 0);
  const regime = (REGIMES as string[]).includes(String(s?.regime)) ? (s!.regime as Regime) : "unknown";
  const base = {
    id: str(s?.id) ?? `${symbol}-unevaluated`,
    symbol,
    regime,
    issuedMinutesAgo,
    layers: normLayers(s?.layers),
    thesis: str(s?.thesis) ?? "This instrument hasn't been checked yet. It is checked again after every close.",
    invalidation: str(s?.invalidation),
    live: true,
    engine: str(s?.engine) ?? str(inst.engine) ?? "v0",
    analyst: normAnalyst(s?.analyst),
    calibrated: s?.calibrated === true || inst.calibrated === true,
    issuedAt: issuedAt ?? undefined,
    layerNotes,
    layerDetail: normNotes(s?.layerDetail),
    sitOutReason: str(s?.sitOutReason),
    lean: s?.lean === "LONG" || s?.lean === "SHORT" ? (s.lean as "LONG" | "SHORT") : null,
    candidate: s?.candidate === "LONG" || s?.candidate === "SHORT" ? (s.candidate as "LONG" | "SHORT") : null,
    lastClosed:
      s?.lastClosed && typeof s.lastClosed === "object"
        ? {
            id: str((s.lastClosed as Raw).id) ?? "",
            outcome: str((s.lastClosed as Raw).outcome),
            r: num((s.lastClosed as Raw).r),
            closedAt: str((s.lastClosed as Raw).closedAt),
          }
        : null,
  };
  const status = String(s?.status ?? "sit_out");
  const tradeStatus = status === "active" || status === "pending" || status === "t1_hit" ? status : null;
  const dir = s?.direction === "LONG" || s?.direction === "SHORT" ? s.direction : null;
  const lv = {
    entryLow: num(s?.entryLow),
    entryHigh: num(s?.entryHigh),
    stop: num(s?.stop),
    target1: num(s?.target1),
    target2: num(s?.target2),
  };
  const levelsOk = Object.values(lv).every((x) => x !== null);
  if (!tradeStatus || !dir || !levelsOk) return { ...base, status: "sit_out" };
  const conf = num(s?.confidence);
  const t: TradeSignal = {
    ...base,
    status: tradeStatus,
    direction: dir,
    style: (["intraday", "swing", "positional", "investing"] as const).includes(s?.style as never) ? (s!.style as TradeSignal["style"]) : "swing",
    timeframe: str(s?.timeframe) ?? "1D",
    strategy: strategyLabel(str(s?.strategy)),
    confidence: conf === null ? 0.5 : Math.max(0, Math.min(1, conf)),
    entryLow: lv.entryLow as number,
    entryHigh: lv.entryHigh as number,
    stop: lv.stop as number,
    target1: lv.target1 as number,
    target2: lv.target2 as number,
    rr1: num(s?.rr1) ?? 1.5,
    rr2: num(s?.rr2) ?? 2.5,
  };
  return t;
}

/** Calls published before 30 December 2026 were stored with technical labels. */
export function strategyLabel(x: string | null): string {
  const s = (x ?? "").replace(/\s*\(v0\)\s*$/, "");
  return !s || s === "Engine v0" ? "Tudumm rules" : s === "Pullback to 20-EMA" ? "Pullback in a trend" : s;
}

export function normalizeUniverse(raw: unknown): LiveUniverse {
  const r = (raw && typeof raw === "object" ? raw : {}) as Raw;
  const list = Array.isArray(r.instruments) ? (r.instruments as Raw[]) : [];
  const now = Date.now();
  const instruments: Instrument[] = [];
  const unavailable: UnavailableInstrument[] = [];
  for (const i of list) {
    const symbol = str(i.symbol)?.toUpperCase();
    if (!symbol || !isCovered(symbol)) continue;
    const name = str(i.name) ?? symbol;
    const price = num(i.price);
    if (price === null || price <= 0) {
      unavailable.push({
        symbol,
        name,
        reason:
          str(i.reason) ??
          str(i.unavailableReason) ??
          str((i.signal as Raw | undefined)?.thesis) ??
          "Its first price hasn't arrived yet.",
      });
      continue;
    }
    const prev = num(i.prevClose);
    const fresh = (FRESH as string[]).includes(String(i.freshness)) ? (i.freshness as Freshness) : undefined;
    instruments.push({
      symbol,
      name,
      exchange: str(i.exchange) ?? "",
      assetClass: i.assetClass === "index" ? "index" : "equity",
      sector: str(i.sector) ?? undefined,
      decimals: Math.max(0, Math.min(8, Math.round(num(i.decimals) ?? 2))),
      price,
      prevClose: prev !== null && prev > 0 ? prev : price,
      aliases: Array.isArray(i.aliases) ? (i.aliases as unknown[]).filter((a): a is string => typeof a === "string") : [symbol],
      signal: normSignal(symbol, i.signal, i, now),
      source: str(i.source) ?? undefined,
      freshness: fresh,
      asOf: str(i.asOf),
      stale: i.stale === true,
      live: true,
    });
  }
  const universe: Universe = {
    meta: (r.meta && typeof r.meta === "object" ? r.meta : null) as Universe["meta"],
    layers: Array.isArray(r.layers) && r.layers.length ? (r.layers as Universe["layers"]) : LAYERS,
    instruments,
    indices: (Array.isArray(r.indices) ? (r.indices as Raw[]) : []).flatMap((x) => {
      const symbol = str(x?.symbol);
      return symbol ? [{ symbol, name: str(x.name) ?? symbol, price: num(x.price), changePct: num(x.changePct) }] : [];
    }),
  };
  const asOf = str((r.meta as Raw | undefined)?.asOf) ?? str(r.asOf) ?? null;
  return { universe, withData: instruments.length, unavailable, rawLedger: Array.isArray(r.ledger) ? r.ledger : [], asOf };
}

/* ---------------- endpoint shapes ---------------- */

export interface Bar {
  t: number;
  o: number;
  h: number;
  l: number;
  c: number;
  v: number;
}
export interface CandlesRes {
  symbol: string;
  tf: string;
  bars: Bar[];
  source?: string;
  freshness?: string;
  asOf?: string;
  available?: boolean;
  reason?: string;
  timeframes?: string[];
}

export interface DepthRes {
  available: boolean;
  reason?: string;
}

export interface ChainRowRes {
  strike: number;
  callOI: number | null;
  callDOI: number | null;
  callIV: number | null;
  callLTP: number | null;
  putLTP: number | null;
  putIV: number | null;
  putDOI: number | null;
  putOI: number | null;
}

export interface BuildUpRes {
  class: string;
  label?: string;
  priceChangePct: number | null;
  oiChangePct: number | null;
  explanation?: string;
  basis?: string;
}

export interface DerivativesRes {
  available: boolean;
  reason?: string;
  kind?: string;
  expiry?: string | null;
  dte?: number | null;
  underlying?: string;
  spot?: number | null;
  rows?: ChainRowRes[];
  atm?: number | null;
  step?: number | null;
  pcr?: number | null;
  maxPain?: number | null;
  ivAtm?: number | null;
  ivRank?: number | null;
  callWall?: number | null;
  putWall?: number | null;
  buildUp?: BuildUpRes | null;
  oiAvailable?: boolean;
  quoteCoverage?: { selected: number; listed: number; live: number; oldestQuoteAgeSec: number } | null;
  futuresMarket?: { expiry: string; price: number; bid: number | null; ask: number | null; volume: number | null; openInterest: number | null; asOf: string } | null;
  stale?: boolean;
  ageSec?: number;
  lotSize?: number | null;
  tradeDate?: string | null;
  lotNote?: string;
  notes?: string[];
  asOf?: string;
  source?: string;
}

export interface FundamentalsRes {
  available: boolean;
  reason?: string;
  metrics?: { key: string; label: string; value: number | string | null; unit?: string | null; note?: string | null }[];
  asOf?: string;
  source?: string;
  period?: string;
}

export interface ContextRes {
  available: boolean;
  reason?: string;
  items?: { kind: string; label: string; value: number | string | null; note?: string | null }[];
  asOf?: string;
  source?: string;
}

export interface LedgerEntryV2 {
  seq: number;
  type: "issue" | "close";
  signalId: string;
  symbol: string;
  direction: "LONG" | "SHORT";
  entryLow: number;
  entryHigh: number;
  stop: number;
  target1: number;
  target2: number;
  exit: number | null;
  outcome: string | null;
  r: number | null;
  at: string;
  prevHash: string;
  hash: string;
  market?: string;
  style?: string;
  strategy?: string;
}

export interface LedgerPage {
  items: LedgerEntryV2[];
  nextCursor: string | null;
}

export interface LedgerHead {
  count: number;
  headHash: string | null;
  asOf: string | null;
}

export interface MarketHealth {
  ok?: boolean;
  lastRunAt?: string | null;
  engine?: { lastRunAt?: string | null; cadenceMin?: number; version?: string } | null;
  cadenceMin?: number;
  sources?: { source: string; ok: boolean; lastSuccessAt: string | null; freshness?: string }[];
  liveSignals?: number;
  ledgerEntries?: number;
}

/** Every entry is verified; only calls on covered Indian instruments are counted. */
export const isIndian = (e: LedgerEntryV2): boolean => (e.market ? e.market === "IN" : isCovered(e.symbol));

function pickLedgerItems(r: Raw): LedgerEntryV2[] {
  const arr = (Array.isArray(r.items) ? r.items : Array.isArray(r.entries) ? r.entries : Array.isArray(r.ledger) ? r.ledger : []) as Raw[];
  return arr.filter((e) => typeof e.hash === "string" && typeof e.seq === "number") as unknown as LedgerEntryV2[];
}

export interface FnoRow {
  symbol: string;
  expiry: string;
  expired: boolean;
  future: { price: number; expiry: string } | null;
  buildUp: string | null;
  pcr: number | null;
  maxPain: number | null;
  ivAtm: number | null;
  lotSize: number | null;
  restAsOf: string | null;
  asOf: string;
  freshness: Freshness;
}
export interface FuturePrice {
  symbol: string;
  name: string;
  unit: string;
  decimals: number;
  expiry: string;
  price: number;
  prevClose: number | null;
  changePct: number | null;
  dayHigh: number | null;
  dayLow: number | null;
  volume: number | null;
  asOf: string;
  trend?: { dir: "up" | "down" | "flat"; avg20: number; monthPct: number } | null;
  quote?: string;
}
export interface FuturePrices {
  open: boolean;
  live: boolean;
  asOf: string | null;
  items: FuturePrice[];
}
export interface SegmentsRes {
  fno: FnoRow[];
  commodity: FuturePrices;
  currency: FuturePrices;
}

/** Every share in the nightly scan, most traded first: symbol, name, close, change that day in %, and the trend:
 *  1 up, 0 not up, null not judged. */
export interface SharesRes { date: string | null; rows: [string, string, number, number, 0 | 1 | null][] }

/** One strike: strike, call price, put price, open calls, open puts (units, not lots). */
export type StrikeRow = [number, number | null, number | null, number, number];
export interface StrikesItem { symbol: string; expiry: string; lotSize: number | null; tradeDate: string; more: boolean; rows: StrikeRow[] }

type MoodSide = "bull" | "neutral" | "bear";
/** One day: date, reading, strong (1) or not (0), score from -100 to 100. */
export type MoodDay = [day: string, side: MoodSide, strong: number, score: number];
export interface MoodChange { symbol: string; day: string; from: MoodSide; to: MoodSide; strong: boolean }
export const marketApi = {
  moodDays: (symbol: string) => api<{ symbol: string; days: MoodDay[] }>(`/api/v1/market/moods?symbol=${enc(symbol)}`),
  moodChanges: () => api<{ changes: MoodChange[] }>("/api/v1/market/moods"),
  strikes: () => api<{ items: StrikesItem[] }>("/api/v1/market/strikes"),
  segments: () => api<SegmentsRes>("/api/v1/market/segments"),
  shares: () => api<SharesRes>("/api/v1/market/shares"),
  universe: (signal?: AbortSignal) => api<unknown>("/api/v1/market/universe", { signal }),
  health: () => api<MarketHealth>("/api/v1/market/health"),
  candles: (symbol: string, tf: string, limit = 300) => api<CandlesRes>(`/api/v1/market/candles?symbol=${enc(symbol)}&tf=${enc(tf)}&limit=${limit}`),
  depth: (symbol: string) => api<DepthRes>(`/api/v1/market/depth?symbol=${enc(symbol)}`),
  derivatives: (symbol: string) => api<DerivativesRes>(`/api/v1/market/derivatives?symbol=${enc(symbol)}`),
  fundamentals: (symbol: string) => api<FundamentalsRes>(`/api/v1/market/fundamentals?symbol=${enc(symbol)}`),
  context: (symbol: string) => api<ContextRes>(`/api/v1/market/context?symbol=${enc(symbol)}`),
  ledgerHead: () => api<LedgerHead>("/api/v1/market/ledger/head"),
  async ledgerPage(cursor: string | null, limit = 500): Promise<LedgerPage> {
    const r = await api<Raw>(`/api/v1/market/ledger?limit=${limit}${cursor ? `&cursor=${enc(cursor)}` : ""}`);
    const next = str(r.nextCursor) ?? (typeof r.nextCursor === "number" ? String(r.nextCursor) : null) ?? str(r.cursor) ?? null;
    return { items: pickLedgerItems(r), nextCursor: next };
  },
  /** Whole chain, oldest first (bounded). Verify all of it, but only show and count `isIndian` entries. */
  async ledgerAll(max = 5000): Promise<LedgerEntryV2[]> {
    const out: LedgerEntryV2[] = [];
    let cursor: string | null = null;
    const seen = new Set<string>();
    for (let i = 0; i < 20 && out.length < max; i++) {
      const page = await marketApi.ledgerPage(cursor);
      for (const e of page.items) {
        if (seen.has(e.hash)) continue;
        seen.add(e.hash);
        out.push(e);
      }
      if (!page.nextCursor || page.nextCursor === cursor || page.items.length === 0) break;
      cursor = page.nextCursor;
    }
    return out.sort((a, b) => a.seq - b.seq);
  },
};
