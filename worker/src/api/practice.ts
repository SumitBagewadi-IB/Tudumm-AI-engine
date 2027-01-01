// Practice portfolio: pretend money, real prices. A browser says what and how many; the price always comes from here.
// A followed share fills at its live price. Any other share, and any order placed while the market is shut, waits for
// the next price there is: the live one in the next session, or that day's close. So nobody buys yesterday's price
// knowing today's news.
import type { Env } from "../env";
import { chargesOf, usualBrokerage } from "../lib/charges";
import { all, changes, first, nowIso, parseJson } from "../lib/db";
import { json } from "../lib/edge";
import { HttpError, notFound, readJsonObject } from "../lib/http";
import { enforce } from "../lib/ratelimit";
import * as v from "../lib/validate";
import { NSE_HOLIDAYS, nseSessionOpen } from "../market/instruments";
import { confirmed, istDay, lastCloseDay, LIVE_KEY, midSession, parseLive, type LiveSnapshot } from "../market/live";
import { SHARES_KEY, type SharesSnapshot } from "../market/opps";
import type { Ctx, RouteDef } from "./context";
import { param, requireUser } from "./context";
import { sendNotes } from "./hooks";

export const START_CASH = [100_000, 500_000, 1_000_000];
const MAX_TRADES = 500;
const ORDERS_PER_DAY = 200;
/** Cash set aside for a waiting order: its latest price and a little for charges. */
const ASIDE = 1.002;
const SYMBOL = /^[A-Z0-9][A-Z0-9&-]{0,19}$/;

export interface Row {
  id: string; user_id: string; symbol: string; qty: number; state: "waiting" | "open" | "closing" | "closed"; due: string | null; ref: number;
  buy: number | null; bought_on: string | null; paid: number | null; stop: number | null; target: number | null;
  sell: number | null; sold_on: string | null; sold_by: "you" | "safe" | "target" | null; charges: number;
  mark: number | null; mark_on: string | null; reason: string | null; lesson: string | null; rev: number; created_at: string;
}

/* ---------- prices ---------- */
export interface Px { p: number; c: number | null; on: string; live: boolean }
export interface Board { now: number; live: LiveSnapshot | null; shares: SharesSnapshot | null; by: Map<string, SharesSnapshot["rows"][number]> }
export function board(now: number, live: LiveSnapshot | null, shares: SharesSnapshot | null): Board {
  return { now, live, shares, by: new Map((shares?.rows ?? []).map((r) => [r[0], r])) };
}
async function readBoard(env: Env, now: number): Promise<Board> {
  const rows = await all<{ key: string; json: string }>(env, "SELECT key, json FROM snapshots WHERE key IN (?, ?)", LIVE_KEY, SHARES_KEY);
  const get = (k: string) => rows.find((r) => r.key === k)?.json;
  return board(now, parseLive(get(LIVE_KEY)), parseJson<SharesSnapshot | null>(get(SHARES_KEY), null));
}
/** The price a trade can happen at this second, if there is one. */
const tradable = (b: Board, s: string): number | null => {
  const q = b.live?.q[s];
  return nseSessionOpen(b.now) && q && q.p > 0 && confirmed(b.live, q, b.now) ? q.p : null;
};
/** The newest price known, with its day, for showing and for setting cash aside. */
export function newest(b: Board, s: string): Px | null {
  const q = b.live?.q[s];
  const today = istDay(b.now);
  const t = tradable(b, s);
  if (t !== null) return { p: t, c: q?.c ?? null, on: today, live: true };
  const row = b.by.get(s);
  const at = b.live ? Date.parse(b.live.at) : 0;
  // after the close, the feed's last row has today's closing price hours before the evening list does
  if (q && q.p > 0 && b.live && !nseSessionOpen(b.now) && !midSession(at) && istDay(at) >= lastCloseDay(b.now) && istDay(at) > (b.shares?.date ?? "")) return { p: q.p, c: q.c, on: istDay(at), live: false };
  return row && b.shares ? { p: row[2], c: row[3], on: b.shares.date, live: false } : null;
}

/** The first trading day an order placed now can fill on. */
export function dueDay(now: number): string {
  const d = new Date(now + 330 * 60_000);
  const shut = () => d.getUTCDay() === 0 || d.getUTCDay() === 6 || NSE_HOLIDAYS.has(d.toISOString().slice(0, 10));
  if (d.getUTCHours() * 60 + d.getUTCMinutes() >= 15 * 60 + 30) d.setUTCDate(d.getUTCDate() + 1);
  while (shut()) d.setUTCDate(d.getUTCDate() + 1);
  return d.toISOString().slice(0, 10);
}

