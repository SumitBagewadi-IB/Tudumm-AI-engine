// Refer a friend: a longer free trial for the friend, free Intermediate days for the person who invited them.
import type { Env } from "../env";
import { json } from "../lib/edge";
import { all, first, nowIso } from "../lib/db";
import { isFlagOn } from "../lib/flags";
import { clearHostCookie, hostCookie, HttpError, parseCookies } from "../lib/http";
import { randomUserCode, USER_CODE_ALPHABET } from "../lib/crypto";
import { logError } from "../lib/log";
import { effectivePlan, REFERRAL } from "../lib/plans";
import type { UserRow } from "../lib/session";
import type { Ctx, RouteDef } from "./context";
import { requireUser } from "./context";
import { planChange, trialHash } from "./billing";
import { systemNotes } from "./hooks";
import { getUser } from "./userdata";

const COOKIE = "__Host-tdm_ref";
const CODE_RE = new RegExp(`^[${USER_CODE_ALPHABET}]{8}$`);
const yearAgo = () => new Date(Date.now() - 365 * 86_400_000).toISOString();

/** tudumm.in/r/CODE: remember who invited this visitor for 30 days, then show the home page. */
export async function invite(env: Env, pathname: string): Promise<Response> {
  const code = pathname.slice(3).toUpperCase();
  // the home page promises a longer trial, so the link must still belong to somebody
  let good = false;
  try {
    good = CODE_RE.test(code) && (await isFlagOn(env, "referrals")) && !!(await first(env, "SELECT 1 AS ok FROM ref_codes r JOIN users u ON u.id = r.user_id AND u.status = 'active' WHERE r.code = ?", code));
  } catch (e) {
    logError("referrals.invite", e); // the home page still opens
  }
  const h = new Headers({ location: good ? "/?utm_source=friend" : "/", "cache-control": "no-store", "x-robots-tag": "noindex" });
  if (good) h.append("set-cookie", hostCookie(COOKIE, code, { maxAge: 30 * 86_400, sameSite: "Lax" }));
  return new Response(null, { status: 302, headers: h });
}

/** After someone signs in. Counts only a new account with a mailbox that never had a trial. Never stops the sign-in. */
export async function attachReferral(env: Env, request: Request, user: UserRow, isNew: boolean): Promise<string[]> {
  const code = parseCookies(request.headers.get("cookie"))[COOKIE];
  if (!code) return [];
  try {
    if (isNew && CODE_RE.test(code) && (await isFlagOn(env, "referrals"))) {
      const by = await first<{ id: string; email: string }>(env, "SELECT u.id, u.email FROM ref_codes r JOIN users u ON u.id = r.user_id AND u.status = 'active' WHERE r.code = ?", code);
      const box = await trialHash(env, user.email);
      if (by && by.id !== user.id && (await trialHash(env, by.email)) !== box) {
        await env.DB.prepare("INSERT OR IGNORE INTO referrals (friend_id, referrer_id, joined_at) SELECT ?1, ?2, ?3 WHERE NOT EXISTS (SELECT 1 FROM trials_used WHERE email_hash = ?4)").bind(user.id, by.id, nowIso(), box).run();
      }
    }
  } catch (e) {
    logError("referrals.attach", e);
  }
  return [clearHostCookie(COOKIE)];
}

/** Goes in the same transaction as the friend's trial. Past the yearly number the friend still gets the longer trial. */
export const referralTrialStmt = (env: Env, friend: string, now: string): D1PreparedStatement =>
  env.DB.prepare(
    `UPDATE referrals SET trial_at = ?2, reward_days = CASE WHEN (SELECT COUNT(*) FROM referrals r WHERE r.referrer_id = referrals.referrer_id AND r.trial_at > ?3 AND r.reward_days > 0) < ?4 THEN ?5 ELSE 0 END
     WHERE friend_id = ?1 AND trial_at IS NULL`,
  ).bind(friend, now, yearAgo(), REFERRAL.perYear, REFERRAL.rewardDays);

