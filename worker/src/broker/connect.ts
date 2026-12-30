// "Connect your broker" for every user, read only.
//   GET    /api/v1/connect                     which brokers can be connected, and the user's own links
//   POST   /api/v1/connect/:broker/start       -> { url }: the BROKER'S OWN login page
//   GET    /api/v1/connect/:broker/callback    the broker sends the browser back here
//   GET    /api/v1/connect/:broker/holdings    fetched live from the broker, never stored
//   DELETE /api/v1/connect/:broker             forget the token
//   POST   /api/v1/connect/:broker/wish        tell me when this one opens
//
// Tudumm never sees or asks for a broker password, PIN or one-time code. There is no order code here at all.
// A broker opens once its keys and BROKER_VAULT_KEY are set as secrets; each needs that broker's approval for
// an app that many people sign in to.
import type { Env } from "../env";
import type { Ctx, RouteDef } from "../api/context";
import { param, requireUser } from "../api/context";
import { resolveUser } from "../lib/session";
import { audit } from "../lib/audit";
import { constantTimeEqual, hashSecret, randomToken, sha256Hex } from "../lib/crypto";
import { all, first, nowIso } from "../lib/db";
import { json } from "../lib/edge";
import { clearHostCookie, hostCookie, HttpError, notFound, parseCookies, siteOrigin } from "../lib/http";
import { logError } from "../lib/log";
import { enforce } from "../lib/ratelimit";
import { exchangeRequestToken, invalidateAccessToken, KiteError, kiteCall, loginUrl, nextKiteExpiry } from "./kite";
import type { BrokerAdapter } from "./types";
import { credsAad, open, seal } from "./vault";

export interface Holding {
  symbol: string;
  isin: string | null;
  qty: number;
  avg: number;
}
interface Token {
  account: string;
  token: string;
  expiresAt: string;
}
/** The broker no longer accepts the token: the user has to sign in there again. */
class LoggedOut extends Error {}

interface Broker {
  id: string;
  name: string;
  ready(env: Env): boolean;
  /** Address of the broker's login page. */
  begin(env: Env, state: string, back: string): Promise<string>;
  /** Swaps what the broker sent back for a token. */
  finish(env: Env, q: URLSearchParams): Promise<Token>;
  /** False when the broker can't echo our state; the cookie alone then ties the login to this browser. */
  echoes: boolean;
  holdings(env: Env, token: string): Promise<Holding[]>;
  forget?(env: Env, token: string): Promise<void>;
}

const text = (x: unknown): string => (typeof x === "string" ? x.trim() : typeof x === "number" ? String(x) : "");
const amount = (x: unknown): number => (Number.isFinite(Number(x)) ? Number(x) : 0);

async function call(url: string, init: RequestInit): Promise<Record<string, unknown> | unknown[]> {
  const res = await fetch(url, { ...init, redirect: "manual", signal: AbortSignal.timeout(8000) }); // Cloudflare has no "error"; a redirect is refused below
  const body = (await res.json().catch(() => null)) as Record<string, unknown> | unknown[] | null;
  if (res.status === 401 || res.status === 403) throw new LoggedOut();
  if (!res.ok || !body) throw new Error(`broker status ${res.status}`);
  return body;
}
const rec = (x: unknown): Record<string, unknown> => (x && typeof x === "object" && !Array.isArray(x) ? (x as Record<string, unknown>) : {});
const rows = (x: unknown): Record<string, unknown>[] => (Array.isArray(x) ? x.slice(0, 1000).map(rec) : []);
/** "NSE:SBIN-EQ" and "SBIN-BE" both mean SBIN. */
export const plainSymbol = (x: unknown): string => text(x).toUpperCase().replace(/^(NSE|BSE):/, "").replace(/-(EQ|BE|BZ|SM|ST|A|B|T|X|XT|Z|M)$/, "").slice(0, 30);
const clean = (l: Holding[]): Holding[] => l.filter((h) => h.symbol && h.qty > 0);
const inHours = (h: number) => new Date(Date.now() + h * 3_600_000).toISOString();
/** 06:30 IST, when Fyers ends every session. */
const fyersExpiry = (now: number): string => new Date(Date.parse(nextKiteExpiry(now - 30 * 60_000)) + 30 * 60_000).toISOString();

const kiteEnv = (env: Env): Env => ({ ...env, KITE_API_KEY: env.CONNECT_KITE_KEY, KITE_API_SECRET: env.CONNECT_KITE_SECRET });
const FYERS = "https://api-t1.fyers.in/api/v3";
const DHAN_LOGIN = "https://auth.dhan.co";

