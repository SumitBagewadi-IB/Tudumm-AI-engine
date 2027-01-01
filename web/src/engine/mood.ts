// Bull, neutral or bear: one reading from the same five checks the considerations use, and which way each one points.
// The checks are scored toward a direction, so they are first turned into plain up (+) and down (-).
import { AGREE, CHECK_NAME, verdict } from "./readiness";
import { isTrade, type Direction, type LayerId, type Signal } from "./types";

export type Side = "bull" | "neutral" | "bear";
export type Way = "up" | "down" | "flat" | "none";
export interface MoodCheck {
  id: LayerId;
  name: string;
  way: Way;
  /** -100 (all down) to +100 (all up); null when there's no data. */
  score: number | null;
}
export interface Mood {
  /** Null while there isn't enough fresh data to judge. */
  side: Side | null;
  strong: boolean;
  label: string;
  /** -100 to +100; 0 without a reading. */
  score: number;
  checks: MoodCheck[];
  up: number;
  down: number;
  known: number;
  /** One or two short sentences: what the data shows. */
  why: string;
}

const ORDER: LayerId[] = ["price", "flow", "derivatives", "fundamentals", "context"];
/** Price leads; the rest confirm or warn. Checks without data are left out and the others count for more. */
export const WEIGHT: Record<LayerId, number> = { price: 35, flow: 20, derivatives: 20, context: 15, fundamentals: 10 };
export const LINE = 20;
export const STRONG = 45;
const NO_READING = new Set(["stale_data", "insufficient_history", "no_data"]);

/** Which way the scores point when they are positive. */
export function scoredToward(s: Signal): Direction | null {
  if (isTrade(s)) return s.direction;
  if (s.lean) return s.lean;
  if (s.candidate) return s.candidate;
  const m = /trend points (up|down)/.exec(s.thesis);
  return m ? (m[1] === "down" ? "SHORT" : "LONG") : null;
}

const list = (n: string[]) => (n.length < 2 ? n.join("") : `${n.slice(0, -1).join(", ")} and ${n[n.length - 1]}`);
/** "F&O and value" mid-sentence; the first word gets its capital back at the start of one. */
const names = (c: MoodCheck[]) => list(c.map((x) => (x.id === "derivatives" ? "F&O" : x.id === "context" ? "the market" : x.name.toLowerCase())));
const cap = (x: string) => x.charAt(0).toUpperCase() + x.slice(1);
const point = (c: MoodCheck[]) => (c.length === 1 ? "points" : "point");

export function mood(s: Signal): Mood {
  const toward = scoredToward(s);
  const blocked = !isTrade(s) && NO_READING.has(s.sitOutReason ?? "");
  const checks = ORDER.map((id): MoodCheck => {
    const v = s.layers[id];
    if (blocked || !toward || v === null || v === undefined || !Number.isFinite(v)) return { id, name: CHECK_NAME[id], way: "none", score: null };
    const score = v === 0 ? 0 : toward === "SHORT" ? -v : v;
    return { id, name: CHECK_NAME[id], score, way: score >= AGREE ? "up" : score <= -AGREE ? "down" : "flat" };
  });
  const seen = checks.filter((c) => c.score !== null);
  const ups = checks.filter((c) => c.way === "up");
  const downs = checks.filter((c) => c.way === "down");
  const base = { checks, up: ups.length, down: downs.length, known: seen.length };
  if (blocked || seen.length < 2) {
    const flat = !blocked && !isTrade(s) && s.sitOutReason === "no_trend";
    const v = verdict(s);
    return { ...base, side: flat ? "neutral" : null, strong: false, score: 0, label: flat ? "Neutral" : "No reading", why: flat ? "The price isn't clearly moving up or down." : (v?.why ?? "Not enough data to judge yet.") };
  }
  const w = seen.reduce((n, c) => n + WEIGHT[c.id], 0);
  const score = Math.round(seen.reduce((n, c) => n + (c.score as number) * WEIGHT[c.id], 0) / w);
  // without a clear price trend it stays neutral, however good the rest looks
  const noTrend = !isTrade(s) && s.sitOutReason === "no_trend";
  const side: Side = noTrend || Math.abs(score) < LINE ? "neutral" : score > 0 ? "bull" : "bear";
  const strong = side !== "neutral" && Math.abs(score) >= STRONG;
  const pro = side === "bear" ? downs : ups;
  const con = side === "bear" ? ups : downs;
  const dir = side === "bear" ? "down" : "up";
  const rev = side === "bear" ? "up" : "down";
  const parts: string[] = [];
  if (noTrend) parts.push("The price has no clear trend.");
  if (pro.length) parts.push(`${cap(names(pro))} ${point(pro)} ${dir}${con.length ? `, but ${names(con)} ${point(con)} ${rev}` : ""}.`);
  else if (con.length) parts.push(`${cap(names(con))} ${point(con)} ${rev}.`);
  else if (!noTrend) parts.push("No check points clearly either way.");
  return { ...base, side, strong, score, label: side === "neutral" ? "Neutral" : `${strong ? "Strong " : ""}${side}`.replace(/^./, (x) => x.toUpperCase()), why: parts.join(" ") };
}
export interface GroupMood { name: string; score: number; side: Side; label: string; bull: number; bear: number; known: number }
function group(name: string, list: Mood[]): GroupMood | null {
  const seen = list.filter((m) => m.side !== null);
  if (!seen.length) return null;
  const score = Math.round(seen.reduce((n, m) => n + m.score, 0) / seen.length);
  const side: Side = Math.abs(score) < LINE ? "neutral" : score > 0 ? "bull" : "bear";
  const label = side === "neutral" ? "Mixed" : `${Math.abs(score) >= STRONG ? "Strong " : ""}${side}`.replace(/^./, (x) => x.toUpperCase());
  return { name, score, side, label, bull: seen.filter((m) => m.side === "bull").length, bear: seen.filter((m) => m.side === "bear").length, known: seen.length };
}
/** The stocks' readings averaged, together and by sector, most bullish first. Indices would count their stocks twice, so they're left out. */
export function sectorMoods(list: { sector?: string; assetClass: string; signal: Signal }[]): { all: GroupMood | null; sectors: GroupMood[] } {
  const stocks = list.filter((i) => i.assetClass !== "index").map((i) => ({ sector: i.sector ?? "Other", m: mood(i.signal) }));
  const names = [...new Set(stocks.map((x) => x.sector))];
  return {
    all: group("All", stocks.map((x) => x.m)),
    sectors: names.map((n) => group(n, stocks.filter((x) => x.sector === n).map((x) => x.m))).filter((g): g is GroupMood => !!g).sort((a, b) => b.score - a.score || a.name.localeCompare(b.name)),
  };
}
/** Most bullish first when positive is wanted; how far from zero otherwise. */
export const moodForce = (s: Signal): number => {
  const m = mood(s);
  return m.side === null ? -1 : Math.abs(m.score);
};
