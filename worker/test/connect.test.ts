import "../../runner/lib/register.ts";
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { readFileSync } from "node:fs";
const { createSession } = await import("../src/lib/session.ts");
const { connectRoutes, BROKERS, plainSymbol, mask } = await import("../src/broker/connect.ts");

function make(over: Record<string, string> = {}) {
  const db = new DatabaseSync(":memory:");
  db.exec("CREATE TABLE users (id TEXT PRIMARY KEY, status TEXT, email, email_verified, display_name, plan, plan_source, plan_expires_at, created_at, last_seen_at, country, marketing_opt_in); INSERT INTO users (id, status) VALUES ('u1','active'),('u2','active'); CREATE TABLE sessions (id TEXT PRIMARY KEY, user_id, token_hash, kind, user_agent, created_at, last_used_at, expires_at, revoked_at); CREATE TABLE audit_log (id, actor, action, target_type, target_id, detail, created_at); CREATE TABLE rate_limits (key TEXT PRIMARY KEY, count INTEGER, window_start TEXT, expires_at TEXT)");
  db.exec(readFileSync(new URL("../migrations/0013_connect.sql", import.meta.url), "utf8"));
  const wrap = (sql: string, a: unknown[] = []): any => ({ bind: (...x: unknown[]) => wrap(sql, x), all: async () => ({ results: db.prepare(sql).all(...(a as never[])) }), first: async () => db.prepare(sql).get(...(a as never[])) ?? null, run: async () => ({ meta: { changes: Number(db.prepare(sql).run(...(a as never[])).changes) } }) });
  const env: any = { DB: { prepare: wrap, batch: async (l: any[]) => Promise.all(l.map((x) => x.run())) }, SITE_URL: "https://tudumm.in", BROKER_VAULT_KEY: "v".repeat(40), SESSION_SECRET: "s".repeat(40), CONNECT_KITE_KEY: "kk", CONNECT_KITE_SECRET: "kite-app-secret", CONNECT_FYERS_ID: "FY-100", CONNECT_FYERS_SECRET: "fyers-app-secret", CONNECT_DHAN_ID: "dp", CONNECT_DHAN_SECRET: "dhan-app-secret", ...over };
  return { db, env };
}
const at = (m: string, end: string) => connectRoutes.find((r) => r.method === m && r.path.endsWith(end))!.handler;
const ctx = (env: any, broker: string, o: { user?: string; url?: string; cookie?: string } = {}): any => {
  const url = new URL(o.url ?? "https://tudumm.in/api/v1/connect");
  return { env, url, params: { broker }, user: o.user ? { id: o.user } : null, cookies: [], req: new Request(url, { headers: o.cookie ? { cookie: o.cookie } : {} }), ipHash: async () => "ip", exec: { waitUntil() {} } };
};
const real = globalThis.fetch;
after(() => void (globalThis.fetch = real));
const asked: { url: string; init: any }[] = [];
let dead = false;
globalThis.fetch = (async (u: any, init: any) => {
  const url = String(u);
  asked.push({ url, init });
  const ok = (x: unknown, status = 200) => new Response(JSON.stringify(x), { status, headers: { "content-type": "application/json" } });
  if (url.includes("/session/token")) return ok({ status: "success", data: { user_id: "AB1234", access_token: "kiteTokenSecret1" } });
  if (url.includes("/portfolio/holdings")) return dead ? ok({ status: "error", error_type: "TokenException", message: "x" }, 403) : ok({ status: "success", data: [{ tradingsymbol: "INFY", isin: "INE009A01021", quantity: 10, t1_quantity: 2, average_price: 1500 }, { tradingsymbol: "ZERO", quantity: 0, average_price: 1 }] });
  if (url.includes("validate-authcode")) return ok({ s: "ok", access_token: "fyersTokenSecret" });
  if (url.endsWith("/profile")) return ok({ s: "ok", data: { fy_id: "XF00012" } });
  if (url.endsWith("fyers.in/api/v3/holdings")) return ok({ s: "ok", holdings: [{ symbol: "NSE:SBIN-EQ", remainingQuantity: 5, costPrice: 700 }] });
  if (url.includes("generate-consent") && init.method === "POST") return ok({ consentId: "consent-123" });
  if (url.includes("consume-consent") && init.method === "POST") return ok({ dhanClientId: "1100001234", accessToken: "dhanTokenSecret" });
  if (url.endsWith("dhan.co/v2/holdings")) return ok([{ tradingSymbol: "TCS", isin: "INE467B01029", totalQty: 3, avgCostPrice: 3100 }]);
  return ok({}, 404);
}) as typeof fetch;

