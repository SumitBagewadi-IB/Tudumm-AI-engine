// What a practice portfolio is worth and how it compares. Pure.
import type { PracticeAccount, PracticeTrade } from "../api/practice";
import type { Trade } from "./journal";

/** Rupees made or lost after charges: at the sale, or at the newest price for what is still held. */
export function gain(t: PracticeTrade): number | null {
  if (t.paid === null) return null;
  const p = t.state === "closed" ? t.sell : (t.px?.p ?? null);
  return p === null ? null : p * t.qty - t.paid - t.charges;
}
export interface Worth { total: number; change: number; pct: number; held: number; aside: number; /** The same start put into NIFTY 50. */ nifty: number | null }
export function worth(a: PracticeAccount, trades: PracticeTrade[]): Worth {
  let held = 0;
  let aside = 0;
  for (const t of trades) {
    if (t.state === "waiting") aside += t.qty * t.ref * 1.002;
    else if (t.state !== "closed") held += (t.px?.p ?? (t.paid ?? 0) / t.qty) * t.qty;
  }
  const total = a.cash + held + aside;
  return { total, change: total - a.start, pct: (total / a.start - 1) * 100, held, aside, nifty: a.nifty && a.niftyNow ? a.start * (a.niftyNow / a.nifty) : null };
}
/** As journal trades, so the same lessons are drawn from them. */
export const asTrades = (list: PracticeTrade[]): Trade[] =>
  list
    .filter((t) => t.state === "closed" && t.buy !== null && t.sell !== null)
    .map((t) => ({ id: t.id, symbol: t.symbol, kind: "share", contract: null, side: "buy", qty: t.qty, entry: (t.paid as number) / t.qty, stop: t.stop, target: t.target, openedOn: t.boughtOn as string, exit: t.sell, closedOn: t.soldOn, charges: t.charges, reason: t.reason, lesson: t.lesson }));
