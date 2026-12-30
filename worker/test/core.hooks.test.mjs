// Unit tests for worker/src/api/hooks.ts (alert evaluation + signal notifications), run in Node
// against a D1-compatible shim over node:sqlite with the real migrations.
//   node --test worker/test/core.hooks.test.mjs
import { test, before } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { registerHooks } from "node:module";
import { DatabaseSync } from "node:sqlite";

// Worker sources use extensionless relative imports (bundler style); teach Node to try ".ts".
registerHooks({
  resolve(specifier, context, next) {
    try {
      return next(specifier, context);
    } catch (err) {
      if ((specifier.startsWith("./") || specifier.startsWith("../")) && !/\.[cm]?[jt]s$/.test(specifier)) return next(`${specifier}.ts`, context);
      throw err;
    }
  },
});

const HERE = dirname(fileURLToPath(import.meta.url));
const MIGRATIONS = join(HERE, "..", "migrations");

/* ---------- minimal D1 shim (prepare/bind/first/all/run/batch) ---------- */
function makeD1() {
  const db = new DatabaseSync(":memory:");
  db.exec("PRAGMA foreign_keys = ON;");
  for (const f of readdirSync(MIGRATIONS).sort()) db.exec(readFileSync(join(MIGRATIONS, f), "utf8"));
  const returnsRows = (sql) => /^\s*(SELECT|WITH)\b/i.test(sql) || /\bRETURNING\b/i.test(sql);
  const norm = (v) => (typeof v === "boolean" ? (v ? 1 : 0) : v);
  class Stmt {
    constructor(sql, binds = []) {
      this.sql = sql;
      this.binds = binds;
    }
    bind(...b) {
      return new Stmt(this.sql, b.map(norm));
    }
    exec() {
      const s = db.prepare(this.sql);
      if (returnsRows(this.sql)) {
        const rows = s.all(...this.binds).map((r) => ({ ...r }));
        return { results: rows, success: true, meta: { changes: /\bRETURNING\b/i.test(this.sql) ? rows.length : 0 } };
      }
      const r = s.run(...this.binds);
      return { results: [], success: true, meta: { changes: Number(r.changes) } };
    }
    async first() {
      return this.exec().results[0] ?? null;
    }
    async all() {
      return this.exec();
    }
    async run() {
      return this.exec();
    }
  }
  return {
    raw: db,
    prepare: (sql) => new Stmt(sql),
    async batch(stmts) {
      db.exec("BEGIN");
      try {
        const out = stmts.map((s) => s.exec());
        db.exec("COMMIT");
        return out;
      } catch (e) {
        db.exec("ROLLBACK");
        throw e;
      }
    },
  };
}

let hooks, billing;
before(async () => {
  hooks = await import("../src/api/hooks.ts");
  billing = await import("../src/api/billing.ts");
});

const NOW = new Date().toISOString();
function seed(d1) {
  const users = [
    ["u-alice", "alice@example.com", 1, "active"],
    ["u-bob", "bob@example.com", 0, "active"],
    ["u-carl", "carl@example.com", 1, "suspended"],
    ["u-dina", "dina@example.com", 1, "active"],
  ];
  for (const [id, email, ver, status] of users) {
    d1.raw.prepare("INSERT INTO users (id, email, email_verified, status, created_at) VALUES (?, ?, ?, ?, ?)").run(id, email, ver, status, NOW);
  }
  // Whole-watchlist alerts and call updates come with a paid plan.
  d1.raw.prepare("UPDATE users SET plan = 'pro' WHERE id IN ('u-alice', 'u-bob', 'u-dina')").run();
  const alerts = [
    ["a1", "u-alice", "RELIANCE", "price_above", 100, 1],
    ["a2", "u-bob", "RELIANCE", "price_below", 50, 1],
    ["a3", "u-alice", "INFY", "price_above", 5000, 0], // repeating
    ["a4", "u-carl", "RELIANCE", "price_above", 1, 1], // suspended owner
    ["a5", "u-alice", "*", "new_signal", null, 0], // any watchlist symbol
    ["a6", "u-dina", "*", "new_signal", null, 0], // but dina has no watchlist
    ["a7", "u-dina", "SBIN", "signal_update", null, 0],
  ];
  for (const [id, uid, sym, kind, thr, oneShot] of alerts) {
    d1.raw
      .prepare("INSERT INTO alerts (id, user_id, symbol, kind, threshold, one_shot, active, created_at) VALUES (?, ?, ?, ?, ?, ?, 1, ?)")
      .run(id, uid, sym, kind, thr, oneShot, NOW);
  }
  d1.raw.prepare("INSERT INTO watchlist (user_id, symbol, added_at) VALUES ('u-alice', 'RELIANCE', ?)").run(NOW);
  d1.raw.prepare("INSERT INTO tracked (user_id, signal_id, symbol, added_at) VALUES ('u-bob', 'sym:RELIANCE', 'RELIANCE', ?)").run(NOW);
  d1.raw.prepare("INSERT INTO tracked (user_id, signal_id, symbol, added_at) VALUES ('u-dina', 'SIG-SBIN-1', 'SBIN', ?)").run(NOW);
}

