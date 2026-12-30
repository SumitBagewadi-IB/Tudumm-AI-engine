// Feed watchdog (runs from Cloudflare, so it still works when the owner's Mac or VPS is down).
// Every minute during NSE hours it checks how old the newest live quote
// is, records the state in snapshots `meta:watchdog:<feed>`, and tells the owner by email (ALERT_EMAIL) and
// phone notification (NTFY_TOPIC) when the feed stops, every 30 min while it stays down, and when it recovers.
// From 09:05 it also checks that the feed has signed in for the day, while there is still time to fix it. It reminds the
// owner to log in to Kite on trading days (Kite requires a manual login every day).
import type { Env } from "../env";
import type { MarketDb } from "./store";
import { parseJson, stmt } from "./store";
import { INSTRUMENTS, nseSessionOpen } from "./instruments";
import { emailConfigured, sendEmail } from "../lib/email";

const IN_SYMBOLS = INSTRUMENTS.filter((i) => i.market === "IN").map((i) => i.symbol);
/** No India quote for this long during the session = the feed is down. */
export const INDIA_STALE_SEC = 180;
const REPEAT_MS = 30 * 60_000;

export type FeedName = "india";
export interface FeedState {
  ok: boolean;
  since: string; // when it entered this state
  lastAlertAt: string | null;
  ageSec: number | null;
}
export interface WatchdogState {
  feeds: Partial<Record<FeedName, FeedState>>;
  kiteReminderDay: string | null;
  checkedAt: string;
}

function ist(ms: number) {
  const d = new Date(ms + 330 * 60000);
  return { ymd: d.toISOString().slice(0, 10), dow: d.getUTCDay(), min: d.getUTCHours() * 60 + d.getUTCMinutes(), hhmm: d.toISOString().slice(11, 16) };
}

/** India is only judged inside the session, after a 3-minute grace for the open (09:18–15:30 IST). */
export function indiaCheckDue(nowMs: number): boolean {
  if (!nseSessionOpen(nowMs)) return false;
  return ist(nowMs).min >= 9 * 60 + 18;
}

/** 09:05–09:14 IST on trading days: the feed signs in at 08:45, so by now it must have reported in. */
export function readyCheckDue(nowMs: number): boolean {
  const m = ist(nowMs).min;
  return m >= 9 * 60 + 5 && m < 9 * 60 + 15 && nseSessionOpen(nowMs + 10 * 60_000);
}
/** Seconds since the feed reported in, or null when it hasn't since 08:40 today. */
export function readyAge(lastOk: string | null, nowMs: number): number | null {
  const at = lastOk ? Date.parse(lastOk) : NaN;
  const since = Date.parse(`${ist(nowMs).ymd}T08:40:00+05:30`);
  return at >= since ? 0 : null;
}

/**
 * Order guard (pure): during the NSE session an India ticket needs Tudumm's own live quote for that
 * instrument (5paisa, <= INDIA_STALE_SEC old). Returns why not, or null when trading may proceed.
 * Outside the session (after-market orders) there is no live price to compare, so it doesn't block.
 */
export function indiaQuoteProblem(quote: { as_of: string; source: string } | null, nowMs: number): { ageSec: number | null; reason: string } | null {
  if (!nseSessionOpen(nowMs)) return null;
  if (!quote) return { ageSec: null, reason: "no live quote" };
  const ageSec = Math.max(0, (nowMs - Date.parse(quote.as_of)) / 1000);
  if (quote.source !== "5paisa") return { ageSec, reason: "the latest one is a day-end price, not a live one" };
  if (ageSec > INDIA_STALE_SEC) return { ageSec, reason: `the live price is ${Math.round(ageSec / 60)} min old` };
  return null;
}

