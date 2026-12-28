// /api/v1/rooms/*: what a signed-in (or browsing) user sees and does in the two rooms.
// Every write is scoped by the signed-in user's id. Follows, saves and holdings belong to the user, so
// they can still be read, sold and removed after a plan lapses; only adding needs the plan.
import { all, changes, first, newId, nowIso, run } from "../lib/db";
import { json } from "../lib/edge";
import { HttpError, readJsonObject } from "../lib/http";
import * as v from "../lib/validate";
import type { Ctx, RouteDef } from "../api/context";
import { param, requireUser } from "../api/context";
import { BY_SYMBOL } from "../market/instruments";
import type { SignalRow } from "../market/service";
import { publicSignal } from "../market/universe";
import { day, hasRoom, investable, latestToday, publicIdea, publicUpdate, requireRoom, ROOM_PLANS, updatesFor, type IdeaRow } from "./shared";

const MAX_FOLLOWS = 200;
const MAX_SAVES = 200;
const MAX_HOLDINGS = 500;

/* ---------------- trade room ---------------- */

async function tradeRoom(c: Ctx): Promise<Response> {
  const access = hasRoom(c.user, "trade");
  const [open, followed] = await Promise.all([
    all<SignalRow>(c.env, "SELECT * FROM live_signals WHERE status IN ('pending', 'active', 't1_hit') AND held = 0 AND published = 1 ORDER BY issued_at DESC LIMIT 200"),
    c.user
      ? all<SignalRow & { followed_at: string }>(
          c.env,
          "SELECT s.*, f.added_at AS followed_at FROM room_follows f JOIN live_signals s ON s.id = f.signal_id WHERE f.user_id = ? AND s.held = 0 AND s.published = 1 ORDER BY f.added_at DESC LIMIT ?",
          c.user.id,
          MAX_FOLLOWS,
        )
      : [],
  ]);
  const ups = await updatesFor(c.env, "call_updates", [...new Set([...open, ...followed].map((s) => s.id))]);
  const now = Date.now();
  const at = new Map(followed.map((f) => [f.id, f.followed_at]));
  const view = (s: SignalRow) => {
    const u = ups.get(s.id) ?? [];
    return { ...publicSignal(s, now), followedAt: at.get(s.id) ?? null, updateCount: u.length, updates: access ? u.map(publicUpdate) : [] };
  };
  return json({ access, plans: ROOM_PLANS.trade, open: open.map(view), closed: followed.filter((s) => s.status === "closed").map(view) });
}

async function follow(c: Ctx): Promise<Response> {
  const user = requireUser(c);
  requireRoom(user, "trade");
  const id = v.signalId(param(c, "id"), "id");
  const s = await first<{ status: string }>(c.env, "SELECT status FROM live_signals WHERE id = ? AND held = 0 AND published = 1", id);
  if (!s) throw new HttpError(404, "not_found");
  if (s.status === "closed") throw new HttpError(409, "call_closed", { message: "This call has already closed." });
  // One statement, so two tabs can't both slip past the cap.
  const res = await run(
    c.env,
    "INSERT OR IGNORE INTO room_follows (user_id, signal_id, added_at) SELECT ?1, ?2, ?3 WHERE (SELECT COUNT(*) FROM room_follows WHERE user_id = ?1) < ?4",
    user.id,
    id,
    nowIso(),
    MAX_FOLLOWS,
  );
  if (!changes(res) && !(await first(c.env, "SELECT 1 AS x FROM room_follows WHERE user_id = ? AND signal_id = ?", user.id, id))) throw new HttpError(409, "limit_reached", { limit: MAX_FOLLOWS });
  return json({ ok: true });
}

async function unfollow(c: Ctx): Promise<Response> {
  const user = requireUser(c);
  await run(c.env, "DELETE FROM room_follows WHERE user_id = ? AND signal_id = ?", user.id, v.signalId(param(c, "id"), "id"));
  return json({ ok: true });
}

/* ---------------- invest room ---------------- */

interface HoldingRow {
  id: string;
  symbol: string;
  idea_id: string | null;
  qty: number;
  buy_price: number;
  bought_on: string;
  note: string | null;
  sell_price: number | null;
  sold_on: string | null;
}
const HOLDING_COLS = "id, symbol, idea_id, qty, buy_price, bought_on, note, sell_price, sold_on";
const holdingOut = (h: HoldingRow) => ({
  id: h.id,
  symbol: h.symbol,
  currency: BY_SYMBOL.get(h.symbol)?.currency ?? "USD",
  ideaId: h.idea_id,
  qty: h.qty,
  buyPrice: h.buy_price,
  boughtOn: h.bought_on,
  note: h.note,
  sellPrice: h.sell_price,
  soldOn: h.sold_on,
});