const notes = (d1, user) => d1.raw.prepare("SELECT kind, title, body, link, dedupe_key FROM notifications WHERE user_id = ? ORDER BY created_at, title").all(user);
const alert = (d1, id) => d1.raw.prepare("SELECT active, last_triggered_at FROM alerts WHERE id = ?").get(id);

test("onPricesUpdated: fires matching alerts once, skips suspended owners, honours one-shot and cooldown", async () => {
  const d1 = makeD1();
  seed(d1);
  const env = { DB: d1, APP_ENV: "test", SITE_URL: "https://tudumm.in" };
  await hooks.onPricesUpdated(env, { RELIANCE: 120, INFY: 6000, "bad sym!": 5, TCS: Number.NaN });

  const a = notes(d1, "u-alice");
  assert.equal(a.length, 2, "alice: RELIANCE above + INFY above");
  assert.ok(a.every((n) => n.kind === "price_alert"));
  assert.match(a.find((n) => n.title.startsWith("RELIANCE")).title, /rose above 100/);
  assert.equal(a.find((n) => n.title.startsWith("RELIANCE")).link, "/app/i/RELIANCE");
  assert.equal(notes(d1, "u-bob").length, 0, "bob's price_below 50 must not fire at 120");
  assert.equal(notes(d1, "u-carl").length, 0, "suspended users get nothing");

  assert.equal(alert(d1, "a1").active, 0, "one-shot alert deactivates");
  assert.ok(alert(d1, "a1").last_triggered_at);
  assert.equal(alert(d1, "a3").active, 1, "repeating alert stays active");
  assert.equal(alert(d1, "a4").active, 1, "suspended owner's alert untouched");

  // Second run: a1 is inactive, a3 is in its 24 h cooldown => nothing new.
  await hooks.onPricesUpdated(env, { RELIANCE: 130, INFY: 6100 });
  assert.equal(notes(d1, "u-alice").length, 2);

  // Price drops: bob's below-alert fires.
  await hooks.onPricesUpdated(env, { RELIANCE: 40 });
  assert.equal(notes(d1, "u-bob").length, 1);
});

test("after a plan ends only Basic's number of alerts keeps working, oldest first", async () => {
  const d1 = makeD1();
  const later = new Date(Date.now() + 86_400_000).toISOString();
  d1.raw.prepare("INSERT INTO users (id, email, status, plan, plan_expires_at, created_at) VALUES ('u', 'u@example.com', 'active', 'pro', ?, ?)").run(later, NOW);
  for (let i = 0; i < 8; i++) d1.raw.prepare("INSERT INTO alerts (id, user_id, symbol, kind, threshold, one_shot, active, created_at) VALUES (?, 'u', 'TCS', 'price_above', ?, 0, 1, ?)").run(`a${i}`, 100 + i, `2026-01-01T00:00:0${i}.000Z`);
  const env = { DB: d1, APP_ENV: "test" };
  const fired = () => d1.raw.prepare("SELECT id FROM alerts WHERE last_triggered_at IS NOT NULL ORDER BY id").all().map((r) => r.id).join();
  d1.raw.prepare("UPDATE users SET plan_expires_at = '2026-01-02T00:00:00.000Z'").run();
  await hooks.onPricesUpdated(env, { TCS: 200 });
  assert.equal(fired(), "a0,a1,a2,a3,a4");
  assert.equal(d1.raw.prepare("SELECT COUNT(*) AS n FROM alerts WHERE active = 1").get().n, 5, "the rest are off, so later pushes don't look at them again");
  d1.raw.prepare("UPDATE users SET plan_expires_at = ?").run(later);
  d1.raw.prepare("UPDATE alerts SET active = 1").run(); // switched back on by hand
  await hooks.onPricesUpdated(env, { TCS: 200 });
  assert.equal(fired(), "a0,a1,a2,a3,a4,a5,a6,a7", "all of them on a running plan");
});

test("alerts paused because a plan ended come back when one starts; ones the person paused don't", async () => {
  const d1 = makeD1();
  const env = { DB: d1, APP_ENV: "test" };
  d1.raw.prepare("INSERT INTO users (id, email, status, plan, plan_expires_at, created_at) VALUES ('u', 'u@example.com', 'active', 'pro', '2026-01-02T00:00:00.000Z', ?)").run(NOW);
  for (let i = 0; i < 8; i++) d1.raw.prepare("INSERT INTO alerts (id, user_id, symbol, kind, threshold, one_shot, active, created_at) VALUES (?, 'u', 'TCS', 'price_above', ?, 0, ?, ?)").run(`a${i}`, 100 + i, i === 7 ? 0 : 1, `2026-01-01T00:00:0${i}.000Z`);
  await hooks.onPricesUpdated(env, { TCS: 200 });
  const on = () => d1.raw.prepare("SELECT id FROM alerts WHERE active = 1 ORDER BY id").all().map((r) => r.id).join();
  assert.equal(on(), "a0,a1,a2,a3,a4");
  assert.equal(await hooks.wakePlanAlerts(env), 0, "the plan is still over");
  d1.raw.prepare("UPDATE users SET plan_expires_at = ?").run(new Date(Date.now() + 86_400_000).toISOString());
  assert.equal(await hooks.wakePlanAlerts(env), 2);
  assert.equal(on(), "a0,a1,a2,a3,a4,a5,a6", "a7 was the person's own choice");
  assert.equal(await hooks.wakePlanAlerts(env), 0);
});

