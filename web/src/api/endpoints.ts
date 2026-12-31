// One function per API route the web app uses. Grouped by area.
import { api } from "./client";
import type {
  Alert,
  AppConfig,
  AuthStartResult,
  AuthVerifyResult,
  BillingState,
  Consent,
  ListView,
  Me,
  Notification,
  ServerProfile,
  SessionRow,
  Ticket,
  User,
} from "./types";
import { isCovered } from "../engine/universe";

const enc = encodeURIComponent;

export const configApi = {
  get: () => api<AppConfig>("/api/v1/config"),
};

export const authApi = {
  start: (email: string, turnstileToken?: string) =>
    api<AuthStartResult>("/api/v1/auth/start", { body: turnstileToken ? { email, turnstileToken } : { email } }),
  verify: (email: string, code: string) => api<AuthVerifyResult>("/api/v1/auth/verify", { body: { email, code } }),
  logout: () => api<{ ok: boolean }>("/api/v1/auth/logout", { body: {} }),
  logoutAll: () => api<{ ok: boolean; revoked: number }>("/api/v1/auth/logout-all", { body: {} }),
  googleStartUrl: (next: string) => `/api/v1/auth/google/start?next=${enc(next)}`,
};

export const meApi = {
  get: (quietAuth = false) => api<Me>("/api/v1/me", { quietAuth }),
  patch: (patch: { displayName?: string | null; marketingOptIn?: boolean }) => api<{ user: User }>("/api/v1/me", { method: "PATCH", body: patch }),
  sessions: () => api<{ items: SessionRow[] }>("/api/v1/me/sessions"),
  revokeSession: (id: string) => api<{ ok: boolean }>(`/api/v1/me/sessions/${enc(id)}`, { method: "DELETE" }),
  /** Returns the JSON export as a Blob + suggested filename (the route is a download). */
  async exportData(): Promise<{ blob: Blob; filename: string }> {
    const res = await fetch("/api/v1/me/export", { credentials: "same-origin", cache: "no-store" });
    if (!res.ok) {
      // Re-run through api() for the uniform error mapping.
      await api("/api/v1/me/export");
    }
    const cd = res.headers.get("content-disposition") ?? "";
    const m = /filename="([^"]+)"/.exec(cd);
    return { blob: await res.blob(), filename: m?.[1] ?? "tudumm-export.json" };
  },
  deleteAccount: () => api<{ ok: boolean; deleted: boolean }>("/api/v1/me", { method: "DELETE", body: { confirm: "DELETE" } }),
};

export interface AlertPrefs { mood: boolean; quiet: { from: number; to: number } | null }
export const alertPrefsApi = {
  get: () => api<AlertPrefs>("/api/v1/alert-prefs"),
  /** Send only what changes. Times are minutes after midnight, India time. */
  put: (p: Partial<AlertPrefs>) => api<AlertPrefs>("/api/v1/alert-prefs", { method: "PUT", body: p }),
};

export const profileApi = {
  get: () => api<{ profile: ServerProfile | null }>("/api/v1/profile"),
  put: (p: Partial<Omit<ServerProfile, "updatedAt">>) => api<{ profile: ServerProfile }>("/api/v1/profile", { method: "PUT", body: p }),
};

export const watchlistApi = {
  get: () => api<ListView>("/api/v1/watchlist"),
  add: (symbol: string) => api<ListView>(`/api/v1/watchlist/${encodeURIComponent(symbol)}`, { method: "POST", body: {} }),
  remove: (symbol: string) => api<ListView>(`/api/v1/watchlist/${encodeURIComponent(symbol)}`, { method: "DELETE" }),
};

export const trackedApi = {
  get: () => api<ListView>("/api/v1/tracked"),
  add: (symbol: string, signalId: string | null) => api<ListView>(`/api/v1/tracked/${encodeURIComponent(symbol)}`, { method: "POST", body: { signalId } }),
  remove: (symbol: string) => api<ListView>(`/api/v1/tracked/${encodeURIComponent(symbol)}`, { method: "DELETE" }),
};

