// Tudumm on a phone: adding it to the home screen, and notifications while it is closed.
import { useSyncExternalStore } from "react";
import { storage } from "../engine/profile";
import { api, ApiError } from "./client";
import { getConfigState } from "./config";
import { track } from "./events";
import { getSession, onSession } from "./session";

const ON = "tudumm.push-on.v1"; // who asked for them in this browser
const SENT = "tudumm.push-sent.v1"; // who the server has this browser down for, and when it was last told
const listeners = new Set<() => void>();

/* ---------------- what this device can do ---------------- */
const nav = typeof navigator === "undefined" ? ({} as Navigator) : navigator;
const ua = nav.userAgent ?? "";
/** iPads say they are Macs, but no Mac has a touch screen. */
export const isIos = (agent = ua, touch = nav.maxTouchPoints ?? 0) => /iPhone|iPad|iPod/.test(agent) || (/Macintosh/.test(agent) && touch > 1);
export const isPhone = () => isIos() || /Android/.test(ua);
export const installed = () => typeof window !== "undefined" && (window.matchMedia?.("(display-mode: standalone)").matches || (nav as { standalone?: boolean }).standalone === true);
/** Instagram, Facebook and similar open links in a browser of their own, which can neither install nor notify. */
export const inAppBrowser = (agent = ua) => /Instagram|FBAN|FBAV|FB_IAB|Line\/|; wv\)/.test(agent);
const canPush = () => typeof window !== "undefined" && "serviceWorker" in nav && "PushManager" in window && "Notification" in window;

interface InstallEvent extends Event {
  prompt(): Promise<void>;
  userChoice: Promise<{ outcome: "accepted" | "dismissed" }>;
}
let offer: InstallEvent | null = null;

/** "ready": one tap installs it. "ios": Apple allows it only from the Share menu. "menu": from the browser's own menu. */
export type Install = "installed" | "ready" | "ios" | "menu" | "other-browser";
export type Push = "hidden" | "needs-install" | "blocked" | "off" | "on" | "busy";
interface State { install: Install; push: Push; ask: boolean }

let busy = false;
let on = false;
let ask = false;
function read(): State {
  const install: Install = installed() ? "installed" : offer ? "ready" : inAppBrowser() ? "other-browser" : isIos() ? "ios" : "menu";
  const set = !!getConfigState().config?.pushKey;
  const push: Push = !set
    ? "hidden"
    : !canPush()
      ? install === "ios" ? "needs-install" : "hidden"
      : busy ? "busy" : Notification.permission === "denied" ? "blocked" : on && Notification.permission === "granted" ? "on" : "off";
  return { install, push, ask: ask && push === "off" };
}
let snap: State | null = null;
function changed() {
  const n = read();
  if (snap && n.install === snap.install && n.push === snap.push && n.ask === snap.ask) return;
  snap = n;
  listeners.forEach((l) => l());
}
export const usePhone = (): State =>
  useSyncExternalStore(
    (l) => (listeners.add(l), () => listeners.delete(l)),
    () => (snap ??= read()),
  );

/* ---------------- install ---------------- */
export async function install(from: string): Promise<boolean> {
  const e = offer;
  if (!e) return false;
  offer = null; // the browser lets each offer be used once
  await e.prompt();
  const { outcome } = await e.userChoice;
  track("app_install", { from, outcome });
  changed();
  return outcome === "accepted";
}

/* ---------------- notifications ---------------- */
const keyBytes = (s: string) => Uint8Array.from(atob(s.replace(/-/g, "+").replace(/_/g, "/")), (c) => c.charCodeAt(0));
const same = (a: ArrayBuffer | null | undefined, b: Uint8Array) => !!a && a.byteLength === b.length && new Uint8Array(a).every((x, i) => x === b[i]);