test("sign-in codes use only their share of the day's emails", async () => {
  const { signInEmailsPerDay } = await import("../src/lib/email.ts");
  assert.deepEqual([{}, { EMAILS_PER_DAY: "1000" }, { EMAILS_PER_DAY: "junk" }, { EMAILS_PER_DAY: "1" }].map(signInEmailsPerDay), [55, 550, 55, 10]);
});

test("onPricesUpdated: tolerates empty/garbage input and never throws", async () => {
  const d1 = makeD1();
  const env = { DB: d1, APP_ENV: "test" };
  await hooks.onPricesUpdated(env, {});
  await hooks.onPricesUpdated(env, null);
  await hooks.onPricesUpdated({ DB: { prepare() { throw new Error("db down"); } } }, { RELIANCE: 1 });
});

test("onSignalEvent: notifies '*' alert owners with the symbol on their watchlist and symbol trackers; dedupes", async () => {
  const d1 = makeD1();
  seed(d1);
  const env = { DB: d1, APP_ENV: "test" };
  const ev = { type: "issued", signalId: "SIG-RELIANCE-42", symbol: "RELIANCE", market: "IN", direction: "LONG", at: NOW, detail: { entryLow: 100, entryHigh: 101, stop: 95, target1: 108 } };
  await hooks.onSignalEvent(env, ev);
  const a = notes(d1, "u-alice");
  const b = notes(d1, "u-bob");
  assert.equal(a.length, 1, "alice: '*' new_signal alert + RELIANCE on watchlist");
  assert.equal(b.length, 1, "bob: tracks sym:RELIANCE");
  assert.equal(notes(d1, "u-dina").length, 0, "dina: '*' alert but no RELIANCE on watchlist");
  assert.equal(a[0].kind, "new_signal");
  assert.match(a[0].body, /uncalibrated/i, "honesty label present");
  assert.equal(a[0].dedupe_key, "sig:SIG-RELIANCE-42:issued");

  await hooks.onSignalEvent(env, ev); // replay
  d1.raw.prepare("UPDATE users SET plan = 'free' WHERE id = 'u-bob'").run();
  await hooks.onSignalEvent(env, { ...ev, signalId: "SIG-RELIANCE-43" });
  assert.equal(notes(d1, "u-alice").length, 2);
  assert.equal(notes(d1, "u-bob").length, 1, "following a call is a paid feature: it stops with the plan");
  d1.raw.prepare("DELETE FROM notifications WHERE dedupe_key LIKE '%-43:%'").run();
  assert.equal(notes(d1, "u-alice").length, 1, "replayed event is deduped");
  assert.equal(notes(d1, "u-bob").length, 1);
});

test("onSignalEvent: held signals stay silent; lifecycle updates reach trackers and signal_update alerts", async () => {
  const d1 = makeD1();
  seed(d1);
  const env = { DB: d1, APP_ENV: "test" };
  await hooks.onSignalEvent(env, { type: "issued", signalId: "SIG-RELIANCE-9", symbol: "RELIANCE", market: "IN", direction: "SHORT", at: NOW, detail: { held: true } });
  await hooks.onSignalEvent(env, { type: "held", signalId: "SIG-RELIANCE-9", symbol: "RELIANCE", market: "IN", direction: "SHORT", at: NOW });
  assert.equal(d1.raw.prepare("SELECT COUNT(*) AS n FROM notifications").get().n, 0, "held => no notifications");

  await hooks.onSignalEvent(env, { type: "closed", signalId: "SIG-SBIN-1", symbol: "SBIN", market: "IN", direction: "LONG", at: NOW, detail: { outcome: "target", r: 2.5, exit: 210 } });
  const d = notes(d1, "u-dina");
  assert.equal(d.length, 1, "dina tracks SIG-SBIN-1 and has a signal_update alert: one (deduped) notification");
  assert.equal(d[0].kind, "signal_update");
  assert.match(d[0].title, /closed: target \(\+2\.50R\)/);

  // Once the plan lapses, call updates stop.
  d1.raw.prepare("UPDATE users SET plan_expires_at = '2026-01-01T00:00:00.000Z' WHERE id = 'u-dina'").run();
  await hooks.onSignalEvent(env, { type: "t1_hit", signalId: "SIG-SBIN-1", symbol: "SBIN", market: "IN", direction: "LONG", at: NOW });
  assert.equal(notes(d1, "u-dina").length, 1, "no call updates on Free");

  // Garbage events are ignored.
  await hooks.onSignalEvent(env, { type: "issued", signalId: "x", symbol: "bad sym!", market: "X", direction: null, at: NOW });
  await hooks.onSignalEvent(env, null);
});

