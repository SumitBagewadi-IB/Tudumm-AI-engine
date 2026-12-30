// Missed 15-minute bars: which ones, when they are asked for, and what is accepted. Run: npm run test:live
import "../lib/register.ts";
import { test } from "node:test";
import assert from "node:assert/strict";
import { Gaps, barsBetween, historyBars } from "./gaps.ts";
import { IndiaBook } from "./india.ts";

const at = (h: number, m: number, day = 30, s = 0) => Date.UTC(2026, 11, day, h, m, s) - 330 * 60_000; // Wed 30 Dec 2026
const t = (h: number, m: number, day = 30) => at(h, m, day) / 1000;

test("the Mac was off from last night until 09:51: the 09:15, 09:30 and 09:45 bars are fetched, each once it has ended", () => {
  const g = new Gaps({ last: at(15, 36, 29), todo: [] }, at(9, 51));
  assert.equal(g.heard(at(9, 51)), 3);
  assert.deepEqual(g.due(at(9, 51)), [t(9, 15), t(9, 30)]);
  assert.deepEqual(g.due(at(10, 1)), [t(9, 15), t(9, 30)], "the last one has only just ended");
  assert.deepEqual(g.due(at(10, 2)), [t(9, 15), t(9, 30), t(9, 45)]);
  assert.equal(g.heard(at(9, 51, 30, 5)), 0);
});

test("normal running, nights, weekends and short hiccups miss nothing", () => {
  const g = new Gaps({ last: at(15, 40, 24), todo: [] }, at(9, 0, 25));
  assert.deepEqual(barsBetween(at(15, 30, 26), at(9, 15, 28)), [], "Saturday to Monday morning");
  assert.equal(new Gaps({ last: at(15, 35, 29), todo: [] }, at(9, 0)).heard(at(9, 15, 30, 2)), 1, "the first bar is checked when the first price is a little late");
  g.heard(at(11, 0));
  const n = g.due(at(18, 0)).length;
  g.heard(at(11, 1));
  assert.equal(g.due(at(18, 0)).length, n, "a minute's silence is fine");
});

test("a whole missed day is found in the evening without any live price", () => {
  const g = new Gaps({ last: at(15, 36, 29), todo: [] }, at(18, 0));
  assert.equal(g.silent(at(18, 0)), 25);
  assert.equal(g.silent(at(18, 5)), 0, "not twice");
  assert.equal(g.due(at(18, 0)).length, 25);
});

test("filled bars leave the list, others are tried again and finally dropped; a broken saved file starts fresh", () => {
  const g = new Gaps({ last: at(9, 14), todo: [] }, at(9, 50));
  g.heard(at(9, 50));
  const asked = g.due(at(10, 30));
  assert.deepEqual(g.settle(asked, new Set([t(9, 15)])), []);
  assert.deepEqual(g.due(at(10, 30)), [t(9, 30), t(9, 45)]);
  let lost: number[] = [];
  for (let i = 0; i < 5; i++) lost = g.settle(g.due(at(10, 30)), new Set());
  assert.deepEqual(lost, [t(9, 30), t(9, 45)]);
  assert.equal(g.due(at(10, 30)).length, 0);
  assert.equal(new Gaps({ last: "x" } as never, at(18, 0)).silent(at(18, 0)), 75, "28, 29 and 30 December");
  assert.equal(new Gaps({ last: at(9, 0, 1), todo: [{ t: t(9, 15, 1), tries: 0 }] }, at(18, 0)).due(at(18, 0)).length, 0, "nothing older than a week");
});

test("history rows: India time, only wanted and sane bars", () => {
  const want = new Set([t(9, 15), t(9, 30)]);
  const rows: [string, number, number, number, number, number][] = [
    ["2026-12-30T09:15:00", 10, 12, 9, 11, 500],
    ["2026-12-30T09:30:00", 10, 9, 9, 11, 500],
    ["2026-12-30T09:45:00", 10, 12, 9, 11, 500],
  ];
  assert.deepEqual(historyBars("TCS", rows, want), [{ symbol: "TCS", tf: "15m", t: t(9, 15), o: 10, h: 12, l: 9, c: 11, v: 500 }]);
  assert.equal(historyBars("TCS", [["2026-12-30T09:15:00+05:30", 10, 12, 9, 11, 0]], want).length, 1);
});

test("pre-open and closing prices make no 15-minute bar; a fetched bar replaces the half-seen one", () => {
  const book = new IndiaBook();
  book.setScrips(new Map([["TCS", { exch: "N", exchType: "C", code: 7 }]]));
  const tick = (ms: number, price: number) => book.apply({ Token: 7, LastRate: price, OpenRate: 10, TotalQty: 5, TickDt: `/Date(${ms})/` }, ms);
  tick(at(9, 8), 10);
  assert.equal(book.pendingIntradayCandles().length, 0);
  assert.equal(book.quotes.get("TCS")?.price, 10, "the price itself still counts");
  tick(at(9, 51), 11);
  const full = { symbol: "TCS", tf: "15m" as const, t: t(9, 45), o: 10, h: 12, l: 9, c: 11, v: 900 };
  book.replaceIntraday([full]);
  assert.equal(book.pendingIntradayCandles().length, 0, "the half-seen bar isn't sent any more");
  assert.deepEqual(book.livePrices(at(9, 52)).TCS?.b, [[full.t, 10, 12, 9, 11, 900]]);
  tick(at(15, 29), 12);
  tick(at(15, 30), 12);
  assert.deepEqual(book.pendingIntradayCandles().map((b) => b.t), [t(15, 15)]);
});
