// A financial year's closed trades, sorted the way Indian income tax looks at them. An estimate, not a return. Pure.
// Rates: shares sold within 12 months 20%; held longer 12.5% on gains above ₹1.25 lakh (sections 111A and 112A, unchanged for 2025-26 and 2026-27).
import { cell, type Trade } from "./journal";

export type Bucket = "intraday" | "fno" | "short" | "long";
export const BUCKET: Record<Bucket, string> = { intraday: "Shares, same day", fno: "Futures and options", short: "Shares held 12 months or less", long: "Shares held over 12 months" };
export const SHORT_RATE = 0.2;
export const LONG_RATE = 0.125;
export const LONG_FREE = 125_000;
/** Years these rates are known to hold for, by the year they start in. */
const RATED = [2025, 2026];

/** 1 April to 31 March, named by the year it starts in. */
export const yearOf = (day: string): number => Number(day.slice(0, 4)) - (Number(day.slice(5, 7)) < 4 ? 1 : 0);
export const yearName = (y: number): string => `${y}-${String((y + 1) % 100).padStart(2, "0")}`;

/** Held for more than 12 months: closed after the same date a year later. */
const overAYear = (from: string, to: string): boolean => to > `${Number(from.slice(0, 4)) + 1}${from.slice(4)}`;
export function bucketOf(t: Trade): Bucket {
  if (t.kind !== "share") return "fno";
  if (t.openedOn === t.closedOn) return "intraday";
  // sold first and bought back later was never held, so it can't be a long holding
  return t.side === "buy" && overAYear(t.openedOn, t.closedOn as string) ? "long" : "short";
}
export const gross = (t: Trade): number => ((t.exit as number) - t.entry) * (t.side === "buy" ? 1 : -1) * t.qty;

export interface Part { trades: number; profit: number; loss: number; charges: number; /** Before charges. */ gross: number; net: number; /** Every result added up as a positive number. */ turnover: number }
export interface TaxYear {
  year: number;
  trades: Trade[];
  parts: Record<Bucket, Part>;
  /** Null for years whose rates aren't built in. */
  gains: { short: number; long: number; free: number; tax: number; carryShort: number; carryLong: number } | null;
}
const none = (): Part => ({ trades: 0, profit: 0, loss: 0, charges: 0, gross: 0, net: 0, turnover: 0 });
export const years = (list: Trade[]): number[] => [...new Set(list.filter((t) => t.closedOn && t.exit !== null).map((t) => yearOf(t.closedOn as string)))].sort((a, b) => b - a);

export function taxYear(list: Trade[], year: number): TaxYear {
  const trades = list.filter((t) => t.closedOn && t.exit !== null && yearOf(t.closedOn) === year).sort((a, b) => (a.closedOn as string).localeCompare(b.closedOn as string));
  const parts: Record<Bucket, Part> = { intraday: none(), fno: none(), short: none(), long: none() };
  for (const t of trades) {
    const p = parts[bucketOf(t)];
    const g = gross(t);
    p.trades++;
    p.gross += g;
    p.charges += t.charges;
    p.net += g - t.charges;
    p.turnover += Math.abs(g);
    if (g > 0) p.profit += g;
    else p.loss -= g;
  }
  if (!RATED.includes(year)) return { year, trades, parts, gains: null };
  // Before charges: STT can't be taken off a capital gain, and the journal keeps all charges as one number.
  // A short-term loss can lower a long-term gain; a long-term loss can't lower a short-term one.
  let short = parts.short.gross;
  let long = parts.long.gross;
  if (short < 0 && long > 0) {
    const used = Math.min(-short, long);
    short += used;
    long -= used;
  }
  const free = Math.min(Math.max(long, 0), LONG_FREE);
  const tax = Math.max(short, 0) * SHORT_RATE + (Math.max(long, 0) - free) * LONG_RATE;
  return { year, trades, parts, gains: { short: Math.max(short, 0), long: Math.max(long, 0), free, tax, carryShort: Math.max(-short, 0), carryLong: Math.max(-long, 0) } };
}

export function taxCsv(y: TaxYear): string {
  const head = ["Tax group", "Symbol", "Contract", "Side", "Quantity", "Opened", "Closed", "Entry", "Exit", "Result before charges", "Charges", "Result after charges"];
  const r2 = (n: number) => Number(n.toFixed(2));
  const rows = y.trades.map((t) => [BUCKET[bucketOf(t)], t.symbol, t.contract, t.side, t.qty, t.openedOn, t.closedOn, t.entry, t.exit, r2(gross(t)), t.charges, r2(gross(t) - t.charges)]);
  return "\uFEFF" + [head, ...rows].map((r) => r.map(cell).join(",")).join("\r\n") + "\r\n";
}
