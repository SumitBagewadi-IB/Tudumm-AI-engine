// What a person types into their broker's app: contract names, prices the exchange accepts, lots.
import { SAFE, sideFull, sideWord } from "./words";
import type { StrikeRow, DerivativesRes } from "../api/market";
import type { TradeSignal } from "./types";

const MONTHS = ["JAN", "FEB", "MAR", "APR", "MAY", "JUN", "JUL", "AUG", "SEP", "OCT", "NOV", "DEC"];
/** "2027-01-25" → "25 JAN" */
export const dayName = (ymd: string) => `${Number(ymd.slice(8, 10))} ${MONTHS[Number(ymd.slice(5, 7)) - 1] ?? ""}`;

/** The way broker apps list a contract: RELIANCE 25 JAN 1220 CE. CE is a call, PE is a put. */
export const optionName = (symbol: string, expiry: string, strike: number, side: "call" | "put") => `${symbol} ${dayName(expiry)} ${strike} ${side === "call" ? "CE" : "PE"}`;
export const futureName = (symbol: string, expiry: string) => `${symbol} ${dayName(expiry)} FUT`;

/** NSE's smallest price step for shares, by price. Brokers reject orders in between. NSE sets the step from last month's
 *  close, which can be well above today's price. A coarser step is always accepted too, so there is room for a big fall. */
export function tickFor(price: number): number {
  const p = price * 1.5;
  return p <= 250 ? 0.01 : p <= 1_000 ? 0.05 : p <= 5_000 ? 0.1 : p <= 10_000 ? 0.5 : p <= 20_000 ? 1 : 5;
}
export const toTick = (v: number, tick: number) => Number((Math.round(v / tick + 1e-9) * tick).toFixed(2));

/** A call's prices, rounded to what the exchange accepts. */
export function orderPrices(s: Pick<TradeSignal, "entryLow" | "entryHigh" | "stop" | "target1" | "target2">) {
  const tick = tickFor(Math.max(s.stop, s.entryHigh, s.target2));
  const r = (v: number) => toTick(v, tick);
  return { tick, entryLow: r(s.entryLow), entryHigh: r(s.entryHigh), stop: r(s.stop), target1: r(s.target1), target2: r(s.target2) };
}
export function orderText(symbol: string, s: TradeSignal, index: boolean): string {
  const p = orderPrices(s);
  const n = (v: number) => v.toFixed(2);
  return [
    `${symbol} (NSE${index ? " index, trade it with futures or options" : ""})`,
    `${sideFull(s.direction)} between ${n(p.entryLow)} and ${n(p.entryHigh)}`,
    `${SAFE} ${n(p.stop)}`,
    `Target 1 ${n(p.target1)}, target 2 ${n(p.target2)}`,
  ].join("\n");
}

export const rowsOf = (d: DerivativesRes | undefined): StrikeRow[] =>
  (d?.rows ?? []).map((r) => [r.strike, r.callLTP, r.putLTP, r.callOI ?? 0, r.putOI ?? 0]);

/** The strike closest to the price. */
export const nearestStrike = (rows: StrikeRow[], price: number): number | null =>
  rows.length && Number.isFinite(price) ? rows.reduce((b, r) => (Math.abs(r[0] - price) < Math.abs(b[0] - price) ? r : b))[0] : null;

/** `each` strikes on both sides of the price. */
export function around(rows: StrikeRow[], price: number, each: number): StrikeRow[] {
  const at = Math.max(0, rows.findIndex((r) => r[0] === nearestStrike(rows, price)));
  const from = Math.max(0, Math.min(at - each, rows.length - (2 * each + 1)));
  return rows.slice(from, from + 2 * each + 1);
}

/** Which of a call's levels sit at which strike, for levels inside the listed strikes. */
export function levelMarks(rows: StrikeRow[], s: Pick<TradeSignal, "direction" | "entryLow" | "entryHigh" | "stop" | "target1" | "target2">): Map<number, string[]> {
  const out = new Map<number, string[]>();
  if (!rows.length) return out;
  const lo = rows[0]![0];
  const hi = rows[rows.length - 1]![0];
  for (const [name, v] of [[sideWord(s.direction), (s.entryLow + s.entryHigh) / 2], ["Safe", s.stop], ["T1", s.target1], ["T2", s.target2]] as const) {
    if (v < lo || v > hi) continue;
    const k = nearestStrike(rows, v)!;
    out.set(k, [...(out.get(k) ?? []), name]);
  }
  return out;
}

/** What one lot costs a buyer, and the price at expiry where they get that back. */
export const oneLot = (side: "call" | "put", strike: number, price: number, lot: number) => ({ cost: price * lot, even: side === "call" ? strike + price : strike - price });
