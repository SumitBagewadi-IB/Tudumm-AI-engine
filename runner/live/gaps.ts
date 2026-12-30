// Which 15-minute bars were missed while the live stream was silent (Mac asleep, no internet, restart),
// so they can be fetched from 5paisa's history. Bars are built from live prices, so a silent spell leaves
// a hole, and the bars at both edges of it are only half right: all of them are fetched again.
import { nseSessionOpen } from "../../worker/src/market/instruments.ts";
import type { CandleRow } from "../../worker/src/market/types.ts";

const BAR = 900; // seconds
const DAY_MS = 86_400_000;
/** Silence longer than this can hide a high, a low or a whole bar. */
export const SILENT_MS = 90_000;
/** A bar is asked for this long after it ends, so the broker has it complete. */
const SETTLE_MS = 90_000;
const KEEP_DAYS = 7;
const MAX_TRIES = 6;

/** Start times (seconds) of the session bars that overlap the time between two moments. */
export function barsBetween(fromMs: number, toMs: number): number[] {
  const out: number[] = [];
  for (let t = Math.floor(fromMs / 1000 / BAR) * BAR; t * 1000 < toMs; t += BAR) if (nseSessionOpen(t * 1000)) out.push(t);
  return out;
}

export interface GapState {
  last: number; // when the stream was last heard, ms
  todo: { t: number; tries: number }[];
  /** Silence up to here has already been turned into bars to fetch, so it is never queued twice. */
  upTo?: number;
}

export class Gaps {
  private s: GapState;
  /** Until the first price after a start: the bar in progress was only half seen, however short the restart. */
  private started: boolean;
  /** Without a saved state (first run) the last few days are checked once. */
  constructor(saved: GapState | null, nowMs: number, firstRunDays = 4) {
    const ok = saved && Number.isFinite(saved.last) && saved.last <= nowMs && Array.isArray(saved.todo);
    this.s = ok ? { last: Math.max(saved.last, nowMs - KEEP_DAYS * DAY_MS), todo: saved.todo.filter((x) => Number.isInteger(x?.t) && Number.isInteger(x?.tries)) } : { last: nowMs - firstRunDays * DAY_MS, todo: [] };
    if (ok && Number.isFinite(saved.upTo) && (saved.upTo as number) <= nowMs) this.s.upTo = saved.upTo;
    this.started = true;
  }

  get state(): GapState {
    return this.s;
  }

  /** Prices arrived. Returns how many bars the silence before them touched. */
  heard(nowMs: number): number {
    const from = this.s.last;
    const first = this.started;
    this.started = false;
    this.s.last = Math.max(from, nowMs);
    return first || nowMs - from > SILENT_MS ? this.queue(from, nowMs) : 0;
  }

  /** Still silent: the session bars missed so far, without waiting for the stream to come back. */
  silent(nowMs: number): number {
    return nowMs - this.s.last > SILENT_MS ? this.queue(this.s.last, nowMs) : 0;
  }

  private queue(fromMs: number, toMs: number): number {
    const n = this.add(barsBetween(Math.max(fromMs, this.s.upTo ?? 0), toMs));
    this.s.upTo = toMs;
    return n;
  }

  private add(bars: number[]): number {
    const have = new Set(this.s.todo.map((x) => x.t));
    const fresh = bars.filter((t) => !have.has(t));
    this.s.todo.push(...fresh.map((t) => ({ t, tries: 0 })));
    return fresh.length;
  }

  /** Missed bars that have ended, oldest first. */
  due(nowMs: number): number[] {
    this.s.todo = this.s.todo.filter((x) => x.t * 1000 > nowMs - KEEP_DAYS * DAY_MS);
    return this.s.todo.filter((x) => (x.t + BAR) * 1000 + SETTLE_MS <= nowMs).map((x) => x.t).sort((a, b) => a - b);
  }

  /** After a fetch: `filled` are finished, the others of `asked` get another try. Returns those given up on. */
  settle(asked: number[], filled: Set<number>): number[] {
    const a = new Set(asked);
    const lost: number[] = [];
    this.s.todo = this.s.todo.flatMap((x) => {
      if (!a.has(x.t)) return [x];
      if (filled.has(x.t)) return [];
      if (x.tries + 1 < MAX_TRIES) return [{ t: x.t, tries: x.tries + 1 }];
      lost.push(x.t);
      return [];
    });
    return lost;
  }
}

/** 5paisa's 15-minute history rows as our bars; only the wanted ones, and only sane ones. */
export function historyBars(symbol: string, rows: [string, number, number, number, number, number][], want: Set<number> | ((t: number) => boolean)): CandleRow[] {
  const wanted = typeof want === "function" ? want : (t: number) => want.has(t);
  const out: CandleRow[] = [];
  for (const [ts, o, h, l, c, v] of rows) {
    // times come without a zone and mean India time
    const ms = Date.parse(/(Z|[+-]\d\d:?\d\d)$/.test(ts) ? ts : `${ts.slice(0, 19)}+05:30`);
    const t = ms / 1000;
    if (!wanted(t) || !(o > 0 && h > 0 && l > 0 && c > 0) || h < Math.max(o, c, l) || l > Math.min(o, c)) continue;
    out.push({ symbol, tf: "15m", t, o, h, l, c, v: Number.isFinite(v) && v >= 0 ? v : 0 });
  }
  return out;
}

/** Bar times nearly every instrument now has. A few stocks may not have traded in a bar; more missing means ask again. */
export function filledBars(bars: CandleRow[], instruments: number): Set<number> {
  const n = new Map<number, number>();
  for (const b of bars) n.set(b.t, (n.get(b.t) ?? 0) + 1);
  return new Set([...n].filter(([, k]) => k >= instruments * 0.9).map(([t]) => t));
}