test("emails go only to VERIFIED active users, in one Resend batch call", async () => {
  const d1 = makeD1();
  seed(d1);
  const env = { DB: d1, APP_ENV: "test", RESEND_API_KEY: "re_test", EMAIL_FROM: "Tudumm <hello@tudumm.in>", SITE_URL: "https://tudumm.in" };
  const calls = [];
  const realFetch = globalThis.fetch;
  globalThis.fetch = async (url, init) => {
    calls.push({ url: String(url), body: JSON.parse(init.body) });
    return new Response("{}", { status: 200 });
  };
  try {
    // bob (unverified) and alice (verified) both get in-app notifications for this event.
    await hooks.onSignalEvent(env, { type: "issued", signalId: "SIG-RELIANCE-77", symbol: "RELIANCE", market: "IN", direction: "LONG", at: NOW });
  } finally {
    globalThis.fetch = realFetch;
  }
  assert.equal(notes(d1, "u-bob").length, 1, "unverified user still gets the in-app notification");
  assert.equal(calls.length, 1, "exactly one subrequest");
  assert.equal(calls[0].url, "https://api.resend.com/emails/batch");
  const to = calls[0].body.flatMap((m) => m.to);
  assert.deepEqual(to, ["alice@example.com"], "only the verified address is emailed");
  assert.match(calls[0].body[0].text, /https:\/\/tudumm\.in\/app\/i\/RELIANCE/);
});

test("the Cloudflare binding sends first; Resend only gets what it refused", async () => {
  const { emailConfigured, sendEmail, sendEmailBatch } = await import("../src/lib/email.ts");
  const m = (n) => ({ to: `u${n}@example.com`, subject: "s", text: "t" });
  const got = [];
  const EMAIL = { send: async (x) => { if (x.to === "u2@example.com") throw Object.assign(new Error("no"), { code: "E_X" }); got.push(x); return { messageId: "1" }; } };
  assert.equal(emailConfigured({ EMAIL }), false, "no sender address: on-screen codes stay on");
  const env = { EMAIL, RESEND_API_KEY: "re_test", EMAIL_FROM: "Tudumm <hello@tudumm.in>" };
  assert.equal(emailConfigured(env), true);
  const resend = [];
  const realFetch = globalThis.fetch;
  globalThis.fetch = async (_url, init) => (resend.push(JSON.parse(init.body)), new Response("{}", { status: 200 }));
  try {
    assert.equal(await sendEmail(env, m(1)), true);
    assert.deepEqual(got[0].from, { name: "Tudumm", email: "hello@tudumm.in" });
    assert.equal(resend.length, 0);
    assert.equal(await sendEmail(env, m(2)), true, "falls back");
    assert.equal(resend.length, 1);
    assert.equal(await sendEmail({ EMAIL, EMAIL_FROM: env.EMAIL_FROM }, m(2)), false, "no fallback: reported, not thrown");
    assert.equal(await sendEmailBatch(env, [m(1), m(2), m(3)]), 3);
    assert.deepEqual(resend[1].map((x) => x.to[0]), ["u2@example.com"]);
  } finally {
    globalThis.fetch = realFetch;
  }
});

test("0007 keeps Indian data and the public record, and removes every other market", async () => {
  const { DatabaseSync } = await import("node:sqlite");
  const { readdirSync, readFileSync } = await import("node:fs");
  const files = readdirSync(MIGRATIONS).filter((f) => f.endsWith(".sql")).sort();
  const db = new DatabaseSync(":memory:");
  const cut = files.findIndex((f) => f.startsWith("0007"));
  for (const f of files.slice(0, cut)) db.exec(readFileSync(join(MIGRATIONS, f), "utf8"));
  for (const s of ["TCS", "BTCUSDT", "INDIAVIX", "^VIX"]) {
    db.prepare("INSERT INTO quotes (symbol, price, as_of, source, updated_at) VALUES (?, 1, ?, 'x', ?)").run(s, NOW, NOW);
    db.prepare("INSERT INTO candles (symbol, tf, t, o, h, l, c) VALUES (?, '1D', 1, 1, 1, 1, 1)").run(s);
  }
  for (const k of ["deriv:TCS", "deriv:SPY", "fund:NIFTY", "fund:AAPL", "ctx:IN", "ctx:US", "depth:BTCUSDT", "meta:watchdog:india", "meta:watchdog:crypto", "meta:prices_hook"])
    db.prepare("INSERT INTO snapshots (key, json, as_of, source, updated_at) VALUES (?, '{}', ?, 'x', ?)").run(k, NOW, NOW);
  db.prepare("INSERT INTO live_ledger (seq, type, signal_id, symbol, market, style, strategy, direction, entry_low, entry_high, stop, target1, target2, at, prev_hash, hash) VALUES (1, 'issue', 'a', 'BTCUSDT', 'CRYPTO', 's', 't', 'LONG', 1, 1, 1, 1, 1, ?, ?, 'h')").run(NOW, "0".repeat(64));
  db.exec(readFileSync(join(MIGRATIONS, files[cut]), "utf8"));
  const col = (q) => db.prepare(q).all().map((r) => Object.values(r)[0]);
  assert.deepEqual(col("SELECT symbol FROM quotes ORDER BY 1"), ["INDIAVIX", "TCS"]);
  assert.deepEqual(col("SELECT symbol FROM candles"), ["TCS"]);
  assert.deepEqual(col("SELECT key FROM snapshots ORDER BY 1"), ["ctx:IN", "deriv:TCS", "fund:NIFTY", "meta:prices_hook", "meta:watchdog:india"]);
  assert.deepEqual(col("SELECT DISTINCT market FROM instruments"), ["IN"]);
  assert.equal(col("SELECT COUNT(*) FROM instruments")[0], 8);
  assert.deepEqual(col("SELECT DISTINCT market FROM strategies"), ["IN"]);
  assert.equal(col("SELECT COUNT(*) FROM live_ledger")[0], 1);
});

