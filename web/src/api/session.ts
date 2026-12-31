// Signed-in state. The session itself is an HttpOnly cookie set by the Worker; this module only
// mirrors GET /api/v1/me and switches the profile / watchlist / tracking stores between the
// guest copy (localStorage) and the account (server, optimistic with rollback).
import { useSyncExternalStore } from "react";
import { ApiError, errorText, onAuthSignal } from "./client";
import { authApi, meApi, profileApi, syncApi, trackedApi, watchlistApi } from "./endpoints";
import type { Me } from "./types";
import { clearCache } from "./useApi";
import { track } from "./events";
import { DEFAULT_PROFILE, profileStore, storage, toServerProfile, trackingStore, watchlistStore, type Profile } from "../engine/profile";
import { getInstrument } from "../engine/universe";
import { isTrade } from "../engine/types";
import { toast } from "../components/ui";

export type SessionStatus = "unknown" | "signed_out" | "signed_in" | "suspended";
export interface SessionState {
  status: SessionStatus;
  me: Me | null;
}

let state: SessionState = { status: "unknown", me: null };
const listeners = new Set<() => void>();
function set(next: SessionState) {
  state = next;
  listeners.forEach((l) => l());
}
export function getSession(): SessionState {
  return state;
}
export function onSession(f: () => void) {
  listeners.add(f);
}
export function useSession(): SessionState {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => state,
  );
}

/* ---------------- sign-in sheet open state (any component can ask for it) ---------------- */
interface SheetState {
  open: boolean;
  reason: string | null;
}
let sheet: SheetState = { open: false, reason: null };
const sheetListeners = new Set<() => void>();
export function openSignIn(reason: string | null = null) {
  sheet = { open: true, reason };
  sheetListeners.forEach((l) => l());
}
export function closeSignIn() {
  sheet = { open: false, reason: null };
  sheetListeners.forEach((l) => l());
}
export function useSignInSheet(): SheetState {
  return useSyncExternalStore(
    (l) => {
      sheetListeners.add(l);
      return () => sheetListeners.delete(l);
    },
    () => sheet,
  );
}

/* ---------------- store wiring ---------------- */
const onPushError = (err: unknown) => {
  toast(`Couldn't save: ${errorText(err)}`);
};

function trackItems(symbols: string[]) {
  return symbols.map((symbol) => {
    const inst = getInstrument(symbol);
    const sid = inst?.signal.live && isTrade(inst.signal) ? inst.signal.id : null;
    return { symbol, signalId: sid };
  });
}

/** Send only what changed. Replacing the whole list would delete entries this tab doesn't know about: ones
 *  added elsewhere, or all of them if the first load failed. */
async function pushDiff(prev: string[], next: string[], add: (s: string) => Promise<{ symbols: string[] }>, remove: (s: string) => Promise<{ symbols: string[] }>) {
  let out: string[] | undefined;
  for (const s of next.filter((x) => !prev.includes(x))) out = (await add(s)).symbols;
  for (const s of prev.filter((x) => !next.includes(x))) out = (await remove(s)).symbols;
  return out;
}

/** The lists matter to the account, so a passing failure is retried before giving up. */
async function patiently<T>(f: () => Promise<T>): Promise<T | null> {
  for (const wait of [0, 1500, 4000]) {
    if (wait) await new Promise((r) => setTimeout(r, wait));
    try {
      return await f();
    } catch (e) {
      if (e instanceof ApiError && e.status === 401) return null;
    }
  }
  toast("Couldn't load your watchlist. Reload the page to try again.");
  return null;
}

function attachProfile(me: Me) {
  const prof: Profile = me.profile ? ({ ...DEFAULT_PROFILE, ...(me.profile as unknown as Partial<Profile>) } as Profile) : { ...DEFAULT_PROFILE };
  profileStore.attach(prof, async (_prev, next) => (await profileApi.put(toServerProfile(next))).profile as unknown as Profile, onPushError);
}

async function attachStores(me: Me) {
  attachProfile(me);
  const [w, t] = await Promise.all([patiently(() => watchlistApi.get()), patiently(() => trackedApi.get())]);
  watchlistStore.attach(w?.symbols ?? [], (prev, next) => pushDiff(prev, next, watchlistApi.add, watchlistApi.remove), onPushError);
  trackingStore.attach(t?.symbols ?? [], (prev, next) => pushDiff(prev, next, (s) => trackedApi.add(s, trackItems([s])[0]?.signalId ?? null), trackedApi.remove), onPushError);
}

function detachStores() {
  profileStore.detach();
  watchlistStore.detach();
  trackingStore.detach();
}

const SYNCED_KEY = "tudumm.synced.v1";
function syncedUsers(): string[] {
  try {
    const v = JSON.parse(storage.get(SYNCED_KEY) ?? "[]");
    return Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : [];
  } catch {
    return [];
  }
}