const zerodha: Broker = {
  id: "zerodha",
  name: "Zerodha",
  echoes: true,
  ready: (env) => !!(env.CONNECT_KITE_KEY && env.CONNECT_KITE_SECRET),
  begin: async (env, state) => loginUrl(env.CONNECT_KITE_KEY as string, state),
  async finish(env, q) {
    const t = q.get("request_token") ?? "";
    if (q.get("status") !== "success" || !/^[A-Za-z0-9]{6,64}$/.test(t)) throw new HttpError(400, "cancelled");
    const s = await exchangeRequestToken(kiteEnv(env), t);
    return { account: s.userId, token: s.accessToken, expiresAt: nextKiteExpiry(Date.now()) };
  },
  async holdings(env, token) {
    try {
      const d = await kiteCall(kiteEnv(env), { method: "GET", path: "/portfolio/holdings", accessToken: token });
      return rows(d).map((h) => ({ symbol: plainSymbol(h.tradingsymbol), isin: text(h.isin) || null, qty: amount(h.quantity) + amount(h.t1_quantity), avg: amount(h.average_price) }));
    } catch (e) {
      throw e instanceof KiteError && e.tokenProblem ? new LoggedOut() : e;
    }
  },
  forget: (env, token) => invalidateAccessToken(kiteEnv(env), token),
};

const fyers: Broker = {
  id: "fyers",
  name: "Fyers",
  echoes: true,
  ready: (env) => !!(env.CONNECT_FYERS_ID && env.CONNECT_FYERS_SECRET),
  async begin(env, state, back) {
    const u = new URL(`${FYERS}/generate-authcode`);
    for (const [k, v] of [["client_id", env.CONNECT_FYERS_ID as string], ["redirect_uri", back], ["response_type", "code"], ["state", state]] as const) u.searchParams.set(k, v);
    return u.toString();
  },
  async finish(env, q) {
    const code = q.get("auth_code") ?? "";
    if (!/^[\w.-]{10,4000}$/.test(code)) throw new HttpError(400, "cancelled");
    const d = rec(
      await call(`${FYERS}/validate-authcode`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ grant_type: "authorization_code", appIdHash: await sha256Hex(`${env.CONNECT_FYERS_ID}:${env.CONNECT_FYERS_SECRET}`), code }),
      }),
    );
    const token = text(d.access_token);
    if (d.s !== "ok" || !token) throw new Error("fyers: no token");
    const me = rec(await call(`${FYERS}/profile`, { headers: { authorization: `${env.CONNECT_FYERS_ID}:${token}` } }));
    return { account: text(rec(me.data).fy_id) || "Fyers", token, expiresAt: fyersExpiry(Date.now()) };
  },
  async holdings(env, token) {
    const d = rec(await call(`${FYERS}/holdings`, { headers: { authorization: `${env.CONNECT_FYERS_ID}:${token}` } }));
    if (d.s !== "ok") throw amount(d.code) < 0 && [-8, -15, -16, -17].includes(amount(d.code)) ? new LoggedOut() : new Error("fyers: holdings refused");
    return rows(d.holdings).map((h) => ({ symbol: plainSymbol(h.symbol), isin: text(h.isin) || null, qty: amount(h.remainingQuantity ?? h.quantity), avg: amount(h.costPrice) }));
  },
};

const dhan: Broker = {
  id: "dhan",
  name: "Dhan",
  echoes: false,
  ready: (env) => !!(env.CONNECT_DHAN_ID && env.CONNECT_DHAN_SECRET),
  async begin(env) {
    const d = rec(await call(`${DHAN_LOGIN}/partner/generate-consent`, { method: "POST", headers: dhanKeys(env) }));
    const id = text(d.consentId);
    if (!/^[\w-]{6,100}$/.test(id)) throw new Error("dhan: no consent id");
    return `${DHAN_LOGIN}/consent-login?consentId=${encodeURIComponent(id)}`;
  },
  async finish(env, q) {
    const id = q.get("tokenId") ?? "";
    if (!/^[\w-]{6,200}$/.test(id)) throw new HttpError(400, "cancelled");
    const d = rec(await call(`${DHAN_LOGIN}/partner/consume-consent?tokenId=${encodeURIComponent(id)}`, { method: "POST", headers: dhanKeys(env) }));
    const token = text(d.accessToken);
    if (!token) throw new Error("dhan: no token");
    // Dhan gives its expiry without a time zone, so ours is the shorter, certain one
    return { account: text(d.dhanClientId) || "Dhan", token, expiresAt: inHours(20) };
  },
  async holdings(_env, token) {
    const d = await call("https://api.dhan.co/v2/holdings", { headers: { "access-token": token, accept: "application/json" } });
    return rows(d).map((h) => ({ symbol: plainSymbol(h.tradingSymbol), isin: text(h.isin) || null, qty: amount(h.totalQty), avg: amount(h.avgCostPrice) }));
  },
};
const dhanKeys = (env: Env) => ({ partner_id: env.CONNECT_DHAN_ID as string, partner_secret: env.CONNECT_DHAN_SECRET as string, accept: "application/json" });