/* ---------- plans: checkout, webhook, trial, reminders, export ---------- */
const UID = "11111111-1111-4111-8111-111111111111";
const DAY = 86_400_000;
function planSetup(vars = { RAZORPAY_KEY_ID: "rzp_test", RAZORPAY_KEY_SECRET: "s", RAZORPAY_WEBHOOK_SECRET: "hook" }) {
  const d1 = makeD1();
  d1.raw.prepare("INSERT INTO users (id, email, status, created_at) VALUES (?, 'p@example.com', 'active', ?)").run(UID, NOW);
  const env = { DB: d1, ...vars };
  const flag = (key, on) => d1.raw.prepare("INSERT OR REPLACE INTO feature_flags (key, enabled, updated_at, updated_by) VALUES (?, ?, ?, 'test')").run(key, on, NOW);
  flag("payments_open", 1);
  const user = () => ({ ...d1.raw.prepare("SELECT * FROM users WHERE id = ?").get(UID) });
  const run = async (method, path, body, headers = {}) => {
    const route = billing.billingRoutes.find((r) => r.method === method && r.path === path);
    const url = `https://tudumm.in${path}`;
    const req = new Request(url, { method, headers: { "content-type": "application/json", ...headers }, body: method === "GET" ? undefined : JSON.stringify(body ?? {}) });
    try {
      const res = await route.handler({ req, env, url: new URL(url), params: {}, user: route.auth === "none" ? null : user(), cookies: [] });
      return { status: res.status, text: await res.clone().text(), json: await res.json().catch(() => null) };
    } catch (e) {
      return { status: e.status, json: { error: e.code ?? e.message, ...e.extra } };
    }
  };
  const paid = async (event, plan, amount, id = "pay_1", where = "payment_link") => {
    const body = { event, payload: { payment: { entity: { id, amount, currency: "INR", notes: [] } }, order: { entity: { id: "order_1", notes: [] } }, [where]: { entity: { ...(where === "payment" ? { id, amount, currency: "INR" } : {}), notes: { userId: UID, plan } } } } };
    const { hmacHex } = await import("../src/lib/crypto.ts");
    return run("POST", "/api/v1/billing/webhook/razorpay", body, { "x-razorpay-signature": await hmacHex("hook", JSON.stringify(body)) });
  };
  const set = (plan, source, ms) => d1.raw.prepare("UPDATE users SET plan = ?, plan_source = ?, plan_expires_at = ? WHERE id = ?").run(plan, source, ms === null ? null : new Date(Date.now() + ms).toISOString(), UID);
  return { d1, env, flag, user, run, paid, set, left: () => (Date.parse(user().plan_expires_at) - Date.now()) / DAY };
}
const near = (a, b, what) => assert.ok(Math.abs(a - b) < 0.01, `${what}: ${a} vs ${b}`);

test("prices are 0, 199 and 1,999 rupees", async () => {
  const { PLANS } = await import("../src/lib/plans.ts");
  assert.deepEqual(PLANS.map((p) => p.priceInrPaise), [0, 19900, 199900]);
});

test("Razorpay checkout opens a hosted page for the plan's price", async () => {
  const s = planSetup();
  const real = globalThis.fetch;
  let sent;
  globalThis.fetch = async (url, init) => ((sent = { url: String(url), body: JSON.parse(init.body) }), new Response(JSON.stringify({ id: "plink_1", short_url: "https://rzp.io/i/x" })));
  try {
    const r = await s.run("POST", "/api/v1/billing/checkout", { plan: "pro", provider: "razorpay" });
    assert.equal(r.json.url, "https://rzp.io/i/x");
    assert.equal(sent.url, "https://api.razorpay.com/v1/payment_links");
    assert.equal(sent.body.amount, 19900);
    assert.deepEqual(sent.body.notes, { userId: UID, plan: "pro" });
    assert.ok(!JSON.stringify(sent.body).includes("example.com"), "the email address isn't sent");
    s.set("elite", "billing", 5 * DAY);
    assert.equal((await s.run("POST", "/api/v1/billing/checkout", { plan: "pro", provider: "razorpay" })).status, 409, "can't buy less than you have");
    s.set("pro", "admin_grant", null);
    assert.equal((await s.run("POST", "/api/v1/billing/checkout", { plan: "pro", provider: "razorpay" })).status, 409, "no end date to extend");
    globalThis.fetch = async () => new Response("{}", { status: 500 });
    assert.equal((await s.run("POST", "/api/v1/billing/checkout", { plan: "elite", provider: "razorpay" })).status, 502);
  } finally {
    globalThis.fetch = real;
  }
});

