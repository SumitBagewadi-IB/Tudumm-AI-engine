// The Segments page: F&O summary per underlying, plus MCX commodity and NSE currency futures prices.
import { INSTRUMENTS } from "./instruments";
import type { MarketDb } from "./store";
import { parseJson, readSnapshotsStmt } from "./store";
import type { ChainSnapshot } from "./snapshots";
import { NSE_HOLIDAYS, nseSessionOpen } from "./instruments";
import { confirmed, isCurrent, LIVE_KEY, LIVE_MAX_SEC, parseLive, istDay, lastCloseDay, midSession } from "./live";

export type SegmentKind = "commodity" | "currency";
export interface SegmentItem {
  symbol: string; name: string; unit: string; decimals: number; expiry: string;
  price: number; prevClose: number | null; changePct: number | null;
  dayHigh: number | null; dayLow: number | null; volume: number | null;
  asOf: string; // last trade
  trend?: SegmentTrend | null;
  quote?: string; // currency the price is in
}
/** Price against its 20-day average, and whether that average is rising. */
export interface SegmentTrend { dir: "up" | "down" | "flat"; avg20: number; monthPct: number }
export interface SegmentSnapshot { kind: SegmentKind; items: SegmentItem[]; asOf: string;
  /** The newest trade in the broker's answer: what the prices are proven for. */
  seen?: string }

/** In the market's hours, prices proven longer ago than this aren't shown. The feed asks every 10 s. The edge keeps
 *  an answer 4 s and a page 26 s, so nothing on screen is over a minute old. */
export const SEG_MAX_SEC = 30;
export const segmentCurrent = (s: Pick<SegmentSnapshot, "asOf" | "seen">, nowMs: number) => nowMs - Date.parse(s.seen ?? s.asOf) <= SEG_MAX_SEC * 1000;

/** NSE's last close, kept beside the live chain: the live feed only covers strikes near the price. */
export type EodFno = Pick<ChainSnapshot, "expiry" | "pcr" | "maxPain" | "ivAtm" | "buildUp" | "futures" | "asOf">;

const ny = new Intl.DateTimeFormat("en-US", { timeZone: "America/New_York", timeZoneName: "short" });
/** Mon–Fri. MCX 09:00–23:30 IST (23:55 while the US is on winter time); NSE currency 09:00–17:00. Holidays aren't known. */
export function segmentSessionOpen(kind: SegmentKind, nowMs: number, graceMin = 0): boolean {
  const ist = new Date(nowMs + 330 * 60000);
  const dow = ist.getUTCDay();
  if (dow === 0 || dow === 6 || (kind === "currency" && NSE_HOLIDAYS.has(ist.toISOString().slice(0, 10)))) return false;
  const m = ist.getUTCHours() * 60 + ist.getUTCMinutes();
  const close = kind === "currency" ? 17 * 60 : ny.format(nowMs).includes("EST") ? 23 * 60 + 55 : 23 * 60 + 30;
  return m >= 9 * 60 && m < close + graceMin;
}

export async function segmentsView(db: MarketDb, nowMs = Date.now()) {
  const fo = INSTRUMENTS.filter((i) => i.derivKind === "option_chain");
  const [rows] = await db.read([readSnapshotsStmt([...fo.flatMap((i) => [`deriv:${i.symbol}`, `eod:${i.symbol}`]), "seg:commodity", "seg:currency", LIVE_KEY])]);
  const session = nseSessionOpen(nowMs);
  const row = parseLive((rows ?? []).find((r) => r.key === LIVE_KEY)?.json);
  const newest = lastCloseDay(nowMs);
  // after the close the feed's closing row stands in until the evening files arrive
  const closing = !session && row && istDay(Date.parse(row.at)) >= newest && !midSession(Date.parse(row.at)) ? row : null;
  const live = session && isCurrent(row, nowMs) ? row : null;
  const by = new Map((rows ?? []).map((r) => [String(r.key), { json: parseJson<unknown>(r.json, null), source: String(r.source) }]));
  const prices = (kind: SegmentKind) => {
    const s = by.get(`seg:${kind}`)?.json as SegmentSnapshot | null | undefined;
    // MCX holidays aren't known: with no trade yet today these are the last close, and are shown as that
    const traded = Math.max(0, ...(s?.items ?? []).map((x) => Date.parse(x.asOf) || 0));
    const before = traded > 0 && istDay(traded) < istDay(nowMs);
    const open = segmentSessionOpen(kind, nowMs) && !before;
    return { open, live: open && !!s && segmentCurrent(s, nowMs), asOf: before ? new Date(traded).toISOString() : (s?.asOf ?? null), items: s?.items ?? [] };
  };
  return {
    fno: fo.flatMap((i) => {
      const s = by.get(`deriv:${i.symbol}`);
      const c = s?.json as ChainSnapshot | null | undefined;
      if (!c) return [];
      const e = by.get(`eod:${i.symbol}`)?.json as EodFno | null | undefined;
      const last = e && e.expiry === c.expiry && e.asOf < c.asOf ? e : null;
      const pick = <T,>(live: T | null | undefined, old: T | null | undefined): T | null => live ?? old ?? null;
      const behind = !session && istDay(Date.parse(c.asOf)) < newest;
      const x = (live ?? (behind ? closing : null))?.f?.[i.symbol];
      const cur = live && !confirmed(live, x, nowMs) ? undefined : x;
      const oldChain = s?.source === "5paisa" && nowMs - Date.parse(c.asOf) > LIVE_MAX_SEC * 1000;
      const fut = cur
        ? { price: cur.p, expiry: cur.e }
        : behind || (session && (oldChain || !c.futuresMarket))
          ? null // only a price from the newest session will do
          : c.futuresMarket
        ? { price: c.futuresMarket.price, expiry: c.futuresMarket.expiry }
        : c.futures ? { price: c.futures.close, expiry: c.futures.nearExpiry } : null;
      const filled = !!last && ((!c.futuresMarket && !c.futures) || c.pcr === null || c.maxPain === null || c.ivAtm === null);
      return [{
        symbol: i.symbol, expiry: c.expiry, expired: Date.parse(`${c.expiry}T10:00:00Z`) < nowMs, future: fut,
        buildUp: pick(c.buildUp, last?.buildUp)?.label ?? null, pcr: pick(c.pcr, last?.pcr), maxPain: pick(c.maxPain, last?.maxPain), ivAtm: pick(c.ivAtm, last?.ivAtm), lotSize: c.lotSize,
        // date of the figures the live feed lacks
        restAsOf: filled ? last!.asOf : cur && s?.source !== "5paisa" ? c.asOf : null,
        asOf: cur ? new Date(cur.a * 1000).toISOString() : c.asOf, freshness: cur || s?.source === "5paisa" ? "realtime" : "eod",
      }];
    }),
    commodity: prices("commodity"),
    currency: prices("currency"),
  };
}
