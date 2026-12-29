// /api/analyst/rooms/*: analysts post commentary on open calls and run their long-term ideas.
import { audit, auditStmt } from "../lib/audit";
import { all, changes, first, newId, nowIso } from "../lib/db";
import { json } from "../lib/edge";
import { HttpError, readJsonObject } from "../lib/http";
import * as v from "../lib/validate";
import type { Ctx, RouteDef } from "../api/context";
import { param, requireAnalyst } from "../api/context";
import { onRoomPost } from "../api/hooks";
import { ANALYST_STRATEGY } from "../market/analyst";
import { d1Db } from "../market/store";
import { readFlag, type SignalRow } from "../market/service";
import { day, investable, publicIdea, publicUpdate, quoteOf, STANCES, updatesFor, type IdeaRow, type Stance } from "./shared";

const STANCE_WORD: Record<Stance, string> = { buy: "Buy", hold: "Hold", reduce: "Reduce" };
const MAX_REVIEW_DAYS = 370;

async function rooms(c: Ctx): Promise<Response> {
  const a = requireAnalyst(c);
  const [calls, ideas] = await Promise.all([
    all<SignalRow>(c.env, "SELECT * FROM live_signals WHERE status IN ('pending', 'active', 't1_hit') AND held = 0 AND published = 1 ORDER BY issued_at DESC LIMIT 200"),
    all<IdeaRow>(c.env, "SELECT * FROM invest_ideas WHERE analyst_id = ? ORDER BY status = 'closed', published_at DESC LIMIT 200", a.id),
  ]);
  const [cu, iu] = await Promise.all([updatesFor(c.env, "call_updates", calls.map((x) => x.id)), updatesFor(c.env, "idea_updates", ideas.map((x) => x.id))]);
  return json({
    calls: calls.map((s) => ({
      id: s.id,
      symbol: s.symbol,
      direction: s.direction,
      status: s.status,
      by: s.analyst_id ? (s.analyst_name ?? "Analyst") : "engine",
      canPost: !s.analyst_id || s.analyst_id === a.id,
      issuedAt: s.issued_at,
      updates: (cu.get(s.id) ?? []).map(publicUpdate),
    })),
    ideas: ideas.map((i) => ({ ...publicIdea(i, iu.get(i.id) ?? [], true), hidden: i.hidden_at !== null })),
  });
}

/** Commentary only: levels, status and result of the call never change here. */
async function postCallUpdate(c: Ctx): Promise<Response> {
  const a = requireAnalyst(c);
  const id = v.signalId(param(c, "id"), "id");
  const body = v.str((await readJsonObject(c.req, 8192)).body, "body", { min: 5, max: 1000, multiline: true });
  const s = await first<{ symbol: string; status: string; analyst_id: string | null }>(c.env, "SELECT symbol, status, analyst_id FROM live_signals WHERE id = ? AND held = 0 AND published = 1", id);
  if (!s) throw new HttpError(404, "not_found");
  if (s.analyst_id && s.analyst_id !== a.id) throw new HttpError(403, "not_your_call", { message: "Only the analyst who published this call can post on it." });
  const uid = newId();
  const res = await c.env.DB.batch([
    c.env.DB.prepare(
      `INSERT INTO call_updates (id, signal_id, symbol, analyst_id, analyst_name, analyst_reg_no, body, created_at)
       SELECT ?, id, symbol, ?, ?, ?, ?, ? FROM live_signals WHERE id = ? AND status <> 'closed'`,
    ).bind(uid, a.id, a.name, a.regNo, body, nowIso(), id),
  ]);
  if (!res[0] || !changes(res[0])) throw new HttpError(409, "call_closed", { message: "This call has already closed." });
  await audit(c.env, a.actor, "analyst.call_update", "signal", id, { update: uid });
  c.exec.waitUntil(onRoomPost(c.env, { to: "call", ref: id, title: `${s.symbol}: note from ${a.name}`, body, link: "/app/trade", dedupe: `cu:${uid}` }));
  return json({ ok: true, id: uid }, {}, 201);
}

function reviewDay(x: unknown): string {
  const d = day(x, "reviewBy");
  const now = Date.now();
  if (d <= new Date(now).toISOString().slice(0, 10)) throw v.invalid("reviewBy", "must be after today");
  if (Date.parse(d) > now + MAX_REVIEW_DAYS * 86_400_000) throw v.invalid("reviewBy", "must be within a year");
  return d;
}