test("a payment gives 30 days once, however many events announce it", async () => {
  const s = planSetup();
  assert.equal((await s.paid("payment_link.paid", "pro", 19900)).json.applied, true);
  near(s.left(), 30, "first payment");
  assert.equal((await s.paid("payment.captured", "pro", 19900, "pay_1", "payment")).json.applied, false);
  near(s.left(), 30, "same payment again");
  await s.paid("payment_link.paid", "pro", 19900, "pay_2");
  near(s.left(), 60, "renewal adds to what's left");
  await s.paid("payment_link.paid", "elite", 199900, "pay_3");
  near(s.left(), 30 + (60 * 199) / 1999, "unused paid days move to Elite at their value");
  assert.equal(s.user().plan, "elite");
});

test("wrong amounts, currencies and signatures never give a plan", async () => {
  const s = planSetup();
  assert.equal((await s.paid("payment_link.paid", "elite", 19900)).json.ignored, "amount_mismatch");
  assert.equal(s.user().plan, "free");
  const bad = await s.run("POST", "/api/v1/billing/webhook/razorpay", { event: "payment_link.paid" }, { "x-razorpay-signature": "0".repeat(64) });
  assert.equal(bad.status, 401);
});

test("free trial: 7 days of Pro, once, and its days carry into a purchase", async () => {
  const s = planSetup();
  assert.deepEqual((await billing.planOffer(s.env, s.user())).trial, { available: true, active: false, days: 7 });
  assert.equal((await s.run("POST", "/api/v1/billing/trial")).status, 201);
  near(s.left(), 7, "trial");
  assert.equal((await billing.planOffer(s.env, s.user())).trial.active, true);
  assert.equal((await s.run("POST", "/api/v1/billing/trial")).status, 409);
  await s.paid("payment_link.paid", "pro", 19900);
  near(s.left(), 37, "trial days kept");
  s.set("free", "default", null);
  assert.equal((await s.run("POST", "/api/v1/billing/trial")).status, 409, "only once per account");
  const off = planSetup();
  off.flag("pro_trial", 0);
  assert.equal((await off.run("POST", "/api/v1/billing/trial")).status, 409, "switched off by the admin");
});

test("one trial per mailbox: a new account or a +tag doesn't start another", async () => {
  const s = planSetup();
  assert.equal(billing.trialEmail("a.b+x@googlemail.com"), "ab@gmail.com");
  assert.equal(billing.trialEmail("a.b+x@example.com"), "a.b@example.com");
  await s.run("POST", "/api/v1/billing/trial");
  s.d1.raw.prepare("DELETE FROM plan_trials").run(); // what deleting the account leaves
  s.set("free", "default", null);
  s.d1.raw.prepare("UPDATE users SET email = 'p+again@example.com'").run();
  assert.equal((await billing.planOffer(s.env, s.user())).trial.available, false);
  assert.equal((await s.run("POST", "/api/v1/billing/trial")).status, 409);
  assert.equal(s.user().plan, "free");
});

test("a refund that overtakes its payment, or follows a switch of plan, still takes back what was bought", async () => {
  const s = planSetup(DODO);
  await dodoHook(s, "refund.succeeded", { payment_id: "pay_early" });
  assert.equal((await dodoHook(s, "payment.succeeded", dodoPay("pro", 19900, { payment_id: "pay_early" }))).json.applied, false);
  assert.equal(s.user().plan, "free");
  await dodoHook(s, "payment.succeeded", dodoPay("pro", 19900, { payment_id: "p1" }));
  await dodoHook(s, "payment.succeeded", dodoPay("elite", 199900, { payment_id: "p2" }));
  const before = s.left();
  assert.equal((await dodoHook(s, "refund.succeeded", { payment_id: "p1" })).json.reversed, true);
  near(before - s.left(), (30 * 199) / 1999, "Pro days it had become");
  assert.equal((await dodoHook(s, "dispute.lost", { payment_id: "p2" })).json.reversed, true);
  near(s.left(), 0, "nothing left");
});

test("a payment that matches no price or account is kept for the owner to see", async () => {
  const s = planSetup(DODO);
  await dodoHook(s, "payment.succeeded", dodoPay("elite", 19900, { payment_id: "odd1" }));
  await dodoHook(s, "payment.succeeded", dodoPay("pro", 19900, { payment_id: "odd2", metadata: {} }));
  const rows = s.d1.raw.prepare("SELECT provider_ref, status, amount_minor FROM payments ORDER BY provider_ref").all().map((r) => ({ ...r }));
  assert.equal(s.d1.raw.prepare("SELECT COUNT(*) AS n FROM audit_log WHERE action = 'billing.needs_attention'").get().n, 2, "in the admin audit log even when no alert can be sent");
  assert.deepEqual(rows, [{ provider_ref: "odd1", status: "needs_review", amount_minor: 19900 }, { provider_ref: "odd2", status: "needs_review", amount_minor: 19900 }]);
  assert.equal(s.user().plan, "free");
});

test("switching from a trial to Elite doesn't turn free days into paid ones", async () => {
  const s = planSetup();
  await s.run("POST", "/api/v1/billing/trial");
  await s.paid("payment_link.paid", "elite", 199900);
  near(s.left(), 30, "elite");
});

