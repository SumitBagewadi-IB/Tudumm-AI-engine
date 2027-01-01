// CONTRACT between the data/engine agent (caller) and the backend-core agent (implementer).
// The engine calls these after each run; backend-core implements alert evaluation and
// notifications (in-app rows, email when a provider is configured). Keep signatures stable.
//
// Cost model (Free plan safe): each call issues a CONSTANT number of D1 statements regardless of
// how many users match (lists are passed as one JSON parameter and expanded with json_each), and at
// most ONE email subrequest (Resend batch, <= 100 recipients). Hooks never throw into the engine.
import { SAFE, sideFull } from "../lib/words";
import type { Env } from "../env";
import type { SignalEvent } from "../market/types";
import { newId, nowIso } from "../lib/db";
import { emailConfigured, sendEmailBatch, type EmailMessage } from "../lib/email";
import { logError } from "../lib/log";
import { PLAN_BY_ID } from "../lib/plans";
import { hit } from "../lib/ratelimit";
import { pushNotes } from "./push";
import { SYMBOL_RE } from "../lib/validate";

const MAX_TRIGGERS_PER_RUN = 500;
const MAX_RECIPIENTS_PER_EVENT = 1000;
/** Repeating (oneShot=false) price alerts re-fire at most once per this window. */
const REPEAT_COOLDOWN_MS = 24 * 3_600_000;
const ENGINE_DISCLAIMER = "This came from Tudumm's fixed rules. Not investment advice.";
const ANALYST_DISCLAIMER = "Published by a research analyst; open it in Tudumm for the author and disclosures. You can lose money.";

const CURRENT_PAID = (now: string) => `(u.plan IN ('pro', 'elite') AND (u.plan_expires_at IS NULL OR u.plan_expires_at > ${now}))`;
/** Alerts made on a paid plan stay in the account when it ends, but only Basic's number of them (the oldest that Basic can use) keep working.
 *  Reads every older alert of the person, so never run it on alerts that haven't otherwise matched. */
const WITHIN_PLAN = (now: string) =>
  `(${CURRENT_PAID(now)} OR (SELECT COUNT(*) FROM alerts b WHERE b.user_id = a.user_id AND b.active = 1 AND b.kind <> 'signal_update' AND b.symbol <> '*' AND (b.created_at < a.created_at OR (b.created_at = a.created_at AND b.id < a.id))) < ${PLAN_BY_ID.free.limits.alerts})`;
/** Alerts we switched off because a plan had ended come back on once a plan runs again, however it started.
 *  Alerts the person switched off stay off. Runs every 15 minutes; reads only the paused ones. */
export async function wakePlanAlerts(env: Pick<Env, "DB">): Promise<number> {
  const r = await env.DB.prepare(
    `UPDATE alerts SET active = 1, plan_paused = 0 WHERE plan_paused = 1 AND EXISTS (SELECT 1 FROM users u WHERE u.id = alerts.user_id AND u.status = 'active' AND ${CURRENT_PAID("?1")})`,
  )
    .bind(nowIso())
    .run();
  return Number(r.meta?.changes ?? 0);
}
/** The email service sends 100 a day. Alerts may use this many, so sign-in codes always have room. */
const ALERT_EMAILS_PER_DAY = 40;
/** Per person: after this many notes in a day the rest are in the app only. */
const EMAILS_PER_PERSON = 5;

interface Note {
  id: string;
  u: string; // user id
  k: string; // kind
  t: string; // title
  b: string; // body
  l: string; // link
  d: string; // dedupe key
  m?: Omit<EmailMessage, "to">; // its own email instead of the plain copy
}

function fmt(n: unknown): string {
  if (typeof n !== "number" || !Number.isFinite(n)) return "—";
  const abs = Math.abs(n);
  const dp = abs >= 1000 ? 2 : abs >= 1 ? 4 : 6;
  return n.toLocaleString("en-US", { maximumFractionDigits: dp });
}

function linkFor(symbol: string): string {
  return `/app/i/${encodeURIComponent(symbol)}`;
}

async function insertNotes(env: Env, notes: Note[]): Promise<number> {
  if (!notes.length) return 0;
  const res = await env.DB.prepare(
    `INSERT OR IGNORE INTO notifications (id, user_id, kind, title, body, link, created_at, dedupe_key)
     SELECT json_extract(value, '$.id'), json_extract(value, '$.u'), json_extract(value, '$.k'), json_extract(value, '$.t'),
            json_extract(value, '$.b'), json_extract(value, '$.l'), ?1, json_extract(value, '$.d')
     FROM json_each(?2)`,
  )
    .bind(nowIso(), JSON.stringify(notes.map(({ m: _, ...n }) => n)))
    .run();
  return Number(res.meta?.changes ?? 0);
}

