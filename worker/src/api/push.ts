// Notifications on a phone or computer: which browsers get them, and sending them.
import type { Env } from "../env";
import { json } from "../lib/edge";
import { newId, nowIso } from "../lib/db";
import { HttpError, readJsonObject } from "../lib/http";
import { logError } from "../lib/log";
import { pushEndpointOk, pushKey, pushKeysOk, sendPush, sendPushes, type PushJob, type PushResult, type PushTarget } from "../lib/push";
import { enforce } from "../lib/ratelimit";
import type { Ctx, RouteDef } from "./context";
import { requireUser } from "./context";

const PER_PERSON = 10;
/** Encrypting one takes about 1 ms, and the free Workers plan allows 10 ms and 50 requests a run. So they go out in
 *  small groups, each a run of its own (PriceHub.sendPushes). */
const PER_GROUP = 8;
const PER_EVENT = 200;
/** A price alert that arrives hours late is wrong; news about a plan or a reply isn't. */
const TTL_SEC: Record<string, number> = { price_alert: 1_800, new_signal: 4 * 3_600, signal_update: 4 * 3_600, mood_change: 12 * 3_600, practice: 12 * 3_600 };

const CURRENT = "FROM push_subs p JOIN sessions s ON s.id = p.session_id AND s.revoked_at IS NULL AND s.expires_at > ?1 JOIN users u ON u.id = p.user_id AND u.status = 'active'";

/** Inside a person's quiet hours, which may run past midnight. ?3 is the minute of the day in India. */
const QUIET = "q.quiet_from IS NOT NULL AND CASE WHEN q.quiet_from < q.quiet_to THEN ?3 >= q.quiet_from AND ?3 < q.quiet_to ELSE ?3 >= q.quiet_from OR ?3 < q.quiet_to END";
const istMinute = (now = Date.now()) => Math.floor(((now / 1000 + 19_800) % 86_400) / 60);

export interface PushNote { u: string; k: string; t: string; b: string; l: string; d: string }
/** Never throws: the bell in the app and the email don't depend on it. */
export async function pushNotes(env: Env, notes: PushNote[]): Promise<number> {
  if (!pushKey(env) || !notes.length) return 0;
  try {
    const users = [...new Set(notes.map((n) => n.u))];
    const res = await env.DB.prepare(`SELECT p.id, p.user_id, p.endpoint, p.p256dh, p.auth ${CURRENT} WHERE p.user_id IN (SELECT value FROM json_each(?2)) AND NOT EXISTS (SELECT 1 FROM alert_prefs q WHERE q.user_id = p.user_id AND ${QUIET}) LIMIT 1000`)
      .bind(nowIso(), JSON.stringify(users), istMinute())
      .all<PushTarget & { id: string; user_id: string }>();
    const of = new Map<string, (PushTarget & { id: string })[]>();
    for (const r of res.results ?? []) of.set(r.user_id, [...(of.get(r.user_id) ?? []), r]);
    const jobs = notes.flatMap((n) => (of.get(n.u) ?? []).map((to) => ({ n, to })));
    const most = env.HUB ? PER_EVENT : PER_GROUP;
    if (jobs.length > most) logError("push.limit", new Error(`${jobs.length - most} of ${jobs.length} notifications were left to the bell and email`));
    const list = jobs.slice(0, most).map(({ n, to }): PushJob => ({ to: { endpoint: to.endpoint, p256dh: to.p256dh, auth: to.auth }, text: { title: n.t, body: n.b, link: n.l, tag: n.d }, ttl: TTL_SEC[n.k] ?? 86_400 }));
    const groups = Array.from({ length: Math.ceil(list.length / PER_GROUP) }, (_, i) => list.slice(i * PER_GROUP, (i + 1) * PER_GROUP));
    const hub = env.HUB?.get(env.HUB.idFromName("push")); // not the object that sends live prices
    const out = (await Promise.all(groups.map(async (g): Promise<PushResult[]> => {
      if (!hub) return sendPushes(env, g);
      try {
        return await hub.sendPushes(g);
      } catch (e) {
        logError("push.group", e); // the other groups still go out
        return g.map(() => "failed");
      }
    }))).flat();
    const gone = out.flatMap((r, i) => (r === "gone" ? [jobs[i]!.to.id] : []));
    if (gone.length) await env.DB.prepare("DELETE FROM push_subs WHERE id IN (SELECT value FROM json_each(?))").bind(JSON.stringify(gone)).run();
    return out.filter((r) => r === "sent").length;
  } catch (e) {
    logError("push.notes", e);
    return 0;
  }
}

