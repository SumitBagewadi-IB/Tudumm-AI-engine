// Practice portfolio, against the real migrations, with the clock moved by hand.
import { test, mock } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { makeD1 } from "./d1.mjs";
const { handleApi } = await import("../src/api/router.ts");
const { createSession } = await import("../src/lib/session.ts");
const { dueDay, settlePractice } = await import("../src/api/practice.ts");

const ist = (s) => Date.parse(`${s}+05:30`);
const MON = ist("2027-01-04T11:00:00"); // a trading Monday, market open
const setNow = (ms) => mock.timers.setTime(ms);
mock.timers.enable({ apis: ["Date"], now: MON });

async function setup(now = MON) {
  setNow(now);
  const d1 = makeD1();
  const env = { DB: d1, SITE_URL: "https://tudumm.in", APP_ENV: "production" };
  const put = (key, json, asOf) => d1.raw.prepare("INSERT INTO snapshots (key, json, as_of, source, updated_at) VALUES (?, ?, ?, 'x', 'x') ON CONFLICT (key) DO UPDATE SET json = excluded.json, as_of = excluded.as_of").run(key, JSON.stringify(json), asOf);
  const live = (px, at = Date.now()) => put("live:prices", { at: new Date(at).toISOString(), q: Object.fromEntries(Object.entries(px).map(([s, p]) => [s, { p, c: 1, a: Math.floor(at / 1000) }])) }, new Date(at).toISOString());
  const closes = (date, px) => put("search:shares", { date, rows: Object.entries(px).map(([s, p]) => [s, `${s} Ltd`, p, 0.5, 1]) }, `${date}T10:00:00.000Z`);
  closes("2027-01-01", { SBIN: 800, THIN: 50, "M&M": 3000 });
  live({ SBIN: 810 });
  const send = async (cookie, method, path, body) => {
    const r = await handleApi(new Request(`https://tudumm.in/api/v1/practice${path}`, { method, headers: { ...(cookie ? { cookie } : {}), origin: "https://tudumm.in", "content-type": "application/json", "cf-connecting-ip": "203.0.113.9" }, body: body ? JSON.stringify(body) : undefined }), env, { waitUntil() {}, passThroughOnException() {} });
    return { status: r.status, json: await r.json().catch(() => null) };
  };
  const user = async (id, cash = 100_000) => {
    d1.raw.prepare("INSERT INTO users (id, email, email_verified, plan, plan_source, created_at) VALUES (?, ?, 1, 'free', 'default', ?)").run(id, `${id}@example.com`, new Date().toISOString());
    const s = await createSession(env, id, "web", "test");
    const u = (...a) => send(`__Host-tdm_s=${s.token}`, ...a);
    if (cash) assert.equal((await u("POST", "/start", { cash })).status, 200);
    return u;
  };
  const notes = () => d1.raw.prepare("SELECT title, body FROM notifications ORDER BY created_at, rowid").all();
  return { env, d1, live, closes, user, send, notes, settle: () => settlePractice(env, Date.now()) };
}
const only = (r) => (assert.equal(r.status, 200, JSON.stringify(r.json)), assert.equal(r.json.trades.length, 1), r.json.trades[0]);

test("a followed share is bought at once at the live price, whatever the browser says", async () => {
  const s = await setup();
  const u = await s.user("u1");
  const id = randomUUID();
  const r = await u("PUT", `/${id}`, { symbol: "SBIN", qty: 10, stop: 780, buy: 1, price: 1, reason: "Trend" });
  const t = only(r);
  assert.deepEqual([t.state, t.buy, t.boughtOn, t.paid, t.stop, t.reason], ["open", 810, "2027-01-04", 8100, 780, "Trend"]);
  assert.ok(t.charges > 8 && t.charges < 11, String(t.charges)); // 0.1% and stamp duty
  assert.equal(r.json.account.cash, Math.round((100_000 - 8100 - t.charges) * 100) / 100);
  const again = await u("PUT", `/${id}`, { symbol: "SBIN", qty: 10 });
  assert.equal(again.json.account.cash, r.json.account.cash, "a repeated order is one order");
  assert.equal(s.notes().length, 0, "no note about what the person just did");
});