/** Email copies for users with a VERIFIED address only (dev-code accounts never get email). */
async function emailNotes(env: Env, all: Note[], siteUrl: string): Promise<number> {
  // pretend money never uses up the day's emails: those notes are for the bell and the phone
  const notes = all.filter((n) => n.k !== "practice");
  if (!emailConfigured(env) || !notes.length) return 0;
  const userIds = [...new Set(notes.map((n) => n.u))].slice(0, 100);
  const res = await env.DB.prepare(
    "SELECT id, email FROM users WHERE id IN (SELECT value FROM json_each(?1)) AND email_verified = 1 AND status = 'active' AND (?3 OR (SELECT COUNT(*) FROM notifications n WHERE n.user_id = users.id AND n.created_at > ?2) <= ?4)",
  )
    .bind(JSON.stringify(userIds), new Date(Date.now() - 86_400_000).toISOString(), notes.every((n) => n.k === "system") ? 1 : 0, EMAILS_PER_PERSON)
    .all<{ id: string; email: string }>();
  const emailOf = new Map((res.results ?? []).map((r) => [r.id, r.email]));
  const msgs: EmailMessage[] = [];
  for (const n of notes) {
    const to = emailOf.get(n.u);
    if (!to) continue;
    msgs.push(n.m ? { ...n.m, to } : {
      to,
      subject: `Tudumm: ${n.t}`,
      text: `${n.t}\n\n${n.b}\n\nOpen: ${siteUrl}${n.l}\n\nYou get this because of your plan, an alert, or a consideration you track in Tudumm. Manage it in your Tudumm account.`,
    });
    if (msgs.length >= 100) break;
  }
  if (notes.some((n) => n.k !== "system")) {
    // the ones over the day's share are in the app only
    const used = await hit(env, "mail:alerts:day", ALERT_EMAILS_PER_DAY, 86_400, msgs.length);
    msgs.length = Math.max(0, msgs.length - Math.max(0, used.count - ALERT_EMAILS_PER_DAY));
  }
  return sendEmailBatch(env, msgs);
}

/** Email and phone, side by side. The phone never holds up or breaks the rest. */
async function deliver(env: Env, notes: Note[]): Promise<void> {
  try {
    await emailNotes(env, notes, siteUrl(env)); // first: notifications use the most processing time
  } finally {
    await pushNotes(env, notes);
  }
}

function siteUrl(env: Env): string {
  try {
    return env.SITE_URL ? new URL(env.SITE_URL).origin : "";
  } catch {
    return "";
  }
}

/** Notes from Tudumm itself (plan ending, payments open), with an email copy when email is on. */
export const systemNotes = (env: Env, items: Parameters<typeof sendNotes>[1]): Promise<number> => sendNotes(env, items);
/** One note a person. Any kind but "system" counts towards the day's email limits. */
export async function sendNotes(env: Env, items: { user: string; title: string; body: string; link: string; dedupe: string; kind?: string; email?: Omit<EmailMessage, "to"> }[]): Promise<number> {
  const notes: Note[] = items.map((i) => ({ id: newId(), u: i.user, k: i.kind ?? "system", t: i.title, b: i.body, l: i.link, d: i.dedupe, m: i.email }));
  const n = await insertNotes(env, notes);
  if (n > 0) await deliver(env, notes);
  return n;
}

