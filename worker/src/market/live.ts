// One row with every current price, sent by the live runner every few seconds. A single write then keeps
// every tracked instrument, and every stock on the nightly lists, seconds old instead of a minute or a day.
import type { Candle } from "../engine/types";
import { NSE_HOLIDAYS, nseSessionOpen } from "./instruments";
import type { MarketDb } from "./store";
import { parseJson, readSnapshotsStmt } from "./store";

export const LIVE_KEY = "live:prices";
/** In the NSE session the feed's row must be this recent, or its prices aren't shown. A price may be confirmed
 *  up to 20 s before the row was made, or longer if the row is newer by as much (`confirmed`): 40 s in all when
 *  it leaves the server. The edge keeps an answer 3 s and a page 17 s, so nothing on screen is over a minute old. */
export const LIVE_MAX_SEC = 20;

export interface LivePrice {
  /** Last price, change on the day in %, and when it last traded (epoch seconds). */
  p: number;
  c: number | null;
  a: number;
  /** Tracked instruments only: previous close, day [open, high, low, volume], newest 15-minute bars. */
  pc?: number | null;
  d?: [number, number, number, number];
  b?: [number, number, number, number, number, number][];
  /** Seconds since the feed last confirmed it when the row was made. Left out up to LIVE_MAX_SEC. */
  k?: number;
}
/** Nearest future of an instrument, with its expiry date. */
export interface LiveFuture { p: number; c: number | null; a: number; e: string; k?: number }
export interface LiveSnapshot { at: string; q: Record<string, LivePrice>; f?: Record<string, LiveFuture> }

export const istDay = (ms: number) => new Date(ms + 330 * 60000).toISOString().slice(0, 10);
export const liveStmt = () => readSnapshotsStmt([LIVE_KEY]);
export function parseLive(json: unknown): LiveSnapshot | null {
  const s = parseJson<LiveSnapshot | null>(json, null);
  return s && s.q && Number.isFinite(Date.parse(s.at)) ? s : null;
}
export async function readLive(db: MarketDb): Promise<LiveSnapshot | null> {
  const [rows] = await db.read([liveStmt()]);
  return parseLive(rows?.[0]?.json);
}
/** The runner wrote this row moments ago, so its prices are today's current ones. */
export const isCurrent = (l: LiveSnapshot | null, nowMs: number): l is LiveSnapshot => !!l && nowMs - Date.parse(l.at) <= LIVE_MAX_SEC * 1000 && Date.parse(l.at) - nowMs <= 10_000;
/** In the session: the feed confirmed this price of a current row recently enough to show it. */
export const confirmed = (l: LiveSnapshot | null, x: { k?: number } | undefined, nowMs: number): boolean =>
  !!x && isCurrent(l, nowMs) && nowMs - Date.parse(l.at) + Math.max(x.k ?? 0, LIVE_MAX_SEC) * 1000 <= 2 * LIVE_MAX_SEC * 1000;

/** The day whose close is the newest one there is: today once the market has shut, else the trading day before. */
export function lastCloseDay(nowMs: number): string {
  const d = new Date(nowMs + 330 * 60000);
  const shut = () => d.getUTCDay() === 0 || d.getUTCDay() === 6 || NSE_HOLIDAYS.has(d.toISOString().slice(0, 10));
  if (shut() || d.getUTCHours() * 60 + d.getUTCMinutes() < 15 * 60 + 30) do d.setUTCDate(d.getUTCDate() - 1);
  while (shut());
  return d.toISOString().slice(0, 10);
}

/** True for a price from the middle of a session: right then, but not that day's close. */
export const midSession = (ms: number): boolean => nseSessionOpen(ms) && nseSessionOpen(ms + 10 * 60_000);

/** What a list made after an earlier close should show now: the current price, today's last one once the
 *  market has shut, or nothing at all (null) while no price from the newest session is known. */
export function listPrices(live: LiveSnapshot | null, listDate: string, nowMs: number) {
  const open = nseSessionOpen(nowMs);
  const newest = lastCloseDay(nowMs);
  // once the market has shut, the list's own closes are right only if no session has ended since it was made
  const own = !open && listDate >= newest;
  const use = !own && !!live && (open ? isCurrent(live, nowMs) : istDay(Date.parse(live.at)) >= newest && !midSession(Date.parse(live.at)));
  return {
    state: (open ? (use ? "live" : "updating") : own || use ? "close" : "updating") as "live" | "updating" | "close",
    asOf: use && live ? live.at : null,
    price: <T extends { symbol: string; price: number; changePct: number }>(r: T): { price: number | null; changePct: number | null } => {
      if (own) return { price: r.price, changePct: r.changePct };
      const q = use ? live?.q[r.symbol] : undefined;
      return q && (!open || confirmed(live, q, nowMs)) ? { price: q.p, changePct: q.c } : { price: null, changePct: null };
    },
  };
}

/** Indices with a price in the site header only. The rule is the same as for lists: current, today's close, or nothing. */
export const HEADLINE_INDICES = [{ symbol: "SENSEX", name: "BSE Sensex" }] as const;
export const headlineIndices = (live: LiveSnapshot | null, nowMs: number) => {
  const px = listPrices(live, "", nowMs);
  return HEADLINE_INDICES.map((i) => ({ ...i, ...px.price({ symbol: i.symbol, price: 0, changePct: 0 }) }));
};

/** Puts today's bar (or the newest 15-minute bars) from the live row over the stored ones. */
export function withLiveBars(bars: Candle[], q: LivePrice | undefined, at: string | undefined, tf: "15m" | "1D"): Candle[] {
  if (!q || !at) return bars;
  const fresh: Candle[] =
    tf === "15m"
      ? (q.b ?? []).map(([t, o, h, l, c, v]) => ({ t, o, h, l, c, v }))
      : q.d
        ? [{ t: Date.parse(`${istDay(q.a * 1000)}T00:00:00Z`) / 1000, o: q.d[0], h: Math.max(q.d[1], q.p), l: Math.min(q.d[2], q.p), c: q.p, v: q.d[3] }]
        : [];
  if (!fresh.length) return bars;
  const by = new Map(bars.map((b) => [b.t, b]));
  for (const f of fresh) {
    const old = by.get(f.t);
    // both may have seen only part of the bar (a restart), so keep the wider range and the larger volume
    by.set(f.t, old && tf === "15m" ? { t: f.t, o: old.o, h: Math.max(old.h, f.h), l: Math.min(old.l, f.l), c: f.c, v: Math.max(old.v, f.v) } : f);
  }
  return [...by.values()].sort((a, b) => a.t - b.t);
}
