// Snapshot JSON shapes stored in `snapshots.json` (compact; written by the cron, runner or ingest)
// and the builders that turn raw provider data into them. Pure (no I/O).
import type { BuildUpClass, Candle } from "../engine/types";
import type { ChainRow, OptionLeg } from "../engine/options";
import { BUILDUP_EXPLAIN, BUILDUP_LABEL, classifyBuildUp, ivAtm, ladder, maxPain, oiWalls, pcrOI, pcrVolume, skew, toRows } from "../engine/options";
import { percentileRank, roundTo } from "../engine/util";
import type { SourceId } from "./types";

export interface BuildUp {
  class: BuildUpClass;
  label: string;
  priceChangePct: number;
  oiChangePct: number;
  explanation: string;
  basis: string;
}

export function buildUpOf(priceChangePct: number, oiChangePct: number, basis: string): BuildUp {
  const c = classifyBuildUp(priceChangePct, oiChangePct);
  return { class: c, label: BUILDUP_LABEL[c], priceChangePct: roundTo(priceChangePct, 2), oiChangePct: roundTo(oiChangePct, 2), explanation: BUILDUP_EXPLAIN[c], basis };
}

/* ---------------- option chain ---------------- */
export interface ChainSnapshot {
  kind: "option_chain";
  symbol: string;
  underlying: string;
  spot: number;
  expiry: string;
  dte: number;
  tradeDate: string;
  rows: Omit<ChainRow, "callVolume" | "putVolume">[];
  atm: number | null;
  step: number | null;
  pcr: number | null;
  pcrVolume: number | null;
  maxPain: number | null;
  ivAtm: number | null;
  ivRank: number | null;
  ivHistory: [string, number][];
  skew: number | null;
  callWall: number | null;
  putWall: number | null;
  totals: { callOI: number; putOI: number; callDOI: number | null; putDOI: number | null };
  buildUp: BuildUp | null;
  futures: { nearExpiry: string; close: number; prevClose: number; oi: number; oiChange: number } | null;
  lotSize: number | null;
  lotNote: string;
  convention: "india";
  notes: string[];
  source: SourceId;
  asOf: string;
  oiAvailable?: boolean;
  quoteCoverage?: { selected: number; listed: number; live: number; oldestQuoteAgeSec: number };
  futuresMarket?: {
    expiry: string;
    price: number;
    bid: number | null;
    ask: number | null;
    volume: number | null;
    openInterest: number | null;
    asOf: string;
  } | null;
}

/**
 * Build the compact chain snapshot from the available legs of one expiry. Callers with partial
 * contract coverage must withhold aggregates that imply a complete expiry. `prev` (yesterday's
 * snapshot) supplies the IV history used for IV rank.
 */
