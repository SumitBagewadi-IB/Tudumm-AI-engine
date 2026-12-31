// Billing — capability-gated. Without provider keys every route reports itself unavailable (503)
// and plans can still be granted by an admin. With keys:
//   POST /api/v1/billing/checkout {plan, provider}  -> {url} of a hosted Dodo, Razorpay or Stripe payment page
//   POST /api/v1/billing/webhook/dodo               -> Standard Webhooks: webhook-signature v1,base64(HMAC(id.ts.body)), 5-min tolerance
//   POST /api/v1/billing/webhook/razorpay           -> X-Razorpay-Signature HMAC-SHA256(body)
//   POST /api/v1/billing/webhook/stripe             -> Stripe-Signature t=..,v1=HMAC(t.body), 5-min tolerance
// The webhook (never the browser) is the source of truth for the plan change.
import { sideFull } from "../lib/words";
import type { Env } from "../env";
import { audit, auditStmt } from "../lib/audit";
import { constantTimeEqual, hashSecret, hmacHex, standardWebhookSignature } from "../lib/crypto";
import { json } from "../lib/edge";
import { all, first, newId, nowIso } from "../lib/db";
import { FLAG_DEFAULTS, isFlagOn } from "../lib/flags";
import { HttpError, readJsonObject, readTextBounded } from "../lib/http";
import { button, escapeHtml, shell, type EmailMessage } from "../lib/email";
import { logError } from "../lib/log";
import { enforce } from "../lib/ratelimit";
import { effectivePlan, PLAN_BY_ID, PLAN_PERIOD_MS, planRank, PLANS, REFERRAL, TRIAL_DAYS, type PlanId } from "../lib/plans";
import type { UserRow } from "../lib/session";
import * as v from "../lib/validate";
import { dodoConfigured, paymentProviders, razorpayConfigured, stripeConfigured, type PaymentProvider } from "./config";
import { grantRewards, referralTrialStmt } from "./referrals";
import { tellOwner } from "../market/watchdog";
import type { Ctx, RouteDef } from "./context";
import { requireUser } from "./context";
import { systemNotes } from "./hooks";

const PAID: readonly PlanId[] = ["pro", "elite"];

/** Empty until an admin opens payments, whatever keys are set. Webhooks work either way. */
const openProviders = async (env: Env): Promise<PaymentProvider[]> => ((await isFlagOn(env, "payments_open")) ? paymentProviders(env) : []);
const DODO_API = (key: string) => (key.startsWith("dodo_live_") ? "https://live.dodopayments.com" : "https://test.dodopayments.com");
const dodoProduct = (env: Env, plan: PlanId) => (plan === "elite" ? env.DODO_PRODUCT_ELITE : env.DODO_PRODUCT_PRO) as string;

async function getBilling(c: Ctx): Promise<Response> {
  const providers = await openProviders(c.env);
  const current = c.user
    ? { plan: effectivePlan(c.user.plan, c.user.plan_expires_at), expiresAt: c.user.plan_expires_at, source: c.user.plan_source }
    : null;
  if (!providers.length) {
    return json({
      enabled: false,
      reason: "Payments aren't open yet.",
      providers: [],
      current,
    });
  }
  return json({
    enabled: true,
    providers,
    plans: PLANS.filter((p) => p.id !== "free").map((p) => ({ id: p.id, name: p.name, priceInrPaise: p.priceInrPaise })),
    current,
  });
}

/** What this person has paid. Payments that never reached their plan are shown too, so nothing they paid is hidden. */
async function listPayments(c: Ctx): Promise<Response> {
  const user = requireUser(c);
  return json({ items: await all(c.env, "SELECT id, provider, provider_ref AS ref, amount_minor AS amountMinor, currency, plan, status, created_at AS at FROM payments WHERE user_id = ? ORDER BY created_at DESC LIMIT 100", user.id) });
}

/* ---------------- free Intermediate trial, and "tell me when it opens" ---------------- */

/** One trial per mailbox: name+anything@ is the same person, and Gmail ignores dots. */
export function trialEmail(email: string): string {
  const at = email.lastIndexOf("@");
  const domain = email.slice(at + 1).replace(/^googlemail\.com$/, "gmail.com");
  const name = email.slice(0, at).replace(/\+.*$/, "");
  return `${domain === "gmail.com" ? name.replaceAll(".", "") : name}@${domain}`;
}
export const trialHash = (env: Env, email: string) => hashSecret(env, "trial", trialEmail(email));

/** What this person can still do about plans; shown everywhere the app offers an upgrade. */
export async function planOffer(env: Env, user: UserRow): Promise<{ trial: { available: boolean; active: boolean; days: number }; ended: { name: string; at: string; trial: boolean } | null; interest: string[] }> {
  const r = await first<{ ends: string | null; interest: string | null; flag: number | null; used: number; friend: number }>(
    env,
    `SELECT (SELECT ends_at FROM plan_trials WHERE user_id = ?1) AS ends,
            (SELECT group_concat(plan) FROM plan_interest WHERE user_id = ?1) AS interest,
            (SELECT enabled FROM feature_flags WHERE key = 'pro_trial') AS flag,
            EXISTS (SELECT 1 FROM referrals WHERE friend_id = ?1) AS friend,
            EXISTS (SELECT 1 FROM trials_used WHERE email_hash = ?2) AS used`,
    user.id,
    await trialHash(env, user.email),
  );
  const on = r?.flag === null || r?.flag === undefined ? FLAG_DEFAULTS.pro_trial === true : r.flag === 1;
  const plan = effectivePlan(user.plan, user.plan_expires_at);
  return {
    trial: { available: on && !r?.ends && !r?.used && plan === "free", active: plan === "pro" && !!r?.ends && r.ends === user.plan_expires_at, days: r?.friend ? REFERRAL.friendTrialDays : TRIAL_DAYS },
    ended: plan === "free" && user.plan !== "free" && user.plan_expires_at ? { name: PLAN_BY_ID[user.plan as PlanId]?.name ?? "paid", at: user.plan_expires_at, trial: r?.ends === user.plan_expires_at } : null,
    interest: r?.interest ? r.interest.split(",") : [],
  };
}