async function publishIdea(c: Ctx): Promise<Response> {
  const a = requireAnalyst(c);
  const b = await readJsonObject(c.req);
  const def = investable(b.symbol);
  const stance = v.oneOf(b.stance, "stance", STANCES);
  const holds = v.bool(b.holdsPosition, "holdsPosition");
  const more = holds ? v.str(b.disclosure ?? "", "disclosure", { min: 5, max: 400 }) : v.optStr(b.disclosure, "disclosure", { max: 400 });
  const row = {
    title: v.str(b.title, "title", { min: 8, max: 120 }),
    thesis: v.str(b.thesis, "thesis", { min: 100, max: 6000, multiline: true }),
    risks: v.str(b.risks, "risks", { min: 40, max: 3000, multiline: true }),
    invalidation: v.str(b.invalidation, "invalidation", { min: 10, max: 600 }),
    horizon: v.num(b.horizonMonths, "horizonMonths", { min: 6, max: 120, integer: true }),
    reviewBy: reviewDay(b.reviewBy),
    disclosure: `${holds ? "The analyst holds this investment." : "The analyst reports no holding in this investment."}${more ? ` ${more}` : ""}`,
  };
  const [approval, inst, strat, q] = await Promise.all([
    readFlag(d1Db(c.env.DB), "require_signal_approval", false),
    first<{ enabled: number }>(c.env, "SELECT enabled FROM instruments WHERE symbol = ?", def.symbol),
    first<{ enabled: number }>(c.env, "SELECT enabled FROM strategies WHERE strategy = ? AND market = ?", ANALYST_STRATEGY, def.market),
    quoteOf(c.env, def.symbol),
  ]);
  // Ideas have no review queue, so while the owner reviews everything first, none can go out.
  if (approval) throw new HttpError(409, "approval_required", { message: "The owner is reviewing all research before it goes live, so ideas can't be published right now." });
  if (inst?.enabled === 0) throw new HttpError(409, "instrument_disabled", { message: `${def.symbol} is switched off.` });
  if (strat?.enabled === 0) throw new HttpError(409, "publishing_paused", { message: `Analyst research is paused for ${def.market} by the owner.` });
  if (!q) throw new HttpError(409, "no_price", { message: `There's no price for ${def.symbol} yet, so the idea can't be measured.` });
  if (Date.now() - Date.parse(q.as_of) > def.staleAfterSec * 1000) throw new HttpError(409, "stale_price", { message: `The last ${def.symbol} price is from ${new Date(q.as_of).toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone: "Asia/Kolkata" })}. Publish once new prices arrive.` });
  const id = newId();
  const now = nowIso();
  try {
    await c.env.DB.batch([
      c.env.DB.prepare(
        `INSERT INTO invest_ideas (id, symbol, market, analyst_id, analyst_name, analyst_reg_no, disclosure, title, thesis, risks, invalidation, horizon_months,
           first_stance, price, price_as_of, published_at, stance, review_by, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      ).bind(id, def.symbol, def.market, a.id, a.name, a.regNo, row.disclosure, row.title, row.thesis, row.risks, row.invalidation, row.horizon, stance, q.price, q.as_of, now, stance, row.reviewBy, now),
      auditStmt(c.env, a.actor, "analyst.idea_publish", "idea", id, { analyst: a.name, symbol: def.symbol, stance }),
    ]);
  } catch (e) {
    if (/UNIQUE/i.test(e instanceof Error ? e.message : "")) throw new HttpError(409, "idea_exists", { message: `You already have an active idea on ${def.symbol}. Post an update to it, or close it first.` });
    throw e;
  }
  c.exec.waitUntil(onRoomPost(c.env, { to: "elite", ref: id, title: `New idea on ${def.symbol}: ${row.title}`, body: `${STANCE_WORD[stance]}, over ${row.horizon} months or more, from ${a.name}.`, link: `/app/invest?idea=${id}`, dedupe: `idea:${id}` }));
  return json({ ok: true, id }, {}, 201);
}

async function ownIdea(c: Ctx): Promise<IdeaRow> {
  const a = requireAnalyst(c);
  const i = await first<IdeaRow>(c.env, "SELECT * FROM invest_ideas WHERE id = ? AND analyst_id = ? AND hidden_at IS NULL", v.uuid(param(c, "id")), a.id);
  if (!i) throw new HttpError(404, "not_found");
  if (i.status === "closed") throw new HttpError(409, "idea_closed", { message: "This idea is already closed." });
  return i;
}

async function updateIdea(c: Ctx): Promise<Response> {
  const a = requireAnalyst(c);
  const i = await ownIdea(c);
  const b = await readJsonObject(c.req, 16_384);
  const stance = v.oneOf(b.stance, "stance", STANCES);
  const text = v.str(b.body, "body", { min: 20, max: 3000, multiline: true });
  const reviewBy = reviewDay(b.reviewBy);
  const q = await quoteOf(c.env, i.symbol);
  const id = newId();
  const now = nowIso();
  const [ins] = await c.env.DB.batch([
    c.env.DB.prepare(
      "INSERT INTO idea_updates (id, idea_id, analyst_name, stance, body, price, price_as_of, created_at) SELECT ?, id, ?, ?, ?, ?, ?, ? FROM invest_ideas WHERE id = ? AND status = 'active'",
    ).bind(id, a.name, stance, text, q?.price ?? null, q?.as_of ?? null, now, i.id),
    c.env.DB.prepare("UPDATE invest_ideas SET stance = ?, review_by = ?, updated_at = ? WHERE id = ? AND status = 'active'").bind(stance, reviewBy, now, i.id),
    auditStmt(c.env, a.actor, "analyst.idea_update", "idea", i.id, { from: i.stance, to: stance }),
  ]);
  if (!ins || !changes(ins)) throw new HttpError(409, "idea_closed", { message: "This idea is already closed." });
  const title = stance === i.stance ? `${i.symbol} idea updated` : `${i.symbol} idea: ${STANCE_WORD[i.stance]} → ${STANCE_WORD[stance]}`;
  c.exec.waitUntil(onRoomPost(c.env, { to: "idea", ref: i.id, title, body: text, link: `/app/invest?idea=${i.id}`, dedupe: `iu:${id}` }));
  return json({ ok: true, id }, {}, 201);
}

async function closeIdea(c: Ctx): Promise<Response> {
  const a = requireAnalyst(c);
  const i = await ownIdea(c);
  const reason = v.str((await readJsonObject(c.req, 8192)).reason, "reason", { min: 10, max: 1000, multiline: true });
  const q = await quoteOf(c.env, i.symbol);
  if (!q) throw new HttpError(409, "no_price", { message: `There's no price for ${i.symbol}, so the result can't be recorded.` });
  const now = nowIso();
  const [res] = await c.env.DB.batch([
    c.env.DB.prepare("UPDATE invest_ideas SET status = 'closed', closed_at = ?, close_reason = ?, close_price = ?, close_price_as_of = ?, updated_at = ? WHERE id = ? AND status = 'active'").bind(now, reason, q.price, q.as_of, now, i.id),
    auditStmt(c.env, a.actor, "analyst.idea_close", "idea", i.id, { reason, price: q.price }),
  ]);
  if (!res || !changes(res)) throw new HttpError(409, "idea_closed", { message: "This idea is already closed." });
  c.exec.waitUntil(onRoomPost(c.env, { to: "idea", ref: i.id, title: `${i.symbol} idea closed`, body: reason, link: `/app/invest?idea=${i.id}`, dedupe: `ic:${i.id}` }));
  return json({ ok: true });
}

export const analystRoomRoutes: RouteDef[] = [
  { method: "GET", path: "/api/analyst/rooms", auth: "analyst", handler: rooms },
  { method: "POST", path: "/api/analyst/rooms/calls/:id/updates", auth: "analyst", handler: postCallUpdate },
  { method: "POST", path: "/api/analyst/rooms/ideas", auth: "analyst", handler: publishIdea },
  { method: "POST", path: "/api/analyst/rooms/ideas/:id/updates", auth: "analyst", handler: updateIdea },
  { method: "POST", path: "/api/analyst/rooms/ideas/:id/close", auth: "analyst", handler: closeIdea },
];
