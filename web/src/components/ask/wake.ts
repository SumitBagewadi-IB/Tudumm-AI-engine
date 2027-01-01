// "Hey Tudumm". Listens for the name on this device (public/assets/wake1); no sound is kept or sent anywhere.
// Off until the person turns it on. The microphone is let go whenever this page isn't the one on screen.
import { useSyncExternalStore } from "react";
import { storage } from "../../engine/profile";
import { canListen } from "./talk";

/** tap: it was on before, but this browser wants a tap before the microphone opens again. */
export type Wake = "off" | "loading" | "on" | "paused" | "tap" | "blocked" | "failed";
const KEY = "tudumm.tudu.wake.v1", DIR = "/assets/wake1/";
let st: Wake = "off";
const subs = new Set<() => void>();
const set = (x: Wake) => {
  st = x;
  subs.forEach((f) => f());
};
export const useWake = () => useSyncExternalStore((f) => (subs.add(f), () => void subs.delete(f)), () => st);
export const canWake = () => canListen() && typeof AudioWorkletNode !== "undefined" && typeof Worker !== "undefined" && typeof WebAssembly !== "undefined" && !!navigator.mediaDevices?.getUserMedia;
export const wakeWanted = () => storage.get(KEY) === "1";

let ear: Worker | null = null;
let loaded: Promise<void> | null = null;
let ctx: AudioContext | null = null;
let mic: MediaStream | null = null;
let node: AudioNode[] = [];
let onWake: (() => void) | null = null;
/** Something else needs the microphone (an open conversation). */
let held = false;
/** Each start or stop makes whatever was still starting give up. */
let turn = 0;

function load(): Promise<void> {
  return (loaded ??= new Promise<void>((ok, no) => {
    const w = (ear = new Worker(`${DIR}ear.js`));
    const fail = () => {
      w.terminate();
      if (ear === w) ear = loaded = null;
      no(new Error("wake"));
    };
    w.onerror = fail;
    w.onmessage = (e: MessageEvent<string>) => {
      if (e.data === "ready") ok();
      else if (e.data === "failed") fail();
      else if (e.data === "woke" && st === "on" && !held) {
        chime();
        // the conversation needs the microphone, and phones don't share it
        holdWake(true);
        onWake?.();
      }
    };
  }));
}
function letGo() {
  turn++;
  node.forEach((n) => n.disconnect());
  node = [];
  mic?.getTracks().forEach((t) => t.stop());
  mic = null;
}
/** Two soft notes: "I'm listening". */
function chime() {
  if (!ctx || ctx.state !== "running") return;
  [660, 990].forEach((f, i) => {
    const o = ctx!.createOscillator();
    const g = ctx!.createGain();
    const t = ctx!.currentTime + i * 0.11;
    o.frequency.value = f;
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(0.09, t + 0.02);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 0.28);
    o.connect(g).connect(ctx!.destination);
    o.start(t);
    o.stop(t + 0.3);
  });
}
const nudge = () => void ctx?.resume().catch(() => undefined);

async function start(): Promise<void> {
  letGo();
  const mine = turn;
  set("loading");
  try {
    ctx ??= new AudioContext();
    nudge();
    const got = await navigator.mediaDevices.getUserMedia({ audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true, autoGainControl: true } });
    if (mine !== turn) return got.getTracks().forEach((t) => t.stop());
    mic = got;
    await Promise.all([load(), ctx.audioWorklet.addModule(`${DIR}mic.js`)]);
    if (mine !== turn) return;
    // unplugged, or taken by the system
    got.getAudioTracks()[0]!.onended = () => mic === got && (letGo(), set("tap"));
    const src = ctx.createMediaStreamSource(got);
    const tap = new AudioWorkletNode(ctx, "mic", { numberOfOutputs: 1 });
    ear!.postMessage({ rate: ctx.sampleRate });
    tap.port.onmessage = (e: MessageEvent<Float32Array>) => ear?.postMessage(e.data, [e.data.buffer]);
    // joined to a silent output, because some browsers only run what ends in one
    src.connect(tap).connect(ctx.destination);
    node = [src, tap];
    set("on");
  } catch (e) {
    if (mine !== turn) return;
    letGo();
    const no = e instanceof DOMException && ["NotAllowedError", "SecurityError"].includes(e.name);
    set(no ? "blocked" : "failed");
  }
}
const free = () => !held && document.visibilityState === "visible";
function settle() {
  if (st === "off" || st === "blocked" || st === "failed" || st === "tap") return;
  if (free()) void start();
  else {
    letGo();
    set("paused");
  }
}
/** The person turned it on or off. Turning it on asks for the microphone straight away, while they expect it. */
export async function setWake(on: boolean): Promise<Wake> {
  storage.set(KEY, on ? "1" : "0");
  if (!on) {
    letGo();
    ear?.terminate();
    ear = loaded = null;
    void ctx?.close().catch(() => undefined);
    ctx = null;
    set("off");
    return st;
  }
  await start();
  if (st === "blocked" || st === "failed") storage.set(KEY, "0");
  if (st === "on" && !free()) settle();
  return st;
}
/** An open conversation has the microphone; afterwards Tudumm listens for the name again. */
export function holdWake(x: boolean) {
  if (held === x) return;
  held = x;
  settle();
}
/** Called once by the page. Returns what undoes it. */
export function watchWake(woke: () => void): () => void {
  onWake = woke;
  document.addEventListener("visibilitychange", settle);
  // browsers keep sound off until the page is touched once
  window.addEventListener("pointerdown", nudge);
  window.addEventListener("keydown", nudge);
  if (st === "off" && wakeWanted() && canWake()) {
    const ask = navigator.permissions?.query({ name: "microphone" as PermissionName });
    void (ask ?? Promise.reject(new Error())).then(
      (p) => onWake && st === "off" && (p.state === "granted" ? (set("paused"), settle()) : set(p.state === "denied" ? "off" : "tap")),
      () => onWake && st === "off" && set("tap"),
    );
  } else settle();
  return () => {
    onWake = null;
    document.removeEventListener("visibilitychange", settle);
    window.removeEventListener("pointerdown", nudge);
    window.removeEventListener("keydown", nudge);
    letGo();
    if (st === "on" || st === "loading") set("paused");
  };
}
