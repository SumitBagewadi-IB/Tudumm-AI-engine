import { test } from "node:test";
import assert from "node:assert/strict";
import { lotGain, totals } from "../src/engine/holdings.ts";

const lot = (symbol: string, qty: number, buyPrice: number, sellPrice: number | null = null) => ({ symbol, currency: symbol === "B" ? "USD" : "INR", qty, buyPrice, sellPrice, soldOn: sellPrice === null ? null : "2026-02-01" });
const priceOf = (s: string) => ({ A: 120, B: 50 })[s] ?? null;

test("gain uses the live price while held and the sale price once sold", () => {
  assert.deepEqual(lotGain(lot("A", 10, 100), 125), { gain: 250, pct: 25 });
  assert.equal(lotGain(lot("A", 10, 100, 90), 500)?.gain, -100);
  assert.equal(lotGain(lot("A", 10, 100), null), null);
});

test("totals stay per currency, keep sales apart and never guess a missing price", () => {
  const t = totals([lot("A", 10, 100), lot("A", 5, 100, 90), lot("B", 2, 100), lot("C", 1, 999)], priceOf);
  const inr = t.find((x) => x.currency === "INR")!;
  assert.deepEqual([inr.cost, inr.value, inr.gain, inr.realised, inr.unpriced], [1000, 1200, 200, -50, 1]);
  assert.ok(Math.abs(inr.gainPct! - 20) < 1e-9);
  assert.equal(t.find((x) => x.currency === "USD")!.gainPct, -50);
  assert.equal(totals([lot("A", 1, 100, 110)], priceOf)[0]!.gainPct, null, "nothing held: no percentage");
});