/* ---------- what happens to a trade ---------- */
const SPLITS = [1 / 20, 1 / 10, 1 / 5, 1 / 4, 1 / 3, 1 / 2, 2 / 3, 2, 5, 10];
/** Further than any daily limit allows: a split or bonus issue, not a gain or a loss. */
const jumped = (p: number, before: number | null) => before !== null && before > 0 && (p / before < 0.72 || p / before > 1.8);
const buyCharges = (qty: number, p: number) => chargesOf({ way: "delivery", qty, buy: p, sell: 0, ...usualBrokerage("delivery") }).total;
const money = (x: number) => Math.round(x * 100) / 100;

function sold(r: Row, p: number, on: string, by: Row["sold_by"]): Row {
  const way = r.bought_on === on ? "intraday" : "delivery";
  const c = chargesOf({ way, qty: r.qty, buy: (r.paid as number) / r.qty, sell: p, ...usualBrokerage(way) });
  return { ...r, state: "closed", sell: p, sold_on: on, sold_by: by, charges: money(c.total), due: null };
}

/** One trade against the newest prices. Returns the changed trade, null for an order nobody can pay for, or the same object. */
export function step(r: Row, b: Board, free: number): Row | null {
  const t = tradable(b, r.symbol);
  const row = b.by.get(r.symbol);
  const close = row && b.shares ? { p: row[2], on: b.shares.date } : null;
  const today = istDay(b.now);
  if (r.state === "waiting") {
    const due = r.due ?? "";
    const at = t !== null && today >= due ? { p: t, on: today } : close && close.on >= due ? close : null;
    if (!at) return r;
    // it opened higher than the cash allows: buy as many as it pays for
    const can = Math.floor((free + r.qty * r.ref * ASIDE) / (at.p * ASIDE));
    const qty = Math.min(r.qty, can);
    if (qty < 1) return null;
    const odd = jumped(at.p, r.ref);
    return { ...r, state: "open", qty, due: null, buy: at.p, bought_on: at.on, paid: money(qty * at.p), charges: money(buyCharges(qty, at.p)), mark: at.p, mark_on: at.on, stop: odd ? null : r.stop, target: odd ? null : r.target };
  }
  let x = r;
  const newClose = close && close.on > (r.mark_on ?? "") ? close : null;
  if (newClose) {
    const k = newClose.p / (r.mark as number);
    const split = jumped(newClose.p, r.mark) ? SPLITS.find((s) => Math.abs(k / s - 1) < 0.08) : undefined;
    x = split
      ? { ...r, qty: Math.max(1, Math.round(r.qty / split)), buy: (r.buy as number) * split, stop: r.stop && money(r.stop * split), target: r.target && money(r.target * split), mark: newClose.p, mark_on: newClose.on }
      : { ...r, mark: newClose.p, mark_on: newClose.on };
  }
  const ok = t !== null && !jumped(t, x.mark) ? { p: t, on: today } : null; // on a split day, wait for the evening
  if (x.state === "closing") {
    const at = ok && today >= (x.due ?? "") ? ok : close && close.on >= (x.due ?? "") ? close : null;
    return at ? sold(x, at.p, at.on, "you") : x;
  }
  const at = ok ?? newClose;
  if (at && x.stop !== null && at.p <= x.stop) return sold(x, at.p, at.on, "safe");
  if (at && x.target !== null && at.p >= x.target) return sold(x, at.p, at.on, "target");
  return x;
}

/* ---------- saving ---------- */
/** Cash left: the start, less what is set aside or paid, plus what sales brought in. */
const CASH = (user: string) =>
  `(SELECT a.cash - COALESCE((SELECT SUM(CASE t.state WHEN 'waiting' THEN t.qty * t.ref * ${ASIDE} WHEN 'closed' THEN t.paid + t.charges - t.sell * t.qty ELSE t.paid + t.charges END) FROM practice_trades t WHERE t.user_id = a.user_id), 0) FROM practice_accounts a WHERE a.user_id = ${user})`;
