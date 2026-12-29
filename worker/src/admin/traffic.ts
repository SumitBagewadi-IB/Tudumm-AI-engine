// GET /api/admin/traffic?days=30: where visitors come from, and what became of them.
import { json } from "../lib/edge";
import { intParam } from "../lib/validate";
import { requireAdmin, type Ctx, type RouteDef } from "../api/context";
import { NIGHTLY_SEATS } from "../api/nightly";
import { isFlagOn } from "../lib/flags";

type R = Record<string, unknown>;
async function traffic(c: Ctx): Promise<Response> {
  requireAdmin(c);
  const days = intParam(c.url.searchParams.get("days"), 30, 1, 90);
  const since = new Date(Date.now() - days * 86_400_000).toISOString();
  const db = c.env.DB;
  // a visitor counts once, under the source of their first visit in the window
  const visits = `SELECT anon_id, COALESCE(json_extract(props, '$.source'), 'direct') AS source, json_extract(props, '$.campaign') AS campaign, MIN(created_at) AS at
                  FROM events WHERE name = 'visit' AND created_at >= ?1 AND anon_id IS NOT NULL AND json_valid(props) GROUP BY anon_id`;
  const [seen, joined, list, seats, brokers] = await db.batch([
    db.prepare(`SELECT v.source, v.campaign, COUNT(*) AS visitors,
                  SUM(EXISTS (SELECT 1 FROM events e WHERE e.anon_id = v.anon_id AND e.name = 'signup_start' AND e.created_at >= ?1)) AS started
                FROM (${visits}) v GROUP BY 1, 2`).bind(since),
    db.prepare(`SELECT COALESCE(s.source, 'unknown') AS source, s.campaign, COUNT(*) AS accounts,
                  SUM(EXISTS (SELECT 1 FROM plan_trials t WHERE t.user_id = u.id)) AS trials,
                  SUM(EXISTS (SELECT 1 FROM payments p WHERE p.user_id = u.id AND p.status = 'captured')) AS payers,
                  COALESCE(SUM((SELECT SUM(p.amount_minor) FROM payments p WHERE p.user_id = u.id AND p.status = 'captured' AND p.currency = 'INR')), 0) AS paise
                FROM users u LEFT JOIN user_sources s ON s.user_id = u.id WHERE u.created_at >= ?1 AND u.status <> 'deleted' GROUP BY 1, 2`).bind(since),
    db.prepare("SELECT COALESCE(source, 'unknown') AS source, COUNT(*) AS n FROM nightly_subscribers WHERE confirmed_at >= ?1 GROUP BY 1").bind(since),
    db.prepare("SELECT COALESCE(SUM(confirmed_at IS NOT NULL), 0) AS confirmed, COALESCE(SUM(confirmed_at IS NULL), 0) AS unconfirmed, MAX(last_list) AS last_list FROM nightly_subscribers"),
    db.prepare("SELECT broker, SUM(w) AS wishes, SUM(l) AS links FROM (SELECT broker, 1 AS w, 0 AS l FROM broker_wishes UNION ALL SELECT broker, 0, 1 FROM broker_links) GROUP BY 1 ORDER BY 2 DESC, 3 DESC"),
  ]);
  const rows = new Map<string, { source: string; campaign: string | null; visitors: number; started: number; nightly: number; accounts: number; trials: number; payers: number; paise: number }>();
  const row = (r: R) => {
    const source = String(r.source);
    const campaign = r.campaign ? String(r.campaign) : null;
    const key = `${source}|${campaign ?? ""}`;
    let x = rows.get(key);
    if (!x) rows.set(key, (x = { source, campaign, visitors: 0, started: 0, nightly: 0, accounts: 0, trials: 0, payers: 0, paise: 0 }));
    return x;
  };
  for (const r of (seen?.results ?? []) as R[]) Object.assign(row(r), { visitors: Number(r.visitors), started: Number(r.started) });
  for (const r of (joined?.results ?? []) as R[]) Object.assign(row(r), { accounts: Number(r.accounts), trials: Number(r.trials), payers: Number(r.payers), paise: Number(r.paise) });
  for (const r of (list?.results ?? []) as R[]) row(r).nightly += Number(r.n);
  const s = (seats?.results?.[0] ?? {}) as R;
  return json({
    days,
    sources: [...rows.values()].sort((a, b) => b.paise - a.paise || b.accounts - a.accounts || b.visitors - a.visitors),
    brokers: brokers?.results ?? [],
    nightly: { open: await isFlagOn(c.env, "nightly_email"), confirmed: Number(s.confirmed ?? 0), unconfirmed: Number(s.unconfirmed ?? 0), seats: NIGHTLY_SEATS, lastSent: s.last_list ?? null },
  });
}
export const adminTrafficRoutes: RouteDef[] = [{ method: "GET", path: "/api/admin/traffic", auth: "admin", handler: traffic }];