test("sold the same day and another day: the right charges, and the cash adds up", async () => {
  const s = await setup();
  const u = await s.user("u1");
  const [a, b] = [randomUUID(), randomUUID()];
  await u("PUT", `/${a}`, { symbol: "SBIN", qty: 10 });
  await u("PUT", `/${b}`, { symbol: "SBIN", qty: 10 });
  s.live({ SBIN: 820 });
  let r = await u("POST", `/${a}/sell`);
  const t = r.json.trades.find((x) => x.id === a);
  assert.deepEqual([t.state, t.sell, t.soldBy], ["closed", 820, "you"]);
  assert.ok(t.charges > 45 && t.charges < 55, String(t.charges)); // two ₹20 orders and GST
  setNow(ist("2027-01-05T10:00:00"));
  s.live({ SBIN: 830 });
  r = await u("POST", `/${b}/sell`);
  const d = r.json.trades.find((x) => x.id === b);
  assert.ok(d.charges > 30 && d.charges < 36, String(d.charges)); // STT both ways and the depository fee
  assert.equal(r.json.account.cash, Math.round((100_000 + 100 - t.charges + 200 - d.charges) * 100) / 100);
  assert.equal((await u("POST", `/${b}/sell`)).json.account.cash, r.json.account.cash, "selling twice changes nothing");
});

test("an order placed while the market is shut waits for the next session's price", async () => {
  const s = await setup(ist("2027-01-02T20:00:00")); // Saturday
  const u = await s.user("u1");
  s.live({ SBIN: 800 }, ist("2027-01-01T15:30:00"));
  const id = randomUUID();
  let t = only(await u("PUT", `/${id}`, { symbol: "SBIN", qty: 10 }));
  assert.deepEqual([t.state, t.due, t.buy], ["waiting", "2027-01-04", null]);
  assert.equal(await s.settle(), 0, "Friday's price is never used");
  setNow(ist("2027-01-04T09:14:00"));
  s.live({ SBIN: 799 });
  assert.equal(await s.settle(), 0, "not before the market opens");
  setNow(ist("2027-01-04T09:16:00"));
  s.live({ SBIN: 845 });
  assert.equal(await s.settle(), 1);
  t = only(await u("GET", ""));
  assert.deepEqual([t.state, t.buy], ["open", 845]);
  assert.deepEqual(s.notes().map((n) => n.title), ["Practice: bought 10 SBIN"]);
});

test("a share without a live price fills at that day's close, never an earlier one", async () => {
  const s = await setup();
  const u = await s.user("u1");
  const id = randomUUID();
  assert.equal(only(await u("PUT", `/${id}`, { symbol: "THIN", qty: 100, stop: 46 })).state, "waiting");
  assert.equal(await s.settle(), 0);
  setNow(ist("2027-01-04T20:00:00"));
  s.closes("2027-01-04", { SBIN: 815, THIN: 52 });
  assert.equal(await s.settle(), 1);
  let t = only(await u("GET", ""));
  assert.deepEqual([t.buy, t.boughtOn], [52, "2027-01-04"]);
  setNow(ist("2027-01-05T20:00:00"));
  s.closes("2027-01-05", { SBIN: 815, THIN: 45 });
  await s.settle();
  t = only(await u("GET", ""));
  assert.deepEqual([t.state, t.sell, t.soldOn, t.soldBy], ["closed", 45, "2027-01-05", "safe"]);
  assert.match(s.notes().at(-1).title, /sold THIN at your Safe price/);
  assert.match(s.notes().at(-1).body, /You lost ₹.* after charges\. This is pretend money/);
});

