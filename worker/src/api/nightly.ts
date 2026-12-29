// The nightly list by email, free and without an account: five of the stocks that passed the evening scan.
//   POST /api/v1/nightly           { email, consent: true, source? }  -> sends a confirmation link
//   POST /api/v1/nightly/confirm   { token }
//   POST /api/v1/nightly/leave     { token } or ?t= (mail apps' own unsubscribe button)  -> deletes the address
// Behind the nightly_email flag: while it is off nobody can join and nothing is sent.
import type { Env } from "../env";
import { all, first, nowIso } from "../lib/db";
import { hashSecret, randomToken } from "../lib/crypto";
import { json } from "../lib/edge";
import { emailConfigured, escapeHtml, sendEmail, sendEmailBatch, type EmailMessage } from "../lib/email";
import { isFlagOn } from "../lib/flags";
import { HttpError, readJsonObject } from "../lib/http";
import { enforce, hit } from "../lib/ratelimit";
import { requireTurnstile } from "../lib/turnstile";
import * as v from "../lib/validate";
import { FREE_OPPS, OPPS_KEY, type OppSnapshot } from "../market/opps";
import { d1Db, parseJson, readSnapshotsStmt } from "../market/store";
import { turnstileConfigured } from "./config";
import type { Ctx, RouteDef } from "./context";

export const NIGHTLY_CONSENT = "Email me the nightly list each trading evening. I can stop at any time with one tap.";
/** The free email service sends 100 a day in all. Sign-in codes come first, so the list takes at most this many. */
export const NIGHTLY_SEATS = 60;
const CONFIRMS_A_DAY = 20;
const PER_RUN = 30;
const TOKEN = /^[A-Za-z0-9_-]{20,64}$/;
export const SOURCE_RE = /^[a-z0-9][a-z0-9._-]{0,39}$/;

const site = (env: Env) => (env.SITE_URL ?? "https://tudumm.in").replace(/\/+$/, "");
const inr = (n: number) => `₹${n.toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const signed = (n: number, d = 2) => `${n > 0 ? "+" : n < 0 ? "−" : ""}${Math.abs(n).toFixed(d)}%`;
const longDay = (d: string) => new Date(`${d}T00:00:00Z`).toLocaleDateString("en-GB", { weekday: "long", day: "numeric", month: "long", timeZone: "UTC" });
const shortDay = (d: string) => new Date(`${d}T00:00:00Z`).toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone: "UTC" });

/* ---------------- the emails ---------------- */
const FONT = "font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Arial,sans-serif";
const button = (href: string, label: string) => `<a href="${href}" style="display:inline-block;background:#f5b841;color:#14100a;text-decoration:none;font-weight:600;font-size:15px;padding:12px 20px;border-radius:8px">${label}</a>`;
const shell = (inner: string, foot: string) =>
  `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width"><meta name="color-scheme" content="light"></head><body style="margin:0;background:#f4f3ef"><div style="${FONT};max-width:560px;margin:0 auto;padding:28px 16px;color:#1b1c1f"><p style="margin:0 0 18px;font-size:19px;font-weight:700">tudumm</p><div style="background:#ffffff;border:1px solid #e4e1d8;border-radius:12px;padding:24px 22px">${inner}</div><div style="padding:16px 6px;font-size:12.5px;line-height:1.55;color:#66655f">${foot}</div></div></body></html>`;

export function confirmEmail(origin: string, to: string, token: string): EmailMessage {
  const link = `${origin}/nightly?confirm=${token}`;
  return {
    to,
    subject: "Confirm your nightly NSE list",
    text: `Tap to start getting the nightly list:\n${link}\n\nEach trading evening, usually by 8 pm, we send five NSE shares that passed every test in our scan. They are stocks to research, not calls to buy.\n\nDidn't ask for this? Ignore it. You won't hear from us again, and we delete your address after 7 days.`,
    html: shell(
      `<h1 style="margin:0 0 10px;font-size:21px;line-height:1.3">One tap to start</h1><p style="margin:0 0 18px;font-size:15px;line-height:1.55">Each trading evening, usually by 8 pm, we'll send you five NSE shares that passed every test in our scan. They are stocks to research, not calls to buy.</p>${button(link, "Yes, send me the list")}`,
      "Didn't ask for this? Ignore it. You won't hear from us again, and we delete your address after 7 days.",
    ),
  };
}