test("plan notices: ending, ended and open, each told once", async () => {
  const s = planSetup({});
  const titles = () => notes(s.d1, UID).map((n) => n.title);
  await s.run("POST", "/api/v1/billing/trial");
  await billing.planNotices(s.env);
  assert.equal(titles().length, 0, "nothing on day one");
  const end = new Date(Date.now() + DAY).toISOString();
  s.d1.raw.prepare("UPDATE users SET plan_expires_at = ?").run(end);
  s.d1.raw.prepare("UPDATE plan_trials SET ends_at = ?").run(end);
  await billing.planNotices(s.env);
  await billing.planNotices(s.env);
  assert.equal(titles().length, 1);
  assert.equal(titles()[0], "Your Intermediate trial ends tomorrow");
  s.set("pro", "billing", -DAY);
  await billing.planNotices(s.env);
  assert.deepEqual(titles().filter((t) => /ended/.test(t)), ["Your Intermediate plan has ended"]);
  assert.equal((await s.run("POST", "/api/v1/billing/interest", { plan: "elite", source: "plans" })).json.interest[0], "elite");
  await s.run("POST", "/api/v1/billing/interest", { plan: "elite" });
  await billing.planNotices(s.env);
  assert.ok(!titles().some((t) => /is open/.test(t)), "payments are off");
  Object.assign(s.env, { RAZORPAY_KEY_ID: "a", RAZORPAY_KEY_SECRET: "b", RAZORPAY_WEBHOOK_SECRET: "c" });
  await billing.planNotices(s.env);
  await billing.planNotices(s.env);
  assert.equal(titles().filter((t) => t === "Pro is open").length, 1);
});

test("a paid plan is mentioned 7, 3 and 1 days before it ends, each once, with its own email; paying stops them", async () => {
  const s = planSetup();
  s.d1.raw.prepare("UPDATE users SET email_verified = 1").run();
  Object.assign(s.env, { EMAIL_FROM: "Tudumm <hello@tudumm.in>", RESEND_API_KEY: "k", SITE_URL: "https://tudumm.in" });
  const real = globalThis.fetch;
  const mails = [];
  globalThis.fetch = async (_u, init) => (mails.push(...JSON.parse(init.body)), new Response("{}"));
  const keys = () => notes(s.d1, UID).map((n) => n.dedupe_key.replace(/:.*/, ""));
  const at = async (days) => {
    s.set("elite", "billing", days * DAY);
    const end = s.user().plan_expires_at;
    await billing.planNotices(s.env);
    await billing.planNotices(s.env);
    return end;
  };
  try {
    await at(7.5);
    assert.deepEqual(keys(), []);
    await at(6.9);
    await at(2.9);
    await at(0.9);
    await at(-0.1);
    assert.deepEqual(keys().sort(), ["plan-ended", "plan-ending-1", "plan-ending-3", "plan-ending-7"]);
    assert.equal(mails.length, 4);
    assert.match(mails[0].subject, /^Your Pro plan ends on \d+ \w+$/);
    assert.match(mails[0].text, /₹1,999 for 30 days/);
    assert.match(mails[0].html, /Keep Pro<\/a>/);
    assert.match(mails[3].subject, /has ended$/);
    await at(-4);
    assert.equal(mails.length, 4, "nothing about a plan that ended days ago");
    s.set("elite", "billing", 2 * DAY);
    await s.paid("payment_link.paid", "elite", 199900, "pay_9");
    await billing.planNotices(s.env);
    assert.equal(mails.length, 4, "renewed: no reminder");
  } finally {
    globalThis.fetch = real;
  }
});

test("when a plan ends, in India's calendar", () => {
  const now = Date.parse("2027-02-03T18:00:00Z"); // 23:30 on 3 Feb in India
  assert.equal(billing.endWords("2027-02-03T18:20:00Z", now), "today");
  assert.equal(billing.endWords("2027-02-03T18:40:00Z", now), "tomorrow");
  assert.equal(billing.endWords("2027-02-10T04:36:07Z", now), "on 10 February");
});

