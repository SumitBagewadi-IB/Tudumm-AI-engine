// How Tudumm speaks: the answer appears as it is said, and the mouth follows the letters.
// The voice is the one on the person's own device. Nothing is sent anywhere to make it.
import { useSyncExternalStore } from "react";
import type { Mouth } from "./look";

const OPEN = /[aàáâāअआा]/i, ROUND = /[ouwऊउओऔुूोौव]/i, TEETH = /[eiyszcjइईएऐिीेैसशषजच]/i, SHUT = /[mbpमबपभफ.,!?।:;\s]/i;
/** The mouth for a letter, in English or Hindi. */
export const shapeOf = (c: string | undefined): Mouth => (!c || SHUT.test(c) ? 0 : OPEN.test(c) ? 2 : ROUND.test(c) ? 3 : TEETH.test(c) ? 4 : 1);

/** Sentences with where they start. Browsers cut a long speech short, so each is spoken on its own. */
export function sentences(text: string): [start: number, text: string][] {
  const out: [number, string][] = [];
  let at = 0;
  for (const part of text.replace(/([.!?।])(\s+)/g, (_, a: string, b: string) => a + b.slice(1) + "\u0000").split("\u0000")) {
    if (part.trim()) out.push([at, part]);
    at += part.length + 1;
  }
  return out;
}

interface Talk { id: number; shown: number; mouth: Mouth; on: boolean }
let st: Talk = { id: 0, shown: 0, mouth: 0, on: false };
const subs = new Set<() => void>();
const set = (x: Partial<Talk>) => {
  st = { ...st, ...x };
  subs.forEach((f) => f());
};
const sub = (f: () => void) => {
  subs.add(f);
  return () => void subs.delete(f);
};
/** `pick` must return a plain value. */
export const peekTalk = () => st;
export const useTalk = <T extends string | number | boolean>(pick: (s: Talk) => T): T => useSyncExternalStore(sub, () => pick(st));

const synth = () => (typeof window !== "undefined" && "speechSynthesis" in window ? window.speechSynthesis : null);
export const canSpeak = () => !!synth() && typeof SpeechSynthesisUtterance !== "undefined";
/** Voices load slowly in some browsers; phones only allow speech that starts from a tap. */
let primed = false;
export function warm(tap = false) {
  const s = synth();
  if (!s) return;
  s.getVoices();
  if (!tap || primed) return;
  primed = true;
  const u = new SpeechSynthesisUtterance(" ");
  u.volume = 0;
  s.speak(u);
}
/** The most natural voice on this device for the language. */
function voiceFor(text: string): SpeechSynthesisVoice | null {
  const all = synth()?.getVoices() ?? [];
  const best = (l: string) =>
    all
      .filter((v) => v.lang.replace("_", "-").toLowerCase().startsWith(l))
      .sort((a, b) => score(b) - score(a))[0];
  const score = (v: SpeechSynthesisVoice) => (/natural|neural|premium/i.test(v.name) ? 4 : /enhanced|online/i.test(v.name) ? 3 : /google|siri/i.test(v.name) ? 2 : /compact|espeak/i.test(v.name) ? -1 : 0);
  if (/\p{Script=Devanagari}/u.test(text)) return best("hi") ?? null;
  if (/[^\p{Script=Latin}\p{N}\p{P}\p{S}\s]/u.test(text)) return null;
  return best("en-in") ?? best("en-gb") ?? best("en") ?? null;
}

let timer = 0;
let run = 0;
/** Stop talking. What was being said is then shown in full. */
export function hush() {
  run++;
  window.clearInterval(timer);
  if (st.on) synth()?.cancel();
  if (st.on) set({ on: false, mouth: 0, shown: Number.MAX_SAFE_INTEGER });
}