async function investRoom(c: Ctx): Promise<Response> {
  const access = hasRoom(c.user, "invest");
  const uid = c.user?.id ?? null;
  const [ideas, saves, holdings] = await Promise.all([
    all<IdeaRow>(c.env, "SELECT * FROM invest_ideas WHERE hidden_at IS NULL ORDER BY status = 'closed', published_at DESC LIMIT 200"),
    uid ? all<{ idea_id: string }>(c.env, "SELECT idea_id FROM idea_saves WHERE user_id = ? LIMIT ?", uid, MAX_SAVES) : [],
    uid ? all<HoldingRow>(c.env, `SELECT ${HOLDING_COLS} FROM holdings WHERE user_id = ? ORDER BY bought_on DESC, created_at DESC LIMIT ?`, uid, MAX_HOLDINGS * 2) : [],
  ]);
  const ups = await updatesFor(c.env, "idea_updates", ideas.map((i) => i.id));
  const saved = new Set(saves.map((s) => s.idea_id));
  return json({
    access,
    plans: ROOM_PLANS.invest,
    ideas: ideas.map((i) => ({ ...publicIdea(i, ups.get(i.id) ?? [], access), saved: saved.has(i.id) })),
    holdings: holdings.map(holdingOut),
  });
}

async function saveIdea(c: Ctx): Promise<Response> {
  const user = requireUser(c);
  requireRoom(user, "invest");
  const id = v.uuid(param(c, "id"));
  if (!(await first(c.env, "SELECT 1 AS x FROM invest_ideas WHERE id = ? AND hidden_at IS NULL", id))) throw new HttpError(404, "not_found");
  const n = await first<{ n: number }>(c.env, "SELECT COUNT(*) AS n FROM idea_saves WHERE user_id = ?", user.id);
  if ((n?.n ?? 0) >= MAX_SAVES) throw new HttpError(409, "limit_reached", { limit: MAX_SAVES });
  await run(c.env, "INSERT OR IGNORE INTO idea_saves (user_id, idea_id, added_at) VALUES (?, ?, ?)", user.id, id, nowIso());
  return json({ ok: true });
}

async function unsaveIdea(c: Ctx): Promise<Response> {
  const user = requireUser(c);
  await run(c.env, "DELETE FROM idea_saves WHERE user_id = ? AND idea_id = ?", user.id, v.uuid(param(c, "id")));
  return json({ ok: true });
}

const qtyOf = (x: unknown) => v.num(x, "qty", { gt: 0, max: 1e12 });
const priceOf = (x: unknown, f: string) => v.num(x, f, { gt: 0, max: 1e12 });
function pastDay(x: unknown, field: string): string {
  const d = day(x, field);
  if (d > latestToday()) throw v.invalid(field, "can't be in the future");
  return d;
}

function lot(body: Record<string, unknown>) {
  return {
    qty: qtyOf(body.qty),
    price: priceOf(body.buyPrice, "buyPrice"),
    on: pastDay(body.boughtOn, "boughtOn"),
    note: v.optStr(body.note, "note", { max: 300 }) ?? null,
  };
}

async function addHolding(c: Ctx): Promise<Response> {
  const user = requireUser(c);
  requireRoom(user, "invest");
  const body = await readJsonObject(c.req, 4096);
  const def = investable(body.symbol);
  const l = lot(body);
  const ideaId = body.ideaId === undefined || body.ideaId === null ? null : v.uuid(body.ideaId, "ideaId");
  if (ideaId && !(await first(c.env, "SELECT 1 AS x FROM invest_ideas WHERE id = ? AND symbol = ? AND hidden_at IS NULL", ideaId, def.symbol))) throw v.invalid("ideaId", "doesn't match this instrument");
  const id = newId();
  const now = nowIso();
  const res = await run(
    c.env,
    `INSERT INTO holdings (id, user_id, symbol, idea_id, qty, buy_price, bought_on, note, created_at, updated_at)
     SELECT ?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?9 WHERE (SELECT COUNT(*) FROM holdings WHERE user_id = ?2) < ?10`,
    id, user.id, def.symbol, ideaId, l.qty, l.price, l.on, l.note, now, MAX_HOLDINGS,
  );
  if (!changes(res)) throw new HttpError(409, "limit_reached", { limit: MAX_HOLDINGS });
  return json({ ok: true, id }, {}, 201);
}

