// GET /api/v1/analysts: the AI Analysts (fixed rules, a nightly list each) and the people who publish calls.
// Every AI Analyst's record and count is open to all; its list needs the plan it is named after.
import { all } from "../lib/db";
import { json } from "../lib/edge";
import { effectivePlan, planRank } from "../lib/plans";
import { AI_KEY, COST, HOLD, type AiSnapshot } from "../market/opps";
import { LIVE_KEY, listPrices, parseLive } from "../market/live";
import { d1Db, parseJson, readSnapshotsStmt } from "../market/store";
import type { Ctx, RouteDef } from "./context";

interface PersonRow {
  id: string;
  name: string;
  reg_no: string | null;
  status: string;
  bio: string | null;
  focus: string | null;
  created_at: string;
  calls: number;
  closed: number;
  wins: number;
  losses: number;
  total_r: number | null;
  last_call: string | null;
  ideas: number;
}
interface OpenRow {
  analyst_id: string;
  symbol: string;
  direction: string;
  status: string;
  issued_at: string;
}

async function page(c: Ctx): Promise<Response> {
  const rank = planRank(c.user ? effectivePlan(c.user.plan, c.user.plan_expires_at) : "free");
  const db = d1Db(c.env.DB);
  const [[snaps], people, open] = await Promise.all([
    db.read([readSnapshotsStmt([AI_KEY, LIVE_KEY])]),
    all<PersonRow>(
      c.env,
      `SELECT * FROM (
         SELECT a.id, a.name, a.reg_no, a.status, a.bio, a.focus, a.created_at, a.listed,
                COUNT(s.id) AS calls, COALESCE(SUM(s.status = 'closed'), 0) AS closed,
                COALESCE(SUM(s.status = 'closed' AND s.r > 0), 0) AS wins, COALESCE(SUM(s.status = 'closed' AND s.r < 0), 0) AS losses,
                SUM(CASE WHEN s.status = 'closed' THEN s.r END) AS total_r, MAX(s.issued_at) AS last_call,
                (SELECT COUNT(*) FROM invest_ideas i WHERE i.analyst_id = a.id AND i.hidden_at IS NULL) AS ideas
         FROM analysts a LEFT JOIN live_signals s ON s.analyst_id = a.id AND s.published = 1 AND s.held = 0
         GROUP BY a.id)
       WHERE calls > 0 OR ideas > 0 OR (listed = 1 AND status = 'active')
       ORDER BY status = 'disabled', last_call IS NULL, last_call DESC, created_at LIMIT 50`,
    ),
    all<OpenRow>(c.env, "SELECT analyst_id, symbol, direction, status, issued_at FROM live_signals WHERE analyst_id IS NOT NULL AND status IN ('pending', 'active', 't1_hit') AND held = 0 AND published = 1 ORDER BY issued_at DESC LIMIT 200"),
  ]);
  const row = (k: string) => snaps?.find((r) => r.key === k)?.json;
  const ai = parseJson<AiSnapshot | null>(row(AI_KEY), null);
  const px = listPrices(parseLive(row(LIVE_KEY)), ai?.date ?? "", Date.now());
  return json({
    ai: ai && {
      date: ai.date,
      scanned: ai.scanned,
      hold: HOLD,
      prices: { state: px.state, asOf: px.asOf },
      costPct: COST * 100,
      tiers: ai.tiers.map((t) => {
        const access = rank >= planRank(t.id);
        return { id: t.id, access, count: t.rows.length, record: t.record, rows: access ? t.rows.map((r) => ({ ...r, ...px.price(r) })) : [] };
      }),
    },
    people: people.map((p) => ({
      id: p.id,
      name: p.name,
      regNo: p.reg_no,
      active: p.status === "active",
      bio: p.bio,
      focus: p.focus,
      calls: p.calls,
      closed: p.closed,
      wins: p.wins,
      losses: p.losses,
      totalR: p.total_r === null ? null : Math.round(p.total_r * 100) / 100,
      ideas: p.ideas,
      lastCallAt: p.last_call,
      open: open.filter((o) => o.analyst_id === p.id).slice(0, 10).map((o) => ({ symbol: o.symbol, direction: o.direction, status: o.status })),
    })),
  });
}

export const analystPageRoutes: RouteDef[] = [{ method: "GET", path: "/api/v1/analysts", auth: "optional", handler: page }];
