// Shared market/engine types. Data/engine agent owns and may EXTEND (not rename) these.

export type SignalStatus = "pending" | "active" | "t1_hit" | "sit_out" | "closed" | "held" | "invalidated";
export type Freshness = "realtime" | "eod";

export interface SignalEvent {
  type: "issued" | "activated" | "t1_hit" | "closed" | "invalidated" | "held" | "released";
  signalId: string;
  symbol: string;
  market: string;
  direction: "LONG" | "SHORT" | null;
  at: string; // ISO
  detail?: Record<string, unknown>; // e.g. { outcome, r, exit } on close
}

export interface SourceHealth {
  source: string; // "5paisa" | "nse-archives"
  ok: boolean;
  lastSuccessAt: string | null;
  lastError: string | null;
  staleSeconds: number | null;
  freshness: Freshness;
}

export interface EngineHealth {
  sources: SourceHealth[];
  lastRunAt: string | null;
  liveSignals: number;
  ledgerEntries: number;
}

export interface AdminSignalRow {
  id: string;
  symbol: string;
  market: string;
  status: SignalStatus;
  direction: "LONG" | "SHORT" | null;
  strategy: string | null;
  confidence: number | null;
  issuedAt: string;
  updatedAt: string;
  held: boolean;
}

export interface StrategyRow {
  strategy: string;
  market: string;
  enabled: boolean;
  signals: number;
  closed: number;
  winRate: number | null;
  avgR: number | null;
}

/* ---------------- extensions (data + engine agent) ---------------- */

export type MarketId = "IN";
export type AssetClass = "index" | "equity";
export type Currency = "INR";
export type SourceId = "nse-archives" | "5paisa";
export type DerivKind = "option_chain" | "none";
export type CandleTf = "15m" | "1H" | "4H" | "1D" | "1W";
export type Outcome = "target" | "trailed" | "stopped" | "expired" | "invalidated";

/** Static instrument definition (source of truth; mirrored into the `instruments` table by 0002). */
export interface InstrumentDef {
  sector: string;
  symbol: string;
  name: string;
  exchange: string;
  market: MarketId;
  assetClass: AssetClass;
  currency: Currency;
  decimals: number;
  aliases: string[];
  source: SourceId; // primary price source
  freshness: Freshness;
  proxyNote: string | null;
  ohlc: boolean; // false => close-only series: draw a line
  dataSymbol: string; // provider symbol ("Nifty 50" for NIFTY ...)
  style: "swing" | "positional";
  tf: "4H" | "1D";
  tfSec: number;
  expiryBars: number;
  pendingBars: number;
  staleAfterSec: number;
  /** seconds after a daily bar's 00:00 UTC open when that session's bar is final (daily instruments) */
  closeOffsetSec: number;
  derivKind: DerivKind;
  flowMode: "volume" | "none";
  venueLabel: string;
  benchmark: string | null; // NIFTY for single stocks (context layer)
  foSymbol: string | null; // NSE F&O TckrSymb
}

/** A row the cron / runner / ingest route writes into `candles`. t = bar open, unix seconds UTC. */
export interface CandleRow {
  symbol: string;
  tf: CandleTf;
  t: number;
  o: number;
  h: number;
  l: number;
  c: number;
  v: number;
}

export interface QuoteRow {
  symbol: string;
  price: number;
  prevClose: number | null;
  changePct: number | null;
  dayOpen?: number | null;
  dayHigh?: number | null;
  dayLow?: number | null;
  volume?: number | null;
  bid?: number | null;
  ask?: number | null;
  bidSize?: number | null;
  askSize?: number | null;
  asOf: string;
  source: SourceId;
}

export interface SnapshotRow {
  key: string; // deriv:SYM | fund:SYM | ctx:IN
  json: unknown;
  asOf: string;
  source: SourceId;
}

export interface HealthRow {
  source: SourceId;
  ok: boolean;
  error?: string | null;
  at: string;
}