/** Called after prices refresh. prices = { SYMBOL: lastPrice } for instruments updated this run. */
export async function onPricesUpdated(env: Env, prices: Record<string, number>): Promise<void> {
  try {
    const clean: Record<string, number> = {};
    let n = 0;
    for (const [sym, p] of Object.entries(prices ?? {})) {
      if (n >= 500) break;
      if (typeof p === "number" && Number.isFinite(p) && p > 0 && SYMBOL_RE.test(sym)) {
        clean[sym] = p;
        n++;
      }
    }
    if (!n) return;
    const now = Date.now();
    const nowStr = new Date(now).toISOString();
    const cooldown = new Date(now - REPEAT_COOLDOWN_MS).toISOString();

    // 1) Candidates: one query, comparison done in SQL against json_each({SYMBOL: price}).
    const cand = await env.DB.prepare(
      `SELECT a.id, a.user_id, a.symbol, a.kind, a.threshold, p.value AS price, ${CURRENT_PAID("?4")} AS paid
       FROM json_each(?1) p
       JOIN alerts a ON a.symbol = p.key AND a.active = 1 AND a.kind IN ('price_above', 'price_below')
       JOIN users u ON u.id = a.user_id AND u.status = 'active'
       WHERE ((a.kind = 'price_above' AND p.value >= a.threshold) OR (a.kind = 'price_below' AND p.value <= a.threshold))
         AND (a.one_shot = 1 OR a.last_triggered_at IS NULL OR a.last_triggered_at < ?2)
       LIMIT ?3`,
    )
      .bind(JSON.stringify(clean), cooldown, MAX_TRIGGERS_PER_RUN, nowStr)
      .all<{ id: string; user_id: string; symbol: string; kind: string; threshold: number; price: number; paid: number }>();
    let rows = cand.results ?? [];
    if (!rows.length) return;
    // This runs every few seconds, so the plan is checked only for alerts whose price was reached. One beyond Basic's
    // number is switched off there and then: it would otherwise match, and be counted, on every push.
    const unpaid = rows.filter((r) => r.paid !== 1).map((r) => r.id);
    if (unpaid.length) {
      const over = await env.DB.prepare(
        `UPDATE alerts SET active = 0, plan_paused = 1 WHERE active = 1 AND id IN (
           SELECT a.id FROM json_each(?1) j JOIN alerts a ON a.id = j.value JOIN users u ON u.id = a.user_id WHERE NOT ${WITHIN_PLAN("?2")}) RETURNING id`,
      )
        .bind(JSON.stringify(unpaid), nowStr)
        .all<{ id: string }>();
      const off = new Set((over.results ?? []).map((r) => r.id));
      rows = rows.filter((r) => !off.has(r.id));
      if (!rows.length) return;
    }

    // 2) Claim atomically (one-shot alerts deactivate) — concurrent runs can't double-fire.
    const claimed = await env.DB.prepare(
      `UPDATE alerts SET last_triggered_at = ?1, active = CASE WHEN one_shot = 1 THEN 0 ELSE active END
       WHERE id IN (SELECT value FROM json_each(?2)) AND active = 1
         AND (one_shot = 1 OR last_triggered_at IS NULL OR last_triggered_at < ?3)
       RETURNING id`,
    )
      .bind(nowStr, JSON.stringify(rows.map((r) => r.id)), cooldown)
      .all<{ id: string }>();
    const ok = new Set((claimed.results ?? []).map((r) => r.id));

    // 3) Notifications. The claim above already prevents double firing; the full time in the key lets an
    //    alert that is switched back on fire again within the hour.
    const notes: Note[] = rows
      .filter((r) => ok.has(r.id))
      .map((r) => {
        const dir = r.kind === "price_above" ? "rose above" : "fell below";
        return {
          id: newId(),
          u: r.user_id,
          k: "price_alert",
          t: `${r.symbol} ${dir} ${fmt(r.threshold)}`,
          b: `Last price ${fmt(r.price)} (your alert: ${r.kind === "price_above" ? "above" : "below"} ${fmt(r.threshold)}). Prices may be delayed depending on the market's data source.`,
          l: linkFor(r.symbol),
          d: `alert:${r.id}:${nowStr}`,
        };
      });
    await insertNotes(env, notes);
    await deliver(env, notes);
  } catch (err) {
    logError("hooks.onPricesUpdated", err);
  }
}

/** How it ended, in words. */
const OUTCOME: Record<string, string> = { target: "reached target 2", trailed: "closed at its entry price", stopped: "hit its Safe price", expired: "expired", invalidated: "was withdrawn" };