/** Listed for everyone, but without a public way for another site's users to sign in. */
const later = (id: string, name: string): Broker => ({
  id,
  name,
  echoes: true,
  ready: () => false,
  begin: async () => Promise.reject(new Error("not available")),
  finish: async () => Promise.reject(new Error("not available")),
  holdings: async () => [],
});
export const BROKERS: Broker[] = [later("indiabulls", "Indiabulls Securities"), zerodha, dhan, fyers, later("lemonn", "Lemonn")];

const vaultReady = (env: Env) => (env.BROKER_VAULT_KEY?.length ?? 0) >= 32;
const isReady = (env: Env, b: Broker) => vaultReady(env) && b.ready(env);
function broker(c: Ctx): Broker {
  const b = BROKERS.find((x) => x.id === param(c, "broker"));
  if (!b) throw notFound();
  return b;
}
export const mask = (a: string): string => (a.length <= 4 ? "••••" : `${a.slice(0, 2)}••${a.slice(-2)}`);
const box = (b: Broker) => ({ id: `link:${b.id}` }) as unknown as BrokerAdapter;
const aad = (b: Broker, userId: string) => credsAad(b.id, userId, "link");

const COOKIE = "__Host-tdm_l";
const STATE_MS = 10 * 60_000;

async function listBrokers(c: Ctx): Promise<Response> {
  const mine = c.user ? await all<{ broker: string; account: string; created_at: string; expires_at: string }>(c.env, "SELECT broker, account, created_at, expires_at FROM broker_links WHERE user_id = ?", c.user.id) : [];
  const wishes = c.user ? await all<{ broker: string }>(c.env, "SELECT broker FROM broker_wishes WHERE user_id = ?", c.user.id) : [];
  const now = nowIso();
  return json({
    brokers: BROKERS.map((b) => {
      const l = mine.find((x) => x.broker === b.id);
      return { id: b.id, name: b.name, ready: isReady(c.env, b), wished: wishes.some((w) => w.broker === b.id), link: l ? { account: l.account, since: l.created_at, active: l.expires_at > now } : null };
    }),
  });
}

async function start(c: Ctx): Promise<Response> {
  const u = requireUser(c);
  const b = broker(c);
  if (!isReady(c.env, b)) throw new HttpError(409, "broker_not_open", { message: `${b.name} can't be connected yet.` });
  await enforce(c.env, `connect:${u.id}`, 10, 3600);
  const state = randomToken();
  let url: string;
  try {
    url = await b.begin(c.env, state, `${siteOrigin(c.env, c.req)}/api/v1/connect/${b.id}/callback`);
  } catch (e) {
    logError("connect.start", e);
    throw new HttpError(502, "broker_down", { message: `${b.name} isn't answering. Please try again in a few minutes.` });
  }
  const now = Date.now();
  await c.env.DB.batch([
    c.env.DB.prepare("DELETE FROM broker_link_states WHERE expires_at < ?").bind(new Date(now).toISOString()),
    c.env.DB.prepare("INSERT INTO broker_link_states (state_hash, user_id, broker, expires_at) VALUES (?, ?, ?, ?)").bind(await hashSecret(c.env, "connect_state", state), u.id, b.id, new Date(now + STATE_MS).toISOString()),
  ]);
  c.cookies.push(hostCookie(COOKIE, state, { maxAge: STATE_MS / 1000, sameSite: "Lax" }));
  return json({ url });
}