/** The evening's email. TOKEN is replaced for each reader, so the page is built once. */
export function listEmail(origin: string, s: OppSnapshot): Omit<EmailMessage, "to"> {
  const rows = s.rows.slice(0, FREE_OPPS);
  const n = rows.length;
  const link = `${origin}/app/opportunities?utm_source=nightly-email`;
  const leave = `${origin}/nightly?leave=TOKEN`;
  const many = (x: number, one: string, more: string) => (x === 1 ? one : more);
  const lead = `We tested ${s.scanned.toLocaleString("en-IN")} NSE shares after the close on ${longDay(s.date)}. ${s.rows.length} passed every test. ${n < s.rows.length ? `Here are the ${n} most traded.` : ""}`.trim();
  const rec = s.record;
  const record = rec ? `In our test on past prices, stocks on this list moved ${signed(rec.avgPct)} on average over the next 10 trading days, after costs. The average share moved ${signed(rec.marketPct)}. ${Math.round(rec.winPct)} in 100 ended higher. Nobody traded these, and the future can differ.` : "";
  const note = "These are stocks to research, not calls to buy. Not investment advice.";
  const cell = "padding:12px 0;border-top:1px solid #ece9e1;vertical-align:top";
  const table = rows
    .map(
      (r) =>
        `<tr><td style="${cell}"><b style="font-size:15px">${escapeHtml(r.symbol)}</b>${r.days === 1 ? ' <span style="font-size:11.5px;color:#8a5a00;background:#fdf0d2;border-radius:4px;padding:2px 6px">New today</span>' : ""}<br><span style="font-size:13px;color:#66655f">${escapeHtml(r.name)}</span></td><td align="right" style="${cell};font-size:15px;white-space:nowrap">${inr(r.price)}<br><span style="font-size:13px;color:${r.changePct < 0 ? "#b3261e" : "#1a7a45"}">${signed(r.changePct)}</span></td><td align="right" style="${cell};font-size:15px;white-space:nowrap;padding-left:14px">${signed(r.momentumPct, 0)}<br><span style="font-size:13px;color:#66655f">in six months</span></td></tr>`,
    )
    .join("");
  return {
    subject: `${n} ${many(n, "stock", "stocks")} from tonight's NSE scan, ${shortDay(s.date)}`,
    text: `${lead}\n\n${rows.map((r) => `${r.symbol} (${r.name})${r.days === 1 ? ", new today" : ""}\n${inr(r.price)} (${signed(r.changePct)}), ${signed(r.momentumPct, 0)} in six months`).join("\n\n")}\n\nSee the details: ${link}\n\n${record ? `${record}\n\n` : ""}${note}\n\nYou asked for this list at tudumm.in. Stop these emails: ${leave}`,
    html: shell(
      `<h1 style="margin:0 0 10px;font-size:21px;line-height:1.3">Tonight's list</h1><p style="margin:0 0 14px;font-size:15px;line-height:1.55">${lead}</p><table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border-collapse:collapse;margin:0 0 20px">${table}</table>${button(link, "See the details")}${record ? `<p style="margin:20px 0 0;font-size:13px;line-height:1.55;color:#66655f">${record}</p>` : ""}<p style="margin:12px 0 0;font-size:13px;line-height:1.55;color:#66655f"><b>${note}</b></p>`,
      `You asked for this list at tudumm.in. <a href="${leave}" style="color:#66655f">Stop these emails</a>`,
    ),
    headers: { "List-Unsubscribe": `<${origin}/api/v1/nightly/leave?t=TOKEN>`, "List-Unsubscribe-Post": "List-Unsubscribe=One-Click" },
  };
}

/* ---------------- joining and leaving ---------------- */
async function join(c: Ctx): Promise<Response> {
  if (!emailConfigured(c.env) || !(await isFlagOn(c.env, "nightly_email"))) throw new HttpError(409, "not_open", { message: "The nightly email isn't open yet." });
  const body = await readJsonObject(c.req, 8192);
  const email = v.email(body.email);
  if (body.consent !== true) throw v.invalid("consent", "Tick the box so we can email you.");
  const source = typeof body.source === "string" && SOURCE_RE.test(body.source) ? body.source : null;
  await enforce(c.env, `nightly:ip:${await c.ipHash()}`, 5, 3600);
  if (turnstileConfigured(c.env)) await requireTurnstile(c.env, c.req, body.turnstileToken);
  // The answer is the same whether or not the address is already on the list.
  const ok = () => json({ ok: true });
  if (!(await hit(c.env, `nightly:email:${await hashSecret(c.env, "email", email)}`, 2, 86_400)).ok) return ok();
  const had = await first<{ token: string; confirmed_at: string | null }>(c.env, "SELECT token, confirmed_at FROM nightly_subscribers WHERE email = ?", email);
  if (had?.confirmed_at) return ok();
  if (!(await hit(c.env, "nightly:confirms", CONFIRMS_A_DAY, 86_400)).ok) throw new HttpError(429, "busy_today", { message: "We've had a lot of sign-ups today. Please try again tomorrow." });
  const now = nowIso();
  const token = had?.token ?? randomToken(24);
  await c.env.DB.prepare("INSERT INTO nightly_subscribers (email, token, consent_at, consent_text, source, created_at) VALUES (?1, ?2, ?3, ?4, ?5, ?3) ON CONFLICT (email) DO UPDATE SET consent_at = ?3, consent_text = ?4").bind(email, token, now, NIGHTLY_CONSENT, source).run();
  if (!(await sendEmail(c.env, confirmEmail(site(c.env), email, token)))) throw new HttpError(503, "email_failed", { message: "The email couldn't be sent. Please try again in a few minutes." });
  return ok();
}

