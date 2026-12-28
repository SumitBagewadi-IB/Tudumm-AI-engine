// Shared by the user, analyst and admin sides of the trade room and invest room.
import type { Env } from "../env";
import { all, first } from "../lib/db";
import { HttpError } from "../lib/http";
import { effectivePlan, type PlanId } from "../lib/plans";
import type { UserRow } from "../lib/session";
import * as v from "../lib/validate";
import { BY_SYMBOL } from "../market/instruments";
import type { InstrumentDef } from "../market/types";

export const STANCES = ["buy", "hold", "reduce"] as const;
export type Stance = (typeof STANCES)[number];

/** Which plans open each room. Enforced here, never only in the UI. */
export const ROOM_PLANS = { trade: ["pro", "elite"], invest: ["elite"] } as const satisfies Record<string, readonly PlanId[]>;
export type Room = keyof typeof ROOM_PLANS;

export function hasRoom(user: UserRow | null, room: Room): boolean {
  return !!user && (ROOM_PLANS[room] as readonly PlanId[]).includes(effectivePlan(user.plan, user.plan_expires_at));
}

export function requireRoom(user: UserRow, room: Room): void {
  if (!hasRoom(user, room)) {
    const plan = ROOM_PLANS[room][0];
    throw new HttpError(403, "plan_required", { plan, message: room === "trade" ? "The trade room is part of Pro and Elite." : "The invest room is part of Elite." });
  }
}

/** Things a person can own for years: not currency pairs, and not an index itself. */
export function investable(x: unknown): InstrumentDef {
  const def = BY_SYMBOL.get(v.symbol(x));
  if (!def) throw v.invalid("symbol", "isn't an instrument Tudumm covers");
  if (def.assetClass === "fx" || def.assetClass === "index") throw v.invalid("symbol", "can't be held as an investment here");
  return def;
}

/** Calendar date, YYYY-MM-DD. */
export function day(x: unknown, field: string): string {
  const s = v.str(x, field, { max: 10, pattern: /^\d{4}-\d{2}-\d{2}$/ });
  const t = Date.parse(`${s}T00:00:00.000Z`);
  if (!Number.isFinite(t) || new Date(t).toISOString().slice(0, 10) !== s || s < "1970-01-01") throw v.invalid(field, "must be a real date");
  return s;
}

/** The furthest-ahead "today" anywhere on earth (UTC+14), so nobody's local today is rejected. */
export const latestToday = (now = Date.now()) => new Date(now + 14 * 3_600_000).toISOString().slice(0, 10);

export interface Quote {
  price: number;
  as_of: string;
}
export const quoteOf = (env: Env, symbol: string) => first<Quote>(env, "SELECT price, as_of FROM quotes WHERE symbol = ? AND price > 0", symbol);

export interface IdeaRow {
  id: string;
  symbol: string;
  market: string;
  analyst_id: string;
  analyst_name: string;
  analyst_reg_no: string | null;
  disclosure: string;
  title: string;
  thesis: string;
  risks: string;
  invalidation: string;
  horizon_months: number;
  first_stance: Stance;
  price: number;
  price_as_of: string;
  published_at: string;
  stance: Stance;
  review_by: string;
  status: "active" | "closed";
  closed_at: string | null;
  close_reason: string | null;
  close_price: number | null;
  close_price_as_of: string | null;
  updated_at: string;
  hidden_at: string | null;
}

export interface UpdateRow {
  id: string;
  ref: string;
  analyst_name: string;
  stance: Stance | null;
  body: string;
  price: number | null;
  created_at: string;
}

/** Visible updates for a set of ideas or calls, oldest first, grouped by parent id. */
export async function updatesFor(env: Env, table: "idea_updates" | "call_updates", ids: string[]): Promise<Map<string, UpdateRow[]>> {
  const out = new Map<string, UpdateRow[]>();
  if (!ids.length) return out;
  const sql =
    table === "idea_updates"
      ? "SELECT id, idea_id AS ref, analyst_name, stance, body, price, created_at FROM idea_updates WHERE hidden_at IS NULL AND idea_id IN (SELECT value FROM json_each(?)) ORDER BY created_at LIMIT 2000"
      : "SELECT id, signal_id AS ref, analyst_name, NULL AS stance, body, NULL AS price, created_at FROM call_updates WHERE hidden_at IS NULL AND signal_id IN (SELECT value FROM json_each(?)) ORDER BY created_at LIMIT 2000";
  for (const r of await all<UpdateRow>(env, sql, JSON.stringify(ids))) out.set(r.ref, [...(out.get(r.ref) ?? []), r]);
  return out;
}

export const publicUpdate = (u: UpdateRow) => ({ id: u.id, by: u.analyst_name, stance: u.stance, body: u.body, price: u.price, at: u.created_at });

/** `open` = the reader may see the research itself. Closed ideas keep a public result either way. */
export function publicIdea(r: IdeaRow, updates: UpdateRow[], open: boolean) {
  const closed = r.status === "closed";
  return {
    id: r.id,
    symbol: r.symbol,
    title: r.title,
    analyst: { name: r.analyst_name, regNo: r.analyst_reg_no },
    disclosure: r.disclosure,
    horizonMonths: r.horizon_months,
    publishedAt: r.published_at,
    status: r.status,
    updateCount: updates.length,
    locked: !open,
    firstStance: open || closed ? r.first_stance : null,
    stance: open || closed ? r.stance : null,
    price: open || closed ? r.price : null,
    priceAsOf: open || closed ? r.price_as_of : null,
    closedAt: r.closed_at,
    closePrice: r.close_price,
    closePriceAsOf: r.close_price_as_of,
    closeReason: open ? r.close_reason : null,
    thesis: open ? r.thesis : null,
    risks: open ? r.risks : null,
    invalidation: open ? r.invalidation : null,
    reviewBy: open ? r.review_by : null,
    updates: open ? updates.map(publicUpdate) : [],
  };
}