export function buildChainSnapshot(a: {
  symbol: string;
  underlying: string;
  spot: number;
  expiry: string;
  dte: number;
  tradeDate: string;
  legs: OptionLeg[];
  convention: "india";
  source: SourceId;
  asOf: string;
  lotSize: number | null;
  futures?: { nearExpiry: string; close: number; prevClose: number; oi: number; oiChange: number; priceChangePct: number; oiChangePct: number } | null;
  prev?: ChainSnapshot | null;
  decimals: number;
}): ChainSnapshot {
  const all = toRows(a.legs);
  const lad = ladder(all, a.spot, 15);
  const notes: string[] = [];
  const steps = lad.slice(1).map((r, i) => roundTo(r.strike - (lad[i] as ChainRow).strike, 4));
  const step = steps.length ? (steps.sort((x, y) => x - y)[steps.length >> 1] ?? null) : null;
  const walls = oiWalls(lad, a.spot);
  const iv = ivAtm(all, a.spot);
  const hist = [...(a.prev?.ivHistory ?? []).filter(([d]) => d !== a.tradeDate)];
  if (iv !== null) hist.push([a.tradeDate, roundTo(iv, 2)]);
  const ivHistory = hist.slice(-260);
  const ivRank = ivHistory.length >= 20 && iv !== null ? percentileRank(ivHistory.map((x) => x[1]), iv) : null;
  if (ivRank === null) notes.push(`IV rank needs 20+ daily snapshots (have ${ivHistory.length}).`);
  const sumNull = (xs: (number | null)[]) => (xs.some((x) => x === null) ? null : xs.reduce((s: number, x) => s + (x as number), 0));
  const totals = {
    callOI: lad.reduce((s, r) => s + r.callOI, 0),
    putOI: lad.reduce((s, r) => s + r.putOI, 0),
    callDOI: sumNull(lad.map((r) => r.callDOI)),
    putDOI: sumNull(lad.map((r) => r.putDOI)),
  };
  const fut = a.futures ?? null;
  const rd = (x: number | null) => (x === null ? null : roundTo(x, 2));
  return {
    kind: "option_chain",
    symbol: a.symbol,
    underlying: a.underlying,
    spot: roundTo(a.spot, a.decimals),
    expiry: a.expiry,
    dte: a.dte,
    tradeDate: a.tradeDate,
    rows: lad.map((r) => ({ strike: r.strike, callOI: r.callOI, callDOI: r.callDOI, callIV: rd(r.callIV), callLTP: rd(r.callLTP), putLTP: rd(r.putLTP), putIV: rd(r.putIV), putDOI: r.putDOI, putOI: r.putOI })),
    atm: lad.length ? (lad.reduce((b, r) => (Math.abs(r.strike - a.spot) < Math.abs(b.strike - a.spot) ? r : b), lad[0] as ChainRow).strike) : null,
    step,
    pcr: rd(pcrOI(all)),
    pcrVolume: rd(pcrVolume(all)),
    maxPain: maxPain(all),
    ivAtm: rd(iv),
    ivRank,
    ivHistory,
    skew: rd(skew(all, a.spot)),
    callWall: walls.callWall,
    putWall: walls.putWall,
    totals,
    buildUp: fut ? buildUpOf(fut.priceChangePct, fut.oiChangePct, "futures OI, all expiries (NSE F&O bhavcopy)") : null,
    futures: fut ? { nearExpiry: fut.nearExpiry, close: fut.close, prevClose: fut.prevClose, oi: fut.oi, oiChange: fut.oiChange } : null,
    lotSize: a.lotSize,
    lotNote: `Open interest counts units, not lots${a.lotSize ? `; one lot is ${a.lotSize}` : ""}. NSE changes lot sizes from time to time.`,
    convention: a.convention,
    notes,
    source: a.source,
    asOf: a.asOf,
  };
}

/* ---------------- fundamentals & context ---------------- */
export interface IndexFundSnapshot {
  kind: "index";
  symbol: string;
  date: string;
  pe: number | null;
  pb: number | null;
  divYield: number | null;
  peHistory: [string, number][]; // ≤ 260 sessions
  source: SourceId;
  asOf: string;
}

export interface VixHistorySnapshot {
  label: string;
  history: [string, number][]; // oldest first, ≤ 260
  asOf: string;
}

/** Benchmark trend for the context layer (NIFTY), from daily bars. */
export function benchmarkTrend(symbol: string, bars: Candle[]): { symbol: string; aboveEma200: boolean; ema50Rising: boolean } | null {
  if (bars.length < 210) return null;
  const closes = bars.map((b) => b.c);
  const k200 = 2 / 201;
  const k50 = 2 / 51;
  let e200 = closes.slice(0, 200).reduce((a, b) => a + b, 0) / 200;
  let e50 = closes.slice(150, 200).reduce((a, b) => a + b, 0) / 50;
  const e50s: number[] = [];
  for (let i = 200; i < closes.length; i++) {
    e200 = (closes[i] as number) * k200 + e200 * (1 - k200);
    e50 = (closes[i] as number) * k50 + e50 * (1 - k50);
    e50s.push(e50);
  }
  const last = closes[closes.length - 1] as number;
  const prev = e50s[e50s.length - 11] ?? e50s[0] ?? e50;
  return { symbol, aboveEma200: last > e200, ema50Rising: e50 > prev };
}
