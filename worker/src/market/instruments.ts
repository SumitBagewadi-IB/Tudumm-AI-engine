// The live universe: 8 NSE instruments. Static source of truth for the
// Worker and the runner; the `instruments` table mirrors it (ops can disable a row there).
import type { InstrumentDef, MarketId, SourceId, Freshness } from "./types";

const D1 = 86400;

type Base = Pick<InstrumentDef, "symbol" | "name" | "exchange" | "market" | "assetClass" | "currency" | "decimals" | "aliases" | "dataSymbol">;

function india(b: Base, foSymbol: string, benchmark: string | null): InstrumentDef {
  return {
    ...b,
    source: "nse-archives",
    freshness: "eod",
    proxyNote: null,
    ohlc: true,
    style: "positional",
    tf: "1D",
    tfSec: D1,
    expiryBars: 40,
    pendingBars: 5,
    staleAfterSec: 6 * D1,
    closeOffsetSec: 37800, // 10:30 UTC = 16:00 IST
    derivKind: "option_chain",
    flowMode: "volume",
    venueLabel: "NSE",
    benchmark,
    foSymbol,
  };
}

export const INSTRUMENTS: InstrumentDef[] = [
  india({ symbol: "NIFTY", name: "NIFTY 50", exchange: "NSE", market: "IN", assetClass: "index", currency: "INR", decimals: 2, dataSymbol: "Nifty 50",
    aliases: ["NIFTY", "NIFTY50", "NIFTY 50", "NSE:NIFTY", "NSE:NIFTY50", "^NSEI", "NIFTY_50:INDEXNSE", "NIFTY 50:INDEXNSE"] }, "NIFTY", null),
  india({ symbol: "BANKNIFTY", name: "Nifty Bank", exchange: "NSE", market: "IN", assetClass: "index", currency: "INR", decimals: 2, dataSymbol: "Nifty Bank",
    aliases: ["BANKNIFTY", "NIFTY BANK", "NSE:BANKNIFTY", "^NSEBANK", "NIFTY_BANK:INDEXNSE"] }, "BANKNIFTY", null),
  india({ symbol: "RELIANCE", name: "Reliance Industries", exchange: "NSE", market: "IN", assetClass: "equity", currency: "INR", decimals: 2, dataSymbol: "RELIANCE",
    aliases: ["RELIANCE", "RELIANCE.NS", "NSE:RELIANCE", "RELIANCE:NSE", "BSE:RELIANCE"] }, "RELIANCE", "NIFTY"),
  india({ symbol: "HDFCBANK", name: "HDFC Bank", exchange: "NSE", market: "IN", assetClass: "equity", currency: "INR", decimals: 2, dataSymbol: "HDFCBANK",
    aliases: ["HDFCBANK", "HDFCBANK.NS", "NSE:HDFCBANK", "HDFCBANK:NSE"] }, "HDFCBANK", "NIFTY"),
  india({ symbol: "TCS", name: "Tata Consultancy Services", exchange: "NSE", market: "IN", assetClass: "equity", currency: "INR", decimals: 2, dataSymbol: "TCS",
    aliases: ["TCS", "TCS.NS", "NSE:TCS", "TCS:NSE"] }, "TCS", "NIFTY"),
  india({ symbol: "INFY", name: "Infosys", exchange: "NSE", market: "IN", assetClass: "equity", currency: "INR", decimals: 2, dataSymbol: "INFY",
    aliases: ["INFY", "INFY.NS", "NSE:INFY", "INFY:NSE"] }, "INFY", "NIFTY"),
  india({ symbol: "ICICIBANK", name: "ICICI Bank", exchange: "NSE", market: "IN", assetClass: "equity", currency: "INR", decimals: 2, dataSymbol: "ICICIBANK",
    aliases: ["ICICIBANK", "ICICIBANK.NS", "NSE:ICICIBANK", "ICICIBANK:NSE"] }, "ICICIBANK", "NIFTY"),
  india({ symbol: "SBIN", name: "State Bank of India", exchange: "NSE", market: "IN", assetClass: "equity", currency: "INR", decimals: 2, dataSymbol: "SBIN",
    aliases: ["SBIN", "SBIN.NS", "NSE:SBIN", "SBIN:NSE"] }, "SBIN", "NIFTY"),
];

