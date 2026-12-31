// What changed since someone last looked. The last visit is kept on this device only. Pure.
import type { MoodChange } from "../api/market";

export interface Seen {
  /** The day of the latest visit, India time. */
  day: string;
  /** Changes up to this day were seen before that visit began. */
  base: string;
  /** The newest finished day at the latest visit. */
  upTo: string;
}
const ist = (now: number) => new Date(now + 19_800_000);
/** A trading day is finished once the evening data is in, at 8 pm. */
export const finished = (now: number): string => {
  const d = ist(now);
  return (d.getUTCHours() >= 20 ? d : new Date(d.getTime() - 86_400_000)).toISOString().slice(0, 10);
};
export function look(prev: Seen | null, now: number): Seen {
  const day = ist(now).toISOString().slice(0, 10);
  const upTo = finished(now);
  if (!prev) return { day, base: upTo, upTo }; // a first visit has nothing to compare with
  return { day, base: prev.day === day ? prev.base : prev.upTo, upTo };
}
export const readSeen = (raw: string | null): Seen | null => {
  try {
    const x = JSON.parse(raw ?? "null") as Seen | null;
    return x && [x.day, x.base, x.upTo].every((d) => /^\d{4}-\d\d-\d\d$/.test(d)) ? x : null;
  } catch {
    return null;
  }
};
export interface Moved { symbol: string; from: MoodChange["from"]; to: MoodChange["to"]; day: string; mine: boolean }
/** One line a stock, first reading to last; a stock that ended where it began is left out. Watched stocks first. */
export function sinceThen(changes: MoodChange[], base: string, watched: string[]): Moved[] {
  const by = new Map<string, Moved>();
  for (const c of [...changes].sort((a, b) => a.day.localeCompare(b.day))) {
    if (c.day <= base) continue;
    const had = by.get(c.symbol);
    by.set(c.symbol, { symbol: c.symbol, from: had?.from ?? c.from, to: c.to, day: c.day, mine: watched.includes(c.symbol) });
  }
  return [...by.values()].filter((x) => x.from !== x.to).sort((a, b) => Number(b.mine) - Number(a.mine) || b.day.localeCompare(a.day) || a.symbol.localeCompare(b.symbol));
}
