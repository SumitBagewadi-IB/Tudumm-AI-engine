// "Tell me when a stock's mood changes", once an evening, and quiet hours for notifications.
import type { Env } from "../env";
import { first, nowIso } from "../lib/db";
import { json } from "../lib/edge";
import { HttpError, readJsonObject } from "../lib/http";
import * as v from "../lib/validate";
import type { Ctx, RouteDef } from "./context";
import { requireUser } from "./context";
import { sendNotes } from "./hooks";

interface Prefs { mood: number; quiet_from: number | null; quiet_to: number | null }
const out = (p: Prefs | null) => ({ mood: p?.mood === 1, quiet: p && p.quiet_from !== null && p.quiet_to !== null ? { from: p.quiet_from, to: p.quiet_to } : null });
const read = (env: Env, uid: string) => first<Prefs>(env, "SELECT mood, quiet_from, quiet_to FROM alert_prefs WHERE user_id = ?", uid);

async function getPrefs(c: Ctx): Promise<Response> {
  return json(out(await read(c.env, requireUser(c).id)));
}
/** Send only what changes: {mood: true} or {quiet: {from, to}} or {quiet: null}. */
async function putPrefs(c: Ctx): Promise<Response> {
  const user = requireUser(c);
  const b = await readJsonObject(c.req, 512);
  const now = await read(c.env, user.id);
  const mood = b.mood === undefined ? now?.mood === 1 : v.bool(b.mood, "mood");
  let [from, to] = [now?.quiet_from ?? null, now?.quiet_to ?? null];
  if (b.quiet === null) from = to = null;
  else if (b.quiet !== undefined) {
    const q = b.quiet as { from?: unknown; to?: unknown };
    const minute = (x: unknown, name: string) => {
      const n = v.num(x, name, { min: 0, max: 1439 });
      if (!Number.isInteger(n)) throw v.invalid(name, "must be a whole minute");
      return n;
    };
    from = minute(q?.from, "from");
    to = minute(q?.to, "to");
    if (from === to) throw new HttpError(400, "bad_request", { field: "to", message: "Choose two different times." });
  }
  await c.env.DB.prepare("INSERT INTO alert_prefs (user_id, mood, quiet_from, quiet_to, updated_at) VALUES (?1, ?2, ?3, ?4, ?5) ON CONFLICT (user_id) DO UPDATE SET mood = ?2, quiet_from = ?3, quiet_to = ?4, updated_at = ?5")
    .bind(user.id, mood ? 1 : 0, from, to, nowIso())
    .run();
  return json(out({ mood: mood ? 1 : 0, quiet_from: from, quiet_to: to }));
}
export const moodAlertRoutes: RouteDef[] = [
  { method: "GET", path: "/api/v1/alert-prefs", auth: "user", handler: getPrefs },
  { method: "PUT", path: "/api/v1/alert-prefs", auth: "user", cookieOnly: true, handler: putPrefs },
];

const NAME: Record<string, string> = { bull: "Bull", neutral: "Neutral", bear: "Bear" };
/** From 8 pm India time, after the evening data, so a day is told once and as it ended. Nothing goes out on a day without prices. */
export async function sendMoodChanges(env: Env, now: Date): Promise<number> {
  const ist = new Date(now.getTime() + 19_800_000);
  const minute = ist.getUTCHours() * 60 + ist.getUTCMinutes();
  if (minute < 20 * 60 || minute >= 23 * 60) return 0;
  const day = ist.toISOString().slice(0, 10);
  // one run a day: whoever writes the date first sends
  const mine = await env.DB.prepare(
    `INSERT INTO snapshots (key, json, as_of, source, updated_at) SELECT 'meta:mood_sent', ?1, ?2, 'engine', ?2 WHERE EXISTS (SELECT 1 FROM mood_history WHERE symbol IN ('NIFTY', 'RELIANCE', 'HDFCBANK', 'TCS') AND day = ?3)
     ON CONFLICT (key) DO UPDATE SET json = excluded.json, as_of = excluded.as_of, updated_at = excluded.updated_at WHERE snapshots.json <> excluded.json`,
  )
    .bind(JSON.stringify({ day }), nowIso(), day)
    .run();
  if (!Number(mine.meta?.changes ?? 0)) return 0;
  const res = await env.DB.prepare(
    `WITH mine AS (
       SELECT p.user_id, w.symbol FROM alert_prefs p JOIN users u ON u.id = p.user_id AND u.status = 'active' JOIN watchlist w ON w.user_id = p.user_id WHERE p.mood = 1
       UNION
       SELECT p.user_id, h.symbol FROM alert_prefs p JOIN users u ON u.id = p.user_id AND u.status = 'active' JOIN holdings h ON h.user_id = p.user_id AND h.sold_on IS NULL WHERE p.mood = 1)
     SELECT x.user_id, x.symbol, m.side, (SELECT o.side FROM mood_history o WHERE o.symbol = x.symbol AND o.day < ?1 ORDER BY o.day DESC LIMIT 1) AS prev
     FROM mine x JOIN mood_history m ON m.symbol = x.symbol AND m.day = ?1
     WHERE prev IS NOT NULL AND prev <> m.side ORDER BY x.user_id, x.symbol LIMIT 5000`,
  )
    .bind(day)
    .all<{ user_id: string; symbol: string; side: string; prev: string }>();
  const by = new Map<string, { symbol: string; side: string; prev: string }[]>();
  for (const r of res.results ?? []) by.set(r.user_id, [...(by.get(r.user_id) ?? []), r]);
  return sendNotes(
    env,
    [...by].slice(0, 1000).map(([user, l]) => {
      const one = l.length === 1 ? l[0]! : null;
      const lines = l.slice(0, 6).map((r) => `${r.symbol}: ${NAME[r.prev]} to ${NAME[r.side]}`);
      return {
        user,
        kind: "mood_change",
        title: one ? `${one.symbol} is now ${NAME[one.side]}` : `${l.length} of your stocks changed mood`,
        body: `${one ? `It was ${NAME[one.prev]} before.` : `${lines.join(". ")}.${l.length > 6 ? ` And ${l.length - 6} more.` : ""}`} This describes today's data. It isn't a forecast or advice.`,
        link: one ? `/app/i/${encodeURIComponent(one.symbol)}` : "/app",
        dedupe: `mood:${day}`,
      };
    }),
  );
}
