// "Tell me when there's a new call": per instrument (Free) and for the whole watchlist (Pro).
import { useState } from "react";
import { Bell, BellRing } from "lucide-react";
import { alertsApi } from "../api/endpoints";
import { ApiError, errorText } from "../api/client";
import { useConfig } from "../api/config";
import { track } from "../api/events";
import { openSignIn, patchMe, useSession } from "../api/session";
import { useApi } from "../api/useApi";
import { openUpgrade } from "./plans";
import { toast } from "./ui";

export const ALERTS_KEY = "me:alerts";

/** Offers the plan that lifts the limit; false when the error is something else. */
export function offerForLimit(e: unknown, from: string): boolean {
  if (!(e instanceof ApiError)) return false;
  if (e.code === "alert_limit_reached") {
    const free = e.data.plan === "free";
    if (e.data.plan === "elite") return false;
    openUpgrade({ plan: free ? "pro" : "elite", from, title: free ? "You've used your 5 free alerts" : "You've used all your Intermediate alerts" });
    return true;
  }
  if (e.code === "plan_required") {
    openUpgrade({ plan: e.data.plan === "elite" ? "elite" : "pro", from, title: e.message });
    return true;
  }
  return false;
}

/** symbol "*" is the whole watchlist. */
export function useCallAlert(symbol: string, from: string) {
  const session = useSession();
  const cfg = useConfig();
  const signedIn = session.status === "signed_in";
  const q = useApi(signedIn ? ALERTS_KEY : null, () => alertsApi.list(), { staleMs: 20_000 });
  const [busy, setBusy] = useState(false);
  const mine = q.data?.items.find((a) => a.symbol === symbol && a.kind === "new_signal");
  const on = !!mine?.active;
  const what = symbol === "*" ? "anything on your watchlist" : symbol;
  const count = (d: number) => session.me && patchMe({ counts: { ...session.me.counts, alerts: Math.max(0, session.me.counts.alerts + d) } });

  const toggle = async () => {
    if (!signedIn) return openSignIn(`Sign in to be told when there's a new call on ${what}.`);
    if (busy || !q.data) return;
    if (symbol === "*" && !on && session.me?.plan.id === "free") return openUpgrade({ plan: "pro", from, title: "Be told about every call on your watchlist" });
    setBusy(true);
    try {
      if (on && mine) {
        await alertsApi.remove(mine.id);
        q.mutate((p) => ({ limit: p?.limit ?? 0, items: (p?.items ?? []).filter((x) => x.id !== mine.id) }));
        count(-1);
        toast(`New-call alerts off for ${what}`);
      } else {
        const r = mine ? await alertsApi.patch(mine.id, { active: true }) : await alertsApi.create({ symbol, kind: "new_signal" });
        q.mutate((p) => ({ limit: p?.limit ?? 0, items: [r.alert, ...(p?.items ?? []).filter((x) => x.id !== r.alert.id)] }));
        count(1);
        track("alert_create", { symbol, kind: "new_signal", from });
        toast(`We'll tell you when there's a new call on ${what}`);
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
      aria-label={a.on ? `Stop new-call alerts for ${symbol}` : `Tell me about new calls on ${symbol}`}
      title={a.on ? "You'll be told about new calls" : "Tell me about new calls"}
      disabled={a.busy}
      onClick={() => void a.toggle()}
    >
      {a.on ? <BellRing size={15} aria-hidden="true" /> : <Bell size={15} aria-hidden="true" />}
    </button>
  );
}