test("Safe price and target sell by themselves, at the price there really was", async () => {
  const s = await setup();
  const u = await s.user("u1");
  const [a, b] = [randomUUID(), randomUUID()];
  await u("PUT", `/${a}`, { symbol: "SBIN", qty: 10, stop: 800 });
  await u("PUT", `/${b}`, { symbol: "SBIN", qty: 10, target: 850 });
  assert.equal(await s.settle(), 0);
  s.live({ SBIN: 790 });
  await s.settle();
  s.live({ SBIN: 852 });
  await s.settle();
  const by = Object.fromEntries((await u("GET", "")).json.trades.map((t) => [t.id, t]));
  assert.deepEqual([by[a].sell, by[a].soldBy, by[b].sell, by[b].soldBy], [790, "safe", 852, "target"]);
  // a stale feed is never traded on
  const c = randomUUID();
  await u("PUT", `/${c}`, { symbol: "SBIN", qty: 10, stop: 800 });
  s.live({ SBIN: 700 }, Date.now() - 120_000);
  assert.equal(await s.settle(), 0);
});

test("nobody spends more than they have, even on two orders at once or a higher opening price", async () => {
  const s = await setup();
  const u = await s.user("u1");
  const r = await u("PUT", `/${randomUUID()}`, { symbol: "SBIN", qty: 124 });
  assert.deepEqual([r.status, r.json.error, r.json.most], [409, "practice_cash", 123]);
  const two = await Promise.all([1, 2].map(() => u("PUT", `/${randomUUID()}`, { symbol: "SBIN", qty: 100 })));
  assert.deepEqual(two.map((x) => x.status).sort(), [200, 409]);
  const w = await s.user("u2");
  setNow(ist("2027-01-04T18:00:00"));
  s.live({ SBIN: 810 }, ist("2027-01-04T15:30:00"));
  await w("PUT", `/${randomUUID()}`, { symbol: "SBIN", qty: 123 });
  assert.equal((await w("PUT", `/${randomUUID()}`, { symbol: "THIN", qty: 100 })).status, 409, "waiting orders hold their cash");
  setNow(ist("2027-01-05T09:20:00"));
  s.live({ SBIN: 900 });
  await s.settle();
  const t = only(await w("GET", ""));
  assert.equal(t.qty, 110);
  assert.match(s.notes().at(-1).body, /You asked for 123; your practice money covered 110/);
  assert.ok((await w("GET", "")).json.account.cash >= 0);
});

test("a share split changes the count, not the value, and doesn't set off the Safe price", async () => {
  const s = await setup();
  const u = await s.user("u1", 1_000_000);
  await u("PUT", `/${randomUUID()}`, { symbol: "SBIN", qty: 10, stop: 700, target: 900 });
  setNow(ist("2027-01-05T10:00:00"));
  s.live({ SBIN: 81 });
  assert.equal(await s.settle(), 0);
  assert.equal(only(await u("GET", "")).px.p, 810, "shows the last close until the evening explains it");
  setNow(ist("2027-01-05T20:00:00"));
  s.closes("2027-01-05", { SBIN: 81.5 });
  await s.settle();
  const t = only(await u("GET", ""));
  assert.deepEqual([t.state, t.qty, t.paid, t.stop, t.target], ["open", 100, 8100, 70, 90]);
});

test("cancel, change, start again", async () => {
  const s = await setup(ist("2027-01-02T20:00:00"));
  const u = await s.user("u1");
  const id = randomUUID();
  await u("PUT", `/${id}`, { symbol: "M&M", qty: 2 });
  assert.equal((await u("DELETE", `/${id}`)).json.account.cash, 100_000);
  const b = randomUUID();
  await u("PUT", `/${b}`, { symbol: "M&M", qty: 2 });
  setNow(ist("2027-01-04T20:00:00"));
  s.closes("2027-01-04", { "M&M": 3100 });
  await s.settle();
  assert.equal(only(await u("PATCH", `/${b}`, { stop: 3000, lesson: "Wait" })).stop, 3000);
  assert.deepEqual([(await u("PATCH", `/${b}`, { stop: 3200 })).status, (await u("PATCH", `/${b}`, { target: 3000 })).status], [400, 400]);
  assert.equal(only(await u("PATCH", `/${b}`, { stop: null })).stop, null);
  assert.equal(only(await u("POST", `/${b}/sell`)).state, "closing");
  assert.equal(only(await u("DELETE", `/${b}`)).state, "open", "the sale was taken back");
  const r = await u("POST", "/start", { cash: 500_000 });
  assert.deepEqual([r.json.trades.length, r.json.account.cash], [0, 500_000]);
});

