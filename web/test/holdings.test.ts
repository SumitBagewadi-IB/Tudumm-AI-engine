import { test } from "node:test";
import assert from "node:assert/strict";
import { lotGain, totals } from "../src/engine/holdings.ts";

const lot = (symbol: string, qty: number, buyPrice: number, sellPrice: number | null = null) => ({ symbol, qty, buyPrice, sellPrice, soldOn: sellPrice === null ? null : "2026-02-01" });
const priceOf = (s: string) => ({ INFY: 120, TCS: 50 })[s] ?? null;

test("gain uses the live price while held and the sale price once sold", () => {
  assert.deepEqual(lotGain(lot("INFY", 10, 100), 125), { gain: 250, pct: 25 });
  assert.equal(lotGain(lot("INFY", 10, 100, 90), 500)?.gain, -100);
  assert.equal(lotGain(lot("INFY", 10, 100), null), null);
});

test("totals keep sales apart and never guess a missing price", () => {
  const t = totals([lot("INFY", 10, 100), lot("INFY", 5, 100, 90), lot("TCS", 2, 100), lot("SBIN", 1, 999)], priceOf);
  assert.deepEqual([t.cost, t.value, t.gain, t.realised, t.unpriced], [1200, 1300, 100, -50, 1]);
  assert.ok(Math.abs(t.gainPct! - 100 / 12) < 1e-9);
  assert.equal(totals([lot("INFY", 1, 100, 110)], priceOf).gainPct, null, "nothing held: no percentage");
});
