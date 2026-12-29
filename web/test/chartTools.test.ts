import "../../runner/lib/register.ts";
import { test } from "node:test";
import assert from "node:assert/strict";
const T = await import("../src/engine/chartTools.ts");
const { adx, bollinger, ichimoku, obv, stochastic } = await import("../src/engine/ta.ts");

const DAY = 86_400;
const T0 = Date.UTC(2025, 0, 6, 10) / 1000; // a Monday
/** Weekday bars that climb, dip and climb again, with one gap. */
function make(n = 320) {
  const out = [];
  let c = 100;
  for (let t = T0; out.length < n; t += DAY) {
    if ([0, 6].includes(new Date(t * 1000).getUTCDay())) continue;
    const i = out.length;
    const o = i === 200 || i === 318 ? c * 1.04 : c;
    c = o * (1 + Math.sin(i / 9) * 0.012 + 0.001);
    out.push({ t, o, h: Math.max(o, c) * 1.004, l: Math.min(o, c) * 0.996, c, v: 1000 + (i % 7) * 100 });
  }
  return out;
}
const bars = make();
const extra = { tfSec: DAY, bench: { symbol: "NIFTY", bars: bars.map((b) => ({ ...b, c: 50 })) }, oi: { callWall: 200, putWall: 90, maxPain: 120, ivAtm: 20, dte: 30 }, calls: [{ direction: "LONG" as const, issuedAt: new Date((bars[300]!.t + 3600) * 1000).toISOString(), closedAt: new Date(bars[310]!.t * 1000).toISOString(), r: 1.5 }] };

test("every tool draws something, in time order, with real numbers", () => {
  const drawnByChart = new Set(["ribbon", "ema", "vwap", "profile", "levels"]);
  for (const t of T.TOOLS) {
    const d = T.draw(t.id, bars, extra);
    const n = d.lines.reduce((a, l) => a + l.points.length, 0) + d.levels.length + d.marks.length;
    if (!drawnByChart.has(t.id)) assert.ok(n > 0, `${t.id} drew nothing`);
    for (const l of d.lines) for (const [i, p] of l.points.entries()) assert.ok(Number.isFinite(p.v) && (i === 0 || p.t > l.points[i - 1]!.t), t.id);
    for (const l of d.levels) assert.ok(Number.isFinite(l.price), t.id);
    assert.deepEqual(T.draw(t.id, [], extra).lines, [], `${t.id} with no bars`);
    assert.doesNotThrow(() => T.draw(t.id, bars.slice(0, 5), { tfSec: DAY }), t.id);
  }
});

test("past values never change when later bars arrive", () => {
  for (const id of ["supertrend", "bollinger", "donchian", "crosses", "rsi", "macd", "stoch", "adx", "obv", "ichimoku", "squeeze", "weekly", "patterns"] as const) {
    const cut = bars[269]!.t;
    const pick = (d: ReturnType<typeof T.draw>) => JSON.stringify([d.lines.map((l) => l.points.filter((p) => p.t <= cut && p.t > bars[200]!.t)), d.marks.filter((m) => m.t <= cut && m.t > bars[200]!.t)]);
    assert.equal(pick(T.draw(id, bars.slice(0, 270), extra)), pick(T.draw(id, bars, extra)), id);
  }
});

test("indicator values match hand-worked ones", () => {
  const b = bollinger([1, 2, 3, 4, 5], 5, 2)[4]!;
  assert.equal(b.mid, 3);
  assert.ok(Math.abs((b.up as number) - (3 + 2 * Math.SQRT2)) < 1e-9);
  const k = (h: number, l: number, c: number, v = 1) => ({ t: 0, o: l, h, l, c, v });
  assert.deepEqual(obv([k(2, 1, 1, 5), k(3, 1, 2, 7), k(3, 1, 1, 4), k(3, 1, 1, 9)]), [0, 7, 3, 3]);
  assert.equal(stochastic([k(10, 0, 0), k(10, 0, 5), k(10, 0, 10)], 1, 1)[1]!.k, 50);
  const up = Array.from({ length: 60 }, (_, i) => k(i + 2, i, i + 1));
  assert.ok(Math.abs((adx(up)[59]!.adx as number) - 100) < 1e-6, "a move that never turns is the strongest trend");
  assert.equal(ichimoku(bars, T.futureTimes(bars.at(-1)!.t, DAY, 26)).cloud.at(-1)!.t, T.futureTimes(bars.at(-1)!.t, DAY, 26)[25]);
});

