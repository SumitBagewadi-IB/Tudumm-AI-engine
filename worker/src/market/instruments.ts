// The live universe: NSE indices and large stocks. Static source of truth for the
// Worker and the runner; the `instruments` table mirrors it (ops can disable a row there).
import type { InstrumentDef, MarketId, SourceId, Freshness } from "./types";

const D1 = 86400;

type Base = Pick<InstrumentDef, "symbol" | "name" | "exchange" | "market" | "assetClass" | "currency" | "decimals" | "aliases" | "dataSymbol" | "sector">;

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

/** Large NSE stocks with futures and options, picked by traded value (cash + futures, week to 24 Dec 2026). */
const STOCKS: [symbol: string, name: string, sector: string][] = [
  ["RELIANCE", "Reliance Industries", "Energy"],
  ["HDFCBANK", "HDFC Bank", "Banks"],
  ["TCS", "Tata Consultancy Services", "IT"],
  ["INFY", "Infosys", "IT"],
  ["ICICIBANK", "ICICI Bank", "Banks"],
  ["SBIN", "State Bank of India", "Banks"],
  ["ADANIENT", "Adani Enterprises", "Industrials"],
  ["ADANIGREEN", "Adani Green Energy", "Energy"],
  ["ADANIPORTS", "Adani Ports", "Industrials"],
  ["ADANIPOWER", "Adani Power", "Energy"],
  ["AXISBANK", "Axis Bank", "Banks"],
  ["BAJFINANCE", "Bajaj Finance", "Finance"],
  ["BANKBARODA", "Bank of Baroda", "Banks"],
  ["BEL", "Bharat Electronics", "Industrials"],
  ["BHARTIARTL", "Bharti Airtel", "Telecom"],
  ["BHEL", "Bharat Heavy Electricals", "Industrials"],
  ["BOSCHLTD", "Bosch", "Auto"],
  ["CANBK", "Canara Bank", "Banks"],
  ["CHOLAFIN", "Cholamandalam Finance", "Finance"],
  ["COFORGE", "Coforge", "IT"],
  ["DIVISLAB", "Divi's Laboratories", "Pharma"],
  ["DIXON", "Dixon Technologies", "Consumer"],
  ["DRREDDY", "Dr. Reddy's Laboratories", "Pharma"],
  ["ETERNAL", "Eternal (Zomato)", "Consumer"],
  ["HAL", "Hindustan Aeronautics", "Industrials"],
  ["HCLTECH", "HCL Technologies", "IT"],
  ["HINDALCO", "Hindalco Industries", "Metals"],
  ["INDIGO", "InterGlobe Aviation (IndiGo)", "Consumer"],
  ["INDUSINDBK", "IndusInd Bank", "Banks"],
  ["ITC", "ITC", "Consumer"],
  ["JIOFIN", "Jio Financial Services", "Finance"],
  ["JSWSTEEL", "JSW Steel", "Metals"],
  ["KOTAKBANK", "Kotak Mahindra Bank", "Banks"],
  ["LAURUSLABS", "Laurus Labs", "Pharma"],
  ["LT", "Larsen & Toubro", "Industrials"],
  ["LUPIN", "Lupin", "Pharma"],
  ["MARUTI", "Maruti Suzuki", "Auto"],
  ["NTPC", "NTPC", "Energy"],
  ["PAYTM", "Paytm (One 97)", "Finance"],
  ["PFC", "Power Finance Corporation", "Finance"],
  ["PNB", "Punjab National Bank", "Banks"],
  ["SHRIRAMFIN", "Shriram Finance", "Finance"],
  ["SUNPHARMA", "Sun Pharmaceutical", "Pharma"],
  ["SWIGGY", "Swiggy", "Consumer"],
  ["TATASTEEL", "Tata Steel", "Metals"],
  ["TECHM", "Tech Mahindra", "IT"],
  ["TITAN", "Titan Company", "Consumer"],
  ["TRENT", "Trent", "Consumer"],
  ["TVSMOTOR", "TVS Motor Company", "Auto"],
];

const INDICES: [symbol: string, name: string, dataSymbol: string, aliases: string[]][] = [
  ["NIFTY", "NIFTY 50", "Nifty 50", ["NIFTY50", "NIFTY 50", "NSE:NIFTY", "NSE:NIFTY50", "^NSEI", "NIFTY_50:INDEXNSE", "NIFTY 50:INDEXNSE"]],
  ["BANKNIFTY", "Nifty Bank", "Nifty Bank", ["NIFTY BANK", "NSE:BANKNIFTY", "^NSEBANK", "NIFTY_BANK:INDEXNSE"]],
  ["FINNIFTY", "Nifty Financial Services", "Nifty Financial Services", ["NIFTY FIN SERVICE", "NIFTY FINANCIAL SERVICES", "NSE:FINNIFTY", "NSE:CNXFINANCE", "NIFTY_FIN_SERVICE.NS"]],
  ["MIDCPNIFTY", "Nifty Midcap Select", "Nifty Midcap Select", ["NIFTY MID SELECT", "NIFTY MIDCAP SELECT", "NSE:MIDCPNIFTY", "NSE:NIFTY_MID_SELECT", "^NSEMDCP50"]],
];

const NSE = { exchange: "NSE", market: "IN", currency: "INR", decimals: 2 } as const;
export const INSTRUMENTS: InstrumentDef[] = [
  ...INDICES.map(([symbol, name, dataSymbol, aliases]) => india({ ...NSE, symbol, name, dataSymbol, assetClass: "index", sector: "Index", aliases: [symbol, ...aliases] }, symbol, null)),
  ...STOCKS.map(([symbol, name, sector]) => india({ ...NSE, symbol, name, dataSymbol: symbol, assetClass: "equity", sector, aliases: [symbol, `${symbol}.NS`, `NSE:${symbol}`, `${symbol}:NSE`] }, symbol, "NIFTY")),
];

/** Pushed every few seconds by the live runner; the rest once a minute, to stay inside the database's daily write quota. */
export const CORE = new Set(["NIFTY", "BANKNIFTY", "RELIANCE", "HDFCBANK", "TCS", "INFY", "ICICIBANK", "SBIN"]);

export const BY_SYMBOL = new Map(INSTRUMENTS.map((i) => [i.symbol, i]));

/** Weekdays NSE doesn't trade, from its circular NSE/CMTR/78111. Add each new year's list when NSE publishes it
 *  (late December), here and in web/src/engine/sessions.ts. */
export const NSE_HOLIDAYS = new Set(["2027-01-26", "2027-03-10", "2027-03-22", "2027-03-26", "2027-04-14", "2027-04-15", "2027-04-19", "2027-05-17", "2027-06-16", "2027-10-29"]);
/** NSE cash session, Mon–Fri 09:15–15:30 IST, except holidays. */
export function nseSessionOpen(nowMs: number): boolean {
  const ist = new Date(nowMs + 330 * 60000);
  const dow = ist.getUTCDay();
  if (dow === 0 || dow === 6 || NSE_HOLIDAYS.has(ist.toISOString().slice(0, 10))) return false;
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
  if (i.assetClass === "equity") r.fundamentals = "Tudumm doesn't have company financials yet, so this check is left out.";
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
    usedFor: "India realtime: NSE indices and stocks and India VIX; MCX commodity and NSE currency futures prices — streaming quotes (WebSocket), today's forming daily bar, daily history", runsIn: "runner",
    license: "Fetched with the owner's own 5paisa API credentials for the owner's personal use. Exchange data from a broker API may not be redistributed to other users; an NSE data-vending licence is needed before multi-user or paid use.",
    commercialUse: "license_required" },
];