export const syncApi = {
  run: (body: { profile?: unknown; watchlist?: string[]; tracked?: unknown[] }) =>
    api<{ profile: ServerProfile | null; watchlist: ListView; tracked: ListView; merged: { profile: boolean; watchlistAdded: number; trackedAdded: number } }>(
      "/api/v1/sync",
      { body },
    ),
};

export const consentApi = {
  accept: (kind: Consent["kind"], version: string) =>
    api<{ consents: Consent[]; pendingConsents: { kind: string; version: string }[] }>("/api/v1/consents", { body: { kind, version } }),
  withdraw: (kind: Consent["kind"]) =>
    api<{ consents: Consent[]; pendingConsents: { kind: string; version: string }[] }>(`/api/v1/consents/${enc(kind)}`, { method: "DELETE" }),
};

export const alertsApi = {
  /** Alerts on symbols Tudumm no longer covers can never fire, so they're left out. "*" is the whole watchlist. */
  async list() {
    const r = await api<{ items: Alert[]; limit: number }>("/api/v1/alerts");
    return { ...r, items: r.items.filter((a) => a.symbol === "*" || isCovered(a.symbol)) };
  },
  create: (a: { symbol: string; kind: Alert["kind"]; threshold?: number; oneShot?: boolean }) => api<{ alert: Alert }>("/api/v1/alerts", { body: a }),
  patch: (id: string, patch: { active?: boolean; threshold?: number }) => api<{ alert: Alert }>(`/api/v1/alerts/${enc(id)}`, { method: "PATCH", body: patch }),
  remove: (id: string) => api<{ ok: boolean }>(`/api/v1/alerts/${enc(id)}`, { method: "DELETE" }),
};

export const notificationsApi = {
  list: (unreadOnly = false, limit = 20) =>
    api<{ items: Notification[]; unread: number; nextBefore: string | null }>(`/api/v1/notifications?limit=${limit}${unreadOnly ? "&unread=1" : ""}`),
  markRead: (ids: string[]) => api<{ ok: boolean; unread: number }>("/api/v1/notifications/read", { body: { ids } }),
  markAll: () => api<{ ok: boolean; unread: number }>("/api/v1/notifications/read", { body: { all: true } }),
};

export const supportApi = {
  create: (t: { category: string; subject: string; body: string; email?: string; turnstileToken?: string }) =>
    api<{ ticket: { id: string; status: string; category: string; subject: string; createdAt: string } }>("/api/v1/support", { body: t }),
  mine: () => api<{ items: Ticket[] }>("/api/v1/support"),
  reply: (id: string, body: string) => api<{ ok: boolean }>(`/api/v1/support/${enc(id)}/reply`, { body: { body } }),
};

export interface Paid { id: string; provider: string; ref: string; amountMinor: number; currency: string; plan: string | null; status: "captured" | "orphaned" | "refunded"; at: string }
export const billingApi = {
  payments: () => api<{ items: Paid[] }>("/api/v1/billing/payments"),
  get: () => api<BillingState>("/api/v1/billing"),
  checkout: (plan: "pro" | "elite", provider: string) => api<{ provider: string; url?: string; plan: string }>("/api/v1/billing/checkout", { body: { plan, provider } }),
  trial: () => api<{ ok: boolean; expiresAt: string }>("/api/v1/billing/trial", { body: {} }),
  interest: (plan: "pro" | "elite", source: string) => api<{ ok: boolean }>("/api/v1/billing/interest", { body: { plan, source } }),
};

export interface Referrals { link: string; joined: number; started: number; earnedDays: number; waitingDays: number; left: number; friendDays: number; rewardDays: number; perYear: number }
export const referralApi = { get: () => api<Referrals>("/api/v1/referrals") };

export const extLinkApi = {
  approve: (userCode: string) => api<{ ok: boolean; approved: boolean }>("/api/v1/ext/link/approve", { body: { userCode } }),
};