/** Pure decision: next state + the alerts to send. */
export function decide(
  prev: WatchdogState | null,
  nowMs: number,
  ages: Partial<Record<FeedName, number | null>>,
): { next: WatchdogState; alerts: { feed: FeedName; kind: "down" | "still_down" | "recovered"; ageSec: number | null }[] } {
  const now = new Date(nowMs).toISOString();
  const next: WatchdogState = { feeds: { ...(prev?.feeds ?? {}) }, kiteReminderDay: prev?.kiteReminderDay ?? null, checkedAt: now };
  const alerts: { feed: FeedName; kind: "down" | "still_down" | "recovered"; ageSec: number | null }[] = [];
  for (const feed of Object.keys(ages) as FeedName[]) {
    const age = ages[feed] ?? null;
    const ok = age !== null && age <= INDIA_STALE_SEC;
    const was = next.feeds[feed];
    if (!was) {
      next.feeds[feed] = { ok, since: now, lastAlertAt: ok ? null : now, ageSec: age };
      if (!ok) alerts.push({ feed, kind: "down", ageSec: age });
      continue;
    }
    if (was.ok && !ok) {
      next.feeds[feed] = { ok, since: now, lastAlertAt: now, ageSec: age };
      alerts.push({ feed, kind: "down", ageSec: age });
    } else if (!was.ok && ok) {
      next.feeds[feed] = { ok, since: now, lastAlertAt: now, ageSec: age };
      alerts.push({ feed, kind: "recovered", ageSec: age });
    } else if (!ok && (!was.lastAlertAt || nowMs - Date.parse(was.lastAlertAt) >= REPEAT_MS)) {
      next.feeds[feed] = { ...was, lastAlertAt: now, ageSec: age };
      alerts.push({ feed, kind: "still_down", ageSec: age });
    } else next.feeds[feed] = { ...was, ageSec: age };
  }
  return { next, alerts };
}

/** POST a phone notification to ntfy.sh/<NTFY_TOPIC>. Best effort; never throws. */
export async function pushAlert(env: Pick<Env, "NTFY_TOPIC">, title: string, body: string, priority: "high" | "default", tags: string): Promise<boolean> {
  const topic = env.NTFY_TOPIC;
  if (!topic || !/^[A-Za-z0-9_-]{16,64}$/.test(topic)) return false;
  try {
    const res = await fetch(`https://ntfy.sh/${topic}`, {
      method: "POST",
      headers: { Title: title, Priority: priority === "high" ? "5" : "3", Tags: tags, "Content-Type": "text/plain; charset=utf-8" },
      body,
      signal: AbortSignal.timeout(5000),
    });
    return res.ok;
  } catch {
    return false;
  }
}

const mins = (s: number | null) => (s === null ? "no data" : s < 120 ? `${Math.round(s)} s` : `${Math.round(s / 60)} min`);

export function alertText(kind: "down" | "still_down" | "recovered", ageSec: number | null, nowMs: number): { title: string; body: string; priority: "high" | "default"; tags: string } {
  const p = ist(nowMs);
  if (kind === "recovered" && p.min < 9 * 60 + 15) return { title: "Tudumm: ready for the 9:15 open", body: `The price feed has signed in (checked ${p.hhmm}).`, priority: "default", tags: "white_check_mark" };
  if (kind === "recovered") return { title: "Tudumm: live prices are back", body: `Prices are updating again as of ${p.hhmm}. Any missed 15-minute bars are filled in by themselves.`, priority: "default", tags: "white_check_mark" };
  const fix = "Check that the Mac is plugged in, open and online. The price feed then starts by itself within a few minutes.";
  if (p.min < 9 * 60 + 15) return { title: "Tudumm: not ready for the 9:15 open", body: `The price feed hasn't signed in this morning (checked ${p.hhmm}). ${fix}`, priority: "high", tags: "warning" };
  const last = ageSec === null ? "" : ` The last price came ${ageSec < 120 ? `${Math.round(ageSec)} seconds` : ageSec < 7200 ? `${Math.round(ageSec / 60)} minutes` : `${Math.round(ageSec / 3600)} hours`} ago.`;
  return { title: `Tudumm: live prices ${kind === "down" ? "have stopped" : "are still stopped"}`, body: `Checked at ${p.hhmm}.${last} Visitors see "Updating…" instead of old prices. ${fix}`, priority: "high", tags: "warning" };
}

/** Email and phone, whichever are set up. True when at least one went out. */
export async function tellOwner(env: Env, t: ReturnType<typeof alertText>): Promise<boolean> {
  const [phone, mail] = await Promise.all([
    pushAlert(env, t.title, t.body, t.priority, t.tags),
    env.ALERT_EMAIL ? sendEmail(env, { to: env.ALERT_EMAIL, subject: t.title, text: t.body }) : false,
  ]);
  return phone || mail;
}
const canTell = (env: Env) => !!env.NTFY_TOPIC || (!!env.ALERT_EMAIL && emailConfigured(env));