export const BY_SYMBOL = new Map(INSTRUMENTS.map((i) => [i.symbol, i]));

/** NSE cash session, Mon–Fri 09:15–15:30 IST. Exchange holidays aren't modelled (no ticks arrive then). */
export function nseSessionOpen(nowMs: number): boolean {
  const ist = new Date(nowMs + 330 * 60000);
  const dow = ist.getUTCDay();
  if (dow === 0 || dow === 6) return false;
  const m = ist.getUTCHours() * 60 + ist.getUTCMinutes();
  return m >= 9 * 60 + 15 && m < 15 * 60 + 30;
}

/** Freshness of what was actually served: India quotes streamed by the live runner (5paisa) are realtime. */
export function servedFreshness(i: InstrumentDef, quoteSource: string | null | undefined): Freshness {
  return quoteSource === "5paisa" ? "realtime" : i.freshness;
}

const ALIAS = new Map<string, InstrumentDef>();
for (const i of INSTRUMENTS) {
  ALIAS.set(i.symbol.toUpperCase(), i);
  for (const a of i.aliases) ALIAS.set(a.toUpperCase(), i);
}

/** Resolve a user-supplied symbol or alias (case-insensitive). Input is length-checked. */
export function resolveSymbol(q: string | null | undefined): InstrumentDef | null {
  if (!q || q.length > 32) return null;
  return ALIAS.get(q.trim().toUpperCase()) ?? null;
}

export const MARKETS: { id: MarketId; label: string; flag: string }[] = [
  { id: "IN", label: "India", flag: "IN" },
];

export const LAYERS = [
  { id: "price", label: "Price & Structure" },
  { id: "flow", label: "Order Flow" },
  { id: "derivatives", label: "Derivatives" },
  { id: "fundamentals", label: "Fundamentals" },
  { id: "context", label: "Context & Sentiment" },
] as const;

export const STRATEGIES = ["trend_continuation", "ema20_pullback", "analyst_research"] as const;
export const MARKET_IDS: MarketId[] = MARKETS.map((m) => m.id);

/** Fixed, honest "not applicable" reasons per layer (used when the source simply doesn't exist). */
export function naReasons(i: InstrumentDef): Partial<Record<"price" | "flow" | "derivatives" | "fundamentals" | "context", string>> {
  const r: Partial<Record<"price" | "flow" | "derivatives" | "fundamentals" | "context", string>> = {};
  if (i.assetClass === "equity") r.fundamentals = "No free licensed source for Indian company fundamentals yet.";
  return r;
}

export interface SourceInfo {
  id: SourceId;
  name: string;
  url: string;
  freshness: Freshness;
  usedFor: string;
  runsIn: "worker" | "runner" | "worker+runner";
  license: string;
  commercialUse: "allowed" | "restricted" | "license_required";
}

export const SOURCES: SourceInfo[] = [
  { id: "nse-archives", name: "NSE end-of-day archives (CM + F&O bhavcopy, index closes)", url: "https://nsearchives.nseindia.com", freshness: "eod",
    usedFor: "India daily candles, option-chain summaries, futures OI build-up, India VIX, index P/E", runsIn: "runner",
    license: "NSE website terms restrict commercial use and redistribution; an NSE data-vending licence is needed before a paid launch. Live NSE JSON APIs are not used.", commercialUse: "license_required" },
  { id: "5paisa", name: "5paisa Xstream market data (owner's own account)", url: "https://xstream.5paisa.com/dev-docs", freshness: "realtime",
    usedFor: "India realtime: NIFTY, BANKNIFTY, the six NSE stocks and India VIX; MCX commodity and NSE currency futures prices — streaming quotes (WebSocket), today's forming daily bar, daily history", runsIn: "runner",
    license: "Fetched with the owner's own 5paisa API credentials for the owner's personal use. Exchange data from a broker API may not be redistributed to other users; an NSE data-vending licence is needed before multi-user or paid use.",
    commercialUse: "license_required" },
];
