import "../../runner/lib/register.ts";
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { readFileSync } from "node:fs";

const { sendNightly, nightlyRoutes, listEmail, NIGHTLY_SEATS } = await import("../src/api/nightly.ts");
const mig = (f: string) => readFileSync(new URL(`../migrations/${f}`, import.meta.url), "utf8");

/** Just enough of D1 over node's own SQLite. */
function d1() {
  const db = new DatabaseSync(":memory:");
  const wrap = (sql: string, args: unknown[] = []): any => ({
    bind: (...a: unknown[]) => wrap(sql, a),
    all: async () => ({ results: db.prepare(sql).all(...(args as never[])) }),
    first: async () => db.prepare(sql).get(...(args as never[])) ?? null,
    run: async () => ({ meta: { changes: Number(db.prepare(sql).run(...(args as never[])).changes) } }),
  });
  return { db, D1: { prepare: (s: string) => wrap(s), batch: async (l: any[]) => Promise.all(l.map((x) => x.all())) } };
}
const row = (symbol: string, days: number) => ({ symbol, name: `${symbol} & Sons <b>`, price: 1234.5, changePct: -1.2, momentumPct: 41, days, trades: 1 });
const snap = { date: "2026-12-29", scanned: 2461, rows: ["AAA", "BBB", "CCC", "DDD", "EEE", "FFF"].map((s, i) => row(s, i + 1)), record: { avgPct: 1.1, marketPct: 0.4, winPct: 54.2 } };
let sent: any[] = [];
let answer = 200;
const real = globalThis.fetch;
before(() => {
  globalThis.fetch = (async (_u: string, init: RequestInit) => {
    const b = JSON.parse(String(init.body));
    if (answer === 200) sent.push(...(Array.isArray(b) ? b : [b]));
    return new Response(JSON.stringify({ data: [], id: "x" }), { status: answer });
  }) as typeof fetch;
});
after(() => void (globalThis.fetch = real));

function setup(flag = 1) {
  const { db, D1 } = d1();
  db.exec("CREATE TABLE users (id TEXT PRIMARY KEY)");
  db.exec(mig("0012_traffic.sql"));
  db.exec("CREATE TABLE snapshots (key TEXT PRIMARY KEY, json TEXT, as_of TEXT, source TEXT, updated_at TEXT); CREATE TABLE feature_flags (key TEXT PRIMARY KEY, enabled INTEGER, value TEXT, updated_at TEXT, updated_by TEXT)");
  db.prepare("INSERT INTO feature_flags (key, enabled) VALUES ('nightly_email', ?)").run(flag);
  db.prepare("INSERT INTO snapshots (key, json) VALUES ('opps:stocks', ?)").run(JSON.stringify(snap));
  sent = [];
  answer = 200;
  return { db, env: { DB: D1, RESEND_API_KEY: "re_test", EMAIL_FROM: "Tudumm <x@tudumm.in>", SITE_URL: "https://tudumm.in", SESSION_SECRET: "s".repeat(40), AUTH_SECRET: "s".repeat(40) } as any };
}
const add = (db: DatabaseSync, n: number, confirmed = true, day = 1) => {
  for (let i = 0; i < n; i++) db.prepare("INSERT INTO nightly_subscribers (email, token, confirmed_at, consent_at, consent_text, created_at) VALUES (?, ?, ?, ?, 'x', ?)").run(`p${day}-${i}@x.in`, `tok${day}${String(i).padStart(20, "0")}`, confirmed ? `2026-12-0${day}T00:00:${String(i % 60).padStart(2, "0")}Z` : null, `2026-12-0${day}T00:00:00Z`, "x");
};
const evening = new Date("2026-12-29T14:30:00Z"); // 20:00 IST

test("the list goes out once, only on the evening of a new scan, only while it's switched on", async () => {
  const { db, env } = setup();
  add(db, 3);
  assert.equal(await sendNightly(env, new Date("2026-12-29T10:00:00Z")), 0, "not in the afternoon");
  assert.equal(await sendNightly(env, new Date("2026-12-30T14:30:00Z")), 0, "not with yesterday's scan");
  assert.equal(await sendNightly(env, evening), 3);
  assert.equal(await sendNightly(env, evening), 0, "never twice");
  assert.equal(sent.length, 3);
  const off = setup(0);
  add(off.db, 3);
  assert.equal(await sendNightly(off.env, evening), 0);
});

test("a failed send is tried again, and the daily limit holds", async () => {
  const { db, env } = setup();
  add(db, 80);
  answer = 500;
  assert.equal(await sendNightly(env, evening), 0);
  answer = 200;
  let total = 0;
  for (let i = 0; i < 6; i++) total += await sendNightly(env, evening);
  assert.equal(total, NIGHTLY_SEATS);
  assert.equal(new Set(sent.map((m) => String(m.to))).size, NIGHTLY_SEATS);
});

test("an address that is never confirmed gets nothing and is deleted after a week", async () => {
  const { db, env } = setup();
  add(db, 2, false);
  assert.equal(await sendNightly(env, evening), 0);
  assert.equal((db.prepare("SELECT COUNT(*) AS n FROM nightly_subscribers").get() as any).n, 0);
});

test("the email carries five stocks, safe names, its own leave link and no promise", async () => {
  const { db, env } = setup();
  add(db, 1);
  await sendNightly(env, evening);
  const m = sent[0];
  assert.match(m.subject, /5 stocks from tonight's NSE scan, 29 Dec/);
  assert.ok(m.html.includes("AAA &amp; Sons &lt;b&gt;") && !m.html.includes("FFF"));
  assert.ok(!/TOKEN|undefined|NaN/.test(m.html + m.text + JSON.stringify(m.headers)));
  assert.match(m.text, /leave=tok1/);
  assert.match(m.headers["List-Unsubscribe"], /leave\?t=tok1/);
  assert.match(m.text, /not advice to buy\. Not investment advice/);
  assert.ok(listEmail("https://tudumm.in", { ...snap, rows: snap.rows.slice(0, 1), record: null } as any).subject.startsWith("1 stock from"));
});

test("leaving deletes the address, twice is fine, and a made-up link is refused", async () => {
  const { db, env } = setup();
  add(db, 1);
  const leave = nightlyRoutes.find((r) => r.path.endsWith("/leave"))!.handler;
  const c = (t: string) => ({ env, url: new URL(`https://tudumm.in/api/v1/nightly/leave?t=${t}`), req: new Request("https://tudumm.in/", { method: "POST" }) }) as any;
  const tok = `tok1${"0".repeat(20)}`;
  assert.equal((await leave(c(tok))).status, 200);
  assert.equal((db.prepare("SELECT COUNT(*) AS n FROM nightly_subscribers").get() as any).n, 0);
  assert.equal((await leave(c(tok))).status, 200);
  await assert.rejects(leave(c("x' OR 1=1")), /link_expired/);
});
