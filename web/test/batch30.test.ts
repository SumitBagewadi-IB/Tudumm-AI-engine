import "../../runner/lib/register.ts";
import { test } from "node:test";
import assert from "node:assert/strict";
const { mood } = await import("../src/engine/mood.ts");
const { cases, whatWouldChange } = await import("../src/engine/moodView.ts");
const { look, sinceThen, readSeen, finished } = await import("../src/engine/seen.ts");
const T = await import("../src/engine/tax.ts");
const sig = (price: any, flow: any, derivatives: any, fundamentals: any, context: any, o: object = {}) =>
  mood({ id: "x", symbol: "X", status: "sit_out", regime: "range", issuedMinutesAgo: 0, invalidation: null, thesis: "", layers: { price, flow, derivatives, fundamentals, context }, sitOutReason: "needs_analyst", candidate: "LONG", ...o } as any);

test("each side gets the checks that point its way, the ones that count most first", () => {
  const c = cases(sig(45, -50, -23, null, 5));
  assert.deepEqual(c.bull.map((p) => p.id), ["price"]);
  assert.deepEqual(c.bear.map((p) => p.id), ["flow", "derivatives"]);
  assert.equal(c.bear[0]!.clear, true);
  assert.deepEqual([c.undecided, c.missing], [["Market"], ["Value"]]);
});
test("every change it names really changes the reading, and only one check moves", () => {
  const values = [-80, -40, -10, 0, 10, 40, 80];
  let named = 0;
  for (const p of values) for (const f of values) for (const d of values) for (const x of [null, ...values]) {
    const m = sig(p, f, d, null, x);
    for (const c of whatWouldChange(m, false).changes) {
      named++;
      assert.notEqual(c.to, m.side);
      // the check it names must not already be past the point it asks for
      const now = m.checks.find((k) => k.id === c.id)!;
      if (/stops pointing up/.test(c.text)) assert.equal(now.way, "up");
      if (/stops pointing down/.test(c.text)) assert.equal(now.way, "down");
      if (m.side === "neutral") assert.equal(c.to, /up$/.test(c.text) ? "bull" : "bear");
    }
  }
  assert.ok(named > 500);
});
test("without a trend, only a trend can change it; without a reading, nothing is said", () => {
  assert.match(whatWouldChange(sig(29, 65, 60, null, -25, { sitOutReason: "no_trend" }), true).note!, /clear trend first/);
  assert.deepEqual(whatWouldChange(sig(29, 65, 60, null, -25, { sitOutReason: "stale_data" }), false), { changes: [], note: null });
});
test("a strong reading on every check needs more than one to turn", () => {
  assert.match(whatWouldChange(sig(100, 100, 100, 100, 100), false).note ?? "", /At least two/);
});

const at = (s: string) => Date.parse(`${s}+05:30`);
const ch = (symbol: string, day: string, from: string, to: string) => ({ symbol, day, from, to, strong: false }) as any;
test("a day counts as finished from 8 pm", () => {
  assert.equal(finished(at("2026-12-30T19:59:00")), "2026-12-29");
  assert.equal(finished(at("2026-12-30T20:00:00")), "2026-12-30");
});
test("a first visit shows nothing old; the same day keeps the list; the next visit starts from the last", () => {
  const first = look(null, at("2026-12-28T10:00:00"));
  assert.equal(first.base, "2026-12-27");
  const again = look(first, at("2026-12-28T21:00:00"));
  assert.equal(again.base, "2026-12-27", "that day's own changes show the same evening");
  const later = look(again, at("2026-12-30T09:00:00"));
  assert.equal(later.base, "2026-12-28");
  assert.deepEqual([readSeen("{bad"), readSeen('{"day":1}'), readSeen(null)], [null, null, null]);
});
test("one line a stock, there-and-back left out, watched first", () => {
  const list = sinceThen([ch("A", "2026-12-29", "bull", "neutral"), ch("A", "2026-12-30", "neutral", "bear"), ch("B", "2026-12-29", "bull", "neutral"), ch("B", "2026-12-30", "neutral", "bull"), ch("C", "2026-12-29", "bear", "bull"), ch("D", "2026-12-28", "bear", "bull")], "2026-12-28", ["C"]);
  assert.deepEqual(list.map((x) => [x.symbol, x.from, x.to]), [["C", "bear", "bull"], ["A", "bull", "bear"]]);
});

const t = (o: object) => ({ id: "1", symbol: "X", kind: "share", contract: null, side: "buy", qty: 100, entry: 100, exit: 110, stop: null, target: null, openedOn: "2026-05-01", closedOn: "2026-06-01", charges: 0, reason: null, lesson: null, ...o }) as any;
test("the year runs April to March", () => {
  assert.equal(T.yearOf("2026-03-31"), 2025);
  assert.equal(T.yearOf("2026-04-01"), 2026);
  assert.equal(T.yearName(2026), "2026-27");
  assert.equal(T.yearName(1999), "1999-00");
});
test("trades land in the right tax group", () => {
  assert.equal(T.bucketOf(t({ closedOn: "2026-05-01" })), "intraday");
  assert.equal(T.bucketOf(t({ openedOn: "2025-05-01", closedOn: "2026-05-01" })), "short", "exactly 12 months");
  assert.equal(T.bucketOf(t({ openedOn: "2025-05-01", closedOn: "2026-05-02" })), "long");
  assert.equal(T.bucketOf(t({ kind: "option", closedOn: "2026-05-01" })), "fno");
  assert.equal(T.bucketOf(t({ side: "sell", openedOn: "2025-05-01", closedOn: "2026-05-02" })), "short");
});
test("tax on kept shares: 20% short, 12.5% long above 1.25 lakh", () => {
  const y = T.taxYear([t({ qty: 1000, exit: 200 }), t({ qty: 1000, entry: 100, exit: 325, openedOn: "2024-05-01" }), t({ closedOn: null, exit: null })], 2026);
  assert.equal(y.trades.length, 2);
  assert.deepEqual([y.gains!.short, y.gains!.long, y.gains!.free, y.gains!.tax], [100_000, 225_000, 125_000, 20_000 + 12_500]);
});
test("a short loss lowers a long gain, a long loss never lowers a short gain", () => {
  const long = { openedOn: "2024-05-01" };
  const a = T.taxYear([t({ qty: 1000, exit: 50 }), t({ qty: 1000, exit: 300, ...long })], 2026).gains!;
  assert.deepEqual([a.long, a.tax, a.carryShort], [150_000, 3_125, 0]);
  const b = T.taxYear([t({ qty: 1000, exit: 200 }), t({ qty: 1000, exit: 50, ...long })], 2026).gains!;
  assert.deepEqual([b.tax, b.carryLong], [20_000, 50_000]);
});
test("turnover adds losses as positive numbers; charges come off trading income", () => {
  const p = T.taxYear([t({ kind: "future", exit: 90, charges: 50 }), t({ kind: "future", side: "sell", exit: 80, charges: 50 })], 2026).parts.fno;
  assert.deepEqual([p.gross, p.turnover, p.net, p.profit, p.loss], [1000, 3000, 900, 2000, 1000]);
});
test("no estimate for years with other rates, and the file can't run formulas", () => {
  assert.equal(T.taxYear([t({ openedOn: "2024-05-01", closedOn: "2024-06-01" })], 2024).gains, null);
  assert.match(T.taxCsv(T.taxYear([t({ kind: "option", contract: "=1+1" })], 2026)), /,'=1\+1,/);
});
