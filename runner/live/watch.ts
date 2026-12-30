// Live prices beyond the tracked instruments: every stock on the nightly lists, and the nearest future of
// each stock with F&O. They only need a price, so they go into the one live row and never become candles.
import type { LiveFuture, LivePrice, LiveSnapshot } from "../../worker/src/market/live.ts";
import { roundTo } from "../../worker/src/engine/util.ts";
import { INSTRUMENTS } from "../../worker/src/market/instruments.ts";
import type { FpScrip, FpTick } from "./fivepaisa.ts";
import { parseNetDate } from "./fivepaisa.ts";
import type { IndiaDerivativesBook } from "./derivatives.ts";
import type { IndiaBook, ScripRow } from "./india.ts";
import { istYmd, unconfirmed } from "./india.ts";

/** Written by the nightly scan (runner/jobs/scan.ts) next to the scrip master cache. */
export const WATCH_FILE = "watch-symbols.json";
/** 5paisa's stream takes 3,000 scrips; the lists hold a few hundred at most. */
export const MAX_WATCH = 1000;
/** Shown in the site header beside NIFTY and BANKNIFTY: a price only, no page or calls. Codes from 5paisa's list. */
export const HEADLINE: [string, FpScrip][] = [["SENSEX", { exch: "B", exchType: "C", code: 999901 }]];

export function listScrips(rows: ScripRow[], symbols: string[], skip: ReadonlySet<string>): Map<string, FpScrip> {
  const want = new Set(symbols.filter((s) => !skip.has(s)).slice(0, MAX_WATCH));
  const out = new Map<string, FpScrip>();
  for (const r of rows) {
    if (r.exch !== "N" || r.exchType !== "C") continue;
    const eq = r.names.find((n) => n.endsWith("_EQ") && want.has(n.slice(0, -3)));
    const sym = eq ? eq.slice(0, -3) : r.series === "EQ" ? r.names.find((n) => want.has(n)) : undefined;
    if (sym && (eq || !out.has(sym))) out.set(sym, { exch: "N", exchType: "C", code: r.code });
  }
  return out;
}

/** Today's last price of each stock, asked for once the market has shut. A price from another day is left out. */
export function closingPrices(ticks: FpTick[], codes: Map<number, string>, nowMs: number): Record<string, LivePrice> {
  const q: Record<string, LivePrice> = {};
  for (const t of ticks) {
    const sym = codes.get(Number(t.Token));
    const p = Number(t.LastRate);
    const at = parseNetDate(t.TickDt);
    if (!sym || !(p > 0) || at === null || at > nowMs + 60_000 || istYmd(at) !== istYmd(nowMs)) continue;
    const pc = Number(t.PClose);
    q[sym] = { p, c: pc > 0 ? roundTo((p / pc - 1) * 100, 3) : null, a: Math.floor(Math.min(at, nowMs) / 1000), ...(pc > 0 ? { pc } : {}) };
  }
  return q;
}

/** Nearest unexpired future per F&O instrument. NIFTY and BANKNIFTY come from the options feed instead. */
export function nearFutures(rows: ScripRow[], nowMs: number): Map<string, { scrip: FpScrip; expiry: string }> {
  const today = istYmd(nowMs);
  const want = new Set(INSTRUMENTS.filter((i) => i.derivKind === "option_chain" && i.symbol !== "NIFTY" && i.symbol !== "BANKNIFTY").map((i) => i.symbol));
  const out = new Map<string, { scrip: FpScrip; expiry: string }>();
  for (const r of rows) {
    if (r.exch !== "N" || r.exchType !== "D" || r.scripType !== "XX") continue;
    const m = /^(\S+) \d/.exec(r.names[0] ?? "");
    const sym = m?.[1];
    const expiry = r.expiry.slice(0, 10);
    if (!sym || !want.has(sym) || !/^\d{4}-\d{2}-\d{2}$/.test(expiry) || expiry < today) continue;
    const old = out.get(sym);
    if (!old || expiry < old.expiry) out.set(sym, { scrip: { exch: "N", exchType: "D", code: r.code }, expiry });
  }
  return out;
}

const HEADLINE_CODES = new Set(HEADLINE.map(([, s]) => s.code));
/** Among hundreds of instruments something trades every second, so an older newest trade means a frozen feed. */
export const FROZEN_MS = 20_000;
/** How long ago a price may have been confirmed and still be sent, while the stream runs and once it stops.
 *  Quiet stocks are asked for over REST after ASK_MS, so in normal running they stay well inside this. */
export const SEND_MAX_MS = 35_000;
export const SEND_MAX_DOWN_MS = 20_000;
export const ASK_MS = 15_000;

/** The newest exchange time in each market ("NC" shares, "ND" futures and options, "BC" Sensex). A broker that is
 *  frozen but still answering repeats old ticks: they prove a price only up to this time, not up to now. */
export class FeedClock {
  private newest = new Map<string, number>();

