import "../../runner/lib/register.ts";
import { test } from "node:test";
import assert from "node:assert/strict";
const S = await import("../src/chart/scale.ts");
const M = await import("../src/chart/model.ts");
const { TOOLS } = await import("../src/engine/chartTools.ts");

const DAY = 86_400;
const T0 = Date.UTC(2024, 0, 1, 3, 45) / 1000;
const make = (n: number, sec = DAY) =>
  Array.from({ length: n }, (_, i) => {
    const o = 100 + Math.sin(i / 15) * 20 + i * 0.02;
    const c = 100 + Math.sin((i + 1) / 15) * 20 + (i + 1) * 0.02;
    return { t: T0 + i * sec, o, h: Math.max(o, c) + 0.6, l: Math.min(o, c) - 0.6, c, v: 1000 + (i % 9) * 50 };
  });
const near = (a: number, b: number, e = 1e-9) => assert.ok(Math.abs(a - b) < e, `${a} is not ${b}`);

test("zooming keeps the bar under the pointer; views never lose the bars", () => {
  const v = { from: 100, to: 200 };
  const z = S.zoomView(v, 0.5, 0.25, 400);
  near(z.from + (z.to - z.from) * 0.25, 125);
  for (const by of [-1e6, 1e6, 37.5]) {
    const p = S.panView(v, by, 400);
    near(p.to - p.from, 100);
    assert.ok(p.from <= 395 && p.to >= 5);
  }
  for (const n of [0, 1, 3, 400]) for (const f of [1e-9, 1e9]) {
    const w = S.zoomView(v, f, 0.5, n);
    assert.ok(Number.isFinite(w.from) && w.to - w.from >= 8 && w.to - w.from <= Math.max(60, n * 1.25 + 10));
  }
  const o = S.openingView(3, 900);
  assert.ok(o.from < 0 && o.to > 3);
});

test("new bars and dropped bars don't move what you're reading", () => {
  const t = make(50).map((b) => b.t);
  assert.deepEqual(S.carryView({ from: 5, to: 20 }, t.slice(0, 40), t.slice(0, 41)), { from: 5, to: 20 }, "history stays put");
  assert.deepEqual(S.carryView({ from: 5, to: 20 }, t.slice(0, 40), t.slice(1, 41)), { from: 4, to: 19 }, "the oldest bar dropped off");
  assert.deepEqual(S.carryView({ from: 20, to: 44 }, t.slice(0, 40), t.slice(0, 41)), { from: 21, to: 45 }, "the live edge follows");
});

test("prices and heights convert both ways, plain and percent", () => {
  for (const log of [false, true]) {
    const s = { lo: 50, hi: 200, top: 10, height: 300, log };
    near(S.yOf(s, 200), 10);
    near(S.yOf(s, 50), 310);
    for (const p of [55, 100, 199]) near(S.valueAt(s, S.yOf(s, p)), p, 1e-6);
  }
  near(S.yOf({ lo: 50, hi: 200, top: 0, height: 100, log: true }, 100), 50);
  assert.deepEqual(S.niceTicks(0, 10, 5), [0, 2, 4, 6, 8, 10]);
  assert.deepEqual(S.niceTicks(5, 5, 5), []);
  assert.ok(S.niceTicks(1233.4, 1287.9, 7).every((x) => x >= 1233.4 && x <= 1287.9));
});

test("labels never overlap", () => {
  const ys = S.spread([50, 51, 52, 300, 299, -20], 16, 0, 310);
  const sorted = [...ys].sort((a, b) => a - b);
  for (let i = 1; i < sorted.length; i++) assert.ok(sorted[i]! - sorted[i - 1]! >= 16 - 1e-9);
  assert.ok(sorted[0]! >= 8 && sorted.at(-1)! <= 302);
  assert.ok(ys[0]! < ys[1]! && ys[1]! < ys[2]!);
});

test("dates: big steps win, spacing holds, Indian time", () => {
  const t = make(800).map((b) => b.t);
  const out = S.timeTicks(t, 30);
  for (let i = 1; i < out.length; i++) assert.ok(out[i]!.i - out[i - 1]!.i >= 30);
  assert.ok(out.some((x) => x.w === 4 && S.tickLabel(t[x.i]!, 4) === "2025"));
  assert.equal(S.tickLabel(Date.UTC(2026, 11, 29, 3, 45) / 1000, 0), "09:15");
  assert.equal(S.fullLabel(Date.UTC(2026, 11, 28, 20) / 1000, false), "29 Dec 2026");
});

test("times map to places and back, before and after the bars too", () => {
  const t = [0, DAY, 4 * DAY];
  for (const x of [-2 * DAY, 0, DAY / 2, 2.5 * DAY, 9 * DAY]) near(S.timeAt(t, S.indexOf(t, x)), x, 1e-6);
  assert.deepEqual(S.measure({ t: 0, p: 100 }, { t: 4 * DAY, p: 90 }, t, DAY), { change: -10, pct: -9.999999999999998, bars: 2, days: 4 });
});

test("damaged saved drawings are dropped", () => {
  const ok = { id: "a", kind: "line", a: { t: 1, p: 2 }, b: { t: 3, p: 4 } };
  assert.deepEqual(S.readShapes(JSON.stringify([ok, { id: 1 }, null, { ...ok, a: { t: null, p: 1 } }, { ...ok, kind: "x" }])), [ok]);
  for (const raw of [null, "{", "5", "{}"]) assert.deepEqual(S.readShapes(raw), []);
});

