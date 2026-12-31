// Trade journal. Every query is scoped by the signed-in person, so another person's id is simply not found.
import { json } from "../lib/edge";
import { all, changes, first, nowIso } from "../lib/db";
import { HttpError, notFound, readJsonObject } from "../lib/http";
import { enforce } from "../lib/ratelimit";
import * as v from "../lib/validate";
import type { Ctx, RouteDef } from "./context";
import { param, requireUser } from "./context";

export const JOURNAL_MAX = 1000;
const SAVES_PER_DAY = 400;
const SYMBOL = /^[A-Z0-9][A-Z0-9&._:-]{0,23}$/;
const COLS = `id, symbol, kind, contract, side, qty, entry, stop, target, opened_on AS openedOn, exit_price AS exit, closed_on AS closedOn, charges, reason, lesson`;

const today = () => new Date(Date.now() + 330 * 60_000).toISOString().slice(0, 10);
function day(x: unknown, field: string): string {
  const t = typeof x === "string" && /^\d{4}-\d{2}-\d{2}$/.test(x) ? Date.parse(x) : NaN;
  if (!Number.isFinite(t) || new Date(t).toISOString().slice(0, 10) !== x) throw v.invalid(field, "must be a date");
  if (x < "1990-01-01") throw v.invalid(field, "is too long ago");
  if (x > today()) throw v.invalid(field, "can't be in the future");
  return x;
}
const price = (x: unknown, field: string) => v.num(x, field, { gt: 0, max: 1e9 });
const maybe = <T>(x: unknown, read: (x: unknown) => T): T | null => (x === undefined || x === null ? null : read(x));

export function readTrade(b: Record<string, unknown>) {
  const side = v.oneOf(b.side, "side", ["buy", "sell"] as const);
  const entry = price(b.entry, "entry");
  const stop = maybe(b.stop, (x) => price(x, "stop"));
  const target = maybe(b.target, (x) => price(x, "target"));
  const up = side === "buy" ? 1 : -1;
  if (stop !== null && (entry - stop) * up <= 0) throw v.invalid("stop", side === "buy" ? "must be below the entry price" : "must be above the entry price");
  if (target !== null && (target - entry) * up <= 0) throw v.invalid("target", side === "buy" ? "must be above the entry price" : "must be below the entry price");
  const openedOn = day(b.openedOn, "openedOn");
  // an option can end worthless, so an exit of 0 is real
  const exit = maybe(b.exit, (x) => v.num(x, "exit", { min: 0, max: 1e9 }));
  const closedOn = maybe(b.closedOn, (x) => day(x, "closedOn"));
  if ((exit === null) !== (closedOn === null)) throw v.invalid(exit === null ? "exit" : "closedOn", "is needed to close the trade");
  if (closedOn !== null && closedOn < openedOn) throw v.invalid("closedOn", "can't be before the day you opened it");
  return {
    symbol: v.str(b.symbol, "symbol", { max: 24, pattern: SYMBOL }),
    kind: v.oneOf(b.kind, "kind", ["share", "future", "option"] as const),
    contract: v.optStr(b.contract, "contract", { max: 60 }) ?? null,
    side,
    qty: v.num(b.qty, "qty", { gt: 0, max: 1e9 }),
    entry,
    stop,
    target,
    openedOn,
    exit,
    closedOn,
    charges: maybe(b.charges, (x) => v.num(x, "charges", { min: 0, max: 1e9 })) ?? 0,
    reason: v.optStr(b.reason, "reason", { max: 500, multiline: true }) ?? null,
    lesson: v.optStr(b.lesson, "lesson", { max: 500, multiline: true }) ?? null,
  };
}

async function list(c: Ctx): Promise<Response> {
  const user = requireUser(c);
  return json({ items: await all(c.env, `SELECT ${COLS} FROM journal WHERE user_id = ? ORDER BY opened_on DESC, created_at DESC LIMIT ${JOURNAL_MAX}`, user.id), limit: JOURNAL_MAX });
}

/** Adds or replaces one trade. Sending the same thing twice changes nothing more. */
async function save(c: Ctx): Promise<Response> {
  const user = requireUser(c);
  const id = v.uuid(param(c, "id"));
  const t = readTrade(await readJsonObject(c.req, 8192));
  await enforce(c.env, `journal:${user.id}`, SAVES_PER_DAY, 86_400);
  const res = await c.env.DB.prepare(
    `INSERT INTO journal (id, user_id, symbol, kind, contract, side, qty, entry, stop, target, opened_on, exit_price, closed_on, charges, reason, lesson, created_at, updated_at)
     SELECT ?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15, ?16, ?17, ?17
     WHERE (SELECT COUNT(*) FROM journal WHERE user_id = ?2) < ?18 OR EXISTS (SELECT 1 FROM journal WHERE id = ?1)
     ON CONFLICT (id) DO UPDATE SET symbol = ?3, kind = ?4, contract = ?5, side = ?6, qty = ?7, entry = ?8, stop = ?9, target = ?10,
       opened_on = ?11, exit_price = ?12, closed_on = ?13, charges = ?14, reason = ?15, lesson = ?16, updated_at = ?17
     WHERE journal.user_id = ?2`,
  )
    .bind(id, user.id, t.symbol, t.kind, t.contract, t.side, t.qty, t.entry, t.stop, t.target, t.openedOn, t.exit, t.closedOn, t.charges, t.reason, t.lesson, nowIso(), JOURNAL_MAX)
    .run();
  if (!changes(res)) {
    if (await first(c.env, "SELECT 1 AS x FROM journal WHERE id = ?", id)) throw notFound();
    throw new HttpError(409, "journal_full", { limit: JOURNAL_MAX });
  }
  return json({ trade: { id, ...t } });
}

async function remove(c: Ctx): Promise<Response> {
  const user = requireUser(c);
  await c.env.DB.prepare("DELETE FROM journal WHERE id = ? AND user_id = ?").bind(v.uuid(param(c, "id")), user.id).run();
  return json({ ok: true });
}

export const journalRoutes: RouteDef[] = [
  { method: "GET", path: "/api/v1/journal", auth: "user", handler: list },
  { method: "PUT", path: "/api/v1/journal/:id", auth: "user", handler: save },
  { method: "DELETE", path: "/api/v1/journal/:id", auth: "user", handler: remove },
];
