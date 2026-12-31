// "Tell me when there's a new call": per instrument (Free) and for the whole watchlist (Pro).
import { offerNotifications } from "../api/phone";
import { useState } from "react";
import { Bell, BellRing } from "lucide-react";
import { alertsApi } from "../api/endpoints";
import { ApiError, errorText } from "../api/client";
import { useConfig } from "../api/config";
import { track } from "../api/events";
import { getSession, openSignIn, patchMe, useSession } from "../api/session";
import type { Alert, PlanInfo } from "../api/types";
import { useApi } from "../api/useApi";
import { toggleIn, trackingStore } from "../engine/profile";
import { openUpgrade } from "./plans";
import { toast } from "./ui";

export const ALERTS_KEY = "me:alerts";

/** Offers the plan that lifts the limit; false when the error is something else. */
export function offerForLimit(e: unknown, from: string): boolean {
  if (!(e instanceof ApiError)) return false;
  if (e.code === "alert_limit_reached") {
    const free = e.data.plan === "free";
    if (e.data.plan === "elite") return false;
    openUpgrade({ plan: free ? "pro" : "elite", from, title: free ? "You've used your 5 free alerts" : "You've used all your Intermediate alerts", orDelete: true });
    return true;
  }
  if (e.code === "plan_required") {
    openUpgrade({ plan: e.data.plan === "elite" ? "elite" : "pro", from, title: e.message });
    return true;
  }
  return false;
}

/** Alerts that stay in the account but do nothing on Basic: those that need a plan, and any past the oldest few. */
export function sleeping(items: Alert[], plan: PlanInfo | undefined): Set<string> {
  if (plan?.id !== "free") return new Set();
  const live = items.filter((a) => a.active).sort((a, b) => a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id));
  // the same count as the server's (WITHIN_PLAN in worker/src/api/hooks.ts): alerts Basic can't use don't take a place
  const usable = live.filter((a) => a.symbol !== "*" && a.kind !== "signal_update").slice(0, plan.limits.alerts);
  return new Set(live.filter((a) => !usable.includes(a)).map((a) => a.id));
}

/** Track or stop tracking a call, and say what that does for this person. */
export function toggleTracking(symbol: string) {
  const on = !trackingStore.get().includes(symbol);
  toggleIn(trackingStore, symbol);
  const plan = getSession().me?.plan.id;
  toast(
    !on
      ? `Stopped tracking ${symbol}`
      : !plan
        ? `${symbol} added to Your risk, saved in this browser`
        : plan === "free"
          ? `${symbol} added to Your risk. Being told when the consideration changes is part of Intermediate.`
          : `Tracking ${symbol}. We'll tell you when the consideration fills, hits a target or closes.`,
  );
}

/** symbol "*" is the whole watchlist. */
export function useCallAlert(symbol: string, from: string) {
  const session = useSession();
  const cfg = useConfig();
  const signedIn = session.status === "signed_in";
  const q = useApi(signedIn ? ALERTS_KEY : null, () => alertsApi.list(), { staleMs: 20_000 });
  const [busy, setBusy] = useState(false);
  const mine = q.data?.items.find((a) => a.symbol === symbol && a.kind === "new_signal");
  // the whole-watchlist alert outlives a plan but doesn't work without one
  const on = !!mine?.active && !(symbol === "*" && session.me?.plan.id === "free");
  const what = symbol === "*" ? "anything on your watchlist" : symbol;
  const count = (d: number) => session.me && patchMe({ counts: { ...session.me.counts, alerts: Math.max(0, session.me.counts.alerts + d) } });

  const toggle = async () => {
    if (!signedIn) return openSignIn(`Sign in to be told when there's a new consideration on ${what}.`);
    if (busy || !q.data) return;
    if (symbol === "*" && !on && session.me?.plan.id === "free") return openUpgrade({ plan: "pro", from, title: "Be told about every consideration on your watchlist" });
    setBusy(true);
    try {
      if (on && mine) {
        await alertsApi.remove(mine.id);
        q.mutate((p) => ({ limit: p?.limit ?? 0, items: (p?.items ?? []).filter((x) => x.id !== mine.id) }));
        count(-1);
        toast(`New-consideration alerts off for ${what}`);
      } else {
        const r = mine ? await alertsApi.patch(mine.id, { active: true }) : await alertsApi.create({ symbol, kind: "new_signal" });
        q.mutate((p) => ({ limit: p?.limit ?? 0, items: [r.alert, ...(p?.items ?? []).filter((x) => x.id !== r.alert.id)] }));
        count(1);
        track("alert_create", { symbol, kind: "new_signal", from });
        toast(`We'll tell you when there's a new consideration on ${what}`);
        offerNotifications();
      }
    } catch (e) {
      if (!offerForLimit(e, from)) toast(errorText(e));
    } finally {
      setBusy(false);
    }
  };
  const available = cfg.apiReachable && (signedIn || cfg.caps.emailDelivery || cfg.caps.devCodes || cfg.caps.googleSignIn);
  return { on, busy: busy || (signedIn && !q.data && !q.error), toggle, available };
}

export function CallAlertBell({ symbol, from }: { symbol: string; from: string }) {
  const a = useCallAlert(symbol, from);
  if (!a.available) return null;
  return (
    <button
      type="button"
      className={`callbell ${a.on ? "is-on" : ""}`}
      aria-pressed={a.on}
      aria-label={a.on ? `Stop new-consideration alerts for ${symbol}` : `Tell me about new considerations on ${symbol}`}
      title={a.on ? "You'll be told about new considerations" : "Tell me about new considerations"}
      disabled={a.busy}
      onClick={() => void a.toggle()}
    >
      {a.on ? <BellRing size={15} aria-hidden="true" /> : <Bell size={15} aria-hidden="true" />}
    </button>
  );
}
