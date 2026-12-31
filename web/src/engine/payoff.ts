// A bought option at expiry. Pure.
/** Rupees one lot makes or loses if the share or index ends at `x`. */
export const atExpiry = (side: "call" | "put", strike: number, price: number, lot: number, x: number) => (Math.max(0, side === "call" ? x - strike : strike - x) - price) * lot;
/** Prices to draw: the strike, the break-even point on either side and today's price all fit, with room around them. */
export function payoffRange(strike: number, price: number, now: number): [number, number] {
  const lo = Math.min(strike - price * 2.5, now);
  const hi = Math.max(strike + price * 2.5, now);
  const room = (hi - lo) * 0.06;
  return [Math.max(0, lo - room), hi + room];
}
