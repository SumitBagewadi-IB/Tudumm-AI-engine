// Trade journal, against the real migrations.
import { test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { makeD1 } from "./d1.mjs";
const { handleApi } = await import("../src/api/router.ts");
const { createSession } = await import("../src/lib/session.ts");

async function setup() {
  const d1 = makeD1();
  const env = { DB: d1, SITE_URL: "https://tudumm.in", APP_ENV: "production" };
  const exec = { waitUntil() {}, passThroughOnException() {} };
  const send = async (cookie, method, path, body, origin = "https://tudumm.in") => {
    const r = await handleApi(new Request(`https://tudumm.in${path}`, { method, headers: { ...(cookie ? { cookie } : {}), origin, "content-type": "application/json", "cf-connecting-ip": "203.0.113.9" }, body: body ? JSON.stringify(body) : undefined }), env, exec);
    return { status: r.status, json: await r.json().catch(() => null) };
  };
  const add = async (id) => {
    d1.raw.prepare("INSERT INTO users (id, email, email_verified, plan, plan_source, created_at) VALUES (?, ?, 1, 'free', 'default', ?)").run(id, `${id}@example.com`, new Date().toISOString());
    const s = await createSession(env, id, "web", "test");
    return (...a) => send(`__Host-tdm_s=${s.token}`, ...a);
  };
  return { d1, add, send };
}
const T = { symbol: "M&M", kind: "share", side: "buy", qty: 10, entry: 100, stop: 95, target: 120, openedOn: "2026-01-05", reason: "Trend up" };
const at = (id) => `/api/v1/journal/${id}`;

test("add, repeat, close and delete a trade", async () => {
  const s = await setup();
  const u = await s.add("u1");
  const id = randomUUID();
  assert.equal((await u("PUT", at(id), T)).status, 200);
  assert.equal((await u("PUT", at(id), T)).status, 200);
  let l = (await u("GET", "/api/v1/journal")).json;
  assert.equal(l.items.length, 1, "a repeated save is one trade");
  assert.deepEqual(l.items[0], { id, contract: null, exit: null, closedOn: null, charges: 0, lesson: null, ...T });
  const r = await u("PUT", at(id), { ...T, exit: 0, closedOn: "2026-01-05", charges: 12.5, lesson: "Wait" });
  assert.equal(r.json.trade.exit, 0);
  l = (await u("GET", "/api/v1/journal")).json;
  assert.deepEqual([l.items[0].exit, l.items[0].charges, l.items[0].lesson], [0, 12.5, "Wait"]);
  assert.equal((await u("DELETE", at(id))).status, 200);
  assert.equal((await u("GET", "/api/v1/journal")).json.items.length, 0);
});

test("nobody can read, change or delete someone else's", async () => {
  const s = await setup();
  const [a, b] = [await s.add("u1"), await s.add("u2")];
  const id = randomUUID();
  await a("PUT", at(id), T);
  assert.equal((await b("GET", "/api/v1/journal")).json.items.length, 0);
  assert.equal((await b("PUT", at(id), { ...T, qty: 99 })).status, 404);
  await b("DELETE", at(id));
  assert.equal((await a("GET", "/api/v1/journal")).json.items[0].qty, 10);
  for (const [m, p] of [["GET", "/api/v1/journal"], ["PUT", at(id)], ["DELETE", at(id)]]) assert.equal((await s.send(null, m, p, m === "PUT" ? T : undefined)).status, 401);
  assert.equal((await a("PUT", at(id), T)).status, 200);
});

test("wrong values are refused with the box they belong to", async () => {
  const s = await setup();
  const u = await s.add("u1");
  const bad = async (x, field) => {
    const r = await u("PUT", at(randomUUID()), { ...T, ...x });
    assert.deepEqual([r.status, r.json.field], [400, field], JSON.stringify(x));
  };
  await bad({ symbol: "<b>" }, "symbol");
  await bad({ kind: "bond" }, "kind");
  await bad({ qty: 0 }, "qty");
  await bad({ qty: "10" }, "qty");
  await bad({ entry: -1 }, "entry");
  await bad({ stop: 100 }, "stop");
  await bad({ side: "sell" }, "stop");
  await bad({ target: 90 }, "target");
  await bad({ openedOn: "2026-02-30" }, "openedOn");
  await bad({ openedOn: "2999-01-01" }, "openedOn");
  await bad({ exit: 5 }, "closedOn");
  await bad({ closedOn: "2026-01-06" }, "exit");
  await bad({ exit: 5, closedOn: "2026-01-04" }, "closedOn");
  await bad({ charges: -1 }, "charges");
  await bad({ reason: "x".repeat(501) }, "reason");
  assert.equal((await u("PUT", at("nope"), T)).status, 400);
  assert.equal((await u("PUT", at(randomUUID()), T, "https://evil.example")).status, 403);
});

test("a full journal can still be edited, and the account's download and deletion include it", async () => {
  const s = await setup();
  const u = await s.add("u1");
  const id = randomUUID();
  await u("PUT", at(id), T);
  s.d1.raw.exec(`WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < 999) INSERT INTO journal (id, user_id, symbol, kind, side, qty, entry, opened_on, created_at, updated_at) SELECT 'x' || i, 'u1', 'SBIN', 'share', 'buy', 1, 1, '2026-01-01', '', '' FROM n`);
  assert.equal((await u("PUT", at(randomUUID()), T)).json.error, "journal_full");
  assert.equal((await u("PUT", at(id), { ...T, qty: 11 })).status, 200);
  const mine = (await u("GET", "/api/v1/me/export")).json.tradeJournal;
  assert.equal(mine.length, 1000);
  assert.ok(!("user_id" in mine[0]));
});

test("payments are listed only for the person who paid", async () => {
  const s = await setup();
  const [a, b] = [await s.add("pa"), await s.add("pb")];
  const put = s.d1.raw.prepare("INSERT INTO payments (id, user_id, provider, provider_ref, amount_minor, currency, plan, status, created_at, raw) VALUES (?, ?, 'razorpay', ?, 19900, 'INR', 'pro', 'paid', ?, '{\"secret\":1}')");
  put.run("p1", "pa", "pay_1", "2026-12-01T00:00:00.000Z");
  put.run("p2", "pb", "pay_2", "2026-12-02T00:00:00.000Z");
  const r = await a("GET", "/api/v1/billing/payments");
  assert.deepEqual(r.json.items, [{ id: "p1", provider: "razorpay", ref: "pay_1", amountMinor: 19900, currency: "INR", plan: "pro", status: "paid", at: "2026-12-01T00:00:00.000Z" }]);
  assert.deepEqual((await b("GET", "/api/v1/billing/payments")).json.items.map((x) => x.id), ["p2"]);
  assert.equal((await s.send(null, "GET", "/api/v1/billing/payments")).status, 401);
});
