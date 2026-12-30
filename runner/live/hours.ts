// 1-hour bars for the longer charts. 5paisa's 15-minute history is added up into hours: each evening the day just
// ended, plus a stretch of older days until about half a year is stored. A few thousand rows a night, so the
// database's free daily allowance is never at risk.
import { nseSessionOpen } from "../../worker/src/market/instruments.ts";
import { toHours } from "../../worker/src/market/bars.ts";
import type { CandleRow } from "../../worker/src/market/types.ts";

const DAY_MS = 86_400_000;
/** How far back to go, and how much of it to ask for at once (calendar days). */
export const HOUR_DAYS = 180;
export const HOUR_CHUNK_DAYS = 45;
/** Bars stored per database day (it starts at 5:30 in India). */
export const HOUR_ROWS_PER_DAY = 24_000;

/** For each instrument, the first and last day (YYYY-MM-DD) already stored. */
export interface HourState {
  /** `none`: the last request for older days came back empty. */
  days: Record<string, { from: string; to: string; none?: boolean }>;
  spentDay?: string;
  spent?: number;
}
export type HistoryRow = [string, number, number, number, number, number];
export interface HourJob { symbol: string; from: string; to: string; older: boolean }

const ymd = (ms: number) => new Date(ms).toISOString().slice(0, 10);
const plus = (day: string, n: number) => ymd(Date.parse(`${day}T00:00:00Z`) + n * DAY_MS);
/** The database's day, which starts at midnight UTC. */
export const quotaDay = (nowMs: number) => ymd(nowMs);

/** The newest day whose session has ended, with 15 minutes for the broker to finish it. */
export function lastFullDay(nowMs: number): string {
  let d = ymd(nowMs + 330 * 60_000);
  const traded = (day: string) => nseSessionOpen(Date.parse(`${day}T10:00:00+05:30`));
  if (!traded(d) || nowMs < Date.parse(`${d}T15:45:00+05:30`)) do d = plus(d, -1); while (!traded(d));
  return d;
}

/** What to ask for next: new days first, then older ones, shortest history first. */
export function hourJobs(state: HourState, symbols: string[], nowMs: number): HourJob[] {
  const last = lastFullDay(nowMs);
  const floor = plus(last, -HOUR_DAYS);
  const fresh: HourJob[] = [];
  const older: HourJob[] = [];
  for (const symbol of symbols) {
    const s = state.days[symbol];
    if (!s) older.push({ symbol, from: plus(last, -HOUR_CHUNK_DAYS), to: last, older: true });
    else {
      if (s.to < last) fresh.push({ symbol, from: plus(s.to, 1), to: last, older: false });
      if (s.from > floor) {
        const from = plus(s.from, -HOUR_CHUNK_DAYS);
        older.push({ symbol, from: from < floor ? floor : from, to: plus(s.from, -1), older: true });
      }
    }
  }
  return [...fresh, ...older.sort((a, b) => b.to.localeCompare(a.to))];
}

const dayOf = (b: { t: number }) => ymd(b.t * 1000);
/** The newest day may still be on its way: without its 15:15 bar it is left out and asked for again. An earlier day
 *  that lacks one is a day without a late trade. */
export function finishedDays(bars: CandleRow[]): CandleRow[] {
  const last = bars[bars.length - 1];
  if (!last || last.t >= Date.parse(`${dayOf(last)}T15:15:00+05:30`) / 1000) return bars;
  return bars.filter((b) => dayOf(b) !== dayOf(last));
}

/** The state after a job's answer, which holds bars from `firstDay` to `lastDay`. Only days that arrived count as
 *  stored. Two empty answers in a row for older days mean the broker has nothing further back. */
export function afterJob(state: HourState, j: HourJob, firstDay: string | null, lastDay: string | null, nowMs: number): HourState {
  const old = state.days[j.symbol];
  const next = { ...state, days: { ...state.days } };
  if (!j.older) next.days[j.symbol] = { ...old, from: old?.from ?? j.from, to: lastDay ?? old?.to ?? j.from };
  else {
    const floor = plus(lastFullDay(nowMs), -HOUR_DAYS);
    // an answer that starts much later than asked was cut short: go on from where it starts
    const cut = firstDay !== null && firstDay > plus(j.from, 10);
    if (firstDay !== null) next.days[j.symbol] = { from: cut ? firstDay : j.from, to: old?.to ?? lastDay ?? j.to };
    else if (old) next.days[j.symbol] = old.none ? { from: floor, to: old.to } : { ...old, none: true };
    // no history at all yet: ask again another time
  }
  return next;
}

export async function hourHistory(x: {
  state: HourState;
  symbols: string[];
  now: () => number;
  bars15: (symbol: string, from: string, to: string) => Promise<CandleRow[]>;
  send: (rows: CandleRow[]) => Promise<unknown>;
  save: (s: HourState) => void;
  maxMs?: number;
  pauseMs?: number;
}): Promise<{ stored: number; failed: number; error: string | null; left: number }> {
  const start = x.now();
  let state = x.state;
  const day = quotaDay(start);
  if (state.spentDay !== day) state = { ...state, spentDay: day, spent: 0 };
  let stored = 0;
  let failed = 0;
  let inRow = 0;
  let error: string | null = null;
  const jobs = hourJobs(state, x.symbols, start);
  let done = 0;
  for (const j of jobs) {
    if (x.now() - start > (x.maxMs ?? 240_000) || (j.older && (state.spent ?? 0) >= HOUR_ROWS_PER_DAY)) break;
    try {
      const got = (await x.bars15(j.symbol, j.from, j.to)).sort((a, b) => a.t - b.t);
      const newest = !j.older || !state.days[j.symbol]; // this answer should end with the newest day
      const rows = toHours(newest ? finishedDays(got) : got, 1).map((b): CandleRow => ({ symbol: j.symbol, tf: "1H", ...b }));
      if (!j.older && !rows.length) throw new Error("no bars for the new days yet"); // asked again later
      for (let i = 0; i < rows.length; i += 1500) await x.send(rows.slice(i, i + 1500));
      state = afterJob(state, j, rows[0] ? dayOf(rows[0]) : null, rows.length ? dayOf(rows[rows.length - 1] as CandleRow) : null, start);
      state = { ...state, spent: (state.spent ?? 0) + rows.length };
      stored += rows.length;
      done++;
      inRow = 0;
      x.save(state);
    } catch (e) {
      failed++;
      error ??= e instanceof Error ? e.message : "failed";
      if (++inRow >= 5) break; // history is down: don't ask 50 times
    }
    await new Promise((r) => setTimeout(r, x.pauseMs ?? 250));
  }
  return { stored, failed, error, left: jobs.length - done };
}
