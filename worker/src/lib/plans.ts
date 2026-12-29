// Plans, legal document versions and plan resolution. One price per plan, in rupees, for 30 days.
// Users see Basic / Intermediate / Pro; the stored ids stay free / pro / elite, so read the id, never the name.
// Every feature listed here is enforced on the server or open to everyone: never list one that isn't built.

export type PlanId = "free" | "pro" | "elite";
export const PLAN_IDS: readonly PlanId[] = ["free", "pro", "elite"];

export interface Plan {
  id: PlanId;
  name: string;
  priceInrPaise: number; // for PLAN_PERIOD_MS
  features: string[];
  limits: { alerts: number };
}

export const PLANS: Plan[] = [
  {
    id: "free",
    name: "Basic",
    priceInrPaise: 0,
    features: ["Every call, with entry, stop and targets", "AI Analyst Basic: its full stock list every evening", "Basic chart tools: trend lines, key levels, 52-week range and more", "Opportunities: the 5 most traded stocks on today's list", "The evidence behind each call", "Position sizer for your capital", "The public ledger, checked in your browser", "5 price or new-call alerts"],
    limits: { alerts: 5 },
  },
  {
    id: "pro",
    name: "Intermediate",
    priceInrPaise: 19900,
    features: ["Everything in Basic", "AI Analyst Intermediate: rising stocks that lead the market", "Intermediate chart tools: Supertrend, RSI, MACD, Bollinger Bands and more", "Rewind any chart and watch what followed", "Follow a call and be told when it fills, hits a target or closes", "Analyst notes on open calls", "New-call alerts for your whole watchlist", "Your own results from the calls you followed", "100 alerts"],
    limits: { alerts: 100 },
  },
  {
    id: "elite",
    name: "Pro",
    priceInrPaise: 199900,
    features: ["Everything in Intermediate", "AI Analyst Pro: every stock that passes the full nightly scan", "Pro chart tools: volume by price, Ichimoku, strength against NIFTY, past behaviour", "Invest room: long-term ideas, with the risks", "Track your holdings and realised gains", "Told when an analyst updates an idea you hold", "Download every call with its layer scores", "500 alerts"],
    limits: { alerts: 500 },
  },
];

export const PLAN_BY_ID: Record<PlanId, Plan> = Object.fromEntries(PLANS.map((p) => [p.id, p])) as Record<PlanId, Plan>;

/** Paid plans last this long per successful payment. */
export const PLAN_PERIOD_MS = 30 * 86_400_000;
/** One free Intermediate trial per account; it ends by itself and never charges. */
export const TRIAL_DAYS = 7;
export const planRank = (p: PlanId): number => PLAN_IDS.indexOf(p);

export const LEGAL = {
  termsVersion: "2026-12-28",
  riskVersion: "2026-11-10",
  privacyVersion: "2026-12-29",
} as const;

export const CONSENT_KINDS = ["terms", "risk_disclosure", "privacy", "marketing"] as const;
export type ConsentKind = (typeof CONSENT_KINDS)[number];

/** Consents a user must hold at the CURRENT version to use the terminal. */
export const REQUIRED_CONSENTS: { kind: ConsentKind; version: string }[] = [
  { kind: "terms", version: LEGAL.termsVersion },
  { kind: "risk_disclosure", version: LEGAL.riskVersion },
  { kind: "privacy", version: LEGAL.privacyVersion },
];

/** The plan a user actually has right now (an expired paid plan falls back to free). */
export function effectivePlan(plan: unknown, expiresAt: unknown, now = Date.now()): PlanId {
  const p = PLAN_IDS.includes(plan as PlanId) ? (plan as PlanId) : "free";
  if (p === "free") return "free";
  if (typeof expiresAt === "string" && expiresAt && Date.parse(expiresAt) <= now) return "free";
  return p;
}
