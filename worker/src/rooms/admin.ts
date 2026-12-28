// /api/admin/rooms: everything analysts posted in the two rooms, with hide / show. Nothing is ever deleted.
import { auditStmt } from "../lib/audit";
import { all, changes, nowIso } from "../lib/db";
import { json } from "../lib/edge";
import { HttpError, readJsonObject } from "../lib/http";
import * as v from "../lib/validate";
import type { Ctx, RouteDef } from "../api/context";
import { requireAdmin } from "../api/context";

const TABLES = { idea: "invest_ideas", idea_update: "idea_updates", call_update: "call_updates" } as const;

async function list(c: Ctx): Promise<Response> {
  requireAdmin(c);
  const rows = await all<{ kind: string; id: string; symbol: string; analyst: string; title: string | null; body: string; at: string; hidden_at: string | null }>(
    c.env,
    `SELECT * FROM (SELECT 'idea' AS kind, id, symbol, analyst_name AS analyst, title, thesis AS body, published_at AS at, hidden_at FROM invest_ideas ORDER BY published_at DESC LIMIT 100)
     UNION ALL
     SELECT * FROM (SELECT 'idea_update', u.id, i.symbol, u.analyst_name, i.title, u.body, u.created_at, u.hidden_at FROM idea_updates u JOIN invest_ideas i ON i.id = u.idea_id ORDER BY u.created_at DESC LIMIT 100)
     UNION ALL
     SELECT * FROM (SELECT 'call_update', id, symbol, analyst_name, signal_id, body, created_at, hidden_at FROM call_updates ORDER BY created_at DESC LIMIT 100)
     ORDER BY at DESC`,
  );
  return json({ items: rows.map(({ hidden_at, ...r }) => ({ ...r, hidden: hidden_at !== null })) });
}

async function setHidden(c: Ctx): Promise<Response> {
  const a = requireAdmin(c);
  const b = await readJsonObject(c.req, 4096);
  const kind = v.oneOf(b.kind, "kind", ["idea", "idea_update", "call_update"] as const);
  const id = v.uuid(b.id);
  const hidden = v.bool(b.hidden, "hidden");
  const reason = v.str(b.reason, "reason", { min: 3, max: 250 });
  let res: D1Result[];
  try {
    res = await c.env.DB.batch([
      c.env.DB.prepare(`UPDATE ${TABLES[kind]} SET hidden_at = ? WHERE id = ?`).bind(hidden ? nowIso() : null, id),
      auditStmt(c.env, a.actor, hidden ? "rooms.hide" : "rooms.show", kind, id, { reason }),
    ]);
  } catch (e) {
    if (/UNIQUE/i.test(e instanceof Error ? e.message : "")) throw new HttpError(409, "idea_exists", { message: "The analyst has published a newer idea on this instrument. Hide that one first." });
    throw e;
  }
  if (!res[0] || !changes(res[0])) throw new HttpError(404, "not_found");
  return json({ ok: true });
}

export const adminRoomRoutes: RouteDef[] = [
  { method: "GET", path: "/api/admin/rooms", auth: "admin", handler: list },
  { method: "POST", path: "/api/admin/rooms/visibility", auth: "admin", handler: setHidden },
];
