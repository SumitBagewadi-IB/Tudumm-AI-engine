// Portfolio arithmetic for the invest room. Pure, so it can be tested without a browser.
// Totals are kept per currency: converting would hide currency moves inside the result.
export interface Lot {
  symbol: string;
  currency: string;
  qty: number;
  buyPrice: number;
  sellPrice: number | null;
  soldOn: string | null;
}
export interface Totals {
  currency: string;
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

export function totals(lots: Lot[], priceOf: (symbol: string) => number | null): Totals[] {
  const by = new Map<string, Totals>();
  for (const l of lots) {
    const price = priceOf(l.symbol);
    const t = by.get(l.currency) ?? { currency: l.currency, cost: 0, value: 0, gain: 0, gainPct: null, realised: 0, unpriced: 0 };
    const g = lotGain(l, price);
    if (l.soldOn) t.realised += g?.gain ?? 0;
    else if (!g || price === null) t.unpriced++;
    else {
      t.cost += l.qty * l.buyPrice;
      t.value += l.qty * price;
    }
    by.set(l.currency, t);
  }
  return [...by.values()].map((t) => ({ ...t, gain: t.value - t.cost, gainPct: t.cost > 0 ? (t.value / t.cost - 1) * 100 : null }));
}
