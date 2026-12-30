// Feed watchdog: alert decisions (down / still down every 30 min / recovered), the NSE-hours window,
// and the order guard's freshness rule. Run: node --test worker/test/watchdog.test.ts
import "../../runner/lib/register.ts";
import { test } from "node:test";
import assert from "node:assert/strict";
const W = await import("../src/market/watchdog.ts");

const IST = (h: number, m: number, day = 11) => Date.UTC(2026, 10, day, h, m) - 330 * 60000; // Wed 11 Nov 2026

test("india check window: 09:18-15:30 IST on weekdays only", () => {
  assert.equal(W.indiaCheckDue(IST(9, 17)), false); // open-time grace
  assert.equal(W.indiaCheckDue(IST(9, 18)), true);
  assert.equal(W.indiaCheckDue(IST(15, 29)), true);
  assert.equal(W.indiaCheckDue(IST(15, 30)), false);
  assert.equal(W.indiaCheckDue(IST(11, 0, 14)), false); // Saturday
});

test("decide: first sight ok -> no alert; ok -> down alerts once; repeats every 30 min; recovery alerts", () => {
  let r = W.decide(null, IST(10, 0), { india: 20 });
  assert.deepEqual(r.alerts, []);
  assert.equal(r.next.feeds.india?.ok, true);
  r = W.decide(r.next, IST(10, 1), { india: 400 });
  assert.deepEqual(r.alerts.map((a) => a.kind), ["down"]);
  r = W.decide(r.next, IST(10, 2), { india: 460 });
  assert.deepEqual(r.alerts, [], "no spam every minute");
  r = W.decide(r.next, IST(10, 31), { india: 2200 });
  assert.deepEqual(r.alerts.map((a) => a.kind), ["still_down"]);
  r = W.decide(r.next, IST(10, 32), { india: 3 });
  assert.deepEqual(r.alerts.map((a) => a.kind), ["recovered"]);
  assert.equal(r.next.feeds.india?.ok, true);
});

test("decide: no data at all counts as down; not checked keeps the state; the limit is 180 s", () => {
  const r1 = W.decide(null, IST(10, 0), { india: null });
  assert.deepEqual(r1.alerts.map((a) => a.kind), ["down"]);
  const r2 = W.decide(r1.next, IST(10, 5), {});
  assert.deepEqual([r2.alerts.length, r2.next.feeds.india?.ok], [0, false]);
  assert.equal(W.decide(null, IST(10, 0), { india: 180 }).next.feeds.india?.ok, true);
  assert.equal(W.decide(null, IST(10, 0), { india: 181 }).next.feeds.india?.ok, false);
});

test("order guard: needs a fresh 5paisa quote during the session; doesn't block outside it", () => {
  const now = IST(11, 0);
  const iso = (agoSec: number) => new Date(now - agoSec * 1000).toISOString();
  assert.equal(W.indiaQuoteProblem({ as_of: iso(30), source: "5paisa" }, now), null);
  assert.match(W.indiaQuoteProblem({ as_of: iso(300), source: "5paisa" }, now)?.reason ?? "", /5 min old/);
  assert.match(W.indiaQuoteProblem({ as_of: iso(5), source: "nse-archives" }, now)?.reason ?? "", /day-end price, not a live one/);
  assert.equal(W.indiaQuoteProblem(null, now)?.reason, "no live quote");
  assert.equal(W.indiaQuoteProblem(null, IST(20, 0)), null);
  assert.equal(W.indiaQuoteProblem(null, IST(11, 0, 15)), null); // Sunday
});

test("pushAlert: no topic or an unsafe topic -> not sent, never throws", async () => {
  assert.equal(await W.pushAlert({ NTFY_TOPIC: undefined }, "t", "b", "high", "warning"), false);
  assert.equal(await W.pushAlert({ NTFY_TOPIC: "short" }, "t", "b", "high", "warning"), false);
  assert.equal(await W.pushAlert({ NTFY_TOPIC: "../../etc/passwd-xxxxxxxxxx" }, "t", "b", "high", "warning"), false);
});

test("before the open: from 09:05 the feed must have signed in since 08:40 today, on trading days", () => {
  assert.deepEqual([IST(9, 4), IST(9, 5), IST(9, 14), IST(9, 15), IST(9, 5, 14)].map(W.readyCheckDue), [false, true, true, false, false]);
  assert.equal(W.readyAge(new Date(IST(8, 46)).toISOString(), IST(9, 5)), 0);
  assert.equal(W.readyAge(new Date(IST(15, 30, 10)).toISOString(), IST(9, 5)), null);
  assert.equal(W.readyAge(null, IST(9, 5)), null);
  assert.match(W.alertText("down", null, IST(9, 5)).title, /not ready for the 9:15 open/);
  assert.match(W.alertText("down", 400, IST(10, 1)).body, /7 minutes ago/);
});

test("the owner is emailed once when prices stop; an alert that didn't go out is tried again", async () => {
  const real = globalThis.fetch;
  let up = false;
  const mails: any[] = [];
  globalThis.fetch = (async (_u: string, init: RequestInit) => (up && mails.push(JSON.parse(String(init.body))), new Response("{}", { status: up ? 200 : 500 }))) as typeof fetch;
  let state: string | null = null;
  const db = {
    read: async () => [[{ india_as_of: new Date(IST(9, 30)).toISOString() }], state ? [{ json: state }] : [], [{ n: 0 }], []],
    write: async (l: any[]) => void (state = JSON.stringify(l).match(/\{\\"feeds.*?checkedAt\\":\\"[^"]*\\"\}/)?.[0].replaceAll('\\"', '"') ?? null),
  };
  const env = { ALERT_EMAIL: "o@example.com", EMAIL_FROM: "T <t@example.com>", RESEND_API_KEY: "k" } as any;
  try {
    await W.runWatchdog(env, db as any, IST(10, 0));
    assert.ok(state, "state saved");
    up = true;
    await W.runWatchdog(env, db as any, IST(10, 1));
    await W.runWatchdog(env, db as any, IST(10, 2));
    assert.deepEqual(mails.map((m) => m.subject), ["Tudumm: live prices are still stopped"]);
  } finally {
    globalThis.fetch = real;
  }
});
