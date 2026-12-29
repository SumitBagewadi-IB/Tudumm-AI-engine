import { useSyncExternalStore } from "react";
import { configApi } from "./endpoints";
import type { AppConfig, Capabilities, PlanDef } from "./types";

/**
 * GET /api/v1/config once at boot, again on window focus at most every 5 minutes.
 * When the API is unreachable every capability reads as false, so capability-gated UI
 * (sign-in, alerts, billing, Turnstile…) hides itself instead of offering dead controls.
 */

export const NO_CAPS: Capabilities = {
  emailDelivery: false,
  devCodes: false,
  googleSignIn: false,
  turnstile: false,
  payments: false,
  paymentProviders: [],
  adminConfigured: false,
  liveData: false,
  extensionLinking: false,
  signups: false,
};

/** Static fallback mirroring worker/src/lib/plans.ts, used only until config loads. */
export const FALLBACK_PLANS: PlanDef[] = [
  { id: "free", name: "Basic", priceInrPaise: 0, features: ["Every call, with entry, stop and targets", "AI Analyst Basic: its full stock list every evening", "Basic chart tools: trend lines, key levels, 52-week range and more", "Opportunities: the 5 most traded stocks on today's list", "The evidence behind each call", "Position sizer for your capital", "The public ledger, checked in your browser", "5 price or new-call alerts"] },
  { id: "pro", name: "Intermediate", priceInrPaise: 19900, features: ["Everything in Basic", "AI Analyst Intermediate: rising stocks that lead the market", "Intermediate chart tools: Supertrend, RSI, MACD, Bollinger Bands and more", "Rewind any chart and watch what followed", "Follow a call and be told when it fills, hits a target or closes", "Analyst notes on open calls", "New-call alerts for your whole watchlist", "Your own results from the calls you followed", "100 alerts"] },
  { id: "elite", name: "Pro", priceInrPaise: 199900, features: ["Everything in Intermediate", "AI Analyst Pro: every stock that passes the full nightly scan", "Pro chart tools: volume by price, Ichimoku, strength against NIFTY, past behaviour", "Invest room: long-term ideas, with the risks", "Track your holdings and realised gains", "Told when an analyst updates an idea you hold", "Download every call with its layer scores", "500 alerts"] },
];

export interface ConfigState {
  status: "loading" | "ready" | "unavailable";
  config: AppConfig | null;
  caps: Capabilities;
  /** The API answered at least once in this page session. */
  apiReachable: boolean;
}

let state: ConfigState = { status: "loading", config: null, caps: NO_CAPS, apiReachable: false };
const listeners = new Set<() => void>();
let lastFetch = 0;
let retryMs = 3_000;
let inflight: Promise<void> | null = null;

function set(next: ConfigState) {
  state = next;
  listeners.forEach((l) => l());
}

export function loadConfig(force = false): Promise<void> {
  if (inflight) return inflight;
  if (!force && Date.now() - lastFetch < 5 * 60_000 && state.status !== "loading") return Promise.resolve();
  lastFetch = Date.now();
  inflight = configApi
    .get()
    .then((c) => {
      set({ status: "ready", config: c, caps: { ...NO_CAPS, ...(c.capabilities ?? {}) }, apiReachable: true });
    })
    .catch(() => {
      // keep a previously loaded config when a refresh fails
      if (state.config) return;
      set({ status: "unavailable", config: null, caps: NO_CAPS, apiReachable: false });
      // without config there is no Sign in button, so keep trying
      window.setTimeout(() => void loadConfig(true), retryMs);
      retryMs = Math.min(60_000, retryMs * 2);
    })
    .finally(() => {
      inflight = null;
    });
  return inflight;
}

if (typeof window !== "undefined") {
  void loadConfig(true);
  window.addEventListener("focus", () => void loadConfig());
}

export function getConfigState(): ConfigState {
  return state;
}

export function useConfig(): ConfigState {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => state,
  );
}

export function useCaps(): Capabilities {
  return useConfig().caps;
}

export function usePlans(): PlanDef[] {
  const c = useConfig().config;
  return c?.plans?.length ? c.plans : FALLBACK_PLANS;
}

export function useLegal() {
  const c = useConfig().config;
  return c?.legal ?? null;
}