const tokenOf = (x: unknown): string => {
  if (typeof x !== "string" || !TOKEN.test(x)) throw new HttpError(404, "link_expired", { message: "This link is no longer valid." });
  return x;
};

async function confirm(c: Ctx): Promise<Response> {
  const token = tokenOf((await readJsonObject(c.req, 1024)).token);
  await enforce(c.env, `nightly:link:${await c.ipHash()}`, 30, 3600);
  const r = await first<{ confirmed_at: string }>(c.env, "UPDATE nightly_subscribers SET confirmed_at = COALESCE(confirmed_at, ?1) WHERE token = ?2 RETURNING confirmed_at", nowIso(), token);
  if (!r) throw new HttpError(404, "link_expired", { message: "This link is no longer valid." });
  const before = await first<{ n: number }>(c.env, "SELECT COUNT(*) AS n FROM nightly_subscribers WHERE confirmed_at < ?", r.confirmed_at);
  return json({ ok: true, waiting: Number(before?.n ?? 0) >= NIGHTLY_SEATS });
}

async function leave(c: Ctx): Promise<Response> {
  const q = c.url.searchParams.get("t");
  const token = tokenOf(q ?? (await readJsonObject(c.req, 1024)).token);
  await c.env.DB.prepare("DELETE FROM nightly_subscribers WHERE token = ?").bind(token).run();
  return json({ ok: true }); // also when it was already deleted
}

export const nightlyRoutes: RouteDef[] = [
  { method: "POST", path: "/api/v1/nightly", auth: "none", handler: join },
  { method: "POST", path: "/api/v1/nightly/confirm", auth: "none", handler: confirm },
  // mail apps call this from their own servers; the secret in the link is the permission
  { method: "POST", path: "/api/v1/nightly/leave", auth: "none", csrf: "none", handler: leave },
];

/* ---------------- sending ---------------- */
/** Runs every 15 minutes; does something on trading evenings once that day's scan is in. */
export async function sendNightly(env: Env, now = new Date()): Promise<number> {
  const ist = new Date(now.getTime() + 330 * 60_000);
  const mins = ist.getUTCHours() * 60 + ist.getUTCMinutes();
  if (mins < 19 * 60 + 30 || mins >= 23 * 60 || !emailConfigured(env) || !(await isFlagOn(env, "nightly_email"))) return 0;
  await env.DB.prepare("DELETE FROM nightly_subscribers WHERE confirmed_at IS NULL AND consent_at < ?").bind(new Date(now.getTime() - 7 * 86_400_000).toISOString()).run();
  const [snap] = await d1Db(env.DB).read([readSnapshotsStmt([OPPS_KEY])]);
  const s = parseJson<OppSnapshot | null>(snap?.[0]?.json, null);
  if (!s || s.date !== ist.toISOString().slice(0, 10) || !s.rows.length) return 0;
  // marked before sending, so two runs can never send the same list twice
  const due = await all<{ email: string; token: string }>(
    env,
    `UPDATE nightly_subscribers SET last_list = ?1 WHERE email IN (
       SELECT email FROM (SELECT email, last_list FROM nightly_subscribers WHERE confirmed_at IS NOT NULL ORDER BY confirmed_at LIMIT ?2)
       WHERE last_list IS NULL OR last_list < ?1 LIMIT ?3) RETURNING email, token`,
    s.date,
    NIGHTLY_SEATS,
    PER_RUN,
  );
  if (!due.length) return 0;
  const m = listEmail(site(env), s);
  const mine = (x: string, token: string) => x.replaceAll("TOKEN", token);
  const sent = await sendEmailBatch(
    env,
    due.map((d) => ({ to: d.email, subject: m.subject, text: mine(m.text, d.token), html: mine(m.html as string, d.token), headers: Object.fromEntries(Object.entries(m.headers ?? {}).map(([k, x]) => [k, mine(x, d.token)])) })),
  );
  // nothing went out: try again on the next run
  if (!sent) await env.DB.prepare("UPDATE nightly_subscribers SET last_list = NULL WHERE last_list = ?1 AND email IN (SELECT value FROM json_each(?2))").bind(s.date, JSON.stringify(due.map((d) => d.email))).run();
  return sent;
}
