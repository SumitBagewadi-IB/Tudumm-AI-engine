// Mood history, the evening alert and quiet hours, against the real migrations.
import "../../runner/lib/register.ts";
import { test } from "node:test";
import assert from "node:assert/strict";
import { makeD1 } from "./d1.mjs";
const { handleApi } = await import("../src/api/router.ts");
const { createSession } = await import("../src/lib/session.ts");
const { sendMoodChanges } = await import("../src/api/moodAlerts.ts");
const { pushNotes } = await import("../src/api/push.ts");
const { moodChanges, moodDays } = await import("../src/market/moods.ts");
const { d1Db } = await import("../src/market/store.ts");
const { daySide, dayOfBar } = await import("../src/engine/mood.ts");
const { mood } = await import("../../web/src/engine/mood.ts");

test("the server's reading always matches the one on the page", () => {
  let seed = 9;
  const r = () => (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 2 ** 32;
  const reasons = ["needs_analyst", "no_trend", "momentum_conflict", "insufficient_agreement", "stale_data", "insufficient_history", "no_data", "cooldown"];
  let n = 0;
  for (let i = 0; i < 4000; i++) {
    const layers = Object.fromEntries(["price", "flow", "derivatives", "fundamentals", "context"].map((k) => [k, r() < 0.25 ? null : Math.round(r() * 200 - 100)]));
    const dir = r() < 0.5 ? "LONG" : "SHORT";
    const trade = r() < 0.3;
    const reason = reasons[Math.floor(r() * reasons.length)];
    const day = daySide({ decision: trade ? "trade" : "sit_out", direction: trade ? dir : null, lean: dir, sitOutReason: trade ? null : reason, layers });
    const page = mood(trade ? { status: "active", direction: dir, layers, thesis: "" } : { status: "sit_out", lean: dir, candidate: null, sitOutReason: reason, layers, thesis: "" });
    assert.equal(day?.side ?? null, page.side);
    if (day) n++, assert.deepEqual([day.score, day.strong], [page.score || 0, page.strong]);
  }
  assert.ok(n > 1500);
  assert.equal(dayOfBar(Date.parse("2026-12-30T18:30:00Z") / 1000), "2026-12-31", "a bar starts at midnight in India");
});

async function setup() {
  const d1 = makeD1();
  const env = { DB: d1, SITE_URL: "https://tudumm.in", APP_ENV: "production" };
  const add = async (id) => {
    d1.raw.prepare("INSERT INTO users (id, email, email_verified, plan, plan_source, created_at) VALUES (?, ?, 1, 'free', 'default', ?)").run(id, `${id}@example.com`, new Date().toISOString());
    const s = await createSession(env, id, "web", "test");
    return async (method, body, path = "/api/v1/alert-prefs") => {
      const r = await handleApi(new Request(`https://tudumm.in${path}`, { method, headers: { cookie: `__Host-tdm_s=${s.token}`, origin: "https://tudumm.in", "content-type": "application/json" }, body: body ? JSON.stringify(body) : undefined }), env, { waitUntil() {}, passThroughOnException() {} });
      return { status: r.status, json: await r.json().catch(() => null) };
    };
  };
  const day = (symbol, d, side) => d1.raw.prepare("INSERT INTO mood_history (symbol, day, side, strong, score) VALUES (?, ?, ?, 0, 30)").run(symbol, d, side);
  const watch = (u, s) => d1.raw.prepare("INSERT INTO watchlist (user_id, symbol, added_at) VALUES (?, ?, ?)").run(u, s, new Date().toISOString());
  return { d1, env, add, day, watch, notes: () => d1.raw.prepare("SELECT user_id, title, body, link FROM notifications ORDER BY user_id").all() };
}

test("choices are kept, checked and private", async () => {
  const s = await setup();
  const [a, b] = [await s.add("a"), await s.add("b")];
  assert.deepEqual((await a("GET")).json, { mood: false, quiet: null });
  assert.deepEqual((await a("PUT", { mood: true })).json, { mood: true, quiet: null });
  assert.deepEqual((await a("PUT", { quiet: { from: 1320, to: 420 } })).json, { mood: true, quiet: { from: 1320, to: 420 } });
  assert.deepEqual((await b("GET")).json, { mood: false, quiet: null });
  for (const quiet of [{ from: 5, to: 5 }, { from: -1, to: 5 }, { from: 5, to: 1440 }, { from: 1.5, to: 9 }, { from: "x", to: 9 }, {}, 7]) assert.equal((await a("PUT", { quiet })).status, 400, JSON.stringify(quiet));
  assert.deepEqual((await a("PUT", { quiet: null })).json, { mood: true, quiet: null });
  assert.equal((await a("DELETE", { confirm: "DELETE" }, "/api/v1/me")).status, 200);
  assert.equal(s.d1.raw.prepare("SELECT COUNT(*) AS n FROM alert_prefs").get().n, 0);
});

test("one note an evening, only for changed stocks people watch, only if they asked", async () => {
  const s = await setup();
  const [a, b] = [await s.add("a"), await s.add("b"), await s.add("c")];
  await a("PUT", { mood: true }); await b("PUT", { mood: true });
  for (const [u, l] of [["a", ["SBIN", "TCS", "INFY"]], ["b", ["SBIN"]], ["c", ["SBIN"]]]) l.forEach((x) => s.watch(u, x));
  for (const [x, p, q] of [["SBIN", "neutral", "bull"], ["TCS", "bull", "bear"], ["INFY", "bull", "bull"], ["NIFTY", "bull", "bear"]]) s.day(x, "2026-12-30", p), s.day(x, "2026-12-31", q);
  const at = (t) => sendMoodChanges(s.env, new Date(`2026-12-31T${t}:00+05:30`));
  assert.equal(await at("19:45"), 0, "too early");
  assert.equal(await at("20:00"), 2);
  assert.equal(await at("20:15"), 0, "once a day");
  assert.equal(await sendMoodChanges(s.env, new Date("2027-01-01T20:00:00+05:30")), 0, "no prices that day");
  const n = s.notes();
  assert.deepEqual(n.map((x) => [x.user_id, x.title, x.link]), [["a", "2 of your stocks changed mood", "/app"], ["b", "SBIN is now Bull", "/app/i/SBIN"]]);
  assert.match(n[0].body, /SBIN: Neutral to Bull\. TCS: Bull to Bear\./);
  assert.doesNotMatch(n[0].body, /INFY|NIFTY/);
});

test("history: a stock's days and the latest changes", async () => {
  const s = await setup();
  s.day("SBIN", "2026-12-01", "bear"); s.day("SBIN", "2026-12-29", "bear"); s.day("SBIN", "2026-12-30", "bull"); s.day("TCS", "2026-12-30", "bull"); s.day("OLD", "2026-12-30", "bull");
  const now = Date.parse("2026-12-31T12:00:00Z");
  const db = d1Db(s.env.DB);
  assert.deepEqual((await moodChanges(db, now)).changes, [{ symbol: "SBIN", day: "2026-12-30", from: "bear", to: "bull", strong: false }]);
  assert.deepEqual((await moodDays(db, "SBIN", now)).days.map((x) => x[0]), ["2026-12-01", "2026-12-29", "2026-12-30"]);
});

test("nothing reaches a phone in quiet hours, also past midnight", async () => {
  const s = await setup();
  const a = await s.add("a");
  const { generateKeyPairSync, randomBytes } = await import("node:crypto");
  const k = generateKeyPairSync("ec", { namedCurve: "P-256" }).publicKey.export({ format: "jwk" });
  const sid = s.d1.raw.prepare("SELECT id FROM sessions").get().id;
  s.d1.raw.prepare("INSERT INTO push_subs (id, user_id, session_id, endpoint, p256dh, auth, created_at) VALUES ('p', 'a', ?, 'https://fcm.googleapis.com/x', ?, ?, ?)").run(sid, Buffer.concat([Buffer.from([4]), Buffer.from(k.x, "base64url"), Buffer.from(k.y, "base64url")]).toString("base64url"), randomBytes(16).toString("base64url"), new Date().toISOString());
  s.env.VAPID_PRIVATE_KEY = JSON.stringify(generateKeyPairSync("ec", { namedCurve: "P-256" }).privateKey.export({ format: "jwk" }));
  const real = globalThis.fetch;
  let sent = 0;
  globalThis.fetch = async () => (sent++, new Response(null, { status: 201 }));
  try {
    const m = Math.floor(((Date.now() / 1000 + 19800) % 86400) / 60);
    const go = async (from, to) => { sent = 0; const r = await a("PUT", { quiet: from === null ? null : { from: (from + 1440) % 1440, to: (to + 1440) % 1440 } }); assert.equal(r.status, 200); await pushNotes(s.env, [{ u: "a", k: "price_alert", t: "T", b: "B", l: "/", d: "d" }]); return sent; };
    assert.equal(await go(null), 1, "no quiet hours");
    assert.equal(await go(m - 5, m + 5), 0, "inside");
    assert.equal(await go(m + 5, m + 60), 1, "outside");
    assert.equal(await go(m + 60, m + 30), 0, "all but half an hour, over midnight");
    assert.equal(await go(m + 5, m - 5), 1, "just outside, over midnight");
  } finally {
    globalThis.fetch = real;
  }
});
