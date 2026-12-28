// Turn stored snapshots/quotes/bars into an EngineInput for one instrument (pure; runner-safe).
import type { Candle, ContextInput, EngineInput } from "../engine/types";
import { adjustSplits, percentileRank } from "../engine/util";
import type { InstrumentDef } from "./types";
import { naReasons } from "./instruments";
import type { ChainSnapshot, IndexFundSnapshot, VixHistorySnapshot } from "./snapshots";
import { benchmarkTrend } from "./snapshots";
import type { EodFno } from "./segments";

export interface LoadedQuote {
  price: number;
  prevClose: number | null;
  asOf: string;
}

export interface LoadedData {
  snapshots: Map<string, { json: unknown; asOf: string }>;
  quotes: Map<string, LoadedQuote>;
  bars: Map<string, Candle[]>; // engine-tf bars per symbol (may include a forming bar)
}

/** Keys an instrument's engine input reads. */
export function snapshotKeysFor(i: InstrumentDef): string[] {
  const k: string[] = ["ctx:IN"];
  if (i.derivKind !== "none") k.push(`deriv:${i.symbol}`, `eod:${i.symbol}`);
  if (i.assetClass === "index") k.push(`fund:${i.symbol}`);
  return k;
}

/** Date of the newest end-of-day F&O and valuation figures. They land hours after the bar closes, so a sit-out
 *  decided without them is looked at again once this moves. */
export function eodInputsAt(i: InstrumentDef, d: LoadedData): string | null {
  return [`eod:${i.symbol}`, `fund:${i.symbol}`].map((k) => d.snapshots.get(k)?.asOf ?? "").sort().pop() || null;
}

export function auxQuotesFor(i: InstrumentDef): string[] {
  return [i.symbol, "INDIAVIX"];
}

/** A bar is final once its session is over (daily) or its 4H window has closed. */
export function completedBars(i: InstrumentDef, bars: Candle[], nowSec: number): Candle[] {
  const off = i.tf === "4H" ? i.tfSec : i.closeOffsetSec;
  return bars.filter((b) => b.t + off <= nowSec);
}

/**
 * Do we hold data from the END of this ended bar? If the feed stops mid-bar, the stored bar looks complete
 * by the clock but is missing its last part, close included. The live quote of that day must reach (almost) the
 * 15:30 IST close; a quote from another day says nothing about the bar, which then came from an
 * end-of-day file.
 */
export function barIsFinal(i: InstrumentDef, bar: Candle, d: LoadedData): boolean {
  const at = d.quotes.get(i.symbol)?.asOf;
  if (!at || at.slice(0, 10) !== new Date(bar.t * 1000).toISOString().slice(0, 10)) return true;
  return Date.parse(at) / 1000 >= bar.t + i.closeOffsetSec - 35 * 60;
}

const ageSec = (iso: string, nowSec: number) => nowSec - Math.floor(Date.parse(iso) / 1000);

function snap<T>(d: LoadedData, key: string, maxAgeSec: number, nowSec: number): T | null {
  const s = d.snapshots.get(key);
  if (!s || ageSec(s.asOf, nowSec) > maxAgeSec) return null;
  return s.json as T;
}

function vixInput(d: LoadedData, quoteKey: string, histKey: string, nowSec: number, label: string, calm: number, elevated: number): ContextInput["vix"] {
  const q = d.quotes.get(quoteKey);
  if (!q || ageSec(q.asOf, nowSec) > 6 * 86400) return null;
  const h = snap<VixHistorySnapshot>(d, histKey, 10 * 86400, nowSec);
  let change5d: number | null = null;
  if (h && h.history.length >= 6) {
    const past = h.history[h.history.length - 6];
    if (past && past[1] > 0) change5d = ((q.price - past[1]) / past[1]) * 100;
  }
  return { value: q.price, change5dPct: change5d, label, calm, elevated };
}

export function buildEngineInput(i: InstrumentDef, completed: Candle[], lastPrice: number, d: LoadedData, nowSec: number): EngineInput {
  const input: EngineInput = {
    symbol: i.symbol,
    market: i.market,
    assetClass: i.assetClass,
    decimals: i.decimals,
    style: i.style,
    tf: i.tf,
    tfSec: i.tfSec,
    expiryBars: i.expiryBars,
    bars: adjustSplits(completed),
    lastPrice,
    nowSec,
    staleAfterSec: i.staleAfterSec,
    venueLabel: i.venueLabel,
    flowMode: i.flowMode,
    naReasons: naReasons(i),
  };
  // ---- derivatives
  if (i.derivKind === "option_chain") {
    const c = snap<ChainSnapshot>(d, `deriv:${i.symbol}`, 7 * 86400, nowSec);
    // The live feed only sees strikes near the price, so it leaves these blank; NSE's last close has them.
    const e = snap<EodFno>(d, `eod:${i.symbol}`, 7 * 86400, nowSec);
    if (c) {
      input.chain = {
        pcr: c.pcr ?? (e?.expiry === c.expiry ? e.pcr : null),
        pcrVolume: c.pcrVolume,
        maxPain: c.maxPain,
        callWall: c.callWall,
        putWall: c.putWall,
        ivAtm: c.ivAtm,
        skew: c.skew,
        callDOI: c.totals.callDOI,
        putDOI: c.totals.putDOI,
        expiry: c.expiry,
        convention: c.convention,
      };
      const b = c.buildUp ?? e?.buildUp;
      input.futures = b ? { class: b.class, priceChangePct: b.priceChangePct, oiChangePct: b.oiChangePct } : null;
    }
  }
  // ---- fundamentals
  if (i.assetClass === "index") {
    const f = snap<IndexFundSnapshot>(d, `fund:${i.symbol}`, 10 * 86400, nowSec);
    if (f && f.pe !== null) {
      const pctl = f.peHistory.length >= 60 ? percentileRank(f.peHistory.map((x) => x[1]), f.pe) : null;
      input.fundamentals = { kind: "index", pe: f.pe, pePercentile1y: pctl, label: `NSE index P/E, ${f.date}` };
    }
  }
  // ---- context
  const ctx: ContextInput = {};
  ctx.vix = vixInput(d, "INDIAVIX", "ctx:IN", nowSec, "India VIX", 13, 20);
  let any = !!ctx.vix;
  if (i.benchmark) {
    const bb = d.bars.get(i.benchmark);
    const bt = bb ? benchmarkTrend(i.benchmark, bb) : null;
    if (bt) {
      ctx.benchmark = bt;
      any = true;
    }
  }
  input.context = any ? ctx : null;
  return input;
}
