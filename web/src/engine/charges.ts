// What a round trip costs on NSE besides the price itself. Pure.
import type { Kind } from "./size";
export type Way = "delivery" | "intraday" | "future" | "option";

/** Percent of the traded value (the premium, for options). Checked on 31 Dec 2026 against the published rate cards of two
 *  brokers. Taxes usually change with the budget, on 1 April; NSE last changed its charge on 1 March 2026. */
export const RATES_CHECKED = "2026-12-31";
const RATES: Record<Way, { sttBuy: number; sttSell: number; nse: number; stampBuy: number }> = {
  delivery: { sttBuy: 0.1, sttSell: 0.1, nse: 0.00307, stampBuy: 0.015 },
  intraday: { sttBuy: 0, sttSell: 0.025, nse: 0.00307, stampBuy: 0.003 },
  future: { sttBuy: 0, sttSell: 0.05, nse: 0.00183, stampBuy: 0.002 },
  option: { sttBuy: 0, sttSell: 0.15, nse: 0.03553, stampBuy: 0.003 },
};
const SEBI = 0.0001;
const GST = 18;

export interface ChargesIn { way: Way; qty: number; buy: number; sell: number; /** Rupees for each order, before GST. */ brokerage: number; /** Taken once when delivered shares are sold, GST included. */ depository: number }
export interface Charges { brokerage: number; stt: number; nse: number; sebi: number; gst: number; stamp: number; depository: number; total: number; gross: number; net: number }

/** What many low-cost brokers charge. Everyone can type their own. */
export const usualBrokerage = (way: Way) => (way === "delivery" ? { brokerage: 0, depository: 15.34 } : { brokerage: 20, depository: 0 });
export const wayOf = (kind: Kind, sameDay: boolean): Way => (kind === "share" ? (sameDay ? "intraday" : "delivery") : kind);

export function chargesOf(i: ChargesIn): Charges {
  const r = RATES[i.way];
  const [b, s] = [i.qty * i.buy, i.qty * i.sell];
  const pct = (v: number, p: number) => (v * p) / 100;
  // an option that ends worthless is never sold, so there is no second order
  const brokerage = i.brokerage * (i.sell > 0 ? 2 : 1);
  const stt = pct(b, r.sttBuy) + pct(s, r.sttSell);
  const nse = pct(b + s, r.nse);
  const sebi = pct(b + s, SEBI);
  const gst = pct(brokerage + nse + sebi, GST);
  const stamp = pct(b, r.stampBuy);
  const depository = i.way === "delivery" && i.sell > 0 ? i.depository : 0;
  const total = brokerage + stt + nse + sebi + gst + stamp + depository;
  const gross = s - b;
  return { brokerage, stt, nse, sebi, gst, stamp, depository, total, gross, net: gross - total };
}

/** The selling price that pays back everything. Costs grow in a straight line with the price, so two points give it. */
export function breakEven(i: Omit<ChargesIn, "sell">): number {
  const at = (sell: number) => chargesOf({ ...i, sell }).net;
  const [a, b] = [at(i.buy), at(i.buy * 2)];
  return i.buy - (a * i.buy) / (b - a);
}
