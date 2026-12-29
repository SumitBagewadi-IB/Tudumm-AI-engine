import "../../runner/lib/register.ts";
import { test } from "node:test";
import assert from "node:assert/strict";
const { mood } = await import("../src/engine/mood.ts");
const sig = (o: object) => ({ id: "x", symbol: "X", status: "sit_out", regime: "range", issuedMinutesAgo: 0, invalidation: null, thesis: "", layers: {}, ...o }) as any;
const L = (price: any, flow: any, derivatives: any, fundamentals: any, context: any) => ({ price, flow, derivatives, fundamentals, context });

test("scores toward a short read as bear, and toward a long as bull", () => {
  const bear = mood(sig({ sitOutReason: "needs_analyst", candidate: "SHORT", layers: L(89, 50, 18, null, -25) }));
  assert.equal(bear.side, "bear");
  assert.ok(bear.score < 0);
  assert.equal(bear.why, "Trend, volume and F&O point down, but the market points up.");
  const bull = mood(sig({ sitOutReason: "needs_analyst", candidate: "LONG", layers: L(100, 48, 60, null, 25) }));
  assert.equal(bull.label, "Strong bull");
  const call = mood(sig({ status: "active", direction: "SHORT", layers: L(92, 29, 25, null, -35) }));
  assert.equal(call.side, "bear");
});
test("mixed data is neutral, whatever the trend says", () => {
  assert.equal(mood(sig({ sitOutReason: "insufficient_agreement", candidate: "LONG", layers: L(48, -44, -69, null, 25) })).side, "neutral");
});
test("no price trend stays neutral even when volume is strong", () => {
  const m = mood(sig({ sitOutReason: "no_trend", lean: "LONG", layers: L(29, 65, 60, null, -25) }));
  assert.equal(m.side, "neutral");
  assert.match(m.why, /no clear trend/);
  assert.equal(mood(sig({ sitOutReason: "no_trend", layers: L(29, 65, 60, null, -25) })).side, "neutral", "older answers without a lean");
});
test("old or missing data never gets a reading", () => {
  for (const r of ["stale_data", "no_data", "insufficient_history"]) {
    const m = mood(sig({ sitOutReason: r, candidate: "LONG", layers: L(90, 90, 90, 90, 90) }));
    assert.equal(m.side, null, r);
    assert.equal(m.score, 0);
    assert.ok(m.checks.every((c: any) => c.way === "none"));
  }
  assert.equal(mood(sig({ status: "active", direction: "LONG", layers: L(null, null, null, null, null) })).side, null);
});
test("a slowing trend still knows its direction", () => {
  assert.equal(mood(sig({ sitOutReason: "momentum_conflict", thesis: "The trend points down but momentum disagrees", layers: L(60, 30, 20, null, 5) })).side, "bear");
});