/** One watchdog pass (cron). Returns a short summary for the cron log. */
export async function runWatchdog(env: Env, db: MarketDb, nowMs: number): Promise<string> {
  try {
    return await watchdogPass(env, db, nowMs);
  } catch (e) {
    // The database can't say what was already sent, so the clock spaces these: at :00 and :30 only.
    if (ist(nowMs).min % 30 === 0 && nseSessionOpen(nowMs)) {
      await tellOwner(env, { title: "Tudumm: the database isn't answering", body: `Checked at ${ist(nowMs).hhmm}. Prices and sign-in may be down. The free daily limit may be used up; it resets at 5:30 am.`, priority: "high", tags: "warning" });
    }
    throw e;
  }
}

async function watchdogPass(env: Env, db: MarketDb, nowMs: number): Promise<string> {
  const key = "meta:watchdog:india";
  const [qRows, stRows, kiteRows, healthRows] = await db.read([
    stmt(
      `SELECT MAX(as_of) AS india_as_of FROM quotes_now WHERE source = '5paisa' AND symbol IN (SELECT value FROM json_each(?))`,
      JSON.stringify(IN_SYMBOLS),
    ),
    stmt(`SELECT json FROM snapshots WHERE key = ?`, key),
    stmt(`SELECT COUNT(*) AS n FROM broker_sessions WHERE revoked_at IS NULL AND expires_at > ?`, new Date(nowMs).toISOString()),
    stmt(`SELECT last_success_at FROM source_health WHERE source = '5paisa'`),
  ]);
  const age = (iso: unknown) => (iso ? Math.max(0, (nowMs - Date.parse(String(iso))) / 1000) : null);
  const ages: Partial<Record<FeedName, number | null>> = {};
  if (indiaCheckDue(nowMs)) ages.india = age(qRows?.[0]?.india_as_of);
  else if (readyCheckDue(nowMs)) ages.india = readyAge((healthRows?.[0]?.last_success_at as string | null | undefined) ?? null, nowMs);
  const prev = parseJson<WatchdogState | null>(stRows?.[0]?.json, null);
  const { next, alerts } = decide(prev, nowMs, ages);
  const sent: string[] = [];
  const iso = new Date(nowMs).toISOString();
  const save = () => db.write([stmt(`INSERT INTO snapshots (key, json, as_of, source, updated_at) VALUES (?, ?, ?, 'engine', ?) ON CONFLICT (key) DO UPDATE SET json = excluded.json, as_of = excluded.as_of, source = excluded.source, updated_at = excluded.updated_at`, key, JSON.stringify(next), iso, iso)]);
  // Saved before anything is sent: if saving fails, the same alert must not go out again every minute.
  await save();
  let unsent = false;
  for (const a of alerts) {
    const t = alertText(a.kind, a.ageSec, nowMs);
    const ok = await tellOwner(env, t);
    // nothing got through: the next minute tries again
    const f = next.feeds[a.feed];
    if (!ok && f && a.kind !== "recovered" && canTell(env)) {
      f.lastAlertAt = null;
      unsent = true;
    }
    sent.push(`${a.feed}:${a.kind}${ok ? "" : "(not sent)"}`);
    console.log(JSON.stringify({ component: "watchdog", feed: a.feed, kind: a.kind, ageSec: a.ageSec, pushed: ok }));
  }
  // Kite needs a manual login every trading day (tokens end 06:00 IST): one reminder at ~09:00 IST.
  const p = ist(nowMs);
  if (env.KITE_API_KEY && p.dow >= 1 && p.dow <= 5 && p.min >= 9 * 60 && p.min < 9 * 60 + 15 && next.kiteReminderDay !== p.ymd && Number(kiteRows?.[0]?.n ?? 0) === 0) {
    next.kiteReminderDay = p.ymd;
    unsent = true;
    const ok = await pushAlert(env, "Tudumm: log in to Kite for today", "Kite sessions end at 06:00 IST. Open tudumm.in/admin -> Broker -> Connect Kite before you trade.", "default", "key");
    sent.push(`kite:reminder${ok ? "" : "(not sent)"}`);
  }
  if (unsent) await save();
  const st = (Object.entries(next.feeds) as [FeedName, FeedState][]).map(([f, s]) => `${f}:${s.ok ? "ok" : "DOWN"}(${mins(s.ageSec)})`).join(" ");
  return `watchdog ${st || "idle (market closed)"}${sent.length ? `; alerts ${sent.join(",")}` : ""}`;
}
