import test from "node:test";
import assert from "node:assert/strict";
import { pace, segmentPace } from "../src/engine/sessions.ts";

const at = (s: string) => Date.parse(`${s}:00+05:30`);

test("prices refresh every 5 seconds while NSE trades, every 20 around it, and once a minute otherwise", () => {
  for (const t of ["2026-12-30T09:15", "2026-12-30T12:00", "2026-12-30T15:30"]) assert.equal(pace(5_000, at(t)), 5_000, t);
  for (const t of ["2026-12-30T08:56", "2026-12-30T15:31", "2026-12-30T15:44"]) assert.equal(pace(5_000, at(t)), 20_000, t);
  assert.equal(pace(5_000, at("2026-12-30T09:14") + 52_000), 8_000, "never past the open");
  for (const t of ["2026-12-30T08:00", "2026-12-30T15:45", "2027-01-02T11:00", "2027-01-26T11:00"]) assert.equal(pace(5_000, at(t)), 60_000, t);
  assert.equal(pace(300_000, at("2026-12-30T20:00")), 300_000, "never faster than asked");
});

test("Segments keep up with commodities in the evening and on NSE holidays", () => {
  assert.equal(segmentPace(5_000, at("2026-12-30T11:00")), 5_000);
  assert.equal(segmentPace(5_000, at("2026-12-30T21:00")), 15_000);
  assert.equal(segmentPace(5_000, at("2027-01-26T18:00")), 15_000);
  assert.equal(segmentPace(5_000, at("2026-12-31T02:00")), 60_000);
  assert.equal(segmentPace(5_000, at("2027-01-02T11:00")), 60_000);
});