  note(ticks: FpTick[], nowMs: number): void {
    for (const t of ticks) {
      const at = parseNetDate(t.TickDt);
      const market = `${t.Exch}${t.ExchType}`;
      if (at !== null && at <= nowMs + 5_000 && at > (this.newest.get(market) ?? 0)) this.newest.set(market, at);
    }
  }
  seen(market: string, nowMs: number): number {
    return Math.min(nowMs, this.newest.get(market) ?? 0);
  }
  frozen(market: string, nowMs: number): boolean {
    return nowMs - this.seen(market, nowMs) > FROZEN_MS;
  }
}

/** The row with every current price, or null when there is none to send. */
export function liveRow(book: IndiaBook, watch: WatchBook, clock: FeedClock, nowMs: number, alive: boolean, indices?: IndiaDerivativesBook | null): LiveSnapshot | null {
  if (clock.frozen("NC", nowMs)) return null;
  const maxMs = alive ? SEND_MAX_MS : SEND_MAX_DOWN_MS;
  const w = watch.take(nowMs, maxMs);
  const q = { ...w.q, ...book.livePrices(nowMs, maxMs) };
  return Object.keys(q).length ? { at: new Date(nowMs).toISOString(), q, f: clock.frozen("ND", nowMs) ? {} : { ...w.f, ...indices?.futures(nowMs, maxMs) } } : null;
}

interface Seen { p: number; c: number | null; a: number; seenAt: number }

export class WatchBook {
  private stocks = new Map<number, string>();
  private futures = new Map<number, { symbol: string; expiry: string }>();
  scrips: FpScrip[] = [];
  private markets = new Map<number, string>();
  private seen = new Map<number, Seen>();

  set(stocks: Map<string, FpScrip>, futures: Map<string, { scrip: FpScrip; expiry: string }>): FpScrip[] {
    this.stocks = new Map([...stocks].map(([s, x]) => [x.code, s]));
    this.futures = new Map([...futures].map(([symbol, x]) => [x.scrip.code, { symbol, expiry: x.expiry }]));
    this.scrips = [...stocks.values(), ...[...futures.values()].map((x) => x.scrip)];
    this.markets = new Map(this.scrips.map((x) => [x.code, `${x.exch}${x.exchType}`]));
    for (const code of this.seen.keys()) if (!this.stocks.has(code) && !this.futures.has(code)) this.seen.delete(code);
    return this.scrips;
  }

  get futureCodes(): Map<number, { symbol: string; expiry: string }> {
    return this.futures;
  }
  /** The followed stocks (not futures) by feed code. */
  get stockCodes(): Map<number, string> {
    return this.stocks;
  }

  apply(ticks: FpTick[], nowMs: number, clock?: FeedClock): void {
    const today = istYmd(nowMs);
    for (const t of ticks) {
      const code = Number(t.Token);
      if (!this.stocks.has(code) && !this.futures.has(code)) continue;
      const p = Number(t.LastRate);
      const at = parseNetDate(t.TickDt);
      // a stock can go minutes between trades: its last price today is still the current one
      if (!(p > 0) || at === null || at > nowMs + 5_000 || istYmd(at) !== today) continue;
      const seenAt = clock ? clock.seen(this.markets.get(code) ?? "", nowMs) : nowMs;
      const old = this.seen.get(code);
      if (old && at < old.a * 1000) {
        old.seenAt = seenAt; // REST can trail the stream by a trade
        continue;
      }
      const pc = Number(t.PClose);
      this.seen.set(code, { p, c: pc > 0 ? roundTo((p / pc - 1) * 100, 3) : null, a: Math.floor(Math.min(at, nowMs) / 1000), seenAt });
    }
  }

  /** Not heard from for `quietMs`: asked for over REST, which confirms the price even if nothing traded. */
  quiet(nowMs: number, quietMs: number): FpScrip[] {
    return this.scrips.filter((s) => nowMs - (this.seen.get(s.code)?.seenAt ?? 0) > quietMs);
  }

  /** `maxMs`: how long ago a price may have been confirmed and still be sent. */
  take(nowMs: number, maxMs: number): { q: Record<string, LivePrice>; f: Record<string, LiveFuture> } {
    const q: Record<string, LivePrice> = {};
    const f: Record<string, LiveFuture> = {};
    for (const [code, x] of this.seen) {
      const quietMs = Math.max(nowMs - x.seenAt, HEADLINE_CODES.has(code) ? nowMs - x.a * 1000 : 0); // an index: only a newer value confirms it
      if (quietMs > maxMs || istYmd(x.a * 1000) !== istYmd(nowMs)) continue;
      const sym = this.stocks.get(code);
      const fut = this.futures.get(code);
      const k = unconfirmed(quietMs);
      if (sym) q[sym] = { p: x.p, c: x.c, a: x.a, ...k };
      else if (fut) f[fut.symbol] = { p: x.p, c: x.c, a: x.a, e: fut.expiry, ...k };
    }
    return { q, f };
  }
}
