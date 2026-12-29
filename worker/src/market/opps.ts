// The opportunity shortlist: one snapshot per trading day, made by runner/jobs/scan.ts from every NSE
// stock. It is research, not a call: a stock is listed only when it passes all of RULE.
import { roundTo } from "../engine/util";
import type { MarketDb } from "./store";
import { parseJson, readSnapshotsStmt } from "./store";
import { LIVE_KEY, listPrices, parseLive } from "./live";

export const OPPS_KEY = "opps:stocks";
export const AI_KEY = "ai:analysts";
/** Every share in the scan, for search. */
export const SHARES_KEY = "search:shares";
/** Symbol, company name, close, change that day in %, and the trend: 1 up, 0 not up, null not judged (thinly traded or
 *  too new). Whether a share made a paid list is deliberately left out. */
export type ShareRow = [symbol: string, name: string, close: number, changePct: number, up: 1 | 0 | null];
export interface SharesSnapshot { date: string; rows: ShareRow[] }
export async function sharesView(db: MarketDb): Promise<{ date: string | null; rows: ShareRow[] }> {
  const [rows] = await db.read([readSnapshotsStmt([SHARES_KEY])]);
  return parseJson<SharesSnapshot | null>(rows?.[0]?.json, null) ?? { date: null, rows: [] };
}
/** How the rule is measured: bought at the next open, sold after HOLD sessions or at the stop, less COST. */
export const HOLD = 10;
export const STOP_ATR = 3;
export const COST = 0.0035;
/** Stocks a free account sees in full. */
export const FREE_OPPS = 5;

export interface OppFut {
  /** Price up or down with positions up or down, e.g. "Buyers adding". */
  buildUp: string;
  oiChangePct: number;
  pcr: number | null;
  lot: number | null;
}
/** Extra context. Shown to help a person choose; on past prices none of these reliably improved results. */
export interface OppExtra {
  market: boolean; // most stocks are above their 50-day average
  month: boolean; // ahead of the typical stock this month
  calm: boolean; // no overnight gap above 10% in 50 days
  room: boolean; // not stretched far above its 20-day average
  risk: boolean; // the stop is within 10% of the price
  spike: boolean; // moved less than 5% today
}
export interface OppRow {
  symbol: string;
  name: string;
  price: number;
  changePct: number;
  /** Rise over six months, leaving out the latest month. */
  momentumPct: number;
  offHighPct: number;
  /** Share of 50-day volume traded on rising days. */
  upVolPct: number;
  atrPct: number;
  /** Average traded value a day, ₹ crore. */
  valueCr: number;
  stop: number;
  /** Sessions in a row on the list. 1 = new today. */
  days: number;
  extra: OppExtra;
  fut: OppFut | null;
}
export interface OppRecord {
  from: string;
  to: string;
  sessions: number;
  picks: number;
  winPct: number;
  avgPct: number;
  /** The average liquid stock, bought and sold the same way on the same days. */
  marketPct: number;
}
export interface OppSnapshot {
  date: string; // YYYY-MM-DD
  scanned: number;
  funnel: { liquid: number; uptrend: number; momentum: number; nearHigh: number; listed: number };
  breadthPct: number;
  contracts: number; // F&O contracts read for the positions column
  foDate: string | null;
  record: OppRecord | null;
  rows: OppRow[];
}

/** The AI Analysts are the scan's own steps, each stricter than the last and named after a plan. */
export type AiTier = "free" | "pro" | "elite";
export const AI_TIERS: readonly AiTier[] = ["free", "pro", "elite"];
export interface AiRow {
  symbol: string;
  name: string;
  price: number;
  changePct: number;
}
export interface AiList {
  id: AiTier;
  /** Most traded first. */
  rows: AiRow[];
  record: OppRecord | null;
}
export interface AiSnapshot {
  date: string;
  scanned: number;
  tiers: AiList[];
}

/** `full` = the Pro plan. Everyone sees the counts, the rule's record and the first few stocks. */
export async function oppsView(db: MarketDb, full: boolean, now = Date.now()) {
  const [rows] = await db.read([readSnapshotsStmt([OPPS_KEY, LIVE_KEY])]);
  const json = (k: string) => rows?.find((r) => r.key === k)?.json;
  const s = parseJson<OppSnapshot | null>(json(OPPS_KEY), null);
  if (!s) return { available: false as const };
  const px = listPrices(parseLive(json(LIVE_KEY)), s.date, now);
  const list = (full ? s.rows : s.rows.slice(0, FREE_OPPS)).map((r) => {
    const cur = px.price(r);
    const high = r.price / (1 - r.offHighPct / 100);
    return { ...r, ...cur, offHighPct: cur.price === null ? r.offHighPct : Math.max(0, roundTo((1 - cur.price / high) * 100, 1)) };
  });
  return { available: true as const, ...s, rows: list, prices: { state: px.state, asOf: px.asOf }, locked: s.rows.length - list.length, fnoCount: s.rows.filter((r) => r.fut).length, hold: HOLD, costPct: COST * 100 };
}
export type OppsView = Awaited<ReturnType<typeof oppsView>>;