async function ownHolding(c: Ctx, userId: string): Promise<HoldingRow> {
  const h = await first<HoldingRow>(c.env, `SELECT ${HOLDING_COLS} FROM holdings WHERE id = ? AND user_id = ?`, v.uuid(param(c, "id")), userId);
  if (!h) throw new HttpError(404, "not_found");
  return h;
}

const changed = () => new HttpError(409, "holding_changed", { message: "This holding changed since you opened it. Refresh and try again." });

async function editHolding(c: Ctx): Promise<Response> {
  const user = requireUser(c);
  const h = await ownHolding(c, user.id);
  const l = lot(await readJsonObject(c.req, 4096));
  const res = await run(
    c.env,
    "UPDATE holdings SET qty = ?, buy_price = ?, bought_on = ?, note = ?, updated_at = ? WHERE id = ? AND user_id = ? AND sold_on IS NULL AND qty = ?",
    l.qty, l.price, l.on, l.note, nowIso(), h.id, user.id, h.qty,
  );
  if (!changes(res)) throw changed();
  return json({ ok: true });
}

/** Sell all or part of a lot. A part sale splits it: the sold part becomes its own closed row. */
async function sellHolding(c: Ctx): Promise<Response> {
  const user = requireUser(c);
  const h = await ownHolding(c, user.id);
  if (h.sold_on) throw new HttpError(409, "already_sold", { message: "This holding is already sold." });
  const body = await readJsonObject(c.req, 2048);
  const qty = qtyOf(body.qty);
  const price = priceOf(body.sellPrice, "sellPrice");
  const on = pastDay(body.soldOn, "soldOn");
  if (on < h.bought_on) throw v.invalid("soldOn", "can't be before you bought it");
  if (qty > h.qty) throw v.invalid("qty", `is more than you hold (${h.qty})`);
  const now = nowIso();
  const db = c.env.DB;
  const left = Math.round((h.qty - qty) * 1e10) / 1e10;
  if (left <= 0) {
    const res = await run(c.env, "UPDATE holdings SET sell_price = ?, sold_on = ?, updated_at = ? WHERE id = ? AND user_id = ? AND sold_on IS NULL AND qty = ?", price, on, now, h.id, user.id, h.qty);
    if (!changes(res)) throw changed();
    return json({ ok: true });
  }
  // One transaction; both statements require the lot to be exactly as read, so a double click can't sell twice.
  const guard = "id = ? AND user_id = ? AND sold_on IS NULL AND qty = ?";
  const [ins] = await db.batch([
    db
      .prepare(
        `INSERT INTO holdings (id, user_id, symbol, idea_id, qty, buy_price, bought_on, note, sell_price, sold_on, created_at, updated_at)
         SELECT ?, user_id, symbol, idea_id, ?, buy_price, bought_on, note, ?, ?, ?, ? FROM holdings WHERE ${guard}`,
      )
      .bind(newId(), qty, price, on, now, now, h.id, user.id, h.qty),
    db.prepare(`UPDATE holdings SET qty = ?, updated_at = ? WHERE ${guard}`).bind(left, now, h.id, user.id, h.qty),
  ]);
  if (!ins || !changes(ins)) throw changed();
  return json({ ok: true });
}

async function removeHolding(c: Ctx): Promise<Response> {
  const user = requireUser(c);
  const res = await run(c.env, "DELETE FROM holdings WHERE id = ? AND user_id = ?", v.uuid(param(c, "id")), user.id);
  if (!changes(res)) throw new HttpError(404, "not_found");
  return json({ ok: true });
}

export const roomRoutes: RouteDef[] = [
  { method: "GET", path: "/api/v1/rooms/trade", auth: "optional", handler: tradeRoom },
  { method: "POST", path: "/api/v1/rooms/trade/:id/follow", auth: "user", handler: follow },
  { method: "DELETE", path: "/api/v1/rooms/trade/:id/follow", auth: "user", handler: unfollow },
  { method: "GET", path: "/api/v1/rooms/invest", auth: "optional", handler: investRoom },
  { method: "POST", path: "/api/v1/rooms/invest/ideas/:id/save", auth: "user", handler: saveIdea },
  { method: "DELETE", path: "/api/v1/rooms/invest/ideas/:id/save", auth: "user", handler: unsaveIdea },
  { method: "POST", path: "/api/v1/rooms/invest/holdings", auth: "user", handler: addHolding },
  { method: "PUT", path: "/api/v1/rooms/invest/holdings/:id", auth: "user", handler: editHolding },
  { method: "POST", path: "/api/v1/rooms/invest/holdings/:id/sell", auth: "user", handler: sellHolding },
  { method: "DELETE", path: "/api/v1/rooms/invest/holdings/:id", auth: "user", handler: removeHolding },
];