async function startTrial(c: Ctx): Promise<Response> {
  const user = requireUser(c);
  await readJsonObject(c.req, 1024);
  const { trial } = await planOffer(c.env, user);
  if (!trial.available) throw new HttpError(409, "trial_unavailable", { message: "The free trial isn't available on this account." });
  const now = nowIso();
  const ends = new Date(Date.parse(now) + trial.days * 86_400_000).toISOString();
  try {
    // One transaction: the primary key lets one trial through, and a trial is never used up without its plan.
    await c.env.DB.batch([
      c.env.DB.prepare("INSERT INTO plan_trials (user_id, plan, started_at, ends_at) VALUES (?, 'pro', ?, ?)").bind(user.id, now, ends),
      c.env.DB.prepare("INSERT INTO trials_used (email_hash, used_at) VALUES (?, ?)").bind(await trialHash(c.env, user.email), now),
      referralTrialStmt(c.env, user.id, now),
      planChange(c.env, user, "pro", "default", ends), // fails if a payment landed meanwhile
      auditStmt(c.env, `user:${user.id}`, "billing.trial_start", "user", user.id, { plan: "pro", expiresAt: ends }),
    ]);
  } catch (e) {
    if (/UNIQUE constraint failed: (plan_trials|trials_used)|NOT NULL constraint failed: users\.plan/i.test(e instanceof Error ? e.message : "")) throw new HttpError(409, "trial_unavailable", { message: "The free trial has already been used." });
    throw e;
  }
  c.exec.waitUntil(grantRewards(c.env, user.id).catch(() => 0)); // whoever invited them; the 15-minute job retries
  return json({ ok: true, plan: "pro", expiresAt: ends }, {}, 201);
}

async function addInterest(c: Ctx): Promise<Response> {
  const user = requireUser(c);
  const body = await readJsonObject(c.req, 1024);
  const plan = v.oneOf(body.plan, "plan", PAID);
  const source = typeof body.source === "string" && /^[a-z_-]{1,24}$/.test(body.source) ? body.source : null;
  await c.env.DB.prepare("INSERT OR IGNORE INTO plan_interest (user_id, plan, source, created_at) VALUES (?, ?, ?, ?)").bind(user.id, plan, source, nowIso()).run();
  return json({ ok: true, interest: (await planOffer(c.env, user)).interest });
}

const inDays = (ms: number) => new Date(Date.now() + ms).toISOString();
const dayOf = (iso: string) => new Date(iso).toLocaleDateString("en-GB", { day: "numeric", month: "long", timeZone: "Asia/Kolkata" });
const rupees = (p: PlanId) => `₹${(PLAN_BY_ID[p].priceInrPaise / 100).toLocaleString("en-IN")}`;

/** "today", "tomorrow" or "on 4 February", in India's calendar. */
export function endWords(ends: string, now = Date.now()): string {
  const day = (ms: number) => Math.floor((ms + 330 * 60_000) / 86_400_000);
  const n = day(Date.parse(ends)) - day(now);
  return n <= 0 ? "today" : n === 1 ? "tomorrow" : `on ${dayOf(ends)}`;
}

/** The email that goes with a plan reminder. `open` = payments are open. */
export function planEmail(origin: string, p: { plan: PlanId; ends: string; trial: boolean; over: boolean; open: boolean }, now = Date.now()): Omit<EmailMessage, "to"> {
  const def = PLAN_BY_ID[p.plan];
  const what = `${def.name}${p.trial ? " trial" : " plan"}`;
  const when = endWords(p.ends, now);
  const time = new Date(p.ends).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit", timeZone: "Asia/Kolkata" }).replace(/\s?([AP])M$/, (_, x: string) => ` ${x.toLowerCase()}m`);
  const title = p.over ? `Your ${what} has ended` : `Your ${what} ends ${when}`;
  const first = p.over
    ? "You're on Basic now, which is free. Nothing was charged."
    : `It runs until ${time} ${when}. Nothing is charged automatically: if you do nothing, you move to Basic, which is free.`;
  const pay = !p.open
    ? "Payments aren't open right now."
    : p.over
      ? `To have ${def.name} back, it's ${rupees(p.plan)} for 30 days. One payment, and it doesn't renew by itself.`
      : `To keep ${def.name}, it's ${rupees(p.plan)} for 30 days. Paying early loses nothing: the new 30 days are added after the days you have left.`;
  const only = def.features.filter((f) => !/^Everything in|alerts$/.test(f)).slice(0, 4);
  const kept = "Your watchlist, alerts and tracked list stay in your account either way.";
  const link = `${origin}/app/plans?plan=${p.plan}&utm_source=plan-email`;
  const label = p.over ? `Get ${def.name} again` : `Keep ${def.name}`;
  const foot = "You get this because you have a plan at tudumm.in. We send it 7 days, 3 days and 1 day before a plan ends, and once when it has ended. Tudumm shows data and analysis, not investment advice.";
  const para = (x: string) => `<p style="margin:0 0 14px;font-size:15px;line-height:1.55">${escapeHtml(x)}</p>`;
  const lead = p.over ? `What ${def.name} adds to Basic:` : `What you'd no longer have on Basic:`;
  return {
    subject: title,
    text: [title, first, pay, `${lead}\n${only.map((f) => `- ${f}`).join("\n")}`, ...(p.open ? [`${label}: ${link}`] : []), kept, foot].join("\n\n"),
    html: shell(
      `<h1 style="margin:0 0 12px;font-size:21px;line-height:1.3">${escapeHtml(title)}</h1>${para(first)}${para(pay)}<p style="margin:0 0 6px;font-size:15px;font-weight:600">${escapeHtml(lead)}</p><ul style="margin:0 0 18px;padding-left:20px;font-size:14.5px;line-height:1.6">${only.map((f) => `<li>${escapeHtml(f)}</li>`).join("")}</ul>${p.open ? `<p style="margin:0 0 18px">${button(escapeHtml(link), label)}</p>` : ""}${para(kept)}`,
      foot,
    ),
  };
}

