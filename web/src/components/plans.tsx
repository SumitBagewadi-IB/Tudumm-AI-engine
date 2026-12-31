// Everything that offers a paid plan: one button, one inline note, one dialog, one set of cards.
// The button always says what will happen next, and nothing here charges without a payment page.
import { useEffect, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import { Link, useLocation, useNavigate } from "react-router-dom";
import { Check, Sparkles, X } from "lucide-react";
import { ApiError, errorText } from "../api/client";
import { getConfigState, useConfig, usePlans } from "../api/config";
import { billingApi } from "../api/endpoints";
import { track } from "../api/events";
import { getSession, openSignIn, refreshMe, useSession } from "../api/session";
import type { PlanDef } from "../api/types";
import { useProfile } from "../engine/profile";
import { useFocusTrap } from "./hooks";
import { wasInvited } from "./Invite";
import { toast } from "./ui";

export type PaidPlan = "pro" | "elite";
const NAME: Record<PlanDef["id"], string> = { free: "Basic", pro: "Intermediate", elite: "Pro" };
const RANK: Record<PlanDef["id"], number> = { free: 0, pro: 1, elite: 2 };
export const fmtInr = (paise: number): string => `₹${(paise / 100).toLocaleString("en-IN", { maximumFractionDigits: 0 })}`;
export const daysLeft = (iso: string, now = Date.now()): number => Math.max(0, Math.ceil((Date.parse(iso) - now) / 86_400_000));

/* ---------------- what a click does ---------------- */
type Action = "trial" | "pay" | "ask" | "asked" | "current" | "included";

function actionFor(plan: PaidPlan): Action {
  const { me } = getSession();
  const cfg = getConfigState();
  const cur = me?.plan.id ?? "free";
  if (RANK[cur] > RANK[plan]) return "included";
  if (cur === plan && !me?.plan.expiresAt) return "current";
  const trial = plan === "pro" && (me ? me.plan.trial?.available : cfg.config?.flags?.pro_trial);
  if (trial) return "trial";
  if (cfg.caps.payments) return "pay";
  return me?.plan.interest?.includes(plan) ? "asked" : "ask";
}

/** Longer for someone a friend invited. */
const trialDays = () => getSession().me?.plan.trial?.days ?? (wasInvited() && getConfigState().config?.flags?.referrals ? 14 : 7);

const INTENT = "tudumm.plan-intent";
const PAID_FROM = "tudumm.plan-before";
const store = {
  get(k: string): string | null {
    try {
      return window.sessionStorage.getItem(k);
    } catch {
      return null;
    }
  },
  set(k: string, v: string | null) {
    try {
      if (v === null) window.sessionStorage.removeItem(k);
      else window.sessionStorage.setItem(k, v);
    } catch {
      /* private mode: the choice just isn't remembered */
    }
  },
};

const notOpen = () => new ApiError(503, "billing_unavailable", "Payments aren't open right now. Nothing was charged.");

async function act(plan: PaidPlan, from: string): Promise<void> {
  const what = actionFor(plan);
  if (what === "trial") {
    const days = trialDays();
    await billingApi.trial();
    track("trial_start", { plan, from });
    await refreshMe();
    toast(`Intermediate is on for ${days} days. It ends by itself; nothing is charged.`);
  } else if (what === "pay") {
    const b = await billingApi.get();
    const provider = b.providers[0];
    if (!b.enabled || !provider) throw notOpen();
    const r = await billingApi.checkout(plan, provider);
    if (!r.url) throw notOpen();
    track("checkout_start", { plan, from });
    store.set(PAID_FROM, `${getSession().me?.plan.id}|${getSession().me?.plan.expiresAt ?? ""}`);
    window.location.assign(r.url);
  } else if (what === "ask") {
    await billingApi.interest(plan, from);
    track("plan_interest", { plan, from });
    await refreshMe();
    toast(`Noted. We'll tell you here when ${NAME[plan]} opens.`);
  }
}

/** Carries on with the plan someone picked before signing in, once their account is ready. */
export function PlanIntent() {
  const s = useSession();
  const cfg = useConfig();
  // The local profile, because the server's copy isn't re-read after setup finishes.
  const { onboarded } = useProfile();
  const navigate = useNavigate();
  const ready = s.status === "signed_in" && !!s.me && onboarded && !s.me.pendingConsents.some((c) => c.kind !== "marketing") && cfg.status === "ready";
  useEffect(() => {
    if (!ready) return;
    const raw = store.get(INTENT);
    if (!raw) return;
    store.set(INTENT, null);
    const [plan, from = "", at = "0", wanted = ""] = raw.split("|");
    if ((plan !== "pro" && plan !== "elite") || Date.now() - Number(at) > 30 * 60_000) return;
    // They asked for something free. Never turn that into a payment page without asking.
    if (wanted === "trial" && actionFor(plan) !== "trial") {
      const have = getSession().me?.plan;
      toast(have && have.id !== "free" ? `You already have ${have.name}.` : "The free trial is once per email inbox, and this one can't start another. Nothing was charged.");
      navigate(`/app/plans?plan=${plan}`);
      return;
    }
    act(plan, from).catch((e) => {
      toast(errorText(e));
      navigate(`/app/plans?plan=${plan}`);
    });
  }, [ready, navigate]);
  return null;
}

/** Null until the payment made just before this visit shows up on the account. */
export function paymentLanded(): boolean {
  const before = store.get(PAID_FROM);
  const me = getSession().me;
  if (!me) return false;
  if (before === null) return me.plan.source === "billing";
  return before !== `${me.plan.id}|${me.plan.expiresAt ?? ""}`;
}

export function PlanButton({ plan, from, className = "", onDone }: { plan: PaidPlan; from: string; className?: string; onDone?: () => void }) {
  const s = useSession();
  const cfg = useConfig();
  const plans = usePlans();
  const navigate = useNavigate();
  const { pathname } = useLocation();
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const price = fmtInr(plans.find((p) => p.id === plan)?.priceInrPaise ?? 0);
  const renew = s.me?.plan.id === plan;
  const what = actionFor(plan);
  const label = {
    trial: `Try Intermediate free for ${trialDays()} days`,
    pay: `${renew ? "Add 30 days" : `Get ${NAME[plan]}`} for ${price}`,
    ask: renew ? "Tell me when I can renew" : `Tell me when ${NAME[plan]} opens`,
    asked: "We'll tell you when it opens",
    current: "Your plan",
    included: `Included in ${NAME[s.me?.plan.id ?? "elite"]}`,
  }[what];
  const still = what === "asked" || what === "current" || what === "included";

  const click = async () => {
    setErr(null);
    track("upgrade_click", { plan, from, action: what, signedIn: s.status === "signed_in" });
    if (s.status !== "signed_in") {
      const c = cfg.caps;
      if (!(c.emailDelivery || c.devCodes || c.googleSignIn)) return setErr("Sign-in isn't available right now. Try again in a minute.");
      store.set(INTENT, `${plan}|${from}|${Date.now()}|${what}`);
      if (!pathname.startsWith("/app")) navigate(`/app/plans?plan=${plan}`);
      openSignIn(what === "trial" ? "Sign in to start your free Intermediate trial. No card needed." : `Sign in to continue with ${NAME[plan]}.`);
      onDone?.();
      return;
    }
    setBusy(true);
    try {
      await act(plan, from);
      onDone?.();
    } catch (e) {
      setErr(errorText(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <span className="planbtn">
      <button type="button" className={`btn ${className}`} disabled={busy || still || s.status === "unknown"} onClick={() => void click()}>
        {what === "asked" && <Check size={14} aria-hidden="true" />}
        {busy ? "One moment…" : label}
      </button>
      {err && (
        <span className="form-err" role="alert">
          {err}
        </span>
      )}
    </span>
  );
}

function useGateView(plan: PaidPlan, from: string) {
  useEffect(() => track("gate_view", { plan, from }), [plan, from]);
}

/** Inline note where a paid feature would be. `children` says what this person gets. */
export function PlanNudge({ plan, from, children }: { plan: PaidPlan; from: string; children: ReactNode }) {
  useGateView(plan, from);
  return (
    <aside className="panel nudge">
      <Sparkles size={18} aria-hidden="true" />
      <div>
        <b>{children}</b>
        <PlanTerms plan={plan} />
      </div>
      <PlanButton plan={plan} from={from} className="btn--primary" />
    </aside>
  );
}

/** Until sign-in emails are on, an account with a plan can't be opened from a second browser. Say so before it matters. */
export function StaySignedIn({ plan }: { plan?: PaidPlan }) {
  const s = useSession();
  const { caps, config } = useConfig();
  if (!caps.devCodes || caps.emailDelivery || caps.googleSignIn || s.me?.signInPaused) return null;
  if (plan && !["trial", "pay"].includes(actionFor(plan))) return null;
  if (!caps.payments && !(s.me ? s.me.plan.trial?.available : config?.flags?.pro_trial)) return null;
  return <p className="t2 plansp__note">Sign-in emails aren't on yet. Once a trial or plan starts, stay signed in on this browser: until they are, you can't sign in again or on another device.</p>;
}

function PlanTerms({ plan }: { plan: PaidPlan }) {
  const p = usePlans().find((x) => x.id === plan);
  return (
    <>
      <p className="t2">
        Part of {plan === "pro" ? "Intermediate and Pro" : "Pro"}. {fmtInr(p?.priceInrPaise ?? 0)} for 30 days, no auto-renewal.{" "}
        <Link className="u-link" to={`/app/plans?plan=${plan}`} onClick={closeUpgrade}>
          Compare plans
        </Link>
      </p>
      <StaySignedIn plan={plan} />
    </>
  );
}

/* ---------------- dialog, opened from the action that needs the plan ---------------- */
interface Ask {
  plan: PaidPlan;
  from: string;
  title: string;
  /** The limit can also be met by deleting an alert. */
  orDelete?: boolean;
}
let ask: Ask | null = null;
const subs = new Set<() => void>();
export function openUpgrade(a: Ask) {
  ask = a;
  subs.forEach((l) => l());
}
export function closeUpgrade() {
  if (!ask) return;
  ask = null;
  subs.forEach((l) => l());
}
export function UpgradeDialog() {
  const a = useSyncExternalStore(
    (l) => {
      subs.add(l);
      return () => subs.delete(l);
    },
    () => ask,
  );
  return a ? <Upgrade a={a} /> : null;
}
function Upgrade({ a }: { a: Ask }) {
  useGateView(a.plan, a.from);
  const p = usePlans().find((x) => x.id === a.plan);
  const box = useRef<HTMLDivElement>(null);
  useFocusTrap(box);
  useEffect(() => {
    const prev = document.activeElement as HTMLElement | null;
    box.current?.querySelector<HTMLElement>(".planbtn button")?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") closeUpgrade();
    };
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("keydown", onKey);
      prev?.focus?.();
    };
  }, []);
  return (
    <div className="modal" role="presentation" onMouseDown={(e) => e.target === e.currentTarget && closeUpgrade()}>
      <div className="modal__box sheet" role="dialog" aria-modal="true" aria-labelledby="up-title" ref={box}>
        <header className="sheet__head">
          <span className="chip chip--brand">{NAME[a.plan]}</span>
          <button type="button" className="btn btn--ghost btn--icon btn--sm" aria-label="Close" onClick={closeUpgrade}>
            <X size={15} />
          </button>
        </header>
        <h2 id="up-title" className="sheet__title serif">
          {a.title}
        </h2>
        <Features items={p?.features ?? []} />
        <PlanButton plan={a.plan} from={a.from} className="btn--primary btn--lg" onDone={closeUpgrade} />
        {a.orDelete && (
          <p className="t2">
            Or <Link className="u-link" to="/app/account" onClick={closeUpgrade}>delete an alert you don't need</Link> to make room.
          </p>
        )}
        <PlanTerms plan={a.plan} />
      </div>
    </div>
  );
}

function Features({ items }: { items: string[] }) {
  return (
    <ul className="plan__list">
      {items.map((it) => (
        <li key={it}>
          <Check size={14} aria-hidden="true" /> {it}
        </li>
      ))}
    </ul>
  );
}

/* ---------------- cards (landing page and /app/plans) ---------------- */
const LEAD: Record<PlanDef["id"], string> = {
  free: "See every consideration and the evidence behind it.",
  pro: "Know the moment a consideration changes.",
  elite: "Every stock we find, with the deepest chart tools.",
};

export function PlanCards({ from, picked }: { from: string; picked?: string | null }) {
  const plans = usePlans();
  const s = useSession();
  const cur = s.status === "signed_in" ? s.me?.plan.id : undefined;
  return (
    <div className="plans">
      {plans.map((p) => {
        const featured = picked === "pro" || picked === "elite" ? picked === p.id : p.id === "pro";
        return (
          <article key={p.id} className={`plan ${featured ? "is-featured" : ""}`} aria-label={`${p.name} plan`}>
            <header>
              <h3 className="plan__name mono">{p.name}</h3>
              {cur === p.id && <span className="chip chip--brand">{s.me?.plan.trial?.active ? "On trial" : "Your plan"}</span>}
            </header>
            <p className="plan__price">
              <span className="serif">{fmtInr(p.priceInrPaise)}</span> <span className="t3">{p.priceInrPaise ? "for 30 days" : "always"}</span>
            </p>
            <p className="plan__lead serif">{LEAD[p.id]}</p>
            <Features items={p.features} />
            <div className="plan__foot">
              {p.id === "free" ? (
                <Link to="/app" className="btn plan__cta">
                  {cur ? "Open your feed" : "See today's considerations"}
                </Link>
              ) : (
                <PlanButton plan={p.id} from={from} className={`plan__cta ${featured ? "btn--primary" : ""}`} />
              )}
            </div>
          </article>
        );
      })}
    </div>
  );
}

/** Small reminder in the top bar while a trial runs or a plan is about to end. */
export function PlanChip() {
  const p = useSession().me?.plan;
  if (!p?.expiresAt || p.id === "free") return null;
  const d = daysLeft(p.expiresAt);
  if (!p.trial?.active && d > 5) return null;
  return (
    <Link to={`/app/plans?plan=${p.id}`} className="planchip">
      {p.trial?.active ? "Intermediate trial" : p.name}
      <span className="mono">{d <= 1 ? "last day" : `${d} days left`}</span>
    </Link>
  );
}
