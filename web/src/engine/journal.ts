// What a person's own trades add up to. Pure.
import type { Kind } from "./size";
export interface Trade {
  id: string;
  symbol: string;
  kind: Kind;
  contract: string | null;
  side: "buy" | "sell";
  qty: number;
  entry: number;
  stop: number | null;
  target: number | null;
  openedOn: string;
  exit: number | null;
  closedOn: string | null;
  charges: number;
  reason: string | null;
  lesson: string | null;
}
/** Fewer closed trades than this say little about how someone trades. */
export const ENOUGH = 20;

const sign = (t: Trade) => (t.side === "buy" ? 1 : -1);
/** Rupees made or lost after charges, at the exit or at a given price. */
export const result = (t: Trade, at: number | null = t.exit): number | null => (at === null || !Number.isFinite(at) ? null : (at - t.entry) * sign(t) * t.qty - t.charges);
/** The rupees the plan put at risk. */
export const planned = (t: Trade): number | null => (t.stop === null ? null : Math.abs(t.entry - t.stop) * t.qty);
/** Lost clearly more per unit than the stop allowed: 5% of the planned distance is left for normal slippage. */
export const pastStop = (t: Trade): boolean => t.stop !== null && t.exit !== null && (t.stop - t.exit) * sign(t) > Math.abs(t.entry - t.stop) * 0.05;

export interface Stats {
  closed: number;
  open: number;
  net: number;
  charges: number;
  wins: number;
  losses: number;
  avgWin: number | null;
  avgLoss: number | null;
  /** Average result as a multiple of the planned risk, over closed trades that had a stop. */
  avgR: number | null;
  withStop: number;
  pastStop: number;
  worst: Trade | null;
}
export function stats(list: Trade[]): Stats {
  const done = list.filter((t) => t.exit !== null);
  const r = done.map((t) => ({ t, v: result(t) as number }));
  const avg = (x: number[]) => (x.length ? x.reduce((a, b) => a + b, 0) / x.length : null);
  const wins = r.filter((x) => x.v > 0);
  const losses = r.filter((x) => x.v < 0);
  const stops = r.filter((x) => (planned(x.t) ?? 0) > 0);
  return {
    closed: done.length,
    open: list.length - done.length,
    net: r.reduce((a, x) => a + x.v, 0),
    charges: done.reduce((a, t) => a + t.charges, 0),
    wins: wins.length,
    losses: losses.length,
    avgWin: avg(wins.map((x) => x.v)),
    avgLoss: avg(losses.map((x) => x.v)),
    avgR: avg(stops.map((x) => x.v / (planned(x.t) as number))),
    withStop: stops.length,
    pastStop: done.filter(pastStop).length,
    worst: losses.length ? losses.reduce((a, b) => (b.v < a.v ? b : a)).t : null,
  };
}

/** A spreadsheet cell. Text that a spreadsheet would run as a formula is made plain. */
export const cell = (x: string | number | null) => {
  if (x === null) return "";
  if (typeof x === "number") return String(x);
  const s = /^[=+\-@\t\r]/.test(x) ? `'${x}` : x;
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};
export function toCsv(list: Trade[]): string {
  const head = ["Opened", "Closed", "Symbol", "Type", "Contract", "Side", "Quantity", "Entry", "Safe (stop-loss)", "Target", "Exit", "Charges", "Result after charges", "Why", "Lesson"];
  const rows = list.map((t) => {
    const v = result(t);
    return [t.openedOn, t.closedOn, t.symbol, t.kind, t.contract, t.side, t.qty, t.entry, t.stop, t.target, t.exit, t.charges, v === null ? null : Number(v.toFixed(2)), t.reason, t.lesson];
  });
  return "\uFEFF" + [head, ...rows].map((r) => r.map(cell).join(",")).join("\r\n") + "\r\n";
}