/** Every 15 minutes: tell people 7, 3 and 1 days before their plan ends (3 and 1 for the 7-day trial) and once
 *  when it has ended, and tell those who asked when payments open. Constant number of statements; the dedupe
 *  keys make repeats harmless, and paying moves the end date, which stops the rest. */
export async function planNotices(env: Env): Promise<number> {
  const open = (await openProviders(env)).length > 0;
  const now = Date.now();
  const ends = await all<{ id: string; plan: PlanId; ends: string; trial: number; key: string }>(
    env,
    `SELECT id, plan, ends, trial, key FROM (
       SELECT u.id, u.plan, u.plan_expires_at AS ends,
              EXISTS (SELECT 1 FROM plan_trials t WHERE t.user_id = u.id AND t.ends_at = u.plan_expires_at) AS trial,
              CASE WHEN u.plan_expires_at <= ?1 THEN 'plan-ended:' WHEN u.plan_expires_at <= ?3 THEN 'plan-ending-1:' WHEN u.plan_expires_at <= ?4 THEN 'plan-ending-3:' ELSE 'plan-ending-7:' END || u.plan_expires_at AS key
       FROM users u WHERE u.plan IN ('pro', 'elite') AND u.status = 'active' AND u.plan_expires_at > ?2 AND u.plan_expires_at <= ?5) x
     WHERE NOT (key LIKE 'plan-ending-7:%' AND (trial OR EXISTS (SELECT 1 FROM referrals r WHERE r.referrer_id = x.id AND r.rewarded_at > ?6)))
       AND NOT EXISTS (SELECT 1 FROM notifications n WHERE n.user_id = x.id AND n.dedupe_key = x.key)
     ORDER BY ends LIMIT 8`,
    new Date(now).toISOString(),
    inDays(-3 * 86_400_000),
    inDays(86_400_000),
    inDays(3 * 86_400_000),
    inDays(7 * 86_400_000),
    inDays(-86_400_000), // somebody who just earned a week was told when it ends
  );
  const kept = "Your watchlist, alerts and tracked list stay in your account.";
  const next = (p: PlanId) => (open ? `Continue for ${rupees(p)} for 30 days.` : "Payments aren't open yet; ask to be told when they are.");
  const origin = (env.SITE_URL ?? "https://tudumm.in").replace(/\/+$/, "");
  let sent = await systemNotes(
    env,
    ends.map((e) => {
      const what = `${PLAN_BY_ID[e.plan].name}${e.trial ? " trial" : " plan"}`;
      const over = e.key.startsWith("plan-ended:");
      return {
        user: e.id,
        title: over ? `Your ${what} has ended` : `Your ${what} ends ${endWords(e.ends, now)}`,
        body: over ? `You're on Basic now. ${kept} ${next(e.plan)}` : `Nothing is charged automatically. ${next(e.plan)} ${kept}`,
        link: `/app/plans?plan=${e.plan}`,
        dedupe: e.key,
        email: planEmail(origin, { plan: e.plan, ends: e.ends, trial: !!e.trial, over, open }, now),
      };
    }),
  );
  if (!open) return sent;
  const due = await all<{ user_id: string; plan: PlanId }>(env, "SELECT user_id, plan FROM plan_interest WHERE notified_at IS NULL LIMIT 100");
  if (!due.length) return sent;
  sent += await systemNotes(
    env,
    due.map((d) => ({ user: d.user_id, title: `${PLAN_BY_ID[d.plan].name} is open`, body: `You asked us to tell you. It's ${rupees(d.plan)} for 30 days, and it doesn't renew by itself.`, link: `/app/plans?plan=${d.plan}`, dedupe: `plan-open:${d.plan}` })),
  );
  await env.DB.prepare("UPDATE plan_interest SET notified_at = ?1 WHERE user_id || ':' || plan IN (SELECT value FROM json_each(?2))")
    .bind(nowIso(), JSON.stringify(due.map((d) => `${d.user_id}:${d.plan}`)))
    .run();
  return sent;
}

/* ---------------- download every call (Pro) ---------------- */

