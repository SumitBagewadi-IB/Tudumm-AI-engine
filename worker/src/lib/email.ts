// Transactional email: Cloudflare Email Sending (the EMAIL binding) first, the Resend HTTP API as the
// fallback. Nothing is sent until EMAIL_FROM is set; setting it also turns off on-screen sign-in codes.
// Every function reports failure by return value; nothing here throws or logs addresses.
import type { Env } from "../env";
import { logError } from "./log";

export interface EmailMessage {
  to: string;
  subject: string;
  text: string;
  html?: string;
  headers?: Record<string, string>;
}

type MailEnv = Pick<Env, "EMAIL" | "RESEND_API_KEY" | "EMAIL_FROM">;

export function emailConfigured(env: MailEnv): boolean {
  return !!(env.EMAIL_FROM && (env.EMAIL || env.RESEND_API_KEY));
}

/** Emails the service sends in a day. Resend's free plan allows 100; set EMAILS_PER_DAY after moving to a bigger one. */
const EMAILS_PER_DAY = 100;
/** Sign-in codes may use this many of them; the rest is for alerts, plan notes and support replies. */
export function signInEmailsPerDay(env: Pick<Env, "EMAILS_PER_DAY">): number {
  const n = Number(env.EMAILS_PER_DAY);
  return Math.max(10, Math.floor((Number.isInteger(n) && n > 0 ? n : EMAILS_PER_DAY) * 0.55));
}

export function escapeHtml(s: string): string {
  return s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c] as string);
}

export function simpleHtml(text: string): string {
  return `<div style="font-family:system-ui,-apple-system,Segoe UI,sans-serif;font-size:15px;line-height:1.5;color:#111">${escapeHtml(text)
    .split("\n")
    .map((l) => `<p style="margin:0 0 10px">${l || "&nbsp;"}</p>`)
    .join("")}</div>`;
}

/* ---------------- how our designed emails look ---------------- */
const FONT = "font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Arial,sans-serif";
export const button = (href: string, label: string) => `<a href="${href}" style="display:inline-block;background:#f5b841;color:#14100a;text-decoration:none;font-weight:600;font-size:15px;padding:12px 20px;border-radius:8px">${label}</a>`;
export const shell = (inner: string, foot: string) =>
  `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width"><meta name="color-scheme" content="light"></head><body style="margin:0;background:#f4f3ef"><div style="${FONT};max-width:560px;margin:0 auto;padding:28px 16px;color:#1b1c1f"><p style="margin:0 0 18px;font-size:19px;font-weight:700">tudumm</p><div style="background:#ffffff;border:1px solid #e4e1d8;border-radius:12px;padding:24px 22px">${inner}</div><div style="padding:16px 6px;font-size:12.5px;line-height:1.55;color:#66655f">${foot}</div></div></body></html>`;

function payload(env: Pick<Env, "EMAIL_FROM">, m: EmailMessage) {
  return { from: env.EMAIL_FROM, to: [m.to], subject: m.subject, text: m.text, html: m.html ?? simpleHtml(m.text), ...(m.headers ? { headers: m.headers } : {}) };
}

/** One message through the Cloudflare binding. False when there's no binding or Cloudflare refuses it. */
async function viaCloudflare(env: MailEnv, m: EmailMessage): Promise<boolean> {
  if (!env.EMAIL || !env.EMAIL_FROM) return false;
  try {
    const named = /^\s*(.*?)\s*<([^<>\s]+)>\s*$/.exec(env.EMAIL_FROM); // "Tudumm <hello@tudumm.in>"
    const from = named ? { name: named[1] as string, email: named[2] as string } : env.EMAIL_FROM;
    await env.EMAIL.send({ from, to: m.to, subject: m.subject, text: m.text, html: m.html ?? simpleHtml(m.text), ...(m.headers ? { headers: m.headers } : {}) });
    return true;
  } catch (err) {
    // log the code only: the message can contain the address
    logError("email.cloudflare", new Error(String((err as { code?: unknown } | null)?.code ?? "send failed").slice(0, 80)));
    return false;
  }
}

export async function sendEmail(env: MailEnv, m: EmailMessage): Promise<boolean> {
  if (!emailConfigured(env)) return false;
  if (await viaCloudflare(env, m)) return true;
  if (!env.RESEND_API_KEY) return false;
  try {
    const res = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: { authorization: `Bearer ${env.RESEND_API_KEY}`, "content-type": "application/json" },
      body: JSON.stringify(payload(env, m)),
      signal: AbortSignal.timeout(8000),
    });
    if (!res.ok) logError("email.send", new Error(`resend status ${res.status}`));
    return res.ok;
  } catch (err) {
    logError("email.send", err);
    return false;
  }
}

/** Up to 100 messages. What Cloudflare doesn't take goes to Resend in ONE request. Extra messages are dropped. */
export async function sendEmailBatch(env: MailEnv, msgs: EmailMessage[]): Promise<number> {
  if (!emailConfigured(env) || msgs.length === 0) return 0;
  const all = msgs.slice(0, 100);
  let batch = all;
  let sent = 0;
  // if the first one is refused (plan, domain), don't try the rest one by one
  if (env.EMAIL && (await viaCloudflare(env, all[0] as EmailMessage))) {
    const rest = all.slice(1);
    const ok: boolean[] = [];
    for (let i = 0; i < rest.length; i += 10) ok.push(...(await Promise.all(rest.slice(i, i + 10).map((m) => viaCloudflare(env, m)))));
    batch = rest.filter((_, i) => !ok[i]);
    sent = all.length - batch.length;
  }
  if (!batch.length || !env.RESEND_API_KEY) return sent;
  try {
    const res = await fetch("https://api.resend.com/emails/batch", {
      method: "POST",
      headers: { authorization: `Bearer ${env.RESEND_API_KEY}`, "content-type": "application/json" },
      body: JSON.stringify(batch.map((m) => payload(env, m))),
      signal: AbortSignal.timeout(10000),
    });
    if (!res.ok) {
      logError("email.batch", new Error(`resend status ${res.status}`), { count: batch.length });
      return sent;
    }
    return sent + batch.length;
  } catch (err) {
    logError("email.batch", err, { count: batch.length });
    return sent;
  }
}

/** "sumit.b@gmail.com" -> "su***@g***.com" (for the dev outbox / admin views that need less). */
export function maskEmail(email: string): string {
  const [local = "", domain = ""] = email.split("@");
  const dot = domain.lastIndexOf(".");
  const host = dot > 0 ? domain.slice(0, dot) : domain;
  const tld = dot > 0 ? domain.slice(dot) : "";
  return `${local.slice(0, 2)}***@${host.slice(0, 1)}***${tld}`;
}