/** `then` runs when it finishes by itself, not when it is stopped. */
export function say(id: number, text: string, aloud: boolean, instant: boolean, then?: () => void) {
  hush();
  const mine = ++run;
  const voice = aloud && canSpeak() ? voiceFor(text) : null;
  if (instant && !voice) {
    set({ id, shown: text.length, mouth: 0, on: false });
    return then?.();
  }
  set({ id, shown: instant ? text.length : 0, mouth: 0, on: true });
  const end = () => {
    if (run !== mine) return;
    hush();
    then?.();
  };
  let target = voice ? 0 : text.length;
  let at = 0;
  let k = 0;
  let heard = Date.now();
  if (voice) {
    const parts = sentences(text);
    let i = 0;
    const next = () => {
      if (run !== mine) return;
      const p = parts[i++];
      if (!p) return end();
      const u = new SpeechSynthesisUtterance(p[1].replace(/₹\s?([\d,.]*\d)/g, "$1 rupees").replace(/(\d)%/g, "$1 percent"));
      u.voice = voice;
      u.lang = voice.lang;
      u.rate = 1.02;
      u.pitch = 1.18;
      let marks = false;
      u.onstart = () => {
        heard = Date.now();
        if (!marks) target = Math.max(target, p[0] + 12);
      };
      u.onboundary = (e) => {
        marks = true;
        heard = Date.now();
        target = Math.max(target, Math.min(p[0] + p[1].length, p[0] + e.charIndex + (e.charLength || 8)));
      };
      u.onend = () => {
        heard = Date.now();
        target = Math.max(target, p[0] + p[1].length + 1);
        next();
      };
      u.onerror = end;
      synth()!.speak(u);
    };
    next();
  }
  timer = window.setInterval(() => {
    k++;
    if (voice) {
      // some voices don't say where they are: keep the words coming at speaking pace, and give up if the voice never starts
      if (Date.now() - heard > 900 && k % 2) target = Math.min(text.length, target + 1);
      if (Date.now() - heard > 25_000) return end();
    }
    at = Math.min(target, at + (voice ? 2 : 3));
    const busy = at < text.length || !!voice;
    if (!busy) return end();
    // the mouth moves about ten times a second: faster looks like a shiver
    const mouth = instant ? 0 : k % 3 ? st.mouth : shapeOf(text[at < target ? at : Math.max(0, at - 1 - ((k / 3) % 6))]);
    set({ shown: instant ? text.length : at, mouth });
  }, 33);
}

/* ---------- listening ---------- */
interface Recogniser {
  lang: string; interimResults: boolean; continuous: boolean;
  onresult: ((e: { results: ArrayLike<ArrayLike<{ transcript: string }> & { isFinal: boolean }> }) => void) | null;
  onerror: ((e: { error: string }) => void) | null;
  onend: (() => void) | null;
  start(): void; stop(): void; abort(): void;
}
const Rec = () => (typeof window === "undefined" ? undefined : ((window as unknown as Record<string, unknown>).SpeechRecognition ?? (window as unknown as Record<string, unknown>).webkitSpeechRecognition)) as (new () => Recogniser) | undefined;
export const canListen = () => !!Rec();

export const SILENCE = "I didn't hear anything. Tap the microphone and try again.";
const WHY: Record<string, string> = {
  "not-allowed": "Your browser isn't letting me use the microphone. Allow it in the browser's settings for this site, or type instead.",
  "service-not-allowed": "This browser can't turn speech into text. Please type instead.",
  "audio-capture": "I can't find a microphone. Please type instead.",
  network: "Your browser couldn't turn that into text. Check your connection, or type instead.",
  "no-speech": SILENCE,
};
/** Returns a function that stops listening. `done` gets what was heard, or null with the reason. */
export function listen(lang: string, hear: (text: string) => void, done: (text: string | null, why?: string) => void): () => void {
  const r = new (Rec()!)();
  let text = "";
  let why: string | undefined;
  r.lang = lang;
  r.interimResults = true;
  r.continuous = false;
  r.onresult = (e) => {
    text = Array.from(e.results).map((x) => x[0]!.transcript).join(" ").trim();
    hear(text);
  };
  r.onerror = (e) => {
    if (e.error !== "aborted") why = WHY[e.error] ?? WHY.network;
  };
  r.onend = () => done(why || !text ? null : text, why);
  try {
    r.start();
  } catch {
    done(null, WHY["service-not-allowed"]);
  }
  return () => r.stop();
}