/** Adds earned days to a plan. Someone on Pro, or on a plan without an end, keeps them until they can be used. */
export async function grantRewards(env: Env, only?: string): Promise<number> {
  const due = await all<{ friend_id: string; referrer_id: string; reward_days: number; trial_at: string }>(
    env,
    `SELECT r.friend_id, r.referrer_id, r.reward_days, r.trial_at FROM referrals r JOIN users u ON u.id = r.referrer_id AND u.status = 'active'
     WHERE r.reward_days > 0 AND r.rewarded_at IS NULL AND (?1 IS NULL OR r.friend_id = ?1)
       AND (u.plan = 'free' OR u.plan_expires_at <= ?2 OR (u.plan = 'pro' AND u.plan_expires_at IS NOT NULL)) LIMIT 3`,
    only ?? null,
    nowIso(),
  );
  let n = 0;
  for (const r of due) {
    try {
      const u = await getUser(env, r.referrer_id);
      if (!u) continue;
      const now = nowIso();
      const running = effectivePlan(u.plan, u.plan_expires_at) === "pro" ? u.plan_expires_at : null;
      const ends = new Date(Date.parse(running ?? now) + r.reward_days * 86_400_000).toISOString();
      await env.DB.batch([
        // two runs can read the same reward: the second one fails here, and nothing is added twice
        env.DB.prepare("UPDATE users SET plan = CASE WHEN EXISTS (SELECT 1 FROM referrals WHERE friend_id = ?1 AND rewarded_at IS NULL) THEN plan ELSE NULL END WHERE id = ?2").bind(r.friend_id, u.id),
        planChange(env, u, "pro", running ? u.plan_source : "default", ends), // fails, and so does the rest, if the plan moved
        env.DB.prepare("UPDATE plan_trials SET ends_at = ?1 WHERE user_id = ?2 AND ends_at = ?3").bind(ends, u.id, running ?? ""), // a running trial just gets longer
        env.DB.prepare("UPDATE referrals SET rewarded_at = ? WHERE friend_id = ?").bind(now, r.friend_id),
      ]);
      n++;
      await systemNotes(env, [{ user: u.id, title: `You earned ${r.reward_days} days of Intermediate`, body: `Someone you invited started their free trial. ${running ? "The days were added to your plan." : "Intermediate is on now."} It runs until ${new Date(ends).toLocaleDateString("en-GB", { day: "numeric", month: "long", timeZone: "Asia/Kolkata" })}. Nothing is charged.`, link: "/app/account", dedupe: `ref:${r.friend_id}:${r.trial_at}` }]);
    } catch (e) {
      logError("referrals.grant", e); // stays waiting; the next 15-minute run tries again
    }
  }
  return n;
}

async function mine(c: Ctx): Promise<Response> {
  const user = requireUser(c);
  if (!(await isFlagOn(c.env, "referrals"))) throw new HttpError(404, "not_found");
  let row = await first<{ code: string }>(c.env, "SELECT code FROM ref_codes WHERE user_id = ?", user.id);
  for (let i = 0; !row && i < 4; i++) {
    await c.env.DB.prepare("INSERT OR IGNORE INTO ref_codes (user_id, code, created_at) VALUES (?, ?, ?)").bind(user.id, randomUserCode(8), nowIso()).run(); // ignored if the code is taken
    row = await first<{ code: string }>(c.env, "SELECT code FROM ref_codes WHERE user_id = ?", user.id);
  }
  if (!row) throw new HttpError(503, "try_again");
  const s = await first<{ joined: number; started: number; earned: number; waiting: number; year: number }>(
    c.env,
    `SELECT COUNT(*) AS joined, COUNT(trial_at) AS started, COALESCE(SUM(CASE WHEN rewarded_at IS NOT NULL THEN reward_days END), 0) AS earned,
            COALESCE(SUM(CASE WHEN rewarded_at IS NULL THEN reward_days END), 0) AS waiting, COALESCE(SUM(reward_days > 0 AND trial_at > ?2), 0) AS year
     FROM referrals WHERE referrer_id = ?1`,
    user.id,
    yearAgo(),
  );
  return json({ link: `${(c.env.SITE_URL ?? c.url.origin).replace(/\/+$/, "")}/r/${row.code}`, joined: s?.joined ?? 0, started: s?.started ?? 0, earnedDays: s?.earned ?? 0, waitingDays: s?.waiting ?? 0, left: Math.max(0, REFERRAL.perYear - (s?.year ?? 0)), friendDays: REFERRAL.friendTrialDays, rewardDays: REFERRAL.rewardDays, perYear: REFERRAL.perYear });
}

export const referralRoutes: RouteDef[] = [{ method: "GET", path: "/api/v1/referrals", auth: "user", handler: mine }];