async function link(env: any, broker: string, user = "u1", back: string | null = user) {
  const c = ctx(env, broker, { user });
  const { url } = (await (await at("POST", "/start")(c)).json()) as { url: string };
  const own = String(c.cookies[0]).split(";")[0]!;
  const state = own.split("=")[1]!;
  const cookie = back ? `${own}; __Host-tdm_s=${(await createSession(env, back, "web", null)).token}` : own; // who is signed in on return
  const q = { zerodha: `status=success&request_token=reqTok123&state=${state}`, fyers: `auth_code=eyJabc.def_ghi-123&state=${state}`, dhan: "tokenId=tok-123456" }[broker];
  const res = await at("GET", "/callback")(ctx(env, broker, { url: `https://tudumm.in/api/v1/connect/${broker}/callback?${q}`, cookie }));
  return { url, cookie, state, res };
}

test("each broker: sign in on its own page, come back, and read the holdings", async () => {
  const { db, env } = make();
  const hosts: Record<string, string> = { zerodha: "kite.zerodha.com", fyers: "api-t1.fyers.in", dhan: "auth.dhan.co" };
  const got: Record<string, string> = { zerodha: "INFY:12", fyers: "SBIN:5", dhan: "TCS:3" };
  for (const b of Object.keys(hosts)) {
    const l = await link(env, b);
    assert.equal(new URL(l.url).host, hosts[b]);
    assert.ok(!l.url.includes("app-secret"), "no secret in the address");
    assert.match(l.res.headers.get("location")!, /connected=1/, b);
    const h = (await (await at("GET", "/holdings")(ctx(env, b, { user: "u1" }))).json()) as any;
    assert.equal(h.items.map((x: any) => `${x.symbol}:${x.qty}`).join(), got[b]);
    await assert.rejects(at("GET", "/holdings")(ctx(env, b, { user: "u2" })), /not_connected/);
  }
  const stored = JSON.stringify(db.prepare("SELECT * FROM broker_links").all());
  assert.ok(!/TokenSecret|AB1234|1100001234/.test(stored), "tokens are encrypted and account ids masked");
});

test("a login can't be replayed, borrowed or finished in another browser", async () => {
  const { env } = make();
  const l = await link(env, "zerodha");
  const cb = (cookie: string, state: string) => at("GET", "/callback")(ctx(env, "zerodha", { url: `https://tudumm.in/x?status=success&request_token=reqTok123&state=${state}`, cookie }));
  assert.match((await cb(l.cookie, l.state)).headers.get("location")!, /problem=expired/, "used twice");
  const c = ctx(env, "zerodha", { user: "u1" });
  await at("POST", "/start")(c);
  const state = String(c.cookies[0]).split(";")[0]!.split("=")[1]!;
  assert.match((await cb("", state)).headers.get("location")!, /problem=expired/, "no cookie");
  assert.match((await cb(`__Host-tdm_l=${state}`, "x".repeat(43))).headers.get("location")!, /problem=expired/, "wrong state");
});

test("a login started by one person can't land in another's account, or in none", async () => {
  for (const back of ["u2", null]) {
    const { db, env } = make();
    const l = await link(env, "zerodha", "u1", back);
    assert.match(l.res.headers.get("location")!, /problem=expired/);
    assert.equal((db.prepare("SELECT COUNT(*) n FROM broker_links").get() as any).n, 0);
  }
});

test("an ended session asks for a new sign-in and wipes the token", async () => {
  const { db, env } = make();
  await link(env, "zerodha");
  dead = true;
  await assert.rejects(at("GET", "/holdings")(ctx(env, "zerodha", { user: "u1" })), /sign_in_again/);
  dead = false;
  assert.equal((db.prepare("SELECT token_ct FROM broker_links").get() as any).token_ct, "");
});

test("a broker without keys, or without the vault key, stays closed", async () => {
  for (const [over, b] of [[{ CONNECT_KITE_KEY: "" }, "zerodha"], [{ BROKER_VAULT_KEY: "short" }, "fyers"], [{}, "indiabulls"], [{}, "lemonn"]] as const) await assert.rejects(at("POST", "/start")(ctx(make(over).env, b, { user: "u1" })), /broker_not_open/);
});

test("disconnecting deletes the link, and nothing here can place an order", async () => {
  const { db, env } = make();
  await link(env, "fyers");
  await at("DELETE", "/:broker")(ctx(env, "fyers", { user: "u1" }));
  assert.equal((db.prepare("SELECT COUNT(*) n FROM broker_links").get() as any).n, 0);
  assert.ok(asked.every((a) => !/order/i.test(a.url)));
  assert.equal(BROKERS[0]!.id, "indiabulls");
  assert.deepEqual(["NSE:SBIN-EQ", "M&M", "BAJAJ-AUTO", "IDEA-BE"].map(plainSymbol), ["SBIN", "M&M", "BAJAJ-AUTO", "IDEA"]);
  assert.equal(mask("AB1234"), "AB••34");
});