test("each person's practice is their own; visitors can only look up a price", async () => {
  const s = await setup();
  const [a, b] = [await s.user("u1"), await s.user("u2")];
  const id = randomUUID();
  await a("PUT", `/${id}`, { symbol: "SBIN", qty: 10 });
  assert.equal((await b("GET", "")).json.trades.length, 0);
  for (const [m, p, x] of [["PUT", `/${id}`, { symbol: "SBIN", qty: 1 }], ["PATCH", `/${id}`, { stop: 1 }], ["POST", `/${id}/sell`], ["DELETE", `/${id}`]]) assert.equal((await b(m, p, x)).status, 404, m);
  assert.equal(only(await a("GET", "")).state, "open");
  for (const [m, p] of [["GET", ""], ["POST", "/start"], ["PUT", `/${id}`], ["DELETE", `/${id}`]]) assert.equal((await s.send(null, m, p, m === "PUT" || m === "POST" ? {} : undefined)).status, 401);
  const q = await s.send(null, "GET", "/quote?symbol=sbin");
  assert.deepEqual([q.json.p, q.json.live, q.json.fills], [810, true, "now"]);
  assert.equal((await s.send(null, "GET", "/quote?symbol=THIN")).json.fills, "close");
  assert.equal((await s.send(null, "GET", "/quote?symbol=NOPE")).status, 404);
  const c = await s.user("u3", 0);
  assert.equal((await c("GET", "")).json.account, null);
  assert.equal((await c("PUT", `/${randomUUID()}`, { symbol: "SBIN", qty: 1 })).json.error, "practice_not_started");
  for (const x of [{ qty: 0 }, { qty: 1.5 }, { qty: "1" }, { symbol: "NOPE" }, { symbol: "<b>" }, { stop: 811 }, { target: 800 }]) assert.equal((await a("PUT", `/${randomUUID()}`, { symbol: "SBIN", qty: 1, ...x })).status, 400, JSON.stringify(x));
  assert.equal((await a("POST", "/start", { cash: 9e9 })).status, 400);
});

test("orders go to the next trading day, past weekends and holidays", () => {
  assert.equal(dueDay(ist("2027-01-04T15:29:00")), "2027-01-04");
  assert.equal(dueDay(ist("2027-01-04T15:30:00")), "2027-01-05");
  assert.equal(dueDay(ist("2027-01-08T16:00:00")), "2027-01-11");
  assert.equal(dueDay(ist("2027-01-25T16:00:00")), "2027-01-27"); // Republic Day
});

test("practice notes stay in the app: none of them uses up an email", async () => {
  const { env, user, notes, closes, settle } = await setup();
  Object.assign(env, { EMAIL_FROM: "Tudumm <hello@tudumm.in>", RESEND_API_KEY: "k" });
  const u = await user("u1");
  const real = globalThis.fetch;
  const sent = [];
  globalThis.fetch = async (x) => (sent.push(String(x)), new Response("{}"));
  try {
    assert.equal((await u("PUT", `/${randomUUID()}`, { symbol: "THIN", qty: 10 })).status, 200);
    setNow(ist("2027-01-04T19:40:00"));
    closes("2027-01-04", { SBIN: 800, THIN: 51, "M&M": 3000 });
    await settle();
  } finally {
    globalThis.fetch = real;
  }
  assert.ok(notes().length >= 1);
  assert.deepEqual(sent, []);
});