async function subscription(make: boolean): Promise<PushSubscription | null> {
  const reg = await nav.serviceWorker.ready;
  let sub = await reg.pushManager.getSubscription();
  const key = getConfigState().config?.pushKey;
  if (!make || !key) return sub;
  // made with an older key of ours: it can't be used any more
  if (sub && !same(sub.options.applicationServerKey, keyBytes(key))) {
    await sub.unsubscribe();
    sub = null;
  }
  return sub ?? reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: keyBytes(key) });
}
async function tell(sub: PushSubscription) {
  const j = sub.toJSON();
  await api("/api/v1/push", { body: { endpoint: sub.endpoint, keys: j.keys } });
  storage.set(SENT, `${getSession().me?.user.id}|${sub.endpoint}|${new Date().toISOString().slice(0, 10)}`);
}

/** Must be called from a tap: browsers ignore the question otherwise. */
export async function turnOn(from: string): Promise<void> {
  ask = false;
  busy = true;
  changed();
  try {
    if ((await Notification.requestPermission()) !== "granted") {
      track("push_blocked", { from });
      return;
    }
    const sub = await subscription(true);
    if (!sub) throw new ApiError(503, "push_unavailable", "Notifications aren't available in this browser.");
    await tell(sub);
    on = true;
    storage.set(ON, getSession().me?.user.id ?? "");
    track("push_on", { from });
  } finally {
    busy = false;
    changed();
  }
}
export async function turnOff(): Promise<void> {
  busy = true;
  changed();
  try {
    const sub = await subscription(false);
    if (sub) {
      await api("/api/v1/push", { method: "DELETE", body: { endpoint: sub.endpoint } });
      await sub.unsubscribe();
    }
    on = false;
    storage.set(ON, "");
    storage.set(SENT, "");
    track("push_off", {});
  } finally {
    busy = false;
    changed();
  }
}
export async function sendTest(): Promise<void> {
  const sub = await subscription(false);
  if (!sub) throw new ApiError(404, "not_subscribed", "Turn notifications off and on again.");
  await api("/api/v1/push/test", { body: { endpoint: sub.endpoint } });
}

/** After someone makes an alert: the moment a notification makes sense. Asked once a month at most. */
const ASKED = "tudumm.push-asked.v1";
export function offerNotifications() {
  if (Date.now() - Number(storage.get(ASKED) || 0) < 30 * 86_400_000) return;
  ask = true;
  changed();
}
export function answered() {
  storage.set(ASKED, String(Date.now()));
  ask = false;
  changed();
}

/** Browsers change a subscription's address now and then, and signing in makes a new session: tell the server again. */
let syncing = false;
async function sync() {
  const s = getSession();
  if (s.status === "signed_out") {
    storage.set(SENT, ""); // the next sign-in is a new session
    on = false;
    return changed();
  }
  if (s.status !== "signed_in" || !s.me || !getConfigState().config?.pushKey || !canPush() || syncing) return changed();
  if (storage.get(ON) !== s.me.user.id || Notification.permission !== "granted") {
    on = false; // somebody else may have asked for them in this browser
    return changed();
  }
  syncing = true;
  try {
    const sub = await subscription(true);
    if (sub && storage.get(SENT) !== `${s.me.user.id}|${sub.endpoint}|${new Date().toISOString().slice(0, 10)}`) await tell(sub);
    on = !!sub;
  } catch {
    on = false;
  } finally {
    syncing = false;
    changed();
  }
}

export function startPhone(onConfig: (f: () => void) => void, go: (path: string) => void) {
  window.addEventListener("beforeinstallprompt", (e) => {
    e.preventDefault(); // shown from our own button instead
    offer = e as InstallEvent;
    changed();
  });
  window.addEventListener("appinstalled", () => {
    offer = null;
    track("app_installed", {});
    changed();
  });
  if (!("serviceWorker" in nav)) return;
  nav.serviceWorker.addEventListener("message", (e) => {
    if (typeof e.data?.go === "string" && /^\/(?![/\\])/.test(e.data.go)) go(e.data.go);
  });
  const start = () => void nav.serviceWorker.register("/sw.js", { updateViaCache: "none" }).catch(() => undefined);
  if (document.readyState === "complete") start();
  else window.addEventListener("load", start);
  onConfig(() => void sync());
  onSession(() => void sync());
  void sync();
}