function describe(event: SignalEvent): { kind: "new_signal" | "signal_update"; title: string; body: string } | null {
  const sym = event.symbol;
  const dir = sideFull(event.direction);
  const d = (event.detail ?? {}) as Record<string, unknown>;
  const DISCLAIMER = d.engine === "analyst" ? ANALYST_DISCLAIMER : ENGINE_DISCLAIMER;
  switch (event.type) {
    case "issued":
    case "released": {
      const levels =
        typeof d.entryLow === "number" && typeof d.entryHigh === "number"
          ? ` Price ${fmt(d.entryLow)}–${fmt(d.entryHigh)}, ${SAFE} ${fmt(d.stop)}, T1 ${fmt(d.target1)}.`
          : "";
      return { kind: "new_signal", title: `New consideration: ${dir} ${sym}`, body: `A new consideration on ${sym}: ${dir}.${levels} ${DISCLAIMER}` };
    }
    case "activated":
      return { kind: "signal_update", title: `${sym}: the ${dir} consideration is active`, body: `Price entered the entry zone.${typeof d.price === "number" ? ` Last ${fmt(d.price)}.` : ""} ${DISCLAIMER}` };
    case "t1_hit":
      return { kind: "signal_update", title: `${sym} hit target 1`, body: `Target 1 reached; the Safe price moves to the entry price. ${DISCLAIMER}` };
    case "closed": {
      const outcome = OUTCOME[String(d.outcome)] ?? "closed";
      const r = typeof d.r === "number" && Number.isFinite(d.r) ? ` (${d.r >= 0 ? "+" : ""}${d.r.toFixed(2)}R)` : "";
      return { kind: "signal_update", title: `${sym} consideration ${outcome}${r}`, body: `The ${dir} consideration on ${sym} closed${typeof d.exit === "number" ? ` at ${fmt(d.exit)}` : ""}. ${DISCLAIMER}` };
    }
    case "invalidated":
      return { kind: "signal_update", title: `${sym} consideration withdrawn`, body: `The ${dir} consideration on ${sym} was withdrawn before completion. ${DISCLAIMER}` };
    default:
      return null; // "held": hidden from users, never notify
  }
}


/** Called for every signal lifecycle event (issued, activated, t1_hit, closed, invalidated, held). */
export async function onSignalEvent(env: Env, event: SignalEvent): Promise<void> {
  try {
    if (!event || typeof event.symbol !== "string" || !SYMBOL_RE.test(event.symbol) || typeof event.signalId !== "string") return;
    const detail = (event.detail ?? {}) as Record<string, unknown>;
    // A signal created while require_signal_approval is on is held: say nothing until "released".
    if (event.type === "issued" && (detail.held === true || detail.status === "held")) return;
    const desc = describe(event);
    if (!desc) return;
    const sid = event.signalId.slice(0, 64);
    const symKey = `sym:${event.symbol}`;

    // Recipients: matching alerts (exact symbol, or '*' + symbol on the watchlist) UNION trackers
    // of this signal or of the symbol. One query; UNION de-duplicates users.
    // Free covers new-call alerts on chosen symbols; tracking, updates and whole-watchlist alerts need a current paid plan.
    const res = await env.DB.prepare(
      `SELECT a.user_id AS user_id FROM alerts a JOIN users u ON u.id = a.user_id AND u.status = 'active'
        WHERE a.active = 1 AND a.kind = ?2
          AND ((?2 = 'new_signal' AND a.symbol <> '*') OR ${CURRENT_PAID("?6")}) AND ${WITHIN_PLAN("?6")}
          AND (a.symbol = ?1 OR (a.symbol = '*' AND EXISTS (SELECT 1 FROM watchlist w WHERE w.user_id = a.user_id AND w.symbol = ?1)))
       UNION
       SELECT t.user_id FROM tracked t JOIN users u ON u.id = t.user_id AND u.status = 'active'
        WHERE (t.signal_id = ?3 OR t.signal_id = ?4) AND ${CURRENT_PAID("?6")}
       LIMIT ?5`,
    )
      .bind(event.symbol, desc.kind, sid, symKey, MAX_RECIPIENTS_PER_EVENT, nowIso())
      .all<{ user_id: string }>();
    const users = (res.results ?? []).map((r) => r.user_id);
    if (!users.length) return;

    const notes: Note[] = users.map((u) => ({
      id: newId(),
      u,
      k: desc.kind,
      t: desc.title,
      b: desc.body,
      l: linkFor(event.symbol),
      d: `sig:${sid}:${event.type === "released" ? "issued" : event.type}`,
    }));
    const inserted = await insertNotes(env, notes);
    await env.DB.prepare(
      `UPDATE alerts SET last_triggered_at = ?1 WHERE active = 1 AND kind = ?2 AND (symbol = ?3 OR symbol = '*')
         AND user_id IN (SELECT value FROM json_each(?4))`,
    )
      .bind(nowIso(), desc.kind, event.symbol, JSON.stringify(users))
      .run();
    // Only email when this event produced new rows (a replayed event is deduped above).
    if (inserted > 0) await deliver(env, notes);
  } catch (err) {
    logError("hooks.onSignalEvent", err);
    throw err; // the outbox keeps the event and retries
  }
}