const COLS = ["qty", "state", "due", "buy", "bought_on", "paid", "stop", "target", "sell", "sold_on", "sold_by", "charges", "mark", "mark_on"] as const;
const inr = (n: number) => `₹${n.toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

/** Fills waiting orders, sells at Safe prices and targets, and notes each new close. For everyone (the scheduled job) or one person. */
export async function settlePractice(env: Env, now: number, user?: string, given?: Board): Promise<number> {
  const open = nseSessionOpen(now);
  // the newest evening list's day, without reading the list
  const day = String((await first<{ d: string }>(env, "SELECT substr(as_of, 1, 10) AS d FROM snapshots WHERE key = ?", SHARES_KEY))?.d ?? "");
  const rows = await all<Row>(
    env,
    `SELECT * FROM practice_trades WHERE state <> 'closed'${user ? " AND user_id = ?3" : ""} AND (CASE WHEN state = 'open' THEN mark_on < ?1 OR (?2 = 1 AND (stop IS NOT NULL OR target IS NOT NULL)) ELSE ?2 = 1 OR due <= ?1 END) ORDER BY created_at LIMIT 2000`,
    day,
    open ? 1 : 0,
    ...(user ? [user] : []),
  );
  if (!rows.length) return 0;
  const b = given ?? (await readBoard(env, now));
  const buyers = [...new Set(rows.filter((r) => r.state === "waiting").map((r) => r.user_id))];
  const free = new Map(buyers.length ? (await all<{ u: string; c: number }>(env, `SELECT j.value AS u, ${CASH("j.value")} AS c FROM json_each(?) j`, JSON.stringify(buyers))).map((x) => [x.u, x.c]) : []);
  const changed: { was: Row; x: Row }[] = [];
  const gone: Row[] = [];
  for (const r of rows) {
    const cash = free.get(r.user_id) ?? 0;
    const x = step(r, b, cash);
    if (x === r) continue;
    if (r.state === "waiting") free.set(r.user_id, cash + r.qty * r.ref * ASIDE - (x ? (x.paid as number) + x.charges : 0));
    if (x) changed.push({ was: r, x });
    else gone.push(r);
  }
  const done = new Set<string>();
  for (let i = 0; i < changed.length; i += 400) {
    const res = await env.DB.prepare(
      `UPDATE practice_trades SET ${COLS.map((c) => `${c} = json_extract(j.value, '$.${c}')`).join(", ")}, rev = practice_trades.rev + 1
       FROM json_each(?) j WHERE practice_trades.id = json_extract(j.value, '$.id') AND practice_trades.rev = json_extract(j.value, '$.rev') RETURNING practice_trades.id`,
    )
      .bind(JSON.stringify(changed.slice(i, i + 400).map(({ x }) => ({ id: x.id, rev: x.rev, ...Object.fromEntries(COLS.map((c) => [c, x[c]])) }))))
      .all<{ id: string }>();
    for (const r of res.results ?? []) done.add(r.id);
  }
  if (gone.length) await env.DB.prepare("DELETE FROM practice_trades WHERE state = 'waiting' AND id IN (SELECT value FROM json_each(?))").bind(JSON.stringify(gone.map((r) => r.id))).run();
  // the person who just pressed the button sees the result; only news from later is worth a note
  const notes = user
    ? []
    : [
        ...changed.filter(({ was, x }) => done.has(x.id) && was.state !== x.state).map(({ was, x }) => {
          const result = x.state === "closed" ? (x.sell as number) * x.qty - (x.paid as number) - x.charges : 0;
          return {
            user: x.user_id, kind: "practice", link: "/app/practice", dedupe: `practice:${x.id}:${x.state}`,
            title: x.state === "open" ? `Practice: bought ${x.qty} ${x.symbol}` : `Practice: sold ${x.symbol}${x.sold_by === "safe" ? " at your Safe price" : x.sold_by === "target" ? " at your target" : ""}`,
            body: x.state === "open" ? `Filled at ${inr(x.buy as number)}${x.qty < was.qty ? `. You asked for ${was.qty}; your practice money covered ${x.qty}` : ""}. This is pretend money.` : `Sold at ${inr(x.sell as number)}. You ${result >= 0 ? "made" : "lost"} ${inr(Math.abs(result))} after charges. This is pretend money.`,
          };
        }),
        ...gone.map((r) => ({ user: r.user_id, kind: "practice", link: "/app/practice", dedupe: `practice:${r.id}:gone`, title: `Practice: your ${r.symbol} order was cancelled`, body: "The price rose above what your practice money could pay for." })),
      ];
  if (notes.length) await sendNotes(env, notes.slice(0, 500));
  return done.size + gone.length;
}

/* ---------- pages ---------- */
async function view(c: Ctx, given?: Board): Promise<Response> {
  const user = requireUser(c);
  const now = Date.now();
  const account = await first<{ cash: number; nifty: number | null; started_at: string }>(c.env, "SELECT cash, nifty, started_at FROM practice_accounts WHERE user_id = ?", user.id);
  if (!account) return json({ account: null, trades: [], starts: START_CASH });
  const b = given ?? (await readBoard(c.env, now));
  await settlePractice(c.env, now, user.id, b);
  const [rows, left, nifty] = await Promise.all([
    all<Row>(c.env, `SELECT * FROM practice_trades WHERE user_id = ? ORDER BY created_at DESC LIMIT ${MAX_TRADES}`, user.id),
    first<{ c: number }>(c.env, `SELECT ${CASH("?1")} AS c`, user.id),
    first<{ price: number }>(c.env, "SELECT price FROM quotes_now WHERE symbol = 'NIFTY'"),
  ]);
  return json({
    account: { start: account.cash, startedAt: account.started_at, cash: money(Number(left?.c ?? 0)), nifty: account.nifty, niftyNow: nifty?.price ?? null },
    starts: START_CASH,
    trades: rows.map((r) => {
      const n = r.state === "closed" ? null : newest(b, r.symbol);
      // a split the evening data hasn't explained yet, or no price at all: the last close still holds
      const px = r.state !== "waiting" && r.state !== "closed" && r.mark !== null && (!n || jumped(n.p, r.mark)) ? { p: r.mark, c: null, on: r.mark_on as string, live: false } : n;
      return { id: r.id, symbol: r.symbol, name: b.by.get(r.symbol)?.[1] ?? r.symbol, qty: r.qty, state: r.state, due: r.due, ref: r.ref, buy: r.buy, boughtOn: r.bought_on, paid: r.paid, stop: r.stop, target: r.target, sell: r.sell, soldOn: r.sold_on, soldBy: r.sold_by, charges: r.charges, reason: r.reason, lesson: r.lesson, at: r.created_at, px };
    }),
  });
}

/** Starts, or starts again: every earlier practice trade goes. */
async function start(c: Ctx): Promise<Response> {
  const user = requireUser(c);
  const cash = v.num((await readJsonObject(c.req, 256)).cash, "cash", {});
  if (!START_CASH.includes(cash)) throw v.invalid("cash", "must be one of the amounts offered");
  await c.env.DB.batch([
    c.env.DB.prepare("DELETE FROM practice_trades WHERE user_id = ?").bind(user.id),
    c.env.DB.prepare("INSERT INTO practice_accounts (user_id, cash, nifty, started_at) VALUES (?1, ?2, (SELECT price FROM quotes_now WHERE symbol = 'NIFTY'), ?3) ON CONFLICT (user_id) DO UPDATE SET cash = excluded.cash, nifty = excluded.nifty, started_at = excluded.started_at").bind(user.id, cash, nowIso()),
  ]);
  return view(c);
}

const price = (x: unknown, field: string): number | null => (x === undefined || x === null ? null : v.num(x, field, { gt: 0, max: 1e7 }));
function around(stop: number | null, target: number | null, p: number) {
  if (stop !== null && stop >= p) throw v.invalid("stop", "must be below the current price");
  if (target !== null && target <= p) throw v.invalid("target", "must be above the current price");
}

async function buy(c: Ctx): Promise<Response> {
  const user = requireUser(c);
  const id = v.uuid(param(c, "id"));
  const b = await readJsonObject(c.req, 4096);
  const symbol = v.str(b.symbol, "symbol", { max: 20, pattern: SYMBOL });
  const qty = v.num(b.qty, "qty", { min: 1, max: 1_000_000, integer: true });
  const [stop, target] = [price(b.stop, "stop"), price(b.target, "target")];
  const reason = v.optStr(b.reason, "reason", { max: 500, multiline: true }) ?? null;
  await enforce(c.env, `practice:${user.id}`, ORDERS_PER_DAY, 86_400);
  const now = Date.now();
  const br = await readBoard(c.env, now);
  const px = br.by.has(symbol) ? newest(br, symbol) : null;
  if (!px) throw v.invalid("symbol", "isn't a share we have a price for");
  around(stop, target, px.p);
  const res = await c.env.DB.prepare(
    `INSERT INTO practice_trades (id, user_id, symbol, qty, state, due, ref, stop, target, reason, created_at)
     SELECT ?1, ?2, ?3, ?4, 'waiting', ?5, ?6, ?7, ?8, ?9, ?10
     WHERE ?4 * ?6 * ${ASIDE} <= ${CASH("?2")} AND (SELECT COUNT(*) FROM practice_trades WHERE user_id = ?2) < ${MAX_TRADES}
     ON CONFLICT (id) DO NOTHING`,
  )
    .bind(id, user.id, symbol, qty, dueDay(now), px.p, stop, target, reason, nowIso())
    .run();
  if (!changes(res)) {
    const had = await first<{ user_id: string }>(c.env, "SELECT user_id FROM practice_trades WHERE id = ?", id);
    if (had && had.user_id !== user.id) throw notFound();
    if (!had) {
      const a = await first<{ c: number | null; n: number }>(c.env, `SELECT ${CASH("?1")} AS c, (SELECT COUNT(*) FROM practice_trades WHERE user_id = ?1) AS n`, user.id);
      if (a?.c === null || a?.c === undefined) throw new HttpError(409, "practice_not_started", {});
      if (a.n >= MAX_TRADES) throw new HttpError(409, "practice_full", { limit: MAX_TRADES });
      throw new HttpError(409, "practice_cash", { most: Math.max(0, Math.floor(a.c / (px.p * ASIDE))) });
    }
  }
  return view(c, br);
}

const mine = async (c: Ctx): Promise<Row> => {
  const r = await first<Row>(c.env, "SELECT * FROM practice_trades WHERE id = ? AND user_id = ?", v.uuid(param(c, "id")), requireUser(c).id);
  if (!r) throw notFound();
  return r;
};

/** The Safe price, the target, or what was learned. Only what is sent changes. */
async function change(c: Ctx): Promise<Response> {
  const r = await mine(c);
  const b = await readJsonObject(c.req, 4096);
  const stop = b.stop === undefined ? r.stop : price(b.stop, "stop");
  const target = b.target === undefined ? r.target : price(b.target, "target");
  const lesson = b.lesson === undefined ? r.lesson : (v.optStr(b.lesson ?? "", "lesson", { max: 500, multiline: true }) || null);
  const br = await readBoard(c.env, Date.now());
  if (stop !== r.stop || target !== r.target) {
    if (r.state === "closed" || r.state === "closing") throw new HttpError(409, "practice_sold", {});
    const px = newest(br, r.symbol);
    if (px) around(stop === r.stop ? null : stop, target === r.target ? null : target, px.p);
  }
  const res = await c.env.DB.prepare("UPDATE practice_trades SET stop = ?, target = ?, lesson = ?, rev = rev + 1 WHERE id = ? AND rev = ?").bind(stop, target, lesson, r.id, r.rev).run();
  if (!changes(res)) throw new HttpError(409, "practice_changed", {});
  return view(c, br);
}

async function sell(c: Ctx): Promise<Response> {
  const r = await mine(c);
  await c.env.DB.prepare("UPDATE practice_trades SET state = 'closing', due = ?, rev = rev + 1 WHERE id = ? AND state = 'open'").bind(dueDay(Date.now()), r.id).run();
  return view(c);
}

/** Takes back an order that hasn't filled: a buy disappears, a sale goes back to being held. */
async function cancel(c: Ctx): Promise<Response> {
  const r = await mine(c);
  await c.env.DB.batch([
    c.env.DB.prepare("DELETE FROM practice_trades WHERE id = ? AND state = 'waiting'").bind(r.id),
    c.env.DB.prepare("UPDATE practice_trades SET state = 'open', due = NULL, rev = rev + 1 WHERE id = ? AND state = 'closing'").bind(r.id),
  ]);
  return view(c);
}

/** One share's newest price and when an order would fill. Open to everyone, so a visitor can look first. */
async function quote(c: Ctx): Promise<Response> {
  const s = v.str((c.url.searchParams.get("symbol") ?? "").toUpperCase(), "symbol", { max: 20, pattern: SYMBOL });
  const now = Date.now();
  const b = await readBoard(c.env, now);
  const row = b.by.get(s);
  const px = row ? newest(b, s) : null;
  if (!row || !px) throw notFound();
  return json({ symbol: s, name: row[1], ...px, fills: px.live ? "now" : b.live?.q[s] ? "open" : "close", due: dueDay(now) });
}

export const practiceRoutes: RouteDef[] = [
  { method: "GET", path: "/api/v1/practice", auth: "user", handler: (c) => view(c) },
  { method: "POST", path: "/api/v1/practice/start", auth: "user", handler: start },
  { method: "GET", path: "/api/v1/practice/quote", auth: "none", handler: quote },
  { method: "PUT", path: "/api/v1/practice/:id", auth: "user", handler: buy },
  { method: "PATCH", path: "/api/v1/practice/:id", auth: "user", handler: change },
  { method: "POST", path: "/api/v1/practice/:id/sell", auth: "user", handler: sell },
  { method: "DELETE", path: "/api/v1/practice/:id", auth: "user", handler: cancel },
];