/** One-shot merge of guest localStorage into the account (first sign-in from this browser). */
async function syncGuest(userId: string): Promise<boolean> {
  if (syncedUsers().includes(userId)) return false;
  const gp = profileStore.guest();
  const gw = watchlistStore.guest();
  const gt = trackingStore.guest();
  const hasProfile = gp.onboarded;
  if (!hasProfile && !gw.length && !gt.length) {
    storage.set(SYNCED_KEY, JSON.stringify([...syncedUsers(), userId].slice(-20)));
    return false;
  }
  try {
    await syncApi.run({
      profile: hasProfile ? toServerProfile(gp) : undefined,
      watchlist: gw,
      tracked: trackItems(gt),
    });
    storage.set(SYNCED_KEY, JSON.stringify([...syncedUsers(), userId].slice(-20)));
    return true;
  } catch {
    return false;
  }
}

/* ---------------- lifecycle ---------------- */
export async function refreshMe(): Promise<Me | null> {
  try {
    const me = await meApi.get(true);
    // Before anything sees "signed in": otherwise first-run setup opens again on every reload until the lists load.
    if (state.status !== "signed_in") attachProfile(me);
    set({ status: "signed_in", me });
    return me;
  } catch (err) {
    if (err instanceof ApiError && err.status === 403 && err.code === "account_suspended") {
      set({ status: "suspended", me: null });
      detachStores();
    } else if (err instanceof ApiError && (err.status === 401 || err.status === 404)) {
      if (state.status === "signed_in") detachStores();
      set({ status: "signed_out", me: null });
    } else {
      // Offline or a server fault says nothing about the session: keep what we know and ask again.
      if (state.status === "unknown") set({ status: "signed_out", me: null });
      if (state.status === "signed_out") retryBoot();
    }
    return null;
  }
}

let bootTimer = 0;
let bootWait = 3_000;
function retryBoot() {
  if (typeof window === "undefined" || bootTimer) return;
  bootTimer = window.setTimeout(() => {
    bootTimer = 0;
    if (state.status !== "signed_in") void boot();
  }, bootWait);
  bootWait = Math.min(60_000, bootWait * 2);
}

async function boot() {
  const me = await refreshMe();
  if (me) await attachStores(me);
}
if (typeof window !== "undefined") void boot();

/** Called by the sign-in sheet after POST /auth/verify succeeded (cookie now set). */
export async function completeSignIn(isNew: boolean): Promise<Me | null> {
  const meFirst = await meApi.get(true).catch(() => null);
  if (!meFirst) {
    set({ status: "signed_out", me: null });
    return null;
  }
  const merged = await syncGuest(meFirst.user.id);
  const me = merged ? ((await meApi.get(true).catch(() => meFirst)) ?? meFirst) : meFirst;
  await attachStores(me);
  set({ status: "signed_in", me });
  track("login", { isNew, synced: merged });
  if (merged) toast("Signed in · your guest watchlist, tracking and profile were merged into your account");
  return me;
}

/* ---------------- sign out ---------------- */
let askingOut: { all: boolean } | null = null;
const outListeners = new Set<() => void>();
export function askSignOut(next: { all: boolean } | null) {
  askingOut = next;
  outListeners.forEach((l) => l());
}
export function useSignOutAsk(): { all: boolean } | null {
  return useSyncExternalStore(
    (l) => {
      outListeners.add(l);
      return () => outListeners.delete(l);
    },
    () => askingOut,
  );
}
/** Signs out, asking first when this person couldn't sign back in. */
export function requestSignOut(all = false) {
  if (state.me?.signInPaused) askSignOut({ all });
  else void signOut({ all });
}

export async function signOut(opts: { all?: boolean } = {}) {
  track("logout");
  try {
    if (opts.all) await authApi.logoutAll();
    else await authApi.logout();
  } catch (e) {
    // Only a session the server has already ended counts. Otherwise the cookie is still good, and saying
    // "Signed out" on a shared computer would be untrue.
    if (!(e instanceof ApiError && (e.status === 401 || e.status === 403))) {
      toast("You're still signed in: Tudumm couldn't be reached. Check your connection and try again.");
      return;
    }
  }
  detachStores();
  clearCache("me:");
  set({ status: "signed_out", me: null });
  toast(opts.all ? "Signed out on every device" : "Signed out");
}

/** Local-only sign-out after the account was deleted (the server cleared the cookie). */
export function signedOutLocally(message?: string) {
  detachStores();
  clearCache("me:");
  set({ status: "signed_out", me: null });
  if (message) toast(message);
}

export function patchMe(next: Partial<Me>) {
  if (state.me) set({ ...state, me: { ...state.me, ...next } });
}

onAuthSignal((sig) => {
  if (sig === "unauthorized" && state.status === "signed_in") {
    detachStores();
    clearCache("me:");
    set({ status: "signed_out", me: null });
    toast("Your session ended — sign in again");
    openSignIn("Your session ended. Sign in again to keep your watchlist and alerts in sync.");
  }
  if (sig === "suspended") {
    detachStores();
    set({ status: "suspended", me: null });
  }
});
