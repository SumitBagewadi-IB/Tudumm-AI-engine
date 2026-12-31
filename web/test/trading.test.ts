import { test } from "node:test";
import assert from "node:assert/strict";
import { amount, sizeOf, type SizeIn } from "../src/engine/size.ts";
import { pastStop, result, stats, toCsv, type Trade } from "../src/engine/journal.ts";

const base: SizeIn = { kind: "share", capital: 500_000, riskPct: 1, entry: 1000, stop: 980 };
const size = (x: Partial<SizeIn>) => {
  const r = sizeOf({ ...base, ...x });
  assert.ok(r.ok, JSON.stringify(r));
  return r.size;
};
const why = (x: Partial<SizeIn>) => {
  const r = sizeOf({ ...base, ...x });
  return r.ok ? null : r.field;
};

test("shares: the loss at the stop never passes the chosen risk", () => {
  const s = size({ target: 1050 });
  assert.deepEqual([s.side, s.qty, s.loss, s.value, s.gain, s.ratio, s.capped], ["buy", 250, 5000, 250_000, 12_500, 2.5, false]);
  for (const [entry, stop] of [[1234.55, 1201.3], [99.95, 98.1], [7, 6.3], [48_210, 47_000]] as const) {
    const x = size({ entry, stop });
    assert.ok(x.loss <= x.budget + 1e-6 && x.value <= 500_000 + 1e-6);
    assert.equal(x.qty % 1, 0);
  }
});
test("a tight stop can't make someone buy more than they have, unless their broker lends", () => {
  const s = size({ stop: 999 });
  assert.deepEqual([s.qty, s.capped], [500, true]);
  assert.equal(size({ stop: 999, margin: true }).qty, 5000);
});
test("selling first: stop above, target below", () => {
  const s = size({ stop: 1020, target: 960 });
  assert.deepEqual([s.side, s.qty, s.gain], ["sell", 250, 10_000]);
  assert.equal(why({ stop: 1020, target: 1050 }), "target");
});
test("futures and options come in whole lots", () => {
  assert.deepEqual([size({ kind: "future", entry: 25_000, stop: 24_980, lot: 75 })].map((s) => [s.lots, s.qty, s.oneLoses])[0], [3, 225, 1500]);
  assert.equal(size({ kind: "future", entry: 25_000, stop: 24_000, lot: 75 }).qty, 0);
  assert.equal(why({ kind: "future", lot: null }), "lot");
  assert.equal(why({ kind: "future", lot: 7.5 }), "lot");
  const o = size({ kind: "option", entry: 20, stop: null, lot: 100 });
  assert.deepEqual([o.lots, o.loss, o.value], [2, 4000, 4000], "without a stop, everything paid is at risk");
  assert.equal(size({ kind: "option", entry: 20, stop: 10, lot: 100 }).lots, 5);
  assert.equal(why({ kind: "option", entry: 20, stop: 25, lot: 100 }), "stop");
});
test("bad boxes are named, not guessed", () => {
  assert.deepEqual([why({ capital: 0 }), why({ riskPct: 11 }), why({ entry: NaN }), why({ stop: null }), why({ stop: 1000 }), why({ stop: NaN }), why({ target: NaN })], ["capital", "riskPct", "entry", "stop", "stop", "stop", "target"]);
  assert.equal(size({ capital: 1, riskPct: 10, entry: 0.3, stop: 0.2 }).qty, 1, "a computer's rounding doesn't lose a share");
  assert.deepEqual([amount("5,00,000"), amount("₹1 200.50"), amount(""), amount("abc"), amount("-5"), amount("1.2.3"), amount("12.")], [500_000, 1200.5, null, NaN, NaN, NaN, 12]);
});

const t = (x: Partial<Trade>): Trade => ({ id: "1", symbol: "SBIN", kind: "share", contract: null, side: "buy", qty: 10, entry: 100, stop: 95, target: null, openedOn: "2026-12-01", exit: null, closedOn: null, charges: 0, reason: null, lesson: null, ...x });
test("results count direction and charges", () => {
  assert.equal(result(t({ exit: 110, charges: 20 })), 80);
  assert.equal(result(t({ side: "sell", stop: 105, exit: 90 })), 100);
  assert.equal(result(t({})), null);
  assert.equal(result(t({}), 104), 40);
  assert.equal(result(t({ kind: "option", stop: null, exit: 0 })), -1000);
  assert.deepEqual([pastStop(t({ exit: 94 })), pastStop(t({ exit: 95 })), pastStop(t({ exit: 94.9 })), pastStop(t({ side: "sell", stop: 105, exit: 107 })), pastStop(t({ stop: null, exit: 1 }))], [true, false, false, true, false]);
});
test("totals", () => {
  const s = stats([t({ exit: 110 }), t({ exit: 90, charges: 10 }), t({ exit: 100, stop: null }), t({})]);
  assert.deepEqual([s.closed, s.open, s.net, s.wins, s.losses, s.avgWin, s.avgLoss, s.withStop, s.pastStop, s.charges], [3, 1, -10, 1, 1, 100, -110, 2, 1, 10]);
  assert.ok(Math.abs((s.avgR as number) - -0.1) < 1e-9);
  assert.equal(stats([]).avgR, null);
});
test("the spreadsheet is safe to open", () => {
  const csv = toCsv([t({ exit: 110, closedOn: "2026-12-02", reason: '=HYPERLINK("http://x")', lesson: 'a, "b"\nc' })]);
  assert.match(csv, /"'=HYPERLINK\(""http:\/\/x""\)","a, ""b""\nc"/);
  assert.match(csv, /,110,0,100,/);
});
