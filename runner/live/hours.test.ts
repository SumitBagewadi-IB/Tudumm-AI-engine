import "../lib/register.ts";
import { test } from "node:test";
import assert from "node:assert/strict";
import type { CandleRow } from "../../worker/src/market/types.ts";
const { toHours, hourStart } = await import("../../worker/src/market/bars.ts");
const H = await import("./hours.ts");

const at = (s: string) => Date.parse(`${s}+05:30`);
const day = (d: string, base = 100): CandleRow[] =>
  Array.from({ length: 25 }, (_, i) => ({ symbol: "SBIN", tf: "15m" as const, t: at(`${d}T09:15:00`) / 1000 + i * 900, o: base + i, h: base + i + 2, l: base + i - 1, c: base + i + 1, v: 10 }));
const clock = (t: number) => new Date(t * 1000 + 330 * 60_000).toISOString().slice(11, 16);

test("hours count from the 9:15 open; nothing is lost or counted twice", () => {
  const q = day("2026-12-29");
  const one = toHours(q, 1);
  assert.deepEqual(one.map((b) => clock(b.t)), ["09:15", "10:15", "11:15", "12:15", "13:15", "14:15", "15:15"]);
  assert.deepEqual(one[0], { t: q[0]!.t, o: 100, h: 105, l: 99, c: 104, v: 40 });
  assert.equal(one[6]!.v, 10, "the last hour is 15 minutes");
  const four = toHours(q, 4);
  assert.deepEqual(four.map((b) => clock(b.t)), ["09:15", "13:15"]);
  assert.deepEqual(toHours(one, 4), four, "the same from hours as from quarters");
  assert.equal(four.reduce((s, b) => s + b.v, 0), 250);
  assert.equal(toHours([...q, ...day("2026-12-30")], 4).length, 4, "days never run together");
  assert.equal(hourStart(q[24]!.t, 4), q[16]!.t);
});

test("only days that have finished are asked for, skipping weekends and holidays", () => {
  assert.equal(H.lastFullDay(at("2026-12-30T15:44:00")), "2026-12-29");
  assert.equal(H.lastFullDay(at("2026-12-30T15:45:00")), "2026-12-30");
  assert.equal(H.lastFullDay(at("2027-01-03T12:00:00")), "2027-01-01", "Sunday");
  assert.equal(H.lastFullDay(at("2027-01-26T20:00:00")), "2027-01-25", "Republic Day");
});

const run = (o: Partial<Parameters<typeof H.hourHistory>[0]> & { state: import("./hours.ts").HourState }) => {
  const sent: CandleRow[] = [];
  let state = o.state;
  return H.hourHistory({ symbols: ["SBIN"], now: () => at("2026-12-30T18:00:00"), bars15: async (_s, from) => day(from), send: async (r) => void sent.push(...r), save: (s) => (state = s), pauseMs: 0, ...o }).then((r) => ({ r, sent, state: () => state }));
};

test("history is filled a stretch at a time, new days first, and then stops asking", async () => {
  let state: import("./hours.ts").HourState = { days: {} };
  for (let i = 0; i < 4; i++) state = (await run({ state })).state();
  assert.deepEqual(state.days.SBIN, { from: "2026-07-03", to: "2026-12-30" });
  assert.deepEqual(H.hourJobs(state, ["SBIN"], at("2026-12-30T19:00:00")), [], "nothing left tonight");
  const next = H.hourJobs({ days: { SBIN: { from: "2026-11-01", to: "2026-12-30" }, TCS: { from: "2026-11-01", to: "2026-12-29" } } }, ["SBIN", "TCS", "INFY"], at("2026-12-31T18:00:00"));
  assert.deepEqual(next.slice(0, 2).map((j) => [j.symbol, j.from, j.older]), [["SBIN", "2026-12-31", false], ["TCS", "2026-12-30", false]]);
});

test("a failed push or an empty answer never marks a day as stored", async () => {
  const had = { days: { SBIN: { from: "2026-07-01", to: "2026-12-29" } } };
  const down = await run({ state: had, send: async () => { throw new Error("down"); } });
  assert.equal(down.r.failed, 1);
  assert.deepEqual(down.state(), had);
  const empty = await run({ state: had, bars15: async () => [] });
  assert.equal(empty.r.failed, 1, "today's bars aren't there yet");
  assert.deepEqual(empty.state(), had);
});

test("a short answer is continued from where it starts; the daily allowance holds", async () => {
  const cut = await run({ state: { days: {} }, bars15: async () => day("2026-12-20") });
  assert.equal(cut.state().days.SBIN!.from, "2026-12-20");
  const end = await run({ state: { days: { SBIN: { from: "2026-11-16", to: "2026-12-30" } } }, bars15: async () => [] });
  assert.deepEqual(H.hourJobs(end.state(), ["SBIN"], at("2026-12-30T19:00:00")), [], "the broker has nothing older");
  const spent = { days: { SBIN: { from: "2026-11-16", to: "2026-12-29" } }, spentDay: "2026-12-30", spent: H.HOUR_ROWS_PER_DAY };
  const r = await run({ state: spent });
  assert.equal(r.state().days.SBIN!.to, "2026-12-30", "today is always stored");
  assert.equal(r.state().days.SBIN!.from, "2026-11-16", "older days wait for tomorrow");
});