const input = (bars: ReturnType<typeof make>, tools = TOOLS.map((t) => t.id)) => ({ bars, tfSec: DAY, look: "candles" as const, log: false, tools, last: bars.at(-1)?.c ?? null });
test("every tool lands on its own bar, and strips are numbered in order", () => {
  const bars = make(400);
  const m = M.buildModel(input(bars));
  assert.ok(m.times.length > 400, "the Ichimoku cloud reaches ahead");
  for (const t of m.traces) assert.equal(t.v.length >= 400, true);
  const e = m.traces.find((t) => t.color === "#7FA7FF" && !t.pane)!;
  assert.ok(Math.abs(e.v[399]! - bars[399]!.c) < 30);
  assert.ok(m.traces.every((t) => t.pane <= m.strips.length));
  for (let p = 1; p <= m.strips.length; p++) assert.ok(m.traces.some((t) => t.pane === p), m.strips[p - 1]);
  assert.doesNotThrow(() => M.buildModel(input([])));
  assert.doesNotThrow(() => M.buildModel(input(make(1))));
});

test("the ribbon never repaints the past", () => {
  const bars = make(400);
  const all = M.trendRibbon(bars);
  for (const cut of [60, 133, 290]) assert.deepEqual([...M.trendRibbon(bars.slice(0, cut))], [...all.slice(0, cut)]);
  assert.ok(all.includes(1) && all.includes(-1) && all.slice(0, 49).every((x) => x === 0));
});

test("a bar in plain words, true to the numbers", () => {
  const b = Array.from({ length: 80 }, (_, i) => ({ t: T0 + i * DAY, o: 100, h: 101, l: 99, c: 100 + (i % 2) * 0.3, v: 1000 }));
  b.push({ t: T0 + 80 * DAY, o: 100, h: 106, l: 100, c: 105.3, v: 2500 });
  assert.equal(M.explainBar(b, 80, "days"), "Up 5.0% on 2.5 times the usual volume. The biggest rise on this chart.");
  assert.equal(M.explainBar(b, 80, "days", true), "Up 5.0% so far. The biggest rise on this chart.");
  assert.equal(M.explainBar(b, 0, "days"), "");
  assert.match(M.explainBar(b, 40, "days"), /^Down 0\.3% on normal volume\./);
});

test("practice only uses prices over 90 days old, with room to see what followed", () => {
  const bars = make(400);
  const now = bars[399]!.t;
  const spots = M.guessSpots(bars, now);
  assert.ok(spots.length > 50);
  for (const i of spots) assert.ok(i >= 60 && bars[i + M.GUESS_AHEAD]!.t < now - 90 * DAY);
  assert.deepEqual(M.guessSpots(bars.slice(0, 50), now), []);
});

test("fast enough to follow every price: all tools on 400 bars", () => {
  const bars = make(400);
  M.buildModel(input(bars));
  const t = performance.now();
  for (let i = 0; i < 20; i++) M.buildModel(input(bars));
  const ms = (performance.now() - t) / 20;
  assert.ok(ms < 30, `${ms.toFixed(1)} ms`);
});

test("a live price moves the last bar, opens the next one, and adds nothing after the close", () => {
  const at = (h: number, m: number) => Date.UTC(2026, 11, 29, h, m) / 1000 - 19_800;
  const bar = { t: at(15, 0), o: 10, h: 11, l: 9, c: 10, v: 5 };
  assert.deepEqual(M.withPrice([bar], 12, at(15, 7), 900), [{ ...bar, h: 12, c: 12 }]);
  assert.deepEqual(M.withPrice([bar], 12, at(15, 16), 900)[1], { t: at(15, 15), o: 12, h: 12, l: 12, c: 12, v: 0 });
  for (const t of [at(15, 30), at(15, 59), at(20, 0), at(33, 8)]) assert.deepEqual(M.withPrice([bar], 12, t, 900), [bar]);
  assert.deepEqual(M.withPrice([bar], NaN, at(15, 7), 900), [bar]);
  assert.equal(M.withPrice([{ ...bar, t: at(0, 0) }], 12, at(15, 59), 86_400).length, 1);
});

test("hourly bars: volume is judged by the time of day, and the live price opens the right bar", () => {
  const open = Date.UTC(2026, 11, 1, 3, 45) / 1000;
  const bars = Array.from({ length: 12 }, (_, d) => Array.from({ length: 7 }, (_, h) => ({ t: open + d * DAY + h * 3600, o: 100, h: 101, l: 99, c: 100, v: h === 6 ? 25 : 100 }))).flat();
  assert.match(M.explainBar(bars, bars.length - 1, "bars"), /on normal volume/, "the last hour is 15 minutes long every day");
  assert.match(M.explainBar([...bars.slice(0, -1), { ...bars.at(-1)!, v: 100 }], bars.length - 1, "bars"), /4\.0 times the usual/);
  const next = open + 12 * DAY;
  assert.equal(M.withPrice(bars, 105, next + 60, 3600).at(-1)!.t, next, "a new day starts at 9:15");
  assert.equal(M.withPrice(bars, 105, next - 60, 3600).length, bars.length, "not before it");
  const four = bars.filter((b) => [0, 4].includes(((b.t - open) % DAY) / 3600));
  assert.equal(M.withPrice(four, 105, next + 5 * 3600, 14_400).at(-1)!.t, next + 4 * 3600, "13:15");
});
