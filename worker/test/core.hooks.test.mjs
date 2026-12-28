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

let hooks;
before(async () => {
  hooks = await import("../src/api/hooks.ts");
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