async function callback(c: Ctx): Promise<Response> {
  const b = broker(c);
  const back = (q: string) => new Response(null, { status: 302, headers: { location: `/app/portfolio?${q}`, "cache-control": "no-store", "referrer-policy": "no-referrer", "set-cookie": clearHostCookie(COOKIE, "Lax") } });
  const fail = (why: string) => back(`broker=${b.id}&problem=${why}`);
  if (!isReady(c.env, b)) return fail("failed");
  await enforce(c.env, `connect_cb:${await c.ipHash()}`, 30, 600);
  const q = c.url.searchParams;
  const state = parseCookies(c.req.headers.get("cookie"))[COOKIE] ?? "";
  if (!/^[A-Za-z0-9_-]{43}$/.test(state) || (b.echoes && !constantTimeEqual(state, q.get("state") ?? ""))) return fail("expired");
  const st = await first<{ user_id: string }>(c.env, "DELETE FROM broker_link_states WHERE state_hash = ? AND broker = ? AND expires_at > ? RETURNING user_id", await hashSecret(c.env, "connect_state", state), b.id, nowIso());
  if (!st) return fail("expired");
  // someone else may have signed in to Tudumm on this browser meanwhile
  if ((await resolveUser(c.env, c.req))?.user.id !== st.user_id) return fail("expired");
  try {
    const t = await b.finish(c.env, q);
    const s = await seal(c.env, box(b), t.token, aad(b, st.user_id));
    // only for an account that still exists and isn't suspended
    await c.env.DB.prepare(
      `INSERT INTO broker_links (user_id, broker, account, token_ct, token_iv, token_kid, created_at, expires_at)
       SELECT id, ?2, ?3, ?4, ?5, ?6, ?7, ?8 FROM users WHERE id = ?1 AND status = 'active'
       ON CONFLICT (user_id, broker) DO UPDATE SET account = ?3, token_ct = ?4, token_iv = ?5, token_kid = ?6, created_at = ?7, expires_at = ?8`,
    )
      .bind(st.user_id, b.id, mask(t.account), s.ct, s.iv, s.kid, nowIso(), t.expiresAt)
      .run();
    await audit(c.env, `user:${st.user_id}`, "connect.linked", "broker_link", b.id);
    return back(`broker=${b.id}&connected=1`);
  } catch (e) {
    if (e instanceof HttpError && e.code === "cancelled") return fail("cancelled");
    logError("connect.callback", e instanceof LoggedOut ? new Error(`${b.id} refused the sign-in`) : e);
    return fail("failed");
  }
}

async function holdings(c: Ctx): Promise<Response> {
  const u = requireUser(c);
  const b = broker(c);
  await enforce(c.env, `connect_read:${u.id}`, 30, 600);
  const l = await first<{ token_ct: string; token_iv: string; token_kid: string; expires_at: string }>(c.env, "SELECT token_ct, token_iv, token_kid, expires_at FROM broker_links WHERE user_id = ? AND broker = ?", u.id, b.id);
  if (!l) throw new HttpError(409, "not_connected", { message: `Connect ${b.name} first.` });
  const again = () => new HttpError(409, "sign_in_again", { message: `${b.name} has ended this session. Sign in there again to refresh.` });
  const token = l.expires_at > nowIso() && isReady(c.env, b) ? await open(c.env, box(b), l.token_ct, l.token_iv, l.token_kid, aad(b, u.id)) : null;
  if (!token) throw again();
  try {
    return json({ broker: b.id, asOf: nowIso(), items: clean(await b.holdings(c.env, token)) });
  } catch (e) {
    if (e instanceof LoggedOut) {
      await c.env.DB.prepare("UPDATE broker_links SET token_ct = '', token_iv = '', expires_at = ? WHERE user_id = ? AND broker = ?").bind(nowIso(), u.id, b.id).run();
      throw again();
    }
    logError("connect.holdings", e);
    throw new HttpError(502, "broker_down", { message: `${b.name} isn't answering. Please try again in a few minutes.` });
  }
}

async function unlink(c: Ctx): Promise<Response> {
  const u = requireUser(c);
  const b = broker(c);
  const l = await first<{ token_ct: string; token_iv: string; token_kid: string }>(c.env, "DELETE FROM broker_links WHERE user_id = ? AND broker = ? RETURNING token_ct, token_iv, token_kid", u.id, b.id);
  if (l && b.forget && isReady(c.env, b)) {
    const token = await open(c.env, box(b), l.token_ct, l.token_iv, l.token_kid, aad(b, u.id));
    if (token) await b.forget(c.env, token).catch(() => undefined); // ours is gone either way, and theirs ends within a day
  }
  return json({ ok: true });
}

async function wish(c: Ctx): Promise<Response> {
  const u = requireUser(c);
  await c.env.DB.prepare("INSERT INTO broker_wishes (user_id, broker, created_at) VALUES (?, ?, ?) ON CONFLICT DO NOTHING").bind(u.id, broker(c).id, nowIso()).run();
  return json({ ok: true });
}

export const connectRoutes: RouteDef[] = [
  { method: "GET", path: "/api/v1/connect", auth: "optional", handler: listBrokers },
  { method: "POST", path: "/api/v1/connect/:broker/start", auth: "user", cookieOnly: true, handler: start },
  { method: "GET", path: "/api/v1/connect/:broker/callback", auth: "none", handler: callback },
  { method: "GET", path: "/api/v1/connect/:broker/holdings", auth: "user", cookieOnly: true, handler: holdings },
  { method: "DELETE", path: "/api/v1/connect/:broker", auth: "user", cookieOnly: true, handler: unlink },
  { method: "POST", path: "/api/v1/connect/:broker/wish", auth: "user", handler: wish },
];