test("gaps, expected move, strength and previous day", () => {
  assert.ok(T.openGaps(bars.slice(195, 203)).some((g) => g.t === bars[200]!.t));
  const g = T.openGaps(bars.slice(195, 203))[0]!;
  assert.equal(T.openGaps([...bars.slice(195, 203), { t: bars[203]!.t, o: 1, h: g.hi, l: 1, c: 1, v: 1 }]).filter((x) => x.t === g.t).length, 0, "filled");
  assert.ok(Math.abs(T.expectedMove(1000, { ivAtm: 20, dte: 365 })! - 200) < 1e-9);
  assert.equal(T.expectedMove(1000, { ivAtm: 20, dte: 0 }), null);
  assert.ok(T.relativeStrength(bars, bars).every((x) => Math.abs((x as number) - 100) < 1e-9));
  const q = (d: number, h: number, c: number) => ({ t: T0 - 10 * 3600 + d * DAY + 4 * 3600, o: c, h, l: c - 1, c, v: 1 });
  assert.deepEqual(T.previousDay([q(0, 12, 10), q(1, 22, 20), q(2, 5, 4)], 900), { h: 22, l: 19, c: 20 });
  const w = T.weeklyTrend(bars);
  assert.equal(new Set(w.filter((p) => p.t >= bars[300]!.t && p.t < bars[305]!.t).map((p) => p.v)).size, 1, "one value a week, from the week before");
});

test("support and resistance need at least two turns", () => {
  const p = [100, 104, 108, 110, 107, 103, 100.2, 104, 107, 109.8, 106, 103, 100.1, 103, 106];
  const w = Array.from({ length: 60 }, (_, i) => p[i % 12]!).map((c, i) => ({ t: T0 + i * DAY, o: c, h: c + 1, l: c - 1, c, v: 1 }));
  const l = T.keyLevels(w);
  assert.ok(l.length >= 2 && l.every((x) => x.touches >= 2));
  assert.ok(l.some((x) => Math.abs(x.price - 111) < 1) && l.some((x) => Math.abs(x.price - 99) < 1));
});

test("each plan opens its own tools and everything below", () => {
  const n = (p: "free" | "pro" | "elite") => T.TOOLS.filter((t) => T.canUse(p, t)).length;
  assert.ok(n("free") >= 7 && n("pro") > n("free") && n("elite") === T.TOOLS.length);
  assert.ok(T.DEFAULT_TOOLS.every((id) => T.TOOL[id].plan === "free"));
});

test("the read-out says what it knows and flags thin samples", () => {
  const f = T.facts(bars, extra.bench, (v) => v.toFixed(2));
  assert.deepEqual(new Set(f.map((x) => x.plan)), new Set(["free", "pro", "elite"]));
  assert.ok(f.every((x) => x.value && x.note && !/NaN|undefined|Infinity/.test(x.value + x.note)));
  assert.match(f.find((x) => x.id === "history")!.note, /not a forecast|before in this data/);
  assert.deepEqual(T.facts(bars.slice(0, 20), null, String), []);
});

test("a short history leaves no missing dates between the last bar and the cloud", () => {
  const short = bars.slice(0, 57);
  const [, , a] = T.draw("ichimoku", short, extra).lines;
  const ahead = T.futureTimes(short.at(-1)!.t, DAY, 26);
  assert.deepEqual([...(a!.blanks ?? []), ...a!.points.map((p) => p.t)], ahead);
  assert.deepEqual(T.draw("ichimoku", bars, extra).lines[2]!.blanks, []);
});