async function subscribe(c: Ctx): Promise<Response> {
  const user = requireUser(c);
  if (!pushKey(c.env)) throw new HttpError(503, "push_unavailable", { message: "Notifications on this device aren't available yet." });
  if (!c.session || c.via !== "cookie") throw new HttpError(403, "web_only");
  const b = await readJsonObject(c.req, 4096);
  const keys = (b.keys ?? {}) as Record<string, unknown>;
  if (!pushEndpointOk(b.endpoint) || !pushKeysOk(keys.p256dh, keys.auth)) throw new HttpError(400, "bad_subscription", { message: "This browser's notifications aren't supported." });
  await enforce(c.env, `push:${user.id}`, 60, 86_400);
  await c.env.DB.batch([
    // the same browser with another account signed in: it belongs to whoever is signed in now
    c.env.DB.prepare(
      `INSERT INTO push_subs (id, user_id, session_id, endpoint, p256dh, auth, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT (endpoint) DO UPDATE SET user_id = excluded.user_id, session_id = excluded.session_id, p256dh = excluded.p256dh, auth = excluded.auth, created_at = excluded.created_at`,
    ).bind(newId(), user.id, c.session.id, b.endpoint, keys.p256dh as string, keys.auth as string, nowIso()),
    c.env.DB.prepare("DELETE FROM push_subs WHERE user_id = ?1 AND id NOT IN (SELECT id FROM push_subs WHERE user_id = ?1 ORDER BY created_at DESC LIMIT ?2)").bind(user.id, PER_PERSON),
  ]);
  return json({ ok: true }, {}, 201);
}

async function unsubscribe(c: Ctx): Promise<Response> {
  const user = requireUser(c);
  const b = await readJsonObject(c.req, 4096);
  if (typeof b.endpoint !== "string") throw new HttpError(400, "bad_subscription");
  await c.env.DB.prepare("DELETE FROM push_subs WHERE endpoint = ? AND user_id = ?").bind(b.endpoint.slice(0, 1024), user.id).run();
  return json({ ok: true });
}

async function test(c: Ctx): Promise<Response> {
  const user = requireUser(c);
  const b = await readJsonObject(c.req, 4096);
  await enforce(c.env, `push_test:${user.id}`, 10, 3_600);
  const to = await c.env.DB.prepare(`SELECT p.endpoint, p.p256dh, p.auth ${CURRENT} WHERE p.endpoint = ?2 AND p.user_id = ?3`).bind(nowIso(), typeof b.endpoint === "string" ? b.endpoint : "", user.id).first<PushTarget>();
  if (!to || !pushKey(c.env)) throw new HttpError(404, "not_subscribed", { message: "Turn notifications on for this device first." });
  const r = await sendPush(c.env, to, { title: "Notifications are working", body: "Your alerts and consideration updates will arrive like this.", link: "/app/account", tag: "test" }, 600);
  if (r !== "sent") throw new HttpError(502, "push_failed", { message: "The notification couldn't be sent. Turn notifications off and on again." });
  return json({ ok: true });
}

export const pushRoutes: RouteDef[] = [
  { method: "POST", path: "/api/v1/push", auth: "user", handler: subscribe },
  { method: "DELETE", path: "/api/v1/push", auth: "user", handler: unsubscribe },
  { method: "POST", path: "/api/v1/push/test", auth: "user", handler: test },
];
