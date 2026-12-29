// One row with every current price, sent by the live runner every few seconds. A single write then keeps
// every tracked instrument, and every stock on the nightly lists, seconds old instead of a minute or a day.
import type { Candle } from "../engine/types";
import { nseSessionOpen } from "./instruments";
import type { MarketDb } from "./store";
import { parseJson, readSnapshotsStmt } from "./store";

export const LIVE_KEY = "live:prices";
/** In the NSE session a price must have been confirmed within this many seconds, or it isn't shown. */
export const LIVE_MAX_SEC = 60;

export interface LivePrice {
  /** Last price, change on the day in %, and when it last traded (epoch seconds). */
  p: number;
  c: number | null;
  a: number;
  /** Tracked instruments only: previous close, day [open, high, low, volume], newest 15-minute bars. */
  pc?: number | null;
  d?: [number, number, number, number];
  b?: [number, number, number, number, number, number][];
}
/** Nearest future of an instrument, with its expiry date. */
export interface LiveFuture { p: number; c: number | null; a: number; e: string }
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
export const isCurrent = (l: LiveSnapshot | null, nowMs: number): l is LiveSnapshot => !!l && nowMs - Date.parse(l.at) <= LIVE_MAX_SEC * 1000;

/** What a list made after an earlier close should show now: the current price, today's last one once the
 *  market has shut, or nothing at all (null) when the session is open and no current price is known. */
export function listPrices(live: LiveSnapshot | null, listDate: string, nowMs: number) {
  const open = nseSessionOpen(nowMs);
  const newer = !!live && istDay(Date.parse(live.at)) > listDate;
  const use = open ? isCurrent(live, nowMs) : newer;
  return {
    state: (open ? (use ? "live" : "updating") : "close") as "live" | "updating" | "close",
    asOf: use && live ? live.at : null,
    price: <T extends { symbol: string; price: number; changePct: number }>(r: T): { price: number | null; changePct: number | null } => {
      const q = use ? live?.q[r.symbol] : undefined;
      if (q) return { price: q.p, changePct: q.c };
      return open ? { price: null, changePct: null } : { price: r.price, changePct: r.changePct };
    },
  };
}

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