const csvCell = (x: unknown) => {
  const s = x === null || x === undefined ? "" : String(x);
  // A cell starting with = + - @ could run as a formula in a spreadsheet; plain numbers are safe.
  const safe = typeof x === "string" && /^[=+\-@\t\r]/.test(s) ? `'${s}` : s;
  return /[",\n\r]/.test(safe) ? `"${safe.replaceAll('"', '""')}"` : safe;
};
const CALL_COLS = ["id", "symbol", "direction", "timeframe", "strategy", "published_by", "issued_at", "confidence", "entry_low", "entry_high", "stop", "target1", "target2", "price", "flow", "derivatives", "fundamentals", "context", "status", "outcome", "exit_price", "r", "closed_at"];

async function exportCalls(c: Ctx): Promise<Response> {
  const user = requireUser(c);
  if (effectivePlan(user.plan, user.plan_expires_at) !== "elite") throw new HttpError(403, "plan_required", { plan: "elite", message: "Downloading every consideration is part of Pro." });
  await enforce(c.env, `calls-export:${user.id}`, 20, 86_400);
  const layer = (k: string) => `json_extract(layers, '$.${k}') AS ${k}`;
  const rows = await all<Record<string, unknown>>(
    c.env,
    `SELECT id, symbol, direction, timeframe, strategy_label AS strategy, COALESCE(analyst_name, 'Tudumm engine') AS published_by, issued_at, confidence, entry_low, entry_high, stop, target1, target2,
            ${["price", "flow", "derivatives", "fundamentals", "context"].map(layer).join(", ")}, status, outcome, exit_price, r, closed_at
     FROM live_signals WHERE published = 1 AND held = 0 ORDER BY issued_at DESC LIMIT 5000`,
  );
  const head = CALL_COLS.map((k) => (["price", "flow", "derivatives", "fundamentals", "context"].includes(k) ? `${k}_score` : k === "stop" ? "safe_stop_loss" : k)).join(",");
  const body = rows.map((r) => CALL_COLS.map((k) => csvCell(k === "direction" ? sideFull(String(r[k])) : r[k])).join(",")).join("\r\n");
  return new Response(`\ufeff${head}\r\n${body}\r\n`, {
    headers: { "content-type": "text/csv; charset=utf-8", "content-disposition": `attachment; filename="tudumm-considerations-${nowIso().slice(0, 10)}.csv"`, "cache-control": "no-store" },
  });
}

async function checkout(c: Ctx): Promise<Response> {
  const user = requireUser(c);
  const body = await readJsonObject(c.req, 2048);
  const plan = v.oneOf(body.plan, "plan", PAID);
  const provider = v.oneOf(body.provider, "provider", ["dodo", "razorpay", "stripe"] as const);
  if (!(await openProviders(c.env)).includes(provider)) throw new HttpError(503, "billing_unavailable", { provider });
  // Never sell someone less than they already have, or days on a plan with no end date.
  const now = effectivePlan(user.plan, user.plan_expires_at);
  if (planRank(now) > planRank(plan) || (now === plan && !user.plan_expires_at)) throw new HttpError(409, "plan_already_active", { message: `You already have ${PLAN_BY_ID[now].name}.` });
  await enforce(c.env, `checkout:${user.id}`, 10, 3600);
  const p = PLAN_BY_ID[plan];

  const origin = c.url.origin;
  if (provider === "dodo") {
    // Dodo asks for the buyer's email itself; ours isn't sent.
    const key = c.env.DODO_API_KEY as string;
    const res = await fetch(`${DODO_API(key)}/checkouts`, {
      method: "POST",
      headers: { authorization: `Bearer ${key}`, "content-type": "application/json" },
      body: JSON.stringify({
        product_cart: [{ product_id: dodoProduct(c.env, plan), quantity: 1 }],
        billing_address: { country: "IN" },
        allowed_payment_method_types: ["upi_intent", "credit", "debit"],
        feature_flags: { allow_discount_code: false },
        metadata: { userId: user.id, plan, paise: String(p.priceInrPaise) }, // the price shown now, in case ours changes before they pay
        return_url: `${origin}/app/plans?billing=success`,
        cancel_url: `${origin}/app/plans?billing=cancelled`,
      }),
      signal: AbortSignal.timeout(8000),
    }).catch((err) => {
      logError("billing.dodo.checkout", err);
      return null;
    });
    if (res && !res.ok) logError("billing.dodo.checkout", new Error(`HTTP ${res.status}`));
    const session = res?.ok ? ((await res.json().catch(() => null)) as { checkout_url?: string | null } | null) : null;
    if (!session?.checkout_url?.startsWith("https://")) throw new HttpError(502, "billing_provider_error", { provider });
    return json({ provider, url: session.checkout_url, plan });
  }

  if (provider === "razorpay") {
    // A hosted payment page: no provider script runs on our pages, so the strict CSP stays as it is.
    const res = await fetch("https://api.razorpay.com/v1/payment_links", {
      method: "POST",
      headers: {
        authorization: `Basic ${btoa(`${c.env.RAZORPAY_KEY_ID}:${c.env.RAZORPAY_KEY_SECRET}`)}`,
        "content-type": "application/json",
      },
      body: JSON.stringify({
        amount: p.priceInrPaise,
        currency: "INR",
        accept_partial: false,
        description: `Tudumm ${p.name}, 30 days`,
        reference_id: newId().slice(0, 36),
        expire_by: Math.floor(Date.now() / 1000) + 3600,
        reminder_enable: false,
        notes: { userId: user.id, plan },
        callback_url: `${origin}/app/plans?billing=success`,
        callback_method: "get",
      }),
      signal: AbortSignal.timeout(8000),
    }).catch((err) => {
      logError("billing.razorpay.link", err);
      return null;
    });
    const link = res?.ok ? ((await res.json().catch(() => null)) as { id?: string; short_url?: string } | null) : null;
    if (!link?.short_url?.startsWith("https://")) throw new HttpError(502, "billing_provider_error", { provider });
    return json({ provider, url: link.short_url, plan });
  }

  const form = new URLSearchParams({
    mode: "payment",
    "line_items[0][price_data][currency]": "inr",
    "line_items[0][price_data][unit_amount]": String(p.priceInrPaise),
    "line_items[0][price_data][product_data][name]": `Tudumm ${p.name} (30 days)`,
    "line_items[0][quantity]": "1",
    success_url: `${origin}/app/plans?billing=success`,
    cancel_url: `${origin}/app/plans?billing=cancelled`,
    client_reference_id: user.id,
    "metadata[userId]": user.id,
    "metadata[plan]": plan,
  });
  const res = await fetch("https://api.stripe.com/v1/checkout/sessions", {
    method: "POST",
    headers: { authorization: `Bearer ${c.env.STRIPE_SECRET_KEY}`, "content-type": "application/x-www-form-urlencoded" },
    body: form,
    signal: AbortSignal.timeout(8000),
  }).catch((err) => {
    logError("billing.stripe.session", err);
    return null;
  });
  if (!res || !res.ok) throw new HttpError(502, "billing_provider_error", { provider });
  const session = (await res.json()) as { id?: string; url?: string };
  if (!session.url) throw new HttpError(502, "billing_provider_error", { provider });
  return json({ provider, sessionId: session.id, url: session.url, plan });
}

/** Time left that moves to the new plan: all of it on the same plan, or its paid value when switching
 *  (15 paid days of Intermediate are worth 1.5 days of Pro), so nobody pays twice for the same days. */
export function carriedOver(u: { plan: string; plan_source: string; plan_expires_at: string | null } | null, to: PlanId, now = Date.now()): number {
  if (!u || !u.plan_expires_at) return 0;
  const left = Math.max(0, Date.parse(u.plan_expires_at) - now);
  if (u.plan === to) return left;
  const from = PLAN_BY_ID[u.plan as PlanId];
  return u.plan_source === "billing" && from ? Math.round((left * from.priceInrPaise) / PLAN_BY_ID[to].priceInrPaise) : 0;
}

type Holder = { plan: string; plan_source: string; plan_expires_at: string | null };

/** Changes a plan only if it is still what we read: otherwise the whole batch fails and is worked out again. */
export function planChange(env: Env, was: Holder & { id: string }, plan: string, source: string, expires: string | null): D1PreparedStatement {
  return env.DB.prepare("UPDATE users SET plan = CASE WHEN plan = ?1 AND plan_source = ?2 AND plan_expires_at IS ?3 THEN ?4 ELSE NULL END, plan_source = ?5, plan_expires_at = ?6 WHERE id = ?7").bind(
    was.plan, was.plan_source, was.plan_expires_at, plan, source, expires, was.id,
  );
}
/** Two payments, or a payment and a refund, at the same moment: the second one starts over with fresh values. */
async function retryPlanRace<T>(run: () => Promise<T>): Promise<T> {
  for (let i = 0; ; i++) {
    try {
      return await run();
    } catch (e) {
      if (i >= 3 || !/NOT NULL constraint failed: users\.plan/i.test(e instanceof Error ? e.message : "")) throw e;
    }
  }
}

/** What someone holds after paying for `paid`: never less than before. A cheaper plan bought while a better one
 *  runs becomes extra days on the better one, and a plan with no end date stays that way. */
export function afterPayment(u: Holder | null, paid: PlanId, now = Date.now()): { plan: PlanId; expires: string | null; source: string } {
  const has = u ? effectivePlan(u.plan, u.plan_expires_at, now) : "free";
  if (u && planRank(has) >= planRank(paid)) {
    if (!u.plan_expires_at) return { plan: has, expires: null, source: u.plan_source };
    if (has !== paid) {
      const worth = Math.round((PLAN_PERIOD_MS * PLAN_BY_ID[paid].priceInrPaise) / PLAN_BY_ID[has].priceInrPaise);
      return { plan: has, expires: new Date(Date.parse(u.plan_expires_at) + worth).toISOString(), source: "billing" };
    }
  }
  return { plan: paid, expires: new Date(now + carriedOver(u, paid, now) + PLAN_PERIOD_MS).toISOString(), source: "billing" };
}

/** Record the payment idempotently and extend the plan. Returns false when it was a duplicate. */
async function applyPayment(
  env: Env,
  p: { provider: PaymentProvider; ref: string; userId: string; plan: PlanId; amountMinor: number; currency: string; raw: Record<string, unknown> },
): Promise<boolean> {
  const done = await retryPlanRace(async () => {
    const user = await first<{ id: string; plan: string; plan_source: string; plan_expires_at: string | null; status: string }>(
      env,
      "SELECT id, plan, plan_source, plan_expires_at, status FROM users WHERE id = ?",
      p.userId,
    );
    const live = user && user.status !== "deleted" ? user : null;
    const stmts = [
      env.DB.prepare(
        "INSERT INTO payments (id, user_id, provider, provider_ref, amount_minor, currency, plan, status, created_at, raw) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
      ).bind(newId(), user ? p.userId : null, p.provider, p.ref, p.amountMinor, p.currency, p.plan, live ? "captured" : "orphaned", nowIso(), JSON.stringify(p.raw).slice(0, 4000)),
    ];
    if (live) {
      const next = afterPayment(live, p.plan);
      stmts.push(
        planChange(env, live, next.plan, next.source, next.expires),
        auditStmt(env, `system:billing:${p.provider}`, "billing.plan_set", "user", p.userId, { plan: next.plan, paidFor: p.plan, expiresAt: next.expires, ref: p.ref }),
      );
    }
    // One transaction: a payment is never recorded without its plan (the provider's retry would be ignored).
    try {
      await env.DB.batch(stmts);
    } catch (e) {
      if (/UNIQUE constraint failed: payments\.provider/i.test(e instanceof Error ? e.message : "")) return "duplicate"; // replayed, or refunded before it arrived
      throw e;
    }
    return live ? "applied" : "orphaned";
  });
  if (done === "orphaned") await reviewAlert(env, p.provider, p.ref, "The account that paid no longer exists");
  return done !== "duplicate";
}

/** Kept in the audit log too, which the admin pages show, in case no alert can be sent. */
async function reviewAlert(env: Env, provider: string, ref: string, why: string, detail: Record<string, unknown> = {}): Promise<void> {
  await audit(env, `system:billing:${provider}`, "billing.needs_attention", "payment", ref, { why, ...detail });
  await tellOwner(env, { title: "Tudumm: a payment needs your attention", body: `${why}. Provider: ${provider}. Payment: ${ref}. Check it on the provider's dashboard and refund it if needed.`, priority: "high", tags: "warning" });
}

/** Money arrived that we can't match to a plan or a price: no plan is given, but it's recorded and the owner is told. */
async function mismatch(env: Env, provider: PaymentProvider, ref: string, x: { userId?: string; plan?: unknown; amount: number; currency: string; why?: string }): Promise<Response> {
  logError("billing.amount_mismatch", new Error(`${provider} ${ref}`));
  const plan = PAID.includes(x.plan as PlanId) ? (x.plan as string) : null;
  const known = x.userId && v.UUID_RE.test(x.userId) ? x.userId : null;
  const r = await env.DB.prepare("INSERT OR IGNORE INTO payments (id, user_id, provider, provider_ref, amount_minor, currency, plan, status, created_at, raw) VALUES (?, (SELECT id FROM users WHERE id = ?), ?, ?, ?, ?, ?, 'needs_review', ?, NULL)")
    .bind(newId(), known, provider, ref, Number.isFinite(x.amount) ? Math.round(x.amount) : 0, x.currency.slice(0, 8), plan, nowIso())
    .run();
  if (Number(r.meta?.changes ?? 0)) await reviewAlert(env, provider, ref, x.why ?? "Its amount doesn't match the plan's price, so no plan was given");
  return json({ ok: true, ignored: x.why ? "unrecognised_metadata" : "amount_mismatch" });
}

/** A full refund (or a lost dispute) takes back what that payment bought, once. */
async function reversePayment(env: Env, provider: PaymentProvider, ref: string): Promise<boolean> {
  return retryPlanRace(async () => {
    const pay = await first<{ id: string; user_id: string | null; plan: PlanId | null; status: string }>(env, "SELECT id, user_id, plan, status FROM payments WHERE provider = ? AND provider_ref = ?", provider, ref);
    if (!pay) {
      // The refund overtook its payment. Kept, so the payment gives nothing when it does arrive.
      await env.DB.prepare("INSERT OR IGNORE INTO payments (id, user_id, provider, provider_ref, amount_minor, currency, plan, status, created_at, raw) VALUES (?, NULL, ?, ?, 0, 'INR', NULL, 'refunded', ?, NULL)")
        .bind(newId(), provider, ref, nowIso())
        .run();
      return false;
    }
    if (pay.status === "refunded") return false;
    const u = pay.status === "captured" && pay.user_id ? await first<Holder & { id: string }>(env, "SELECT id, plan, plan_source, plan_expires_at FROM users WHERE id = ? AND plan_source = 'billing'", pay.user_id) : null;
    const stmts = [env.DB.prepare("UPDATE payments SET status = 'refunded' WHERE id = ?").bind(pay.id)];
    const from = u ? PLAN_BY_ID[u.plan as PlanId] : null;
    if (u?.plan_expires_at && from && from.priceInrPaise > 0 && pay.plan && Date.parse(u.plan_expires_at) > Date.now()) {
      // on another plan by now: take back the days that money became there
      const bought = Math.round((PLAN_PERIOD_MS * PLAN_BY_ID[pay.plan].priceInrPaise) / from.priceInrPaise);
      const ends = new Date(Math.max(Date.now(), Date.parse(u.plan_expires_at) - (u.plan === pay.plan ? PLAN_PERIOD_MS : bought))).toISOString();
      stmts.push(planChange(env, u, u.plan, u.plan_source, ends), auditStmt(env, `system:billing:${provider}`, "billing.refunded", "user", u.id, { plan: pay.plan, expiresAt: ends, ref }));
    }
    await env.DB.batch(stmts);
    return true;
  });
}

async function dodoWebhook(c: Ctx): Promise<Response> {
  if (!dodoConfigured(c.env)) throw new HttpError(503, "billing_unavailable", { provider: "dodo" });
  const raw = await readTextBounded(c.req, 256 * 1024);
  const [id, ts, sig] = ["webhook-id", "webhook-timestamp", "webhook-signature"].map((h) => c.req.headers.get(h) ?? "") as [string, string, string];
  if (!id || !/^\d{1,12}$/.test(ts) || Math.abs(Date.now() / 1000 - Number(ts)) > 300) throw new HttpError(401, "bad_signature");
  const expected = `v1,${await standardWebhookSignature(c.env.DODO_WEBHOOK_SECRET as string, `${id}.${ts}.${raw}`)}`;
  if (!sig.split(" ").some((s) => constantTimeEqual(s, expected))) throw new HttpError(401, "bad_signature");
  let evt: { type?: string; data?: Record<string, unknown> };
  try {
    evt = JSON.parse(raw);
  } catch {
    throw new HttpError(400, "invalid_json");
  }
  const d = evt.data ?? {};
  const ref = typeof d.payment_id === "string" ? d.payment_id : "";
  if (evt.type === "refund.succeeded" && d.is_partial === true) {
    // each part once, by its refund id; parts that add up to the whole payment end the plan like a full refund
    const id = typeof d.refund_id === "string" ? d.refund_id.slice(0, 100) : "";
    const parts = await all<{ id: string | null; amount: number | null }>(c.env, "SELECT json_extract(detail, '$.refundId') AS id, json_extract(detail, '$.amount') AS amount FROM audit_log WHERE action = 'billing.needs_attention' AND target_type = 'payment' AND target_id = ?", ref || "unknown");
    if (id && parts.some((x) => x.id === id)) return json({ ok: true, ignored: "partial_refund" });
    const amount = Number(d.amount ?? 0) || 0;
    const pay = await first<{ amount_minor: number }>(c.env, "SELECT amount_minor FROM payments WHERE provider = 'dodo' AND provider_ref = ? AND status = 'captured'", ref);
    if (id && pay && pay.amount_minor > 0 && parts.reduce((n, x) => n + (x.id ? Number(x.amount ?? 0) : 0), amount) >= pay.amount_minor) return json({ ok: true, reversed: await reversePayment(c.env, "dodo", ref) });
    await reviewAlert(c.env, "dodo", ref || "unknown", "Part of it was refunded. The plan was left as it is", { refundId: id || null, amount });
    return json({ ok: true, ignored: "partial_refund" });
  }
  if (evt.type === "refund.succeeded" || evt.type === "dispute.lost" || evt.type === "dispute.accepted") {
    return json({ ok: true, reversed: ref ? await reversePayment(c.env, "dodo", ref) : false });
  }
  if (evt.type !== "payment.succeeded") return json({ ok: true, ignored: evt.type ?? null });
  const meta = (d.metadata && typeof d.metadata === "object" ? d.metadata : {}) as Record<string, unknown>;
  const plan = meta.plan as PlanId;
  const userId = typeof meta.userId === "string" ? meta.userId : "";
  const amount = Number(d.total_amount ?? 0); // includes tax, as our prices do
  const currency = String(d.currency ?? "").toUpperCase();
  if (!ref) return json({ ok: true, ignored: "unrecognised_metadata" });
  if (!PAID.includes(plan) || !v.UUID_RE.test(userId)) return mismatch(c.env, "dodo", ref, { userId, plan, amount, currency, why: "It doesn't say which account it is for" });
  // our own checkout wrote the price it showed; the signature covers it
  const price = /^[1-9]\d{2,7}$/.test(String(meta.paise ?? "")) ? Number(meta.paise) : PLAN_BY_ID[plan].priceInrPaise;
  const cart = Array.isArray(d.product_cart) ? (d.product_cart as { product_id?: string }[]) : null;
  if (currency !== "INR" || amount < price || (cart && !cart.some((x) => x.product_id === dodoProduct(c.env, plan)))) return mismatch(c.env, "dodo", ref, { userId, plan, amount, currency });
  const applied = await applyPayment(c.env, { provider: "dodo", ref, userId, plan, amountMinor: amount, currency, raw: { type: evt.type, paymentId: ref, method: d.payment_method_type ?? d.payment_method ?? null } });
  return json({ ok: true, applied });
}

async function razorpayWebhook(c: Ctx): Promise<Response> {
  if (!razorpayConfigured(c.env)) throw new HttpError(503, "billing_unavailable", { provider: "razorpay" });
  const raw = await readTextBounded(c.req, 256 * 1024);
  const sig = c.req.headers.get("x-razorpay-signature") ?? "";
  const expected = await hmacHex(c.env.RAZORPAY_WEBHOOK_SECRET as string, raw);
  if (!sig || !constantTimeEqual(sig.toLowerCase(), expected)) throw new HttpError(401, "bad_signature");
  let evt: { event?: string; payload?: { payment_link?: { entity?: Record<string, unknown> }; payment?: { entity?: Record<string, unknown> }; order?: { entity?: Record<string, unknown> } } };
  try {
    evt = JSON.parse(raw);
  } catch {
    throw new HttpError(400, "invalid_json");
  }
  // One payment can arrive as all three; the unique payment id applies it once.
  if (evt.event !== "payment_link.paid" && evt.event !== "order.paid" && evt.event !== "payment.captured") return json({ ok: true, ignored: evt.event ?? null });
  const pay = evt.payload?.payment?.entity ?? {};
  const order = evt.payload?.order?.entity ?? {};
  // Razorpay sends notes as {} or []: prefer the link's (set server-side at checkout).
  const pick = (n: unknown) => (n && typeof n === "object" && !Array.isArray(n) ? (n as Record<string, unknown>) : null);
  const notes = [evt.payload?.payment_link?.entity?.notes, order.notes, pay.notes].map(pick).find((n) => n?.plan) ?? {};
  const plan = notes.plan as PlanId;
  const userId = typeof notes.userId === "string" ? notes.userId : "";
  const amount = Number(pay.amount ?? order.amount_paid ?? 0);
  const currency = String(pay.currency ?? order.currency ?? "");
  const ref = String(pay.id ?? order.id ?? "");
  if (!PAID.includes(plan) || !v.UUID_RE.test(userId) || !ref) return json({ ok: true, ignored: "unrecognised_notes" });
  if (currency !== "INR" || amount < PLAN_BY_ID[plan].priceInrPaise) return mismatch(c.env, "razorpay", ref, { userId, plan, amount, currency });
  const applied = await applyPayment(c.env, {
    provider: "razorpay",
    ref,
    userId,
    plan,
    amountMinor: amount,
    currency,
    raw: { event: evt.event, paymentId: pay.id ?? null, orderId: pay.order_id ?? order.id ?? null, method: pay.method ?? null },
  });
  return json({ ok: true, applied });
}

async function stripeWebhook(c: Ctx): Promise<Response> {
  if (!stripeConfigured(c.env)) throw new HttpError(503, "billing_unavailable", { provider: "stripe" });
  const raw = await readTextBounded(c.req, 256 * 1024);
  const header = c.req.headers.get("stripe-signature") ?? "";
  const parts = Object.fromEntries(
    header.split(",").map((kv) => {
      const i = kv.indexOf("=");
      return [kv.slice(0, i).trim(), kv.slice(i + 1).trim()];
    }),
  ) as Record<string, string>;
  const t = Number(parts.t);
  const sigs = header
    .split(",")
    .map((kv) => kv.trim())
    .filter((kv) => kv.startsWith("v1="))
    .map((kv) => kv.slice(3));
  if (!Number.isFinite(t) || !sigs.length || Math.abs(Date.now() / 1000 - t) > 300) throw new HttpError(401, "bad_signature");
  const expected = await hmacHex(c.env.STRIPE_WEBHOOK_SECRET as string, `${parts.t}.${raw}`);
  if (!sigs.some((s) => constantTimeEqual(s, expected))) throw new HttpError(401, "bad_signature");
  let evt: { type?: string; data?: { object?: Record<string, unknown> } };
  try {
    evt = JSON.parse(raw);
  } catch {
    throw new HttpError(400, "invalid_json");
  }
  if (evt.type !== "checkout.session.completed") return json({ ok: true, ignored: evt.type ?? null });
  const s = evt.data?.object ?? {};
  const meta = (s.metadata as Record<string, unknown>) ?? {};
  const plan = meta.plan as PlanId;
  const userId = typeof meta.userId === "string" ? meta.userId : typeof s.client_reference_id === "string" ? s.client_reference_id : "";
  const amount = Number(s.amount_total ?? 0);
  const currency = String(s.currency ?? "").toUpperCase();
  if (s.payment_status !== "paid") return json({ ok: true, ignored: "unpaid" });
  if (!PAID.includes(plan) || !v.UUID_RE.test(userId) || typeof s.id !== "string") return json({ ok: true, ignored: "unrecognised_metadata" });
  if (currency !== "INR" || amount < PLAN_BY_ID[plan].priceInrPaise) return mismatch(c.env, "stripe", s.id, { userId, plan, amount, currency });
  const applied = await applyPayment(c.env, {
    provider: "stripe",
    ref: s.id,
    userId,
    plan,
    amountMinor: amount,
    currency,
    raw: { type: evt.type, sessionId: s.id, paymentIntent: s.payment_intent ?? null },
  });
  return json({ ok: true, applied });
}

export const billingRoutes: RouteDef[] = [
  { method: "GET", path: "/api/v1/billing", auth: "optional", handler: getBilling },
  { method: "GET", path: "/api/v1/billing/payments", auth: "user", cookieOnly: true, handler: listPayments },
  { method: "POST", path: "/api/v1/billing/checkout", auth: "user", cookieOnly: true, handler: checkout },
  { method: "POST", path: "/api/v1/billing/trial", auth: "user", cookieOnly: true, handler: startTrial },
  { method: "POST", path: "/api/v1/billing/interest", auth: "user", cookieOnly: true, handler: addInterest },
  { method: "GET", path: "/api/v1/calls/export", auth: "user", cookieOnly: true, handler: exportCalls },
  { method: "POST", path: "/api/v1/billing/webhook/dodo", auth: "none", csrf: "none", noWriteLimit: true, handler: dodoWebhook },
  { method: "POST", path: "/api/v1/billing/webhook/razorpay", auth: "none", csrf: "none", noWriteLimit: true, handler: razorpayWebhook },
  { method: "POST", path: "/api/v1/billing/webhook/stripe", auth: "none", csrf: "none", noWriteLimit: true, handler: stripeWebhook },
];
