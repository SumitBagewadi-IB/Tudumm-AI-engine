import "../lib/register.ts";
import { test } from "node:test";
import assert from "node:assert/strict";
import type { AllRow, MarketDay } from "../lib/scan.ts";

const { buildPages } = await import("../lib/pages.ts");
const { snapshotChunks } = await import("../lib/sink.ts");
const { LIST_IDS, SHARDS, shardOf } = await import("../../worker/src/site/data.ts");

/** 60 made-up shares; S0 climbs every day, S1 falls every day, S2 moves exactly like S3, the rest wander. */
function market(n: number, tweak?: (d: MarketDay, t: number) => void): MarketDay[] {
  const close = Array.from({ length: 60 }, () => 100);
  return Array.from({ length: n }, (_, t) => {
    const date = new Date(Date.UTC(2025, 0, 1) + t * 86_400_000).toISOString().slice(0, 10);
    const d: MarketDay = {
      date,
      rows: close.map((prev, s): AllRow => {
        const k = s === 3 ? 2 : s;
        const step = s === 0 ? 0.004 : s === 1 ? -0.004 : Math.sin((t + 1) * (k + 1) * 1.7) * 0.01;
        const c = (close[s] = prev * (1 + step));
        return [`S${s}`, prev, Math.max(prev, c) * 1.002, Math.min(prev, c) * 0.998, c, prev, 1e6, s === 59 ? 1e6 : 1e8, 900, `Share ${s}`, s === 58 ? "INF1" : `INE${s}`];
      }),
    };
    tweak?.(d, t);
    return d;
  });
}
const shareOf = (p: ReturnType<typeof buildPages>, s: string) => p.shards[shardOf(s)]!.rows.find((r) => r.symbol === s)!;

test("pages: one entry per company share, in the row the site will look in", () => {
  const p = buildPages(market(300));
  assert.equal(p.shards.length, SHARDS);
  assert.equal(p.shards.reduce((a, s) => a + s.rows.length, 0), 59, "the fund is left out");
  assert.equal(p.index.rows.length, 58, "the thinly traded share has no full page");
  assert.equal(shareOf(p, "S59").full, false);
  const s = shareOf(p, "S0");
  assert.ok(s.full && s.c > s.avg[0]! && s.avg[0]! > s.avg[1]! && s.avg[1]! > s.avg[2]!);
  assert.equal(s.high[1], "2025-10-27");
  assert.ok(Math.abs(s.returns[0]! - (1.004 ** 5 - 1) * 100) < 0.1 && Math.abs(s.returns[4]! - (1.004 ** 250 - 1) * 100) < 0.1);
  assert.equal(s.days[0]![0], "2025-10-27");
  assert.equal(s.weekly.at(-1), s.c);
  assert.equal(s.weekly.length, 51);
  assert.equal(shareOf(p, "S2").like[0]![0], "S3");
});

test("pages: lists hold what their names say", () => {
  const { lists, from } = buildPages(market(300)).lists;
  assert.equal(from, 58);
  for (const id of LIST_IDS) assert.ok(lists[id].rows.length <= 50 && lists[id].total >= lists[id].rows.length, id);
  assert.ok(lists["top-gainers"].rows.every((r, i, a) => r[3] > 0 && (i === 0 || a[i - 1]![3] >= r[3])));
  assert.ok(lists["top-losers"].rows.every((r) => r[3] < 0));
  assert.ok(lists["52-week-high"].rows.some((r) => r[0] === "S0") && !lists["52-week-high"].rows.some((r) => r[0] === "S1"));
  assert.ok(lists["52-week-low"].rows.some((r) => r[0] === "S1"));
  assert.ok(lists["falling-trend"].rows.some((r) => r[0] === "S1") && !lists["falling-trend"].rows.some((r) => r[0] === "S0"));
});

test("pages: a split is not a loss, and an unexplained jump cuts the history short", () => {
  const split = market(300, (d, t) => t >= 280 && d.rows.forEach((r) => r[0] === "S0" && [1, 2, 3, 4, 5].forEach((k) => ((r[k] as number) /= 10))));
  const plain = shareOf(buildPages(market(300)), "S0");
  const s = shareOf(buildPages(split), "S0");
  assert.ok(Math.abs(s.returns[4]! - plain.returns[4]!) < 0.5);
  const demerged = market(300, (d, t) => t >= 280 && d.rows.forEach((r) => r[0] === "S0" && [1, 2, 3, 4, 5].forEach((k) => ((r[k] as number) *= 0.59))));
  const x = shareOf(buildPages(demerged), "S0");
  assert.deepEqual(x.returns.slice(1), [null, null, null, null]);
  assert.ok(x.returns[0]! > 0 && x.span === 20 && x.avg[2] === null && !x.full);
});

test("pages: a day's summary doesn't change when later days arrive", () => {
  const all = market(300);
  const later = buildPages(all).days;
  const then = buildPages(all.slice(0, 298)).days.at(-1)!;
  assert.equal(later.length, 5);
  assert.deepEqual(later.find((d) => d.date === then.date), then);
  const d = later.at(-1)!;
  assert.equal(d.up + d.down + d.flat, 59);
  assert.equal(d.prev, later.at(-2)!.date);
  const withIndex = buildPages(all, new Map([[d.date, [["NIFTY", 25000, 0.4]]]])).days.at(-1)!;
  assert.deepEqual(withIndex.indices, [["NIFTY", 25000, 0.4]]);
});

test("posting: requests stay small however big the rows are", () => {
  const row = (n: number) => ({ key: `page:shares:${n}`, json: "x".repeat(200_000), asOf: "", source: "nse-archives" as const });
  const parts = snapshotChunks(Array.from({ length: 7 }, (_, n) => row(n)));
  assert.deepEqual(parts.map((p) => p.length), [2, 2, 2, 1]);
  assert.deepEqual(snapshotChunks(Array.from({ length: 9 }, (_, n) => ({ ...row(n), json: 1 }))).map((p) => p.length), [8, 1]);
  assert.deepEqual(snapshotChunks([]), []);
});
