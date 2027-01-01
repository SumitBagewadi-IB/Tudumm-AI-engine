import { test } from "node:test";
import assert from "node:assert/strict";
import { asTrades, gain, worth } from "../src/engine/practice.ts";
import { stats } from "../src/engine/journal.ts";
import type { PracticeTrade } from "../src/api/practice.ts";

const t = (x: Partial<PracticeTrade>): PracticeTrade => ({ id: "1", symbol: "SBIN", name: "SBI", qty: 10, state: "open", due: null, ref: 100, buy: 100, boughtOn: "2027-01-04", paid: 1000, stop: null, target: null, sell: null, soldOn: null, soldBy: null, charges: 2, reason: null, lesson: null, at: "", px: { p: 110, c: 1, on: "2027-01-04", live: true }, ...x });
const acc = { start: 10_000, startedAt: "2027-01-04T05:00:00Z", cash: 8_998, nifty: 20_000, niftyNow: 21_000 };

test("gain: after charges, held at the newest price, sold at the sale, nothing while waiting", () => {
  assert.equal(gain(t({})), 98);
  assert.equal(gain(t({ state: "closed", sell: 90, charges: 20 })), -120);
  assert.equal(gain(t({ state: "waiting", buy: null, paid: null })), null);
  assert.equal(gain(t({ px: null })), null);
});

test("worth: cash, shares and money set aside for orders, next to the same start in NIFTY 50", () => {
  const w = worth(acc, [t({})]);
  assert.deepEqual([w.total, Math.round(w.change), w.nifty], [10_098, 98, 10_500]);
  // an order that hasn't filled isn't a gain or a loss
  const waiting = t({ state: "waiting", buy: null, paid: null, qty: 10, ref: 100, charges: 0 });
  assert.ok(Math.abs(worth({ ...acc, cash: 10_000 - 1002 }, [waiting]).change) < 0.01);
  // a share with no price today is counted at what was paid, never at zero
  assert.equal(worth(acc, [t({ px: null })]).held, 1000);
  assert.equal(worth({ ...acc, nifty: null }, []).nifty, null);
});

test("lessons come from sold trades only, and the result matches the one on the row", () => {
  const sold = t({ id: "2", state: "closed", sell: 90, soldOn: "2027-01-05", charges: 20 });
  const s = stats(asTrades([t({}), sold]));
  assert.deepEqual([s.closed, s.wins, Math.round(s.net)], [1, 0, gain(sold)]);
});