test("downloading every call needs Elite and can't run formulas", async () => {
  const s = planSetup();
  assert.equal((await s.run("GET", "/api/v1/calls/export")).status, 403);
  s.set("elite", "admin_grant", null);
  const cols = { id: "SIG-TCS-20260101T0000", symbol: "TCS", market: "IN", status: "closed", outcome: "stopped", direction: "LONG", style: "swing", timeframe: "1D", strategy: "x", strategy_label: "=1+1", regime: "range", confidence: 0.6, entry_low: 1, entry_high: 2, stop: 0.5, stop_current: 0.5, target1: 3, target2: 4, rr1: 1, rr2: 2, decimals: 2, layers: '{"price":40,"flow":null}', r: -1, issued_at: NOW, closed_at: NOW, published: 1, held: 0 };
  const need = s.d1.raw.prepare("PRAGMA table_info(live_signals)").all().filter((c) => c.notnull && c.dflt_value === null && !(c.name in cols));
  for (const c of need) cols[c.name] = /INT|REAL/.test(c.type) ? 0 : "";
  s.d1.raw.prepare(`INSERT INTO live_signals (${Object.keys(cols)}) VALUES (${Object.keys(cols).map(() => "?")})`).run(...Object.values(cols));
  const r = await s.run("GET", "/api/v1/calls/export");
  assert.equal(r.status, 200);
  assert.match(r.text, /price_score/);
  assert.match(r.text, /,'=1\+1,Tudumm engine,/);
  assert.match(r.text, /,40,,,,,closed,stopped,/);
});

const DODO = { DODO_API_KEY: "dodo_test_k", DODO_WEBHOOK_SECRET: `whsec_${btoa("dodo-hook-secret")}`, DODO_PRODUCT_PRO: "pdt_pro", DODO_PRODUCT_ELITE: "pdt_elite" };
async function dodoHook(s, type, data, { at = Date.now(), key = DODO.DODO_WEBHOOK_SECRET } = {}) {
  const { createHmac } = await import("node:crypto"); // independent of the code under test
  const body = { business_id: "bus_1", type, timestamp: NOW, data };
  const ts = String(Math.floor(at / 1000));
  const sig = createHmac("sha256", Buffer.from(key.slice(6), "base64")).update(`msg_1.${ts}.${JSON.stringify(body)}`).digest("base64");
  return s.run("POST", "/api/v1/billing/webhook/dodo", body, { "webhook-id": "msg_1", "webhook-timestamp": ts, "webhook-signature": `v1,AAAA v1,${sig}` });
}
const dodoPay = (plan, amount, over = {}) => ({ payment_id: "pay_d1", total_amount: amount, currency: "INR", metadata: { userId: UID, plan }, product_cart: [{ product_id: `pdt_${plan}`, quantity: 1 }], ...over });

test("Dodo checkout: rupee price, right product, no email sent, closed until payments are opened", async () => {
  const s = planSetup(DODO);
  const real = globalThis.fetch;
  let sent;
  globalThis.fetch = async (url, init) => ((sent = { url: String(url), body: JSON.parse(init.body) }), new Response(JSON.stringify({ session_id: "cks_1", checkout_url: "https://test.checkout.dodopayments.com/session/cks_1" })));
  try {
    assert.deepEqual((await s.run("GET", "/api/v1/billing")).json.providers, ["dodo"]);
    const r = await s.run("POST", "/api/v1/billing/checkout", { plan: "elite", provider: "dodo" });
    assert.match(r.json.url, /^https:\/\/test\.checkout/);
    assert.equal(sent.url, "https://test.dodopayments.com/checkouts");
    assert.deepEqual(sent.body.product_cart, [{ product_id: "pdt_elite", quantity: 1 }]);
    assert.ok(!JSON.stringify(sent.body).includes("example.com"));
    s.flag("payments_open", 0);
    assert.equal((await s.run("GET", "/api/v1/billing")).json.enabled, false);
    assert.equal((await s.run("POST", "/api/v1/billing/checkout", { plan: "pro", provider: "dodo" })).status, 503);
  } finally {
    globalThis.fetch = real;
  }
});

test("Dodo webhook: pays once, refuses forgeries and short amounts, and a refund takes the days back once", async () => {
  const s = planSetup(DODO);
  assert.equal((await dodoHook(s, "payment.succeeded", dodoPay("pro", 19900), { key: `whsec_${btoa("wrong")}` })).status, 401);
  assert.equal((await dodoHook(s, "payment.succeeded", dodoPay("pro", 19900), { at: Date.now() - 10 * 60_000 })).status, 401, "stale");
  assert.equal((await dodoHook(s, "payment.succeeded", dodoPay("elite", 19900, { payment_id: "pay_short" }))).json.ignored, "amount_mismatch");
  assert.equal((await dodoHook(s, "payment.succeeded", dodoPay("elite", 199900, { payment_id: "pay_cart", product_cart: [{ product_id: "pdt_pro" }] }))).json.ignored, "amount_mismatch");
  assert.equal((await dodoHook(s, "payment.failed", dodoPay("pro", 19900))).json.ignored, "payment.failed");
  assert.equal(s.user().plan, "free");
  assert.equal((await dodoHook(s, "payment.succeeded", dodoPay("pro", 19900))).json.applied, true);
  assert.equal((await dodoHook(s, "payment.succeeded", dodoPay("pro", 19900))).json.applied, false);
  near(s.left(), 30, "paid");
  assert.equal((await dodoHook(s, "refund.succeeded", { payment_id: "pay_d1", is_partial: true })).json.ignored, "partial_refund");
  near(s.left(), 30, "partial refund changes nothing");
  const part = (id, amount) => dodoHook(s, "refund.succeeded", { payment_id: "pay_d2", refund_id: id, amount, is_partial: true });
  await dodoHook(s, "payment.succeeded", dodoPay("pro", 19900, { payment_id: "pay_d2" }));
  await part("r1", 10000);
  assert.equal((await part("r1", 10000)).json.ignored, "partial_refund", "the same part told twice counts once");
  near(s.left(), 60, "half refunded");
  assert.equal((await part("r2", 9900)).json.reversed, true);
  near(s.left(), 30, "the parts add up to all of it");
  assert.equal((await dodoHook(s, "refund.succeeded", { payment_id: "pay_d1", is_partial: false })).json.reversed, true);
  near(s.left(), 0, "refunded");
  assert.equal((await dodoHook(s, "refund.succeeded", { payment_id: "pay_d1" })).json.reversed, false);
});
