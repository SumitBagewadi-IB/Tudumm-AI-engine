// Puts the prices sent over the open connection (worker/src/hub.ts) onto what a page already has. Pure: no clock,
// no network. The same freshness rules as the server's (worker/src/market/universe.ts).
import type { ContextRes, DerivativesRes, FnoRow, FuturePrices, SegmentsRes } from "../api/market";
import type { IndexPrice, Instrument } from "./types";

/** [price, change %, last traded (epoch s), previous close] */
export type PushedPrice = [number, number | null, number, (number | null)?];
/** `late`: how many ms ago it was first sent, on the copy a new connection starts with. */
export interface PricePush { t: "p"; at: string; late?: number; q: Record<string, PushedPrice>; f: Record<string, [number, number, string]> }
export interface SegmentPush { t: "s"; at: string; kind: "commodity" | "currency"; items: FuturePrices["items"] }

const CONFIRMED_MS = 20_000;
const TRADED_MS = 180_000;

export function pushOntoInstruments(list: Instrument[], p: PricePush): Instrument[] {
  const at = Date.parse(p.at);
  return list.map((i) => {
    const had = i.asOf ? Date.parse(i.asOf) : 0;
    const x = p.q[i.symbol];
    // no longer confirmed by the feed: withheld, unless it traded moments ago
    if (!x) return at - had > CONFIRMED_MS && !i.stale ? { ...i, stale: true } : i;
    const [price, , traded, prev] = x;
    if (traded * 1000 < had - 1000) return i;
    return { ...i, price, prevClose: prev && prev > 0 ? prev : i.prevClose, asOf: new Date(traded * 1000).toISOString(), stale: at - traded * 1000 > TRADED_MS, source: "5paisa", freshness: "realtime" as const };
  });
}

/** Nothing new has arrived for too long. Kept, marked as old, so the next prices can bring them back at once. */
export const ageInstruments = (list: Instrument[]): Instrument[] => list.map((i) => ({ ...i, stale: true }));

/** Every message lists all current prices, so one that is missing is no longer current. */
export const pushOntoIndices = (list: IndexPrice[], p: PricePush): IndexPrice[] =>
  list.map((i) => ({ ...i, price: p.q[i.symbol]?.[0] ?? null, changePct: p.q[i.symbol]?.[1] ?? null }));

interface Row { symbol: string; price: number | null; changePct: number | null; offHighPct?: number }
/** Nightly lists. A stock without a current price shows none, as when the server fills the list. */
export function pushOntoRows<T extends Row>(rows: T[], p: PricePush): T[] {
  return rows.map((r) => {
    const x = p.q[r.symbol];
    if (!x) return { ...r, price: null, changePct: null };
    const high = r.offHighPct !== undefined && r.price !== null ? r.price / (1 - r.offHighPct / 100) : null;
    return { ...r, price: x[0], changePct: x[1], ...(high ? { offHighPct: Math.max(0, Math.round((1 - x[0] / high) * 1000) / 10) } : {}) };
  });
}

/** A list whose prices could not be refreshed: the stocks stay, their prices go. */
export const withoutPrices = <T extends Row>(rows: T[]): T[] => rows.map((r) => ({ ...r, price: null, changePct: null }));

/** In market hours, data asked for longer than `ms` ago (or never) is too old to show its prices. */
export const tooOld = (askedAt: number, ms: number, now: number, open: boolean): boolean => open && now - askedAt > ms;

/** The same for futures: `fno` when NSE's are too old, `rest` when commodities and currencies are. */
export const ageSegments = (d: SegmentsRes, fno: boolean, rest: boolean): SegmentsRes => ({
  fno: fno ? d.fno.map((r) => ({ ...r, future: null })) : d.fno,
  commodity: rest ? { ...d.commodity, live: false } : d.commodity,
  currency: rest ? { ...d.currency, live: false } : d.currency,
});

/** Live option prices that could not be refreshed. Strikes and open interest stay, and so do day-end chains, which carry their date. */
export const withoutChainPrices = (d: DerivativesRes): DerivativesRes =>
  !d.available || d.source !== "5paisa"
    ? d
    : { ...d, spot: null, futuresMarket: null, stale: true, rows: d.rows?.map((r) => ({ ...r, callLTP: null, putLTP: null })), quoteCoverage: d.quoteCoverage && { ...d.quoteCoverage, live: 0 } };

/** Market mood: the India VIX level goes, the trend words stay. */
export const withoutLevels = (d: ContextRes): ContextRes => ({ ...d, items: d.items?.map((x) => (typeof x.value === "number" ? { ...x, value: "—", note: "Updating" } : x)) });

export function pushOntoSegments(d: SegmentsRes, p: PricePush | null, segs: SegmentPush[]): SegmentsRes {
  const out = { ...d };
  for (const s of segs) if (!d[s.kind].asOf || Date.parse(s.at) >= Date.parse(d[s.kind].asOf!)) out[s.kind] = { ...d[s.kind], live: d[s.kind].open, asOf: s.at, items: s.items }; // a push alone doesn't mean the market is open
  if (p) {
    out.fno = d.fno.map((r): FnoRow => {
      const x = p.f[r.symbol];
      if (!x || (r.future && x[1] * 1000 <= Date.parse(r.asOf))) return r;
      return { ...r, future: { price: x[0], expiry: x[2] }, asOf: new Date(x[1] * 1000).toISOString(), restAsOf: r.freshness === "realtime" ? r.restAsOf : r.asOf, freshness: "realtime" };
    });
  }
  return out;
}
