// Portfolio arithmetic for the invest room, in rupees. Pure, so it can be tested without a browser.
export interface Lot {
  symbol: string;
  qty: number;
  buyPrice: number;
  sellPrice: number | null;
  soldOn: string | null;
}
export interface Totals {
  /** Cost and value of what is still held and has a price. */
  cost: number;
  value: number;
  gain: number;
  gainPct: number | null;
  /** Profit or loss already taken on sold lots. */
  realised: number;
  /** Held lots left out of cost and value because there's no price for them. */
  unpriced: number;
}

export function lotGain(l: Lot, price: number | null): { gain: number; pct: number } | null {
  const now = l.soldOn ? l.sellPrice : price;
  if (now === null || !(now > 0)) return null;
  return { gain: (now - l.buyPrice) * l.qty, pct: (now / l.buyPrice - 1) * 100 };
}

export function totals(lots: Lot[], priceOf: (symbol: string) => number | null): Totals {
  const t = { cost: 0, value: 0, realised: 0, unpriced: 0 };
  for (const l of lots) {
    const price = priceOf(l.symbol);
    const g = lotGain(l, price);
    if (l.soldOn) t.realised += g?.gain ?? 0;
    else if (!g || price === null) t.unpriced++;
    else {
      t.cost += l.qty * l.buyPrice;
      t.value += l.qty * price;
    }
  }
  return { ...t, gain: t.value - t.cost, gainPct: t.cost > 0 ? (t.value / t.cost - 1) * 100 : null };
}
